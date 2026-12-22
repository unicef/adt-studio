import { createHash } from "node:crypto"
import {
  Liquid,
  Tag,
  type TagToken,
  type TopLevelToken,
  type Template,
  type Context,
  type Emitter,
} from "liquidjs"
import fs from "node:fs"
import path from "node:path"
import { DEFAULT_BASE_PROMPT_MODEL_ID } from "@adt/types"
import type { Message, ContentPart } from "./types.js"

const IMAGE_MARKER_START = "\x00IMG:"
const IMAGE_MARKER_END = "\x00"
const PROMPT_VERSIONS_DIR = ".versions"
const PROMPT_CURRENT_VERSION_FILE = ".current"
const PROMPT_DRAFT_FILE = "__draft__.liquid"

export interface CreatePromptEngineOptions {
  /** Model the base templates target; steps on it skip variant lookup.
   *  Defaults to DEFAULT_BASE_PROMPT_MODEL_ID. */
  basePromptModelId?: string
  /** Read-only prospective files, keyed by absolute path. Never persisted. */
  sourceOverrides?: Readonly<Record<string, string>>
}

export interface PromptRenderOptions {
  modelId?: string
}

export interface PromptResolution {
  requestedName: string
  resolvedName: string
  modelId: string | null
  filePath: string
}

export interface PromptEngine {
  fingerprint(templateName: string, options?: PromptRenderOptions): string
  renderText(templateName: string, context: Record<string, unknown>, options?: PromptRenderOptions): Promise<string>
  renderPrompt(
    templateName: string,
    context: Record<string, unknown>,
    options?: PromptRenderOptions,
  ): Promise<Message[]>
  resolvePrompt(templateName: string, options?: PromptRenderOptions): PromptResolution
}

/** One prompt (or layout template) an operation will render. */
export interface LiquidSourceRequest {
  name: string
  /** Prompt roots only: the model whose variant is looked up first. */
  modelId?: string
}

/** How one requested template resolved inside a capture. */
export interface CapturedLiquidRequest {
  readonly name: string
  /** Canonical model whose variant was looked up, or null for the base prompt. */
  readonly modelId: string | null
  /** Logical name of the resolved file; null when the template is not installed. */
  readonly resolved: string | null
  /** The template reaches an include/render/layout target only known at render time. */
  readonly dynamic: boolean
  /** Literal targets that no root provides. */
  readonly missing: readonly string[]
}

/**
 * One frozen read of Liquid sources. Engines built from it never touch the
 * disk again: an edit made after the capture cannot reach an operation that
 * was admitted with it. The maps are sealed; nobody can add to or change a
 * capture after it is taken.
 */
export interface CapturedLiquidSources {
  readonly kind: "captured-liquid-sources"
  readonly versioned: boolean
  readonly basePromptModelId: string
  readonly absentFiles: readonly string[]
  readonly uninstalledFiles: readonly string[]
  readonly absentDirectories: readonly string[]
  readonly roots: readonly string[]
  /**
   * `closure`: exactly the files the requested templates resolve to, with
   * their literal include/render/layout targets. `namespace`: every selected
   * source under the roots, taken when no requests were given or when a
   * requested template has a target that is only known at render time.
   */
  readonly scope: "closure" | "namespace"
  /**
   * True when the capture provably holds everything the requested templates
   * can read. False for a capture without requests and whenever a render-time
   * target exists: such a capture supports targets in the selected namespace, but never
   * enumerates inactive version siblings. Finite names from the captured
   * namespace are probed directly in earlier version directories. An unobserved version-directory
   * candidate fails closed, even when a later root contains that name.
   * Its digest must not be used to certify that an earlier output is reusable.
   */
  readonly complete: boolean
  readonly requests: readonly CapturedLiquidRequest[]
  /** Absolute path → UTF-8 source (plus `.current` pointer text). */
  readonly files: ReadonlyMap<string, string>
  /** Version directory → the one selected file inside it. */
  readonly selectedVersions: ReadonlyMap<string, string>
  /** Version directory → listing recorded only when its pointer was unusable. */
  readonly versionListings: ReadonlyMap<string, readonly string[]>
  /** Prospective files that were part of this capture. */
  readonly overrides: readonly string[]
  /** Prospective paths which also existed on disk at capture time. */
  readonly installedOverrides: readonly string[]
  /** Path-independent identity of the captured sources and their resolution. */
  readonly digest: string
}
export type CapturedPromptSources = CapturedLiquidSources

export interface PromptDependencies {
  /** Null when the template itself is not installed. */
  resolution: PromptResolution | null
  /** Resolved template first, then literal include/render/layout targets in visit order. */
  sources: string[]
  /** The files those sources were read from, in the same order. */
  files: string[]
  /** A non-literal include/render/layout target: the static closure is incomplete. */
  dynamic: boolean
  missing: string[]
}

interface PromptFs {
  read(file: string): string
  exists(file: string): boolean
  /** Legacy disk resolution ignores prospective flat files that do not exist. */
  installed?(file: string): boolean
  readPointer?(file: string): string
  contains?(root: string, file: string): boolean
  isOverride(file: string): boolean
  dirExists(dir: string): boolean
  listVersions(dir: string): string[]
}

const LIQUID_EXTNAME = ".liquid"
const LIQUID_TAG = /{%-?\s*([\s\S]*?)\s*-?%}/g

interface LiquidReference { name?: string; dynamic: boolean }

/**
 * The partials one source names, in document order: `include`, `render` and
 * `layout`, also inside a `{% liquid %}` block. A quoted name is literal
 * unless it embeds output or tags; an unquoted one is evaluated at render
 * time. `none` names nothing. This mirrors liquidjs's own file-name parsing.
 */
function liquidReferences(source: string): LiquidReference[] {
  const references: LiquidReference[] = []
  const visit = (statement: string) => {
    const match = /^(?:include|render|layout)(?![\w-])\s*([\s\S]+)$/.exec(statement.trim())
    if (!match) return
    const quoted = /^(["'])([\s\S]*?)\1/.exec(match[1])
    if (quoted) references.push(/{{|{%/.test(quoted[2]) ? { dynamic: true } : { name: quoted[2], dynamic: false })
    else if (!/^none(?![\w.-])/.test(match[1])) references.push({ dynamic: true })
  }
  for (const tag of source.matchAll(LIQUID_TAG)) {
    if (/^liquid\s/.test(tag[1])) tag[1].slice("liquid".length).split("\n").forEach(visit)
    else visit(tag[1])
  }
  return references
}

/** liquidjs's `fs.resolve`: only a name without an extension gets `.liquid`. */
function resolveLiquidPath(dir: string, file: string): string {
  return path.resolve(dir, path.extname(file) ? file : file + LIQUID_EXTNAME)
}

function containsPath(root: string, file: string): boolean {
  const relative = path.relative(root, file)
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

/** liquidjs's partial lookup: a `./` or `../` name is tried beside the file
 * that names it, then every root in order; a hit must lie inside a root. */
function lookupLiquidFile(pfs: PromptFs, name: string, searchRoots: readonly string[], currentFile?: string): string | undefined {
  const candidates = [
    ...(currentFile && /^\.\.?[\\/]/.test(name) ? [resolveLiquidPath(path.dirname(currentFile), name)] : []),
    ...searchRoots.map((root) => resolveLiquidPath(root, name)),
  ]
  return candidates.find((candidate) => searchRoots.some((root) => containsPath(root, candidate)) && pfs.exists(candidate))
}

/** Everything `entry` can read through literal references. */
function liquidClosure(pfs: PromptFs, entry: string, searchRoots: readonly string[], entryHasPath = true) {
  const sources = new Map<string, string>()
  const missing: string[] = []
  let dynamic = false
  const visit = (file: string) => {
    if (sources.has(file)) return
    const source = pfs.read(file)
    sources.set(file, source)
    for (const reference of liquidReferences(source)) {
      if (reference.name === undefined) { dynamic = true; continue }
      const partial = lookupLiquidFile(pfs, reference.name, searchRoots, file === entry && !entryHasPath ? undefined : file)
      if (partial) visit(partial)
      else missing.push(reference.name)
    }
  }
  visit(entry)
  return { files: [...sources.keys()], sources: [...sources.values()], dynamic, missing }
}

function isMissing(error: unknown): boolean {
  return ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")
}

/** Capture probes must distinguish missing paths from unreadable paths. */
function capturePathExists(file: string): boolean {
  try {
    fs.statSync(file)
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

function enoent(file: string): Error {
  return Object.assign(new Error(`ENOENT: not in the captured sources: ${file}`), { code: "ENOENT" })
}

function diskPromptFs(overrides: Readonly<Record<string, string>>): PromptFs {
  return {
    contains: (root, file) => containsPath(root, file) && (!fs.existsSync(file) || !fs.existsSync(root)
      || containsPath(fs.realpathSync(root), fs.realpathSync(file))),
    installed: (file) => fs.existsSync(file),
    readPointer: (file) => fs.readFileSync(file, "utf-8"),
    read: (file) => overrides[file] ?? fs.readFileSync(file, "utf-8"),
    exists: (file) => Object.hasOwn(overrides, file) || fs.existsSync(file),
    isOverride: (file) => Object.hasOwn(overrides, file),
    dirExists: (dir) => fs.existsSync(dir),
    listVersions: (dir) => fs.readdirSync(dir),
  }
}

/**
 * A disk reader that remembers each answer, so a capture reads every file it
 * needs once and later serves what it observed, absences included.
 * Filesystem-wide atomicity is not claimed.
 */
/** Capture boundaries follow canonical paths; disk engines retain their legacy reader. */
function capturePathGuard(roots: readonly string[]) {
  const canonicalRoots = roots.filter((root) => capturePathExists(root)).map((root) => fs.realpathSync(root))
  return (file: string): void => {
    if (!roots.some((root) => containsPath(root, file))) throw new Error(`Capture path outside roots: ${file}`)
    let existing = file
    while (!capturePathExists(existing)) {
      const parent = path.dirname(existing)
      if (parent === existing) break
      existing = parent
    }
    const canonical = fs.realpathSync(existing)
    const ancestors = new Set<string>()
    for (let ancestor = existing; roots.some((root) => containsPath(root, ancestor)); ancestor = path.dirname(ancestor)) {
      const real = fs.realpathSync(ancestor)
      if (ancestors.has(real)) throw new Error(`Capture directory cycle: ${file}`)
      ancestors.add(real)
      if (path.dirname(ancestor) === ancestor) break
    }
    if (!canonicalRoots.some((root) => containsPath(root, canonical))) {
      // A missing root is allowed; it contributes no disk sources.
      if (!capturePathExists(file) && roots.some((root) => !capturePathExists(root) && containsPath(root, file))) return
      throw new Error(`Capture symlink outside roots: ${file}`)
    }
  }
}

function recordingPromptFs(overrides: Readonly<Record<string, string>>, roots: readonly string[], installedOverrides: readonly string[]) {
  const guard = capturePathGuard(roots)
  const files = new Map<string, string>()
  const absent = new Set<string>()
  const installed = new Map(Object.keys(overrides).map((file) => [file, installedOverrides.includes(file)]))
  const dirs = new Map<string, boolean>()
  const listings = new Map<string, readonly string[]>()
  const exists = (file: string): boolean => {
    if (files.has(file)) return true
    if (absent.has(file)) return false
    try {
      guard(file)
      if (!Object.hasOwn(overrides, file) && !fs.statSync(file).isFile()) throw new Error(`Capture source is not a regular file: ${file}`)
      files.set(file, Object.hasOwn(overrides, file) ? overrides[file] : fs.readFileSync(file, "utf-8"))
      return true
    } catch (error) {
      if (!isMissing(error)) throw error
      absent.add(file)
      return false
    }
  }
  const pfs: PromptFs = {
    installed(file) {
      // Non-overrides reuse the same observed answer as include probes.
      if (!installed.has(file)) installed.set(file, exists(file))
      return installed.get(file)! && exists(file)
    },
    exists,
    read(file) {
      if (!exists(file)) throw enoent(file)
      return files.get(file)!
    },
    isOverride: (file) => Object.hasOwn(overrides, file),
    dirExists(dir) {
      if (!dirs.has(dir)) {
        guard(dir)
        dirs.set(dir, capturePathExists(dir))
      }
      return dirs.get(dir)!
    },
    listVersions(dir) {
      if (!listings.has(dir)) {
        // Only an unusable pointer gets here, and only the latest file matters.
        const latest = fs.readdirSync(dir).filter((file) => file.endsWith(LIQUID_EXTNAME)).sort().at(-1)
        listings.set(dir, latest ? [latest] : [])
      }
      return [...listings.get(dir)!]
    },
  }
  return { pfs, files, dirs, listings, absent, installed }
}

function capturedPromptFs(captured: Pick<CapturedLiquidSources, "files" | "selectedVersions" | "versionListings" | "overrides" | "installedOverrides" | "absentFiles" | "absentDirectories" | "scope" | "versioned" | "uninstalledFiles">): PromptFs {
  const overrides = new Set(captured.overrides)
  const installed = new Set(captured.installedOverrides)
  const absent = new Set(captured.absentFiles)
  const absentDirs = new Set(captured.absentDirectories)
  const uninstalled = new Set(captured.uninstalledFiles)
  const exists = (file: string) => {
    if (captured.files.has(file)) return true
    if (absent.has(file)) return false
    if (path.basename(file) === PROMPT_CURRENT_VERSION_FILE && captured.versionListings.has(path.dirname(file))) return false
    if (captured.scope === "closure" || (captured.versioned && file.split(path.sep).includes(PROMPT_VERSIONS_DIR))) {
      throw Object.assign(new Error(`Source lookup was not captured: ${file}`), { code: "CAPTURE_MISS" })
    }
    return false
  }
  return {
    installed: (file) => uninstalled.has(file) || (overrides.has(file) && !installed.has(file)) ? false : exists(file),
    read(file) {
      const source = captured.files.get(file)
      if (source === undefined) throw enoent(file)
      return source
    },
    exists,
    isOverride: (file) => overrides.has(file),
    dirExists: (dir) => {
      if (captured.selectedVersions.has(dir) || captured.versionListings.has(dir)) return true
      if (captured.scope === "namespace" || absentDirs.has(dir)) return false
      throw Object.assign(new Error(`Directory lookup was not captured: ${dir}`), { code: "CAPTURE_MISS" })
    },
    listVersions: (dir) => {
      const listing = captured.versionListings.get(dir)
      if (!listing) throw Object.assign(new Error(`Version listing was not captured: ${dir}`), { code: "CAPTURE_MISS" })
      return [...listing]
    },
  }
}

const captures = new WeakSet<object>()

export function isCapturedLiquidSources(value: unknown): value is CapturedLiquidSources {
  return typeof value === "object" && value !== null && captures.has(value)
}

/** A read-only view with no reference to a mutable Map: a cast cannot write to it. */
function sealedMap<K, V>(entries: Iterable<readonly [K, V]>): ReadonlyMap<K, V> {
  const map = new Map<K, V>(entries)
  const sealed: ReadonlyMap<K, V> = Object.freeze({
    get size() { return map.size },
    get: (key: K) => map.get(key),
    has: (key: K) => map.has(key),
    forEach(callback: (value: V, key: K, self: ReadonlyMap<K, V>) => void, thisArg?: unknown) {
      map.forEach((value, key) => callback.call(thisArg, value, key, sealed))
    },
    entries: () => map.entries(),
    keys: () => map.keys(),
    values: () => map.values(),
    [Symbol.iterator]: () => map[Symbol.iterator](),
  })
  return sealed
}

function isDirectory(file: string, entry: fs.Dirent): boolean {
  if (entry.isDirectory()) return true
  if (!entry.isSymbolicLink()) return false
  try { return fs.statSync(file).isDirectory() } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

function isValidCurrentVersion(currentVersion: string): boolean {
  return currentVersion.endsWith(LIQUID_EXTNAME) && !currentVersion.includes("/") && !currentVersion.includes("\\") && !currentVersion.includes("..")
}

function isVersionDir(dir: string): boolean {
  return path.basename(path.dirname(dir)) === PROMPT_VERSIONS_DIR
}

function logicalName(roots: readonly string[], selectedFiles: ReadonlySet<string>, file: string): string {
  const index = roots.findIndex((root) => file === root || file.startsWith(root + path.sep))
  // A selected version is named by its directory, so a draft and the file a
  // Save later writes for it have one identity.
  const relative = index < 0 ? file : path.relative(roots[index], selectedFiles.has(file) ? path.dirname(file) : file)
  return `${index}:${relative.split(path.sep).join("/")}`
}

function logicalSourceEntries(
  roots: readonly string[], files: ReadonlyMap<string, string>, selectedVersions: ReadonlyMap<string, string>,
): Array<[string, string]> {
  const selectedFiles = new Set(selectedVersions.values())
  return [...files].filter(([file]) => path.basename(file) !== PROMPT_CURRENT_VERSION_FILE)
    .map(([file, source]): [string, string] => [logicalName(roots, selectedFiles, file), source])
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
}

interface CaptureOptions {
  sourceOverrides?: Readonly<Record<string, string>>
  /** False for plain template roots: no `.versions` selection, no model variants. */
  versioned?: boolean
  /** The templates the operation renders. Without it the whole namespace is captured. */
  requests?: readonly LiquidSourceRequest[]
  basePromptModelId?: string
}

interface RawCapture {
  files: Map<string, string>
  selectedVersions: Map<string, string>
  versionListings: Map<string, readonly string[]>
  overrides: string[]
  absentFiles: string[]
  absentDirectories: string[]
  uninstalledFiles: string[]
}

/**
 * Every selected source under the roots. Flat and namespaced files are read
 * as they are; a `.versions/<name>` directory contributes only the file its
 * `.current` pointer selects. A valid pointer is followed without listing the
 * directory, so inactive history is neither enumerated nor read. Only an
 * absent or unusable pointer falls back to the engine's latest-file rule.
 */
function captureNamespace(roots: readonly string[], overrides: Readonly<Record<string, string>>, versioned: boolean): RawCapture {
  const files = new Map<string, string>()
  const absentFiles = new Set<string>()
  const selectedVersions = new Map<string, string>()
  const versionListings = new Map<string, readonly string[]>()
  const guard = capturePathGuard(roots)
  const active = new Set<string>()
  const read = (file: string) => {
    guard(file)
    if (!fs.statSync(file).isFile()) throw new Error(`Capture source is not a regular file: ${file}`)
    return fs.readFileSync(file, "utf-8")
  }
  const walk = (dir: string) => {
    guard(dir)
    const canonical = fs.realpathSync(dir)
    if (active.has(canonical)) throw new Error(`Capture directory cycle: ${dir}`)
    active.add(canonical)
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name)
      if (versioned && entry.name === PROMPT_VERSIONS_DIR) continue
      guard(file)
      if (isDirectory(file, entry)) walk(file)
      // Any file can be a render-time target: a name with its own extension
      // is looked up as written.
      else if (path.extname(file) && !files.has(file)) files.set(file, read(file))
    }
    active.delete(canonical)
  }
  for (const root of roots) {
    if (!capturePathExists(root)) continue
    walk(root)
    const versions = path.join(root, PROMPT_VERSIONS_DIR)
    if (!versioned || !capturePathExists(versions)) continue
    guard(versions)
    for (const entry of fs.readdirSync(versions, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const versionDir = path.join(versions, entry.name)
      guard(versionDir)
      if (!isDirectory(versionDir, entry)) continue
      const currentPath = path.join(versionDir, PROMPT_CURRENT_VERSION_FILE)
      let selected: string | undefined
      if (capturePathExists(currentPath)) {
        const pointer = read(currentPath)
        files.set(currentPath, pointer)
        const candidate = path.join(versionDir, pointer.trim())
        if (isValidCurrentVersion(pointer.trim())) {
          if (capturePathExists(candidate)) selected = candidate
          else absentFiles.add(candidate)
        }
      }
      if (!selected) {
        const latest = fs.readdirSync(versionDir).filter((file) => file.endsWith(LIQUID_EXTNAME)).sort().at(-1)
        versionListings.set(versionDir, latest ? [latest] : [])
        if (latest) selected = path.join(versionDir, latest)
      }
      if (selected) {
        files.set(selected, read(selected))
        selectedVersions.set(versionDir, selected)
      }
    }
  }
  for (const [file, source] of Object.entries(overrides)) {
    guard(file)
    files.set(file, source)
    const versionDir = path.dirname(file)
    if (path.basename(file) !== PROMPT_DRAFT_FILE || !isVersionDir(versionDir)) continue
    // The draft is the selection now; the version it supersedes is history.
    const superseded = selectedVersions.get(versionDir)
    if (superseded && superseded !== file) files.delete(superseded)
    selectedVersions.set(versionDir, file)
  }
  // Finite names already present outside version history can shadow a shared
  // dynamic target. Probe their exact earlier candidates; never list history.
  const names = new Set<string>()
  for (const file of files.keys()) {
    if (file.split(path.sep).includes(PROMPT_VERSIONS_DIR)) continue
    for (const root of roots) {
      if (!containsPath(root, file)) continue
      const parts = path.relative(root, file).split(path.sep)
      for (let index = 0; index < parts.length; index++) names.add(parts.slice(index).join(path.sep))
    }
  }
  const pending = [...selectedVersions.values()]
  const probedDirectories = new Set<string>()
  const probe = (candidate: string) => {
    if (!roots.some((root) => containsPath(root, candidate)) || files.has(candidate) || absentFiles.has(candidate)) return
    guard(candidate)
    if (!capturePathExists(candidate)) { absentFiles.add(candidate); return }
    files.set(candidate, read(candidate))
    pending.push(candidate)
  }
  for (let file = pending.pop(); file; file = pending.pop()) {
    const dir = path.dirname(file)
    if (!probedDirectories.has(dir)) {
      probedDirectories.add(dir)
      for (const name of names) probe(resolveLiquidPath(dir, name))
    }
    for (const reference of liquidReferences(files.get(file) ?? "")) {
      if (reference.name !== undefined) probe(resolveLiquidPath(dir, reference.name))
    }
  }
  return { files, selectedVersions, versionListings, overrides: Object.keys(overrides), absentFiles: [...absentFiles], absentDirectories: [], uninstalledFiles: [] }
}

interface RequestDependencies { request: LiquidSourceRequest; modelId: string | null; dependencies: PromptDependencies }

function requestDependencies(
  roots: string[], pfs: PromptFs, requests: readonly LiquidSourceRequest[], versioned: boolean, basePromptModelId: string,
): RequestDependencies[] {
  const seen = new Set<string>()
  const result: RequestDependencies[] = []
  for (const request of requests) {
    const modelId = versioned ? resolvePromptModelId(request.modelId, basePromptModelId) : null
    const key = JSON.stringify([request.name, modelId])
    if (seen.has(key)) continue
    seen.add(key)
    const dependencies = versioned
      ? promptDependencies(roots, pfs, request.name, { modelId: request.modelId }, basePromptModelId)
      : templateDependencies(roots, pfs, request.name)
    result.push({ request, modelId, dependencies })
  }
  return result
}

/**
 * Read Liquid sources once.
 *
 * With `requests`, only what those templates resolve to is read: the selected
 * file of each, and the literal include/render/layout targets reachable from
 * it. Nothing else under the roots is listed, read or bound, so an edit to an
 * unrelated prompt does not change the digest. A valid `.current` pointer is
 * followed without listing its directory.
 *
 * A target that is only known at render time cannot be enumerated ahead of
 * the render. Then the selected namespace is captured instead and `complete` is false.
 * History is never enumerated. Finite namespace names are probed directly
 * against earlier version roots. Remaining unobserved candidates in a
 * version directory fail closed rather than falling through to another root.
 * Supporting these dynamic lookups requires separately captured context evidence.
 */
export function captureLiquidSources(rootsInput: string | readonly string[], options: CaptureOptions = {}): CapturedLiquidSources {
  const roots = (typeof rootsInput === "string" ? [rootsInput] : [...rootsInput]).map((root) => path.resolve(root))
  const overrides = Object.fromEntries(Object.entries(options.sourceOverrides ?? {}).filter(([file]) => path.basename(file) !== PROMPT_CURRENT_VERSION_FILE).map(([file, source]) => [path.resolve(file), source]))
  const installedOverrides = Object.freeze(Object.keys(overrides).filter((file) => capturePathExists(file)))
  const versioned = options.versioned !== false
  const basePromptModelId = options.basePromptModelId ?? DEFAULT_BASE_PROMPT_MODEL_ID

  let raw: RawCapture | undefined
  let resolved: RequestDependencies[] = []
  if (options.requests) {
    const recording = recordingPromptFs(overrides, roots, installedOverrides)
    resolved = requestDependencies(roots, recording.pfs, options.requests, versioned, basePromptModelId)
    if (!resolved.some(({ dependencies }) => dependencies.dynamic)) {
      const selectedVersions = new Map<string, string>()
      for (const [dir, present] of recording.dirs) {
        if (!present) continue
        const latest = recording.listings.get(dir)?.at(-1)
        const selected = currentVersionedPromptPath(dir, recording.pfs) ?? (latest ? path.join(dir, latest) : undefined)
        if (selected && recording.files.has(selected)) selectedVersions.set(dir, selected)
      }
      const used = Object.keys(overrides).filter((file) => recording.files.has(file))
      for (const file of used) {
        if (path.basename(file) === PROMPT_DRAFT_FILE && isVersionDir(path.dirname(file))) selectedVersions.set(path.dirname(file), file)
      }
      raw = { files: recording.files, selectedVersions, versionListings: recording.listings, overrides: used, absentFiles: [...recording.absent], absentDirectories: [...recording.dirs].filter(([, present]) => !present).map(([dir]) => dir), uninstalledFiles: [...recording.installed].filter(([, present]) => !present).map(([file]) => file) }
    }
  }
  const scope = raw ? "closure" as const : "namespace" as const
  raw ??= captureNamespace(roots, overrides, versioned)

  const files = sealedMap(raw.files)
  const selectedVersions = sealedMap(raw.selectedVersions)
  const versionListings = sealedMap([...raw.versionListings].map(([dir, listing]): [string, readonly string[]] => [dir, Object.freeze([...listing])]))
  const base = { scope, versioned, basePromptModelId, uninstalledFiles: Object.freeze(raw.uninstalledFiles), absentFiles: Object.freeze(raw.absentFiles), absentDirectories: Object.freeze(raw.absentDirectories), installedOverrides, kind: "captured-liquid-sources" as const, roots: Object.freeze(roots), files, selectedVersions, versionListings, overrides: Object.freeze([...raw.overrides]) }
  // A namespace capture re-read the roots: describe the requests as it sees them.
  if (scope === "namespace" && options.requests) {
    resolved = requestDependencies(roots, capturedPromptFs(base), options.requests, versioned, basePromptModelId)
  }
  const selectedFiles = new Set(raw.selectedVersions.values())
  const requests = Object.freeze(resolved.map(({ request, modelId, dependencies }): CapturedLiquidRequest => Object.freeze({
    name: request.name, modelId,
    resolved: dependencies.resolution ? logicalName(roots, selectedFiles, dependencies.resolution.filePath) : null,
    dynamic: dependencies.dynamic,
    missing: Object.freeze([...dependencies.missing]),
  })))
  const digest = createHash("sha256").update(JSON.stringify({
    scope, versioned, basePromptModelId,
    overrides: raw.overrides.filter((file) => !selectedFiles.has(file)).map((file) => [logicalName(roots, selectedFiles, file), installedOverrides.includes(file)]).sort(),
    sources: logicalSourceEntries(roots, raw.files, raw.selectedVersions),
    requests: requests.map((request) => [request.name, request.modelId, request.resolved, request.missing]),
  })).digest("hex")
  const captured = Object.freeze({ ...base, scope, complete: scope === "closure", requests, digest })
  captures.add(captured)
  return captured
}

/** Prompt roots, with `.versions` selection and model variants. */
export function capturePromptSources(
  promptsDir: string | readonly string[],
  options: Omit<CaptureOptions, "versioned"> = {},
): CapturedPromptSources {
  return captureLiquidSources(promptsDir, options)
}

/** Captured sources as `[logical name, source]`, independent of version file names. */
export function capturedSourceEntries(captured: CapturedLiquidSources): Array<[string, string]> {
  if (!isCapturedLiquidSources(captured)) throw new TypeError("Expected factory-issued capture")
  return logicalSourceEntries(captured.roots, captured.files, captured.selectedVersions)
}

function liquidFs(pfs: PromptFs) {
  return {
    exists: async (file: string) => pfs.exists(file), existsSync: (file: string) => pfs.exists(file),
    readFile: async (file: string) => pfs.read(file), readFileSync: (file: string) => pfs.read(file),
    resolve: (dir: string, file: string, _ext: string) => resolveLiquidPath(dir, file),
    dirname: path.dirname, sep: path.sep,
    contains: async (root: string, file: string) => (pfs.contains ?? containsPath)(root, file),
    containsSync: containsPath,
  }
}

/** liquidjs `fs` option that serves a capture and nothing else. */
export function capturedLiquidFs(captured: CapturedLiquidSources) {
  if (!isCapturedLiquidSources(captured)) throw new TypeError("Expected factory-issued capture")
  return liquidFs(capturedPromptFs(captured))
}

function promptDependencies(
  roots: string[], pfs: PromptFs, templateName: string, renderOptions: PromptRenderOptions | undefined, basePromptModelId: string,
): PromptDependencies {
  let resolved: PromptResolution
  try { resolved = resolvePromptTemplate(roots, templateName, renderOptions, basePromptModelId, pfs) }
  catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("Prompt template not found:")) throw error
    return { resolution: null, sources: [], files: [], dynamic: false, missing: [templateName] }
  }
  return { resolution: resolved, ...liquidClosure(pfs, resolved.filePath, renderRootsForResolution(roots, resolved), false) }
}

/** A plain template root: the name is looked up the way `renderFile` does. */
function templateDependencies(roots: string[], pfs: PromptFs, templateName: string): PromptDependencies {
  const filePath = lookupLiquidFile(pfs, templateName, roots)
  if (!filePath) return { resolution: null, sources: [], files: [], dynamic: false, missing: [templateName] }
  return { resolution: { requestedName: templateName, resolvedName: templateName, modelId: null, filePath }, ...liquidClosure(pfs, filePath, roots) }
}

/** Static dependency closure of one prompt. It never throws for a missing or
 * dynamic include, so a caller can widen its own basis instead. */
export function resolvePromptDependencies(
  promptsDir: string | string[] | CapturedLiquidSources,
  templateName: string,
  options: PromptRenderOptions & CreatePromptEngineOptions = {},
): PromptDependencies {
  const captured = isCapturedLiquidSources(promptsDir) ? promptsDir : undefined
  if (!captured && typeof promptsDir !== "string" && !Array.isArray(promptsDir)) throw new TypeError("Expected prompt roots or a factory-issued capture")
  const roots = captured ? [...captured.roots] : Array.isArray(promptsDir) ? promptsDir : [promptsDir as string]
  const pfs = captured ? capturedPromptFs(captured) : diskPromptFs(options.sourceOverrides ?? {})
  if (captured && (!captured.versioned || options.sourceOverrides || (options.basePromptModelId && options.basePromptModelId !== captured.basePromptModelId))) {
    throw new TypeError("Captured prompt resolver options conflict with capture parameters")
  }
  return promptDependencies(roots, pfs, templateName, options, captured?.basePromptModelId ?? options.basePromptModelId ?? DEFAULT_BASE_PROMPT_MODEL_ID)
}

/**
 * Create a prompt engine that renders Liquid templates from a directory, or
 * from a capture taken earlier (which it then reads instead of the disk).
 * Supports custom {% chat %} and {% image %} tags.
 */
export function createPromptEngine(
  promptsDir: string | string[] | CapturedLiquidSources,
  options?: CreatePromptEngineOptions,
): PromptEngine {
  const captured = isCapturedLiquidSources(promptsDir) ? promptsDir : undefined
  if (!captured && typeof promptsDir !== "string" && !Array.isArray(promptsDir)) throw new TypeError("Expected prompt roots or a factory-issued capture")
  const roots = captured ? [...captured.roots] : Array.isArray(promptsDir) ? promptsDir : [promptsDir as string]
  const pfs = captured ? capturedPromptFs(captured) : diskPromptFs(options?.sourceOverrides ?? {})
  // The disk engine keeps liquidjs's own reader unless prospective sources exist.
  const renderFs = captured || Object.keys(options?.sourceOverrides ?? {}).length > 0 ? pfs : undefined
  if (captured && (!captured.versioned || options?.sourceOverrides || (options?.basePromptModelId && options.basePromptModelId !== captured.basePromptModelId))) {
    throw new TypeError("Captured prompt engine options conflict with capture parameters")
  }
  const basePromptModelId = captured?.basePromptModelId ?? options?.basePromptModelId ?? DEFAULT_BASE_PROMPT_MODEL_ID

  return {
    fingerprint(templateName: string, renderOptions?: PromptRenderOptions): string {
      const resolved = resolvePromptTemplate(roots, templateName, renderOptions, basePromptModelId, pfs)
      const searchRoots = renderRootsForResolution(roots, resolved)
      const sources = new Map<string, string>()
      const visit = (filePath: string) => {
        if (sources.has(filePath)) return
        const source = pfs.read(filePath)
        sources.set(filePath, source)
        if (/{%-?\s*(?:include|render)\s+[^"'\s]/.test(source)) throw new Error("Dynamic prompt includes need an explicit input basis before catalog generation")
        for (const match of source.matchAll(/{%-?\s*(?:include|render)\s+["']([^"']+)["']/g)) {
          const name = match[1].replace(/\.liquid$/, "")
          const partial = searchRoots.map((root) => path.join(root, `${name}.liquid`)).find((candidate) => pfs.exists(candidate))
          if (!partial) throw new Error(`Prompt partial not found: ${name}`)
          visit(partial)
        }
      }
      visit(resolved.filePath)
      // Paths/versions are incidental; resolved content and include order matter.
      return createHash("sha256").update(JSON.stringify([...sources.values()])).digest("hex")
    },
    resolvePrompt(templateName: string, renderOptions?: PromptRenderOptions): PromptResolution {
      return resolvePromptTemplate(roots, templateName, renderOptions, basePromptModelId, pfs)
    },

    async renderText(templateName, context, renderOptions) {
      const resolved = resolvePromptTemplate(roots, templateName, renderOptions, basePromptModelId, pfs)
      return createLiquidEngine(renderRootsForResolution(roots, resolved), renderFs).parseAndRender(pfs.read(resolved.filePath), context)
    },
    async renderPrompt(
      templateName: string,
      context: Record<string, unknown>,
      renderOptions?: PromptRenderOptions,
    ): Promise<Message[]> {
      const resolved = resolvePromptTemplate(roots, templateName, renderOptions, basePromptModelId, pfs)
      const template = pfs.read(resolved.filePath)
      const engine = createLiquidEngine(renderRootsForResolution(roots, resolved), renderFs)
      const raw = await engine.parseAndRender(template, context)
      return parseMessages(raw)
    },
  }
}

function createLiquidEngine(roots: string[], pfs?: PromptFs): Liquid {
  const engine = new Liquid({
    root: roots,
    extname: ".liquid",
    strictVariables: false,
    ...(pfs ? { fs: liquidFs(pfs) } : {}),
  })

  engine.registerTag("chat", createChatTag(engine))
  engine.registerTag("image", ImageTag)
  return engine
}

function renderRootsForResolution(roots: string[], resolved: PromptResolution): string[] {
  const renderRoots: string[] = []
  const seen = new Set<string>()
  const addRoot = (root: string) => {
    const key = path.resolve(root).toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    renderRoots.push(root)
  }

  addRoot(path.dirname(resolved.filePath))

  if (resolved.modelId && resolved.resolvedName !== resolved.requestedName) {
    const modelFolder = promptModelFolderName(resolved.modelId)
    for (const root of roots) {
      addRoot(path.join(root, modelFolder))
    }
  }

  for (const root of roots) {
    addRoot(root)
  }

  return renderRoots
}

export function resolvePromptModelId(
  modelId: string | undefined,
  basePromptModelId: string = DEFAULT_BASE_PROMPT_MODEL_ID,
): string | null {
  if (!modelId) return null
  const normalized = modelId.trim().toLowerCase()
  if (!normalized) return null
  const canonical = normalized.includes(":") ? normalized : `openai:${normalized}`
  if (canonical === basePromptModelId.trim().toLowerCase()) return null
  return canonical
}

export function promptNameForModel(
  templateName: string,
  modelId: string | null | undefined,
  basePromptModelId: string = DEFAULT_BASE_PROMPT_MODEL_ID,
): string {
  const resolvedModelId = resolvePromptModelId(modelId ?? undefined, basePromptModelId)
  if (!resolvedModelId) return templateName
  return `${templateName}__${promptModelFolderName(resolvedModelId)}`
}

export function promptModelFolderName(modelId: string): string {
  return sanitizePromptModelId(modelId)
}

function resolvePromptTemplate(
  roots: string[],
  templateName: string,
  options?: PromptRenderOptions,
  basePromptModelId: string = DEFAULT_BASE_PROMPT_MODEL_ID,
  pfs: PromptFs = diskPromptFs({}),
): PromptResolution {
  const modelId = resolvePromptModelId(options?.modelId, basePromptModelId)

  if (modelId) {
    const variantName = promptNameForModel(templateName, modelId, basePromptModelId)
    const variant = findModelPromptTemplate(roots, templateName, modelId, variantName, pfs)
    if (variant) {
      return { requestedName: templateName, resolvedName: variantName, modelId, filePath: variant }
    }
  }

  const base = findPromptTemplate(roots, templateName, pfs)
  if (base) {
    return { requestedName: templateName, resolvedName: templateName, modelId, filePath: base }
  }

  throw new Error(`Prompt template not found: ${templateName}`)
}

function sanitizePromptModelId(modelId: string): string {
  return modelId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
}

function findPromptTemplate(roots: string[], name: string, pfs: PromptFs): string | null {
  for (const root of roots) {
    const versionedPath = latestVersionedPromptPath(root, name, pfs)
    if (versionedPath) {
      return versionedPath
    }

    const flatPath = path.join(root, `${name}.liquid`)
    if ((pfs.installed ?? pfs.exists)(flatPath)) {
      return flatPath
    }
  }

  return null
}

function findModelPromptTemplate(
  roots: string[],
  templateName: string,
  modelId: string,
  variantName: string,
  pfs: PromptFs,
): string | null {
  const modelFolder = promptModelFolderName(modelId)
  for (const root of roots) {
    const versionedPath = latestVersionedPromptPath(root, variantName, pfs)
    if (versionedPath) {
      return versionedPath
    }

    const folderPath = path.join(root, modelFolder, `${templateName}.liquid`)
    if ((pfs.installed ?? pfs.exists)(folderPath)) {
      return folderPath
    }

    const legacyFlatPath = path.join(root, `${variantName}.liquid`)
    if ((pfs.installed ?? pfs.exists)(legacyFlatPath)) {
      return legacyFlatPath
    }
  }

  return null
}

function latestVersionedPromptPath(root: string, promptName: string, pfs: PromptFs): string | null {
  const prospective = path.join(root, PROMPT_VERSIONS_DIR, promptName, PROMPT_DRAFT_FILE)
  if (pfs.isOverride(prospective)) return prospective
  const versionDir = path.join(root, PROMPT_VERSIONS_DIR, promptName)
  if (!pfs.dirExists(versionDir)) return null

  const currentPath = currentVersionedPromptPath(versionDir, pfs)
  if (currentPath) return currentPath

  const latest = pfs.listVersions(versionDir).filter((file) => file.endsWith(".liquid")).sort().at(-1)
  return latest ? path.join(versionDir, latest) : null
}

function currentVersionedPromptPath(versionDir: string, pfs: PromptFs): string | null {
  const currentPath = path.join(versionDir, PROMPT_CURRENT_VERSION_FILE)
  if (!(pfs.installed ?? pfs.exists)(currentPath)) return null

  const currentVersion = (pfs.readPointer ?? pfs.read)(currentPath).trim()
  if (!isValidCurrentVersion(currentVersion)) return null

  const promptPath = path.join(versionDir, currentVersion)
  return (pfs.installed ?? pfs.exists)(promptPath) ? promptPath : null
}

/**
 * {% chat role: "system"|"user"|"assistant" %} ... {% endchat %}
 * Emits delimiters that are parsed into PromptMessage[].
 */
function createChatTag(liquid: Liquid) {
  return class ChatTag extends Tag {
    private role: string
    private templates: Template[]

    constructor(token: TagToken, remainTokens: TopLevelToken[], _liquid: Liquid) {
      super(token, remainTokens, _liquid)
      const match = token.args.match(/role:\s*"(\w+)"/)
      if (!match) {
        throw new Error(`{% chat %} requires role: "system"|"user"|"assistant"`)
      }
      this.role = match[1]
      this.templates = []
      const stream = liquid.parser
        .parseStream(remainTokens)
        .on("tag:endchat", () => stream.stop())
        .on("template", (tpl: Template) => this.templates.push(tpl))
        .on("end", () => {
          throw new Error("{% chat %} missing {% endchat %}")
        })
      stream.start()
    }

    *render(ctx: Context, emitter: Emitter): Generator<unknown, void, unknown> {
      emitter.write(`\x01CHAT:${this.role}\x01`)
      yield liquid.renderer.renderTemplates(this.templates, ctx, emitter)
      emitter.write(`\x01ENDCHAT\x01`)
    }
  }
}

/**
 * {% image expr %}
 * Evaluates the expression and emits a marker that parseMessages
 * converts into an image content part.
 */
class ImageTag extends Tag {
  private value: string

  constructor(token: TagToken, remainTokens: TopLevelToken[], liquid: Liquid) {
    super(token, remainTokens, liquid)
    this.value = token.args.trim()
  }

  *render(ctx: Context, emitter: Emitter): Generator<unknown, void, unknown> {
    const val = yield this.liquid.evalValue(this.value, ctx)
    // Only emit an image marker for a real, non-empty string. A missing or
    // empty Liquid expression would otherwise inject the literal string
    // "undefined" (or "") as the image payload — which the LLM SDK rejects
    // with the cryptic "Content string is not a base64-encoded media." Skipping
    // lets templates reference optional images (e.g. `{% image page_image_base64 %}`)
    // without wrapping every use in an `{% if %}`. `.trim()` also drops
    // whitespace-only values, which are equally invalid base64.
    if (typeof val !== "string" || val.trim() === "") return
    emitter.write(`${IMAGE_MARKER_START}${val}${IMAGE_MARKER_END}`)
  }
}

function parseMessages(raw: string): Message[] {
  const messages: Message[] = []
  const chatRegex = /\x01CHAT:(\w+)\x01([\s\S]*?)\x01ENDCHAT\x01/g
  let match

  while ((match = chatRegex.exec(raw)) !== null) {
    const role = match[1] as Message["role"]
    const body = match[2]

    if (role === "system") {
      messages.push({ role, content: body.trim() })
    } else {
      messages.push({ role, content: parseContentParts(body) })
    }
  }

  return messages
}

function parseContentParts(body: string): ContentPart[] {
  const parts: ContentPart[] = []
  const imageRegex = new RegExp(
    `${escapeRegex(IMAGE_MARKER_START)}(.*?)${escapeRegex(IMAGE_MARKER_END)}`,
    "g"
  )

  let lastIndex = 0
  let match

  while ((match = imageRegex.exec(body)) !== null) {
    const textBefore = body.slice(lastIndex, match.index)
    if (textBefore.trim()) {
      parts.push({ type: "text", text: textBefore.trim() })
    }
    parts.push({ type: "image", image: match[1] })
    lastIndex = match.index + match[0].length
  }

  const remaining = body.slice(lastIndex).trim()
  if (remaining) {
    parts.push({ type: "text", text: remaining })
  }

  return parts
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/**
 * Render a Liquid template string with the given context variables.
 * Useful for simple templates that don't use {% chat %} tags.
 */
export async function renderLiquidTemplate(
  template: string,
  context: Record<string, unknown>,
): Promise<string> {
  const liquid = new Liquid({ strictVariables: false })
  return liquid.parseAndRender(template, context)
}
