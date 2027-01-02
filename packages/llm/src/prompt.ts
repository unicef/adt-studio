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
import { createBookPromptReader } from "./book-prompt-reader.js"
import { ambiguousGlobalPrompt, createGlobalPromptReader, type GlobalPromptReadPolicy } from "./global-prompt-reader.js"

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

/** `renderText` only. Resolution, capture and fingerprints never read it. */
export interface PromptTextRenderOptions extends PromptRenderOptions {
  /** Trim the selected template's own source before parsing; included files are rendered as stored. Default false. */
  trimSource?: boolean
}

export interface PromptResolution {
  requestedName: string
  resolvedName: string
  modelId: string | null
  filePath: string
}

export interface PromptEngine {
  fingerprint(templateName: string, options?: PromptRenderOptions): string
  renderText(templateName: string, context: Record<string, unknown>, options?: PromptTextRenderOptions): Promise<string>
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

/**
 * A request of `captureLiquidSources`/`capturePromptSources`. `familyRoots`
 * narrows, for this template name only, the roots the template itself may come
 * from (a subset of the capture roots, in order); it replaces the capture-wide
 * `familyRoots` for that name. Includes, renders and layouts still search every
 * root. Every request of one name must agree.
 */
export interface CaptureSourceRequest extends LiquidSourceRequest {
  familyRoots?: readonly string[]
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
  /** Roots a requested template itself may come from; see `CaptureOptions.familyRoots`. */
  readonly familyRoots: readonly string[]
  /** Per-name narrowing from `CaptureSourceRequest.familyRoots`; absent when no request narrowed. */
  readonly requestFamilyRoots?: Readonly<Record<string, readonly string[]>>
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
  /** Roots the named template itself may come from, when a capture request narrowed them. */
  familyRootsFor?(templateName: string): readonly string[] | undefined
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
interface CapturedRootBinding { readonly canonical: string; readonly identity: string; readonly root: string }
function capturePathGuard(roots: readonly string[]) {
  const rootBindings = new Map<string, CapturedRootBinding>()
  const canonicalRoots: string[] = []
  for (const root of roots) {
    let stat: fs.BigIntStats
    try { stat = fs.statSync(root, { bigint: true }) }
    catch (error) { if (isMissing(error)) continue; throw error }
    const canonical = fs.realpathSync(root)
    canonicalRoots.push(canonical)
    if (stat.isDirectory()) rootBindings.set(root, Object.freeze({ canonical, identity: versionAncestorIdentity(stat, canonical), root: JSON.stringify([canonical, String(stat.dev), String(stat.ino)]) }))
  }
  const guard = (file: string): string | undefined => {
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
    return canonical
  }
  return Object.assign(guard, { rootBindings })
}

/** Replacement detection only; not a timestamp/membership/platform proof. */
function versionAncestorIdentity(stat: fs.BigIntStats, canonical: string): string {
  // Keep ordinary capture usable on filesystems without creation identity.
  // Such an observation cannot grant late-read replacement authority.
  if (typeof stat.birthtimeNs !== "bigint" || stat.birthtimeNs <= 0n) return "unavailable-creation-identity"
  return JSON.stringify([canonical, ...[stat.dev, stat.ino, stat.mode & 0o170000n, stat.birthtimeNs].map(String)])
}

function recordingPromptFs(overrides: Readonly<Record<string, string>>, roots: readonly string[], installedOverrides: readonly string[], strictDirectories = false) {
  const guard = capturePathGuard(roots)
  const files = new Map<string, string>()
  const absent = new Set<string>()
  const installed = new Map(Object.keys(overrides).map((file) => [file, installedOverrides.includes(file)]))
  const dirs = new Map<string, boolean>()
  const versionAncestorIdentities = new Map<string, string>()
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
        const canonical = guard(dir)
        try {
          // Reuse the stat formerly discarded by capturePathExists in legacy
          // closure mode; retain its original exists-vs-directory semantics.
          const stat = fs.statSync(dir, { bigint: true })
          if (strictDirectories && !stat.isDirectory()) throw new Error(`Capture source is not a directory: ${dir}`)
          if (stat.isDirectory() && canonical && dir.split(path.sep).includes(PROMPT_VERSIONS_DIR)) versionAncestorIdentities.set(dir, versionAncestorIdentity(stat, canonical))
          dirs.set(dir, true)
        } catch (error) {
          if (!isMissing(error)) throw error
          dirs.set(dir, false)
        }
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
  return { pfs, files, dirs, listings, absent, installed, versionAncestorIdentities, rootBindings: guard.rootBindings }
}

function capturedPromptFs(captured: Pick<CapturedLiquidSources, "files" | "selectedVersions" | "versionListings" | "overrides" | "installedOverrides" | "absentFiles" | "absentDirectories" | "scope" | "versioned" | "uninstalledFiles" | "requestFamilyRoots">): PromptFs {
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
    ...familyRootsLookup(captured.requestFamilyRoots),
  }
}

/** A `familyRootsFor` member for a narrowed capture, and nothing for any other. */
function familyRootsLookup(byName: Readonly<Record<string, readonly string[]>> | undefined): Pick<PromptFs, "familyRootsFor"> {
  return byName ? { familyRootsFor: (name) => (Object.hasOwn(byName, name) ? byName[name] : undefined) } : {}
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
  requests?: readonly CaptureSourceRequest[]
  basePromptModelId?: string
  /**
   * Roots that may supply a requested template itself (a subset of the roots,
   * in order). Defaults to every root. Includes, renders and layouts still
   * search every root, so a family suppressed in a root keeps that root's
   * partials.
   */
  familyRoots?: readonly string[]
}

interface RawCapture {
  files: Map<string, string>
  selectedVersions: Map<string, string>
  versionListings: Map<string, readonly string[]>
  overrides: string[]
  absentFiles: string[]
  absentDirectories: string[]
  uninstalledFiles: string[]
  versionAncestorIdentities?: ReadonlyMap<string, string>
  rootBindings?: ReadonlyMap<string, CapturedRootBinding>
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
  const versionAncestorIdentities = new Map<string, string>()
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
      // is looked up as written. An entry whose path is missing (a dangling
      // link: ENOENT/ENOTDIR only) is the same absence the disk resolver
      // sees; record it rather than fail the whole capture. Other errors throw.
      else if (path.extname(file) && !files.has(file)) {
        if (capturePathExists(file)) files.set(file, read(file))
        else absentFiles.add(file)
      }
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
      const canonical = guard(versionDir)
      if (!isDirectory(versionDir, entry)) continue
      // Namespace mode has already visited this present version ancestor.
      // One bounded extra stat per visited directory; never enumerate history.
      const stat = fs.statSync(versionDir, { bigint: true })
      if (!stat.isDirectory()) throw new Error(`Capture source is not a directory: ${versionDir}`)
      if (canonical) versionAncestorIdentities.set(versionDir, versionAncestorIdentity(stat, canonical))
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
  return { files, selectedVersions, versionListings, overrides: Object.keys(overrides), absentFiles: [...absentFiles], absentDirectories: [], uninstalledFiles: [], versionAncestorIdentities, rootBindings: guard.rootBindings }
}

interface RequestDependencies { request: LiquidSourceRequest; modelId: string | null; dependencies: PromptDependencies }

function requestDependencies(
  roots: string[], pfs: PromptFs, requests: readonly LiquidSourceRequest[], versioned: boolean, basePromptModelId: string,
  familyRoots: string[] = roots,
): RequestDependencies[] {
  const seen = new Set<string>()
  const result: RequestDependencies[] = []
  for (const request of requests) {
    const modelId = versioned ? resolvePromptModelId(request.modelId, basePromptModelId) : null
    const key = JSON.stringify([request.name, modelId])
    if (seen.has(key)) continue
    seen.add(key)
    const dependencies = versioned
      ? promptDependencies(roots, pfs, request.name, { modelId: request.modelId }, basePromptModelId, familyRoots)
      : templateDependencies(roots, pfs, request.name)
    result.push({ request, modelId, dependencies })
  }
  return result
}

/** What a recording reader observed, as the raw parts of a closure capture. */
function recordedClosure(recording: ReturnType<typeof recordingPromptFs>, overrides: Readonly<Record<string, string>>): RawCapture {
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
  return { files: recording.files, selectedVersions, versionListings: recording.listings, overrides: used, absentFiles: [...recording.absent], absentDirectories: [...recording.dirs].filter(([, present]) => !present).map(([dir]) => dir), uninstalledFiles: [...recording.installed].filter(([, present]) => !present).map(([file]) => file), versionAncestorIdentities: recording.versionAncestorIdentities, rootBindings: recording.rootBindings }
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
  const familyRoots = (options.familyRoots ?? roots).map((root) => path.resolve(root))
  if (familyRoots.some((root) => !roots.includes(root))) throw new TypeError("Family roots must be capture roots")
  const requestFamilyRoots = narrowedRequestFamilyRoots(roots, options.requests, versioned)

  let raw: RawCapture | undefined
  let resolved: RequestDependencies[] = []
  if (options.requests) {
    const recording = recordingPromptFs(overrides, roots, installedOverrides)
    Object.assign(recording.pfs, familyRootsLookup(requestFamilyRoots))
    resolved = requestDependencies(roots, recording.pfs, options.requests, versioned, basePromptModelId, familyRoots)
    if (!resolved.some(({ dependencies }) => dependencies.dynamic)) {
      raw = recordedClosure(recording, overrides)
    }
  }
  const scope = raw ? "closure" as const : "namespace" as const
  raw ??= captureNamespace(roots, overrides, versioned)

  const files = sealedMap(raw.files)
  const selectedVersions = sealedMap(raw.selectedVersions)
  const versionListings = sealedMap([...raw.versionListings].map(([dir, listing]): [string, readonly string[]] => [dir, Object.freeze([...listing])]))
  const base = { scope, versioned, basePromptModelId, uninstalledFiles: Object.freeze(raw.uninstalledFiles), absentFiles: Object.freeze(raw.absentFiles), absentDirectories: Object.freeze(raw.absentDirectories), installedOverrides, kind: "captured-liquid-sources" as const, roots: Object.freeze(roots), familyRoots: Object.freeze(familyRoots), ...(requestFamilyRoots ? { requestFamilyRoots } : {}), files, selectedVersions, versionListings, overrides: Object.freeze([...raw.overrides]) }
  // A namespace capture re-read the roots: describe the requests as it sees them.
  if (scope === "namespace" && options.requests) {
    resolved = requestDependencies(roots, capturedPromptFs(base), options.requests, versioned, basePromptModelId, familyRoots)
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
    // Absent unless narrowed, so existing digests are unchanged.
    ...(familyRoots.length !== roots.length ? { familyRoots: familyRoots.map((root) => roots.indexOf(root)) } : {}),
    ...(requestFamilyRoots ? { requestFamilyRoots: Object.entries(requestFamilyRoots).map(([name, narrowed]) => [name, narrowed.map((root) => roots.indexOf(root))]).sort() } : {}),
    overrides: raw.overrides.filter((file) => !selectedFiles.has(file)).map((file) => [logicalName(roots, selectedFiles, file), installedOverrides.includes(file)]).sort(),
    sources: logicalSourceEntries(roots, raw.files, raw.selectedVersions),
    requests: requests.map((request) => [request.name, request.modelId, request.resolved, request.missing]),
  })).digest("hex")
  const captured = Object.freeze({ ...base, scope, complete: scope === "closure", requests, digest })
  captures.add(captured)
  if (versioned && raw.versionAncestorIdentities) captureVersionAncestorIdentities.set(captured, new Map(raw.versionAncestorIdentities))
  if (versioned && raw.rootBindings) captureRootBindings.set(captured, new Map(raw.rootBindings))
  return captured
}

/**
 * Per-name family roots from the requests, or undefined when none narrows (so
 * an unnarrowed capture is exactly what it was). Each is a subset of the roots;
 * requests of one name must agree, including on not narrowing.
 */
function narrowedRequestFamilyRoots(
  roots: readonly string[], requests: readonly CaptureSourceRequest[] | undefined, versioned: boolean,
): Readonly<Record<string, readonly string[]>> | undefined {
  if (!requests?.some((request) => request.familyRoots !== undefined)) return undefined
  if (!versioned) throw new TypeError("Request family roots apply to prompt roots only")
  const byName = new Map<string, string[] | null>()
  for (const request of requests) {
    const narrowed = request.familyRoots === undefined ? null : request.familyRoots.map((root) => path.resolve(root))
    if (narrowed && (narrowed.length === 0 || narrowed.some((root) => !roots.includes(root)))) {
      throw new TypeError("Request family roots must be capture roots")
    }
    const seen = byName.get(request.name)
    if (seen !== undefined && JSON.stringify(seen) !== JSON.stringify(narrowed)) {
      throw new TypeError(`Requests of ${request.name} disagree on their family roots`)
    }
    byName.set(request.name, narrowed)
  }
  const entries = [...byName].flatMap(([name, narrowed]) => (narrowed ? [[name, Object.freeze(narrowed)] as const] : []))
  return Object.freeze(Object.fromEntries(entries))
}

/** Prompt roots, with `.versions` selection and model variants. */
export function capturePromptSources(
  promptsDir: string | readonly string[],
  options: Omit<CaptureOptions, "versioned"> = {},
): CapturedPromptSources {
  return captureLiquidSources(promptsDir, options)
}

/**
 * Opaque identity of each capture root as observed at capture time (canonical
 * location, device and inode, hashed), in root order; null for a root that
 * did not exist. Never a host path.
 */
export function capturedRootIdentities(captured: CapturedLiquidSources): ReadonlyArray<string | null> {
  if (!isCapturedLiquidSources(captured)) throw new TypeError("Expected factory-issued capture")
  return rootIdentities(captured.roots, captureRootBindings.get(captured))
}

function rootIdentities(roots: readonly string[], bindings: ReadonlyMap<string, CapturedRootBinding> | undefined): ReadonlyArray<string | null> {
  return Object.freeze(roots.map((root) => {
    const binding = bindings?.get(root)
    return binding ? createHash("sha256").update(binding.root).digest("hex") : null
  }))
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
    // A synchronous render applies the same containment as the asynchronous one.
    containsSync: (root: string, file: string) => (pfs.contains ?? containsPath)(root, file),
  }
}

/** liquidjs `fs` option that serves a capture and nothing else. */
export function capturedLiquidFs(captured: CapturedLiquidSources) {
  if (!isCapturedLiquidSources(captured)) throw new TypeError("Expected factory-issued capture")
  return liquidFs(capturedPromptFs(captured))
}

function promptDependencies(
  roots: string[], pfs: PromptFs, templateName: string, renderOptions: PromptRenderOptions | undefined, basePromptModelId: string,
  familyRoots: string[] = roots,
): PromptDependencies {
  let resolved: PromptResolution
  try { resolved = resolvePromptTemplate(familyRoots, templateName, renderOptions, basePromptModelId, pfs) }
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
  promptsDir: string | string[] | CapturedLiquidSources | CapturedPromptContexts,
  templateName: string,
  options: PromptRenderOptions & CreatePromptEngineOptions = {},
): PromptDependencies {
  const captured = isCapturedLiquidSources(promptsDir) ? promptsDir : contextCaptureView(promptsDir)
  if (!captured && typeof promptsDir !== "string" && !Array.isArray(promptsDir)) throw new TypeError("Expected prompt roots or a factory-issued capture")
  const roots = captured ? [...captured.roots] : Array.isArray(promptsDir) ? promptsDir : [promptsDir as string]
  const pfs = captured ? capturedPromptFs(captured) : diskPromptFs(options.sourceOverrides ?? {})
  if (captured && (!captured.versioned || options.sourceOverrides || (options.basePromptModelId && options.basePromptModelId !== captured.basePromptModelId))) {
    throw new TypeError("Captured prompt resolver options conflict with capture parameters")
  }
  return promptDependencies(roots, pfs, templateName, options, captured?.basePromptModelId ?? options.basePromptModelId ?? DEFAULT_BASE_PROMPT_MODEL_ID, captured ? [...captured.familyRoots] : roots)
}

/**
 * Create a prompt engine that renders Liquid templates from a directory, or
 * from a capture taken earlier (which it then reads instead of the disk).
 * A context capture serves only the lookups it observed; any other lookup
 * rejects with code `CAPTURE_MISS`.
 * Supports custom {% chat %} and {% image %} tags.
 */
export function createPromptEngine(
  promptsDir: string | string[] | CapturedLiquidSources | CapturedPromptContexts,
  options?: CreatePromptEngineOptions,
): PromptEngine {
  const contextView = contextCaptureView(promptsDir)
  const captured = isCapturedLiquidSources(promptsDir) ? promptsDir : contextView
  // A context capture reports an unprepared lookup as itself, not as liquidjs's wrapper.
  const rendered = <T>(render: Promise<T>): Promise<T> => contextView ? render.catch(rethrowCaptureMiss) : render
  if (!captured && typeof promptsDir !== "string" && !Array.isArray(promptsDir)) throw new TypeError("Expected prompt roots or a factory-issued capture")
  const roots = captured ? [...captured.roots] : Array.isArray(promptsDir) ? promptsDir : [promptsDir as string]
  const pfs = captured ? capturedPromptFs(captured) : diskPromptFs(options?.sourceOverrides ?? {})
  // The disk engine keeps liquidjs's own reader unless prospective sources exist.
  const renderFs = captured || Object.keys(options?.sourceOverrides ?? {}).length > 0 ? pfs : undefined
  if (captured && (!captured.versioned || options?.sourceOverrides || (options?.basePromptModelId && options.basePromptModelId !== captured.basePromptModelId))) {
    throw new TypeError("Captured prompt engine options conflict with capture parameters")
  }
  const basePromptModelId = captured?.basePromptModelId ?? options?.basePromptModelId ?? DEFAULT_BASE_PROMPT_MODEL_ID
  // A requested template comes only from these; render roots stay complete.
  const familyRoots = captured ? [...captured.familyRoots] : roots

  return {
    fingerprint(templateName: string, renderOptions?: PromptRenderOptions): string {
      const resolved = resolvePromptTemplate(familyRoots, templateName, renderOptions, basePromptModelId, pfs)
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
      return resolvePromptTemplate(familyRoots, templateName, renderOptions, basePromptModelId, pfs)
    },

    async renderText(templateName, context, renderOptions) {
      const resolved = resolvePromptTemplate(familyRoots, templateName, renderOptions, basePromptModelId, pfs)
      const source = pfs.read(resolved.filePath)
      return rendered(createLiquidEngine(renderRootsForResolution(roots, resolved), renderFs).parseAndRender(renderOptions?.trimSource ? source.trim() : source, context))
    },
    async renderPrompt(
      templateName: string,
      context: Record<string, unknown>,
      renderOptions?: PromptRenderOptions,
    ): Promise<Message[]> {
      const resolved = resolvePromptTemplate(familyRoots, templateName, renderOptions, basePromptModelId, pfs)
      const template = pfs.read(resolved.filePath)
      const engine = createLiquidEngine(renderRootsForResolution(roots, resolved), renderFs)
      const raw = await rendered(engine.parseAndRender(template, context))
      return parseMessages(raw)
    },
  }
}

/**
 * Content basis of what ONE render of `name` with `context` reads: the SHA-256
 * of the contents of every distinct file the render read (the selected entry,
 * then each include/render/layout target), in first-read order, with no path,
 * version, root, pointer, context or capture digest in it. It is the same
 * content-only form as `fingerprint` (a file read twice under one resolved path
 * counts once; two names with equal bytes count twice), extended to the
 * render-time targets `fingerprint` refuses. Equal bytes reached through
 * another version, root or variant give an equal basis; changed bytes or a
 * different effective target give a different one.
 *
 * - A factory-issued context capture (admission): no filesystem access; only
 *   the capture's held bytes, and only for a context the capture prepared
 *   (the same check as `createContextBoundPromptEngine`), so a context it never
 *   evaluated is refused even when its targets happen to be held.
 * - Prompt roots (a later status read): the current logical resolution, the
 *   same resolver and Liquid include lookup as a render, synchronously.
 *
 * One synchronous render; its output is discarded. Errors are the render's
 * own. A content identity for cache and catalog reuse only: not provenance,
 * and no consent, protection, freshness-of-execution or publication claim.
 */
export function renderedPromptContentBasis(
  source: CapturedPromptContexts | string | string[],
  name: string,
  context: Record<string, unknown>,
  options?: { modelId?: string; basePromptModelId?: string },
): string {
  let roots: string[], familyRoots: string[], pfs: PromptFs, basePromptModelId: string, copy: Record<string, unknown>
  const captured = typeof source === "string" || Array.isArray(source) ? undefined : source
  if (!captured) {
    roots = typeof source === "string" ? [source] : [...source as string[]]
    familyRoots = roots
    pfs = diskPromptFs({})
    basePromptModelId = options?.basePromptModelId ?? DEFAULT_BASE_PROMPT_MODEL_ID
    copy = snapshotContext(context, "basis context", new Set()).copy as Record<string, unknown>
  } else {
    const view = isCapturedPromptContexts(captured) ? contextCaptureView(captured) : undefined
    if (!view) throw new TypeError("Expected a factory-issued prompt context capture or prompt roots")
    if (options?.basePromptModelId && options.basePromptModelId !== view.basePromptModelId) throw new TypeError("Base prompt model conflicts with the capture")
    copy = preparedPromptContext(captured, name, context, { modelId: options?.modelId })
    roots = [...view.roots]
    familyRoots = [...view.familyRoots]
    pfs = capturedPromptFs(view)
    basePromptModelId = view.basePromptModelId
  }
  const sources = new Map<string, string>()
  const read = (file: string) => {
    if (!sources.has(file)) sources.set(file, pfs.read(file))
    return sources.get(file)!
  }
  try {
    // The resolver uses the plain reader: a `.current` pointer is selection, not content.
    const resolved = resolvePromptTemplate(familyRoots, name, { modelId: options?.modelId }, basePromptModelId, pfs)
    const template = read(resolved.filePath)
    createLiquidEngine(renderRootsForResolution(roots, resolved), { ...pfs, read }).parseAndRenderSync(template, copy)
  } catch (error) {
    if (captured) rethrowCaptureMiss(error)
    throw error
  }
  return createHash("sha256").update(JSON.stringify([...sources.values()])).digest("hex")
}

/** One prompt rendered at capture time with the context an operation will use. */
export interface PromptContextEvaluation {
  name: string
  modelId?: string
  /** Plain data only: objects, arrays, primitives and Dates. Copied before the first await. */
  context: Record<string, unknown>
}

export interface CapturePromptContextsOptions {
  /** Prompts whose selected file and literal include/render/layout targets are captured without rendering. */
  requests: readonly LiquidSourceRequest[]
  /** Renders performed during the capture; each one's lookups become evidence. */
  evaluations: readonly PromptContextEvaluation[]
  basePromptModelId?: string
  sourceOverrides?: Readonly<Record<string, string>>
  /** Checked before each evaluation and at every source lookup. */
  signal?: AbortSignal
  /** Operation execution can retain an individual failed evaluation so other
   * independent requests are prepared. Cancellation and static capture errors
   * still reject the operation; failed evaluations never authorize rendering. */
  continueOnEvaluationError?: boolean
}

/**
 * One source lookup the resolver or the renderer made, as first observed.
 * `target` is `<root index>:<path below that root>` of the exact file or
 * directory: a selected version keeps its own file name.
 */
export interface PromptContextLookup {
  readonly kind: "file" | "directory" | "listing"
  readonly target: string
  readonly present: boolean
  /**
   * Files only. `uninstalled-override`: a prospective file with nothing on
   * disk behind it. Such a file is skipped as a prompt root (`present` false,
   * no bytes) and still served as an include target (`present` true).
   */
  readonly origin: "disk" | "override" | "uninstalled-override" | null
  /** SHA-256 of the UTF-8 source that was read; null for an absence or a non-file. */
  readonly sha256: string | null
  readonly bytes: number | null
  /** Listings only: what the latest-file rule kept of a directory without a usable pointer. */
  readonly entries: readonly string[] | null
}

export interface PromptContextEvidence {
  readonly name: string
  /** Canonical model whose variant was looked up, or null for the base prompt. */
  readonly modelId: string | null
  /** Exact target of the resolved prompt file; null when the prompt is not installed. */
  readonly resolved: string | null
  /** SHA-256 of the context copy the render used, key order included. */
  readonly contextDigest: string
  /** `missing-*`: the render stopped at a name no root provides, named in `missing`. */
  readonly outcome: "rendered" | "missing-template" | "missing-target" | "failed"
  readonly missing: string | null
  /** Entry selection and entry source read, before Liquid evaluates the body. */
  readonly entryLookups: readonly PromptContextLookup[]
  /** Lookups made by the actual Liquid body. A path also used as the entry
   * remains here: entry-only Settings mapping must not erase its dependency role. */
  readonly dependencyLookups: readonly PromptContextLookup[]
  /** Ordered entry then dependency observations; a path may occur in both roles. */
  readonly lookups: readonly PromptContextLookup[]
  /** Identity of all fields above. */
  readonly digest: string
}

/**
 * Sources read from the roots while the listed prompts were resolved and the
 * listed contexts rendered. Engines built from it serve those observations,
 * absences included, and nothing else: any other lookup fails with
 * `CAPTURE_MISS`. It is evidence for an operation to bind, not an admission
 * decision, and it is not a `CapturedLiquidSources`.
 */
export interface CapturedPromptContexts {
  readonly kind: "captured-prompt-contexts"
  readonly basePromptModelId: string
  readonly roots: readonly string[]
  /** The requests, then the evaluated prompts not already among them. `resolved` is an exact target. */
  readonly requests: readonly CapturedLiquidRequest[]
  /**
   * False when a captured prompt reaches a target only known at render time.
   * Then only the evaluated contexts are covered; a render with another
   * context may need a lookup this capture never made.
   */
  readonly complete: boolean
  /** Lookups made resolving `requests` and their literal targets. */
  readonly staticLookups: readonly PromptContextLookup[]
  readonly evaluations: readonly PromptContextEvidence[]
  /** Every distinct lookup of the capture, in first-observed order. */
  readonly lookups: readonly PromptContextLookup[]
  /** Identity of the requests, every lookup, source text and evaluations.
   * Exact selected version paths and pointer text are bound deliberately.
   * Unlike the legacy semantic source digest, this is not a content-only
   * staleness key or a draft-to-saved equivalence proof. */
  readonly digest: string
}

/** Execution wrapper for an operation that binds evaluated contexts. A
 * successful frozen lookup alone does not prove that this context was prepared:
 * another evaluation may have captured the same target. Static prompt closures
 * remain usable with provider-produced values because their source selection
 * cannot depend on those values. This function grants no operation authority. */
export function createContextBoundPromptEngine(captured: CapturedPromptContexts): PromptEngine {
  if (!isCapturedPromptContexts(captured)) throw new TypeError("Expected factory-issued prompt context capture")
  const engine = createPromptEngine(captured)
  return {
    fingerprint: engine.fingerprint,
    resolvePrompt: engine.resolvePrompt,
    renderText: async (name, context, options) => engine.renderText(name, preparedPromptContext(captured, name, context, options), options),
    renderPrompt: async (name, context, options) => engine.renderPrompt(name, preparedPromptContext(captured, name, context, options), options),
  }
}

function preparedPromptContext(captured: CapturedPromptContexts, name: string, context: Record<string, unknown>, options?: PromptRenderOptions) {
  const modelId = resolvePromptModelId(options?.modelId, captured.basePromptModelId)
  const request = captured.requests.find(request => request.name === name && request.modelId === modelId)
  const { copy, shape } = snapshotContext(context, "execution context", new Set())
  const digest = sha256(JSON.stringify(shape))
  if (!request || (request.dynamic && !captured.evaluations.some(evaluation =>
    evaluation.name === name && evaluation.modelId === modelId &&
    evaluation.contextDigest === digest && evaluation.outcome === "rendered"))) {
    throw Object.assign(new Error(`Prompt context was not prepared: ${name}`), { code: "CONTEXT_NOT_PREPARED" })
  }
  return copy as Record<string, unknown>
}

/** Internal dormant seam, intentionally absent from the package barrel.
 * Binding an opaque owner is evidence isolation, NOT application admission.
 * A future common session must supply its exact checked pair and scope.
 * Only held sources are readable: no descriptor reader or live fallback.
 * The owning operation must dispose this evaluator, including on success;
 * an abort listener otherwise retains held source observations until abort. */
export function createPromptPhaseEvaluator(
  ...args: [captured: CapturedLiquidSources | CapturedPromptContexts, owner: object, allowedScopes: Parameters<typeof createPromptPhaseEvaluatorInternal>[2], signal?: AbortSignal]
) { return createPromptPhaseEvaluatorInternal(...args) }

/** Private experimental composition only. Structural scope is not admission.
 * Common must issue it from the exact checked pair/lease and revoke attempts.
 * Initial phases never use supplemental readers. No package barrel export. */
export function createLatePromptPhaseEvaluator(
  captured: CapturedLiquidSources | CapturedPromptContexts,
  owner: object,
  allowedScopes: Parameters<typeof createPromptPhaseEvaluatorInternal>[2],
  scope: { readonly canonicalBookDir: string; assertActive(): void },
  policy: GlobalPromptReadPolicy,
  signal?: AbortSignal,
) {
  return createPromptPhaseEvaluatorInternal(captured, owner, allowedScopes, signal, scope, policy)
}

function createPromptPhaseEvaluatorInternal(
  captured: CapturedLiquidSources | CapturedPromptContexts,
  owner: object,
  allowedScopes: readonly { pageId: string; sectionId: string; role: "initial" | "answer" | "review"; requests: readonly LiquidSourceRequest[] }[],
  signal?: AbortSignal,
  lateScope?: { readonly canonicalBookDir: string; assertActive(): void },
  globalPolicy?: GlobalPromptReadPolicy,
) {
  const view = isCapturedLiquidSources(captured) ? captured : contextCaptureView(captured)
  if (!view || !view.versioned || !owner || typeof owner !== "object") throw new TypeError("Expected a captured prompt source and owner")
  let activeCapture: typeof captured | undefined = captured
  let activeOwner: object | undefined = owner
  let source: PromptFs | undefined = capturedPromptFs(view)
  const roots = [...view.roots], baseModel = view.basePromptModelId, sourceDigest = captured.digest
  const sourceKind = captured.kind, sourceComplete = view.complete
  const sourceOverrides = new Set(view.overrides), installedOverrides = new Set(view.installedOverrides)
  type Scope = Pick<(typeof allowedScopes)[number], "pageId" | "sectionId" | "role">
  const snapshotScope = (scope: Scope): Scope => {
    const { pageId, sectionId, role } = scope
    if (typeof pageId !== "string" || !pageId || typeof sectionId !== "string" || !sectionId || !["initial", "answer", "review"].includes(role)) throw new TypeError("Invalid phase scope")
    return { pageId, sectionId, role }
  }
  const scopeKey = (scope: Scope) => JSON.stringify([scope.pageId, scope.sectionId, scope.role])
  const requestKey = (request: LiquidSourceRequest) => JSON.stringify([request.name, resolvePromptModelId(request.modelId, baseModel)])
  const scopes = new Map<string, Set<string>>()
  for (const scope of allowedScopes) {
    const key = scopeKey(snapshotScope(scope))
    if (scopes.has(key)) throw new TypeError("Duplicate phase scope")
    const requests = new Set(scope.requests.map(requestKey))
    if ([...requests].some(key => !view.requests.some(request => requestKey({ name: request.name, modelId: request.modelId ?? undefined }) === key))) throw new TypeError("Phase request was not captured")
    scopes.set(key, requests)
  }
  const bookReader = lateScope ? createBookPromptReader(lateScope) : undefined
  const globalReaders = roots.map(root => ({ root, reader: undefined as ReturnType<typeof createGlobalPromptReader> | undefined }))
  let supplemental = source && bookReader ? (() => {
    const held = source!
    const readerFor = (target: string) => {
      const match = globalReaders.find(({ root }) => containsPath(root, target))
      const binding = match && captureRootBindings.get(captured)?.get(match.root)
      if (!match || !binding) throw Object.assign(new Error("Original prompt root was not captured"), { code: "CAPTURE_MISS" })
      const canonicalTarget = path.join(binding.canonical, path.relative(match.root, target))
      const book = containsPath(lateScope!.canonicalBookDir, canonicalTarget)
      const validateBinding = (candidate = target) => {
        lateScope!.assertActive()
        try {
          const current = fs.statSync(match.root, { bigint: true })
          if (binding.identity === "unavailable-creation-identity" || versionAncestorIdentity(current, fs.realpathSync(match.root)) !== binding.identity) throw book
            ? Object.assign(new Error("Book prompt root changed"), { code: "CONTEXT_INPUT_CHANGED" }) : ambiguousGlobalPrompt(match.root, candidate)
        } catch (error) {
          if (isMissing(error)) throw book ? Object.assign(new Error("Book prompt root changed"), { code: "CONTEXT_INPUT_CHANGED" }) : ambiguousGlobalPrompt(match.root, candidate)
          throw error
        }
        lateScope!.assertActive()
      }
      validateBinding()
      if (book) {
        const read = <T>(lookup: () => T): T => { validateBinding(); try { return lookup() } finally { validateBinding() } }
        return { file: (_target: string) => read(() => bookReader.file(canonicalTarget)), directory: (_target: string) => read(() => bookReader.directory(canonicalTarget)) }
      }
      if (!globalPolicy) throw Object.assign(new Error("Global input policy unavailable"), { code: "CAPTURE_MISS" })
      return match.reader ??= createGlobalPromptReader(match.root, globalPolicy, lateScope!.assertActive.bind(lateScope), candidate => {
        validateBinding(candidate)
        const original = captureVersionAncestorIdentities.get(captured)
        // Generic/legacy captures have no original private proof: never mint it now.
        if (!original) throw Object.assign(new Error("Original version ancestor evidence was not captured"), { code: "CAPTURE_MISS" })
        // Only applicable ORIGINAL facts are checked. Ordinary root-level partials
        // do not acquire a fabricated version-parent prerequisite.
        const applicable: string[] = []
        for (const [dir, identity] of original) {
          if (!containsPath(dir, candidate)) continue
          applicable.push(dir)
          try {
            const current = fs.statSync(dir, { bigint: true })
            if (identity === "unavailable-creation-identity" || !current.isDirectory() || versionAncestorIdentity(current, fs.realpathSync(dir)) !== identity) throw ambiguousGlobalPrompt(match.root, candidate)
          } catch (error) {
            if (isMissing(error)) throw ambiguousGlobalPrompt(match.root, candidate)
            throw error
          }
        }
        return applicable
      }, binding.canonical)
    }
    const fallback = <T>(target: string, original: () => T, late: () => T): T => {
      try { return original() } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== "CAPTURE_MISS") throw error
        return late()
      }
    }
    return {
      exists: target => fallback(target, () => held.exists(target), () => readerFor(target).file(target) !== null),
      installed: target => fallback(target, () => held.installed?.(target) ?? held.exists(target), () => readerFor(target).file(target) !== null),
      read: target => { // read() alone uses ENOENT for both known absence and unknown.
        const present = fallback(target, () => held.exists(target), () => readerFor(target).file(target) !== null)
        if (!present) throw enoent(target)
        return fallback(target, () => { if (!held.exists(target)) throw enoent(target); return held.read(target) }, () => {
          const value = readerFor(target).file(target); if (value === null) throw enoent(target); return value
        })
      },
      dirExists: target => fallback(target, () => held.dirExists(target), () => readerFor(target).directory(target)),
      listVersions: target => held.listVersions(target),
      isOverride: target => held.isOverride?.(target) ?? false,
    } satisfies PromptFs
  })() : undefined
  const active = () => {
    signal?.throwIfAborted()
    lateScope?.assertActive()
    if (!activeOwner || !activeCapture || !source) throw Object.assign(new Error("Prompt phases were disposed"), { code: "PHASE_DISPOSED" })
  }
  type Observation = { value: unknown } | { error: unknown }
  const observations = new Map<string, Observation>()
  const first = <T>(key: string, read: () => T): T => {
    active()
    let result = observations.get(key)
    if (!result) {
      try { result = { value: read() } } catch (error) { result = { error } }
      observations.set(key, result)
    }
    if ("error" in result) {
      // A caller may annotate its rejection. Keep that annotation from changing
      // another page's first-observed failure or the retained lookup facts.
      // This held-only reader can throw CAPTURE_MISS, not live I/O errors.
      if (result.error instanceof Error) {
        const failure = new Error(result.error.message, { cause: result.error })
        failure.name = result.error.name; failure.stack = result.error.stack
        const code = (result.error as NodeJS.ErrnoException).code
        if (code !== undefined) Object.assign(failure, { code })
        throw failure
      }
      throw result.error
    }
    return result.value as T
  }
  const observing = (log: PromptContextLookup[], phaseSource: PromptFs): PromptFs => {
    // An answer lookup never grants an initial phase new source authority.
    const phaseFirst = <T>(key: string, read: () => T): T => first(`${phaseSource === source ? "held" : "late"}:${key}`, read)
    const file = (target: string) => phaseFirst<string | null>(`file:${target}`, () => phaseSource.exists(target) ? phaseSource.read(target) : null)
    const seen = new Set<string>()
    const note = (key: string, fact: () => PromptContextLookup) => {
      if (!seen.has(key)) { const value = Object.freeze(fact()); seen.add(key); log.push(value) }
    }
    const recordFile = (target: string, value: string | null) => note(`file:${target}`, () => ({
      kind: "file", target: exactName(roots, target), present: value !== null,
      origin: value === null ? null : !sourceOverrides.has(target) ? "disk" : installedOverrides.has(target) ? "override" : "uninstalled-override",
      sha256: value === null ? null : sha256(value), bytes: value === null ? null : Buffer.byteLength(value, "utf8"), entries: null,
    }))
    return {
      exists: target => { const value = file(target); recordFile(target, value); return value !== null },
      read: target => { const value = file(target); recordFile(target, value); if (value === null) throw enoent(target); return value },
      installed: target => {
        const present = phaseFirst(`installed:${target}`, () => phaseSource.installed?.(target) ?? phaseSource.exists(target))
        if (present) recordFile(target, file(target))
        else note(`uninstalled:${target}`, () => ({ kind: "file", target: exactName(roots, target), present: false,
          origin: sourceOverrides.has(target) ? "uninstalled-override" : null, sha256: null, bytes: null, entries: null }))
        return present
      },
      isOverride: target => { active(); return sourceOverrides.has(target) },
      dirExists: dir => {
        const present = phaseFirst(`directory:${dir}`, () => phaseSource.dirExists(dir))
        note(`directory:${dir}`, () => ({ kind: "directory", target: exactName(roots, dir), present, origin: null, sha256: null, bytes: null, entries: null }))
        return present
      },
      listVersions: dir => {
        const entries = phaseFirst(`listing:${dir}`, () => Object.freeze([...phaseSource.listVersions(dir)]))
        note(`listing:${dir}`, () => ({ kind: "listing", target: exactName(roots, dir), present: true, origin: null, sha256: null, bytes: null, entries }))
        return [...entries]
      },
    }
  }
  const identify = (candidate: object, scope: Scope, request: LiquidSourceRequest, context: Record<string, unknown>) => {
    active()
    const scoped = snapshotScope(scope), name = request.name, modelId = resolvePromptModelId(request.modelId, baseModel)
    const selected = JSON.stringify([name, modelId])
    if (candidate !== activeOwner || !scopes.get(scopeKey(scoped))?.has(selected)) throw Object.assign(new Error("Prompt phase scope mismatch"), { code: "PHASE_SCOPE_MISMATCH" })
    const { copy, shape } = snapshotContext(context, "phase context", new Set())
    if (shape === undefined || (shape as unknown[])[0] !== "object") throw contextError("Prompt phase requires an object context")
    const contextDigest = sha256(JSON.stringify(shape))
    return { key: JSON.stringify([scopeKey(scoped), selected, contextDigest]), copy: copy as Record<string, unknown>, contextDigest, scope: scoped, name, modelId }
  }
  type Prepared = Readonly<{ evidence: PromptPhaseEvidence }>
  let results = new WeakMap<Prepared, { key: string; messages: Message[] }>()
  const dispose = () => {
    signal?.removeEventListener("abort", dispose)
    activeCapture = undefined; activeOwner = undefined; source = undefined; supplemental = undefined
    observations.clear(); results = new WeakMap(); scopes.clear(); sourceOverrides.clear(); installedOverrides.clear()
    bookReader?.dispose(); for (const { reader } of globalReaders) reader?.dispose()
  }
  signal?.addEventListener("abort", dispose, { once: true })
  if (signal?.aborted) dispose()
  return Object.freeze({
    async prepare(candidate: object, scope: Scope, request: LiquidSourceRequest, context: Record<string, unknown>): Promise<Prepared> {
      const identity = identify(candidate, scope, request, context)
      // Copy every caller-owned selector before the evaluator's first await.
      const role = identity.scope.role, { name, modelId } = identity
      const run = async (): Promise<Prepared> => {
        if (role === "initial" && isCapturedPromptContexts(activeCapture)) preparedPromptContext(activeCapture, name, identity.copy, { modelId: modelId ?? undefined })
        const entryLookups: PromptContextLookup[] = [], dependencyLookups: PromptContextLookup[] = []
        const phaseSource = role === "initial" ? source! : supplemental ?? source!
        const entryFs = observing(entryLookups, phaseSource)
        const resolved = resolvePromptTemplate(roots, name, { modelId: modelId ?? undefined }, baseModel, entryFs)
        const text = entryFs.read(resolved.filePath)
        const raw = await createLiquidEngine(renderRootsForResolution(roots, resolved), observing(dependencyLookups, phaseSource)).parseAndRender(text, identity.copy)
        active()
        const fields = { kind: "prompt-phase-v1" as const, scope: Object.freeze(identity.scope), sourceDigest, sourceKind, sourceComplete,
          name, modelId, resolved: exactName(roots, resolved.filePath), contextDigest: identity.contextDigest,
          outcome: "rendered" as const, missing: null, entryLookups: Object.freeze(entryLookups), dependencyLookups: Object.freeze(dependencyLookups),
          lookups: Object.freeze([...entryLookups, ...dependencyLookups]) }
        const result = Object.freeze({ evidence: Object.freeze({ ...fields, digest: sha256(JSON.stringify(fields)) }) })
        results.set(result, { key: identity.key, messages: parseMessages(raw) })
        issuedPhaseEvidence.set(result.evidence, { consumed: false, facts: Object.freeze({
          roots: Object.freeze([...roots]), familyRoots: Object.freeze([...view.familyRoots]),
          rootIdentities: rootIdentities(roots, captureRootBindings.get(captured)), basePromptModelId: baseModel,
          resolvedName: resolved.resolvedName,
        }) })
        return result
      }
      return run().catch(error => { active(); return rethrowCaptureMiss(error) })
    },
    consume(candidate: object, scope: Scope, request: LiquidSourceRequest, context: Record<string, unknown>, prepared: Prepared): Message[] {
      const identity = identify(candidate, scope, request, context)
      const result = results.get(prepared)
      if (!result || result.key !== identity.key) throw Object.assign(new Error("Prompt phase was not prepared for this request"), { code: "PHASE_NOT_PREPARED" })
      const messages = structuredClone(result.messages)
      const issued = issuedPhaseEvidence.get(prepared.evidence)
      if (issued) issued.consumed = true
      return messages
    },
    dispose,
  })
}

const contextCaptures = new WeakMap<object, CapturedLiquidSources>()

/** Evidence of one prepared prompt phase, as `prepare` issues it. */
export type PromptPhaseEvidence = PromptContextEvidence & {
  readonly kind: "prompt-phase-v1"
  readonly scope: Readonly<{ pageId: string; sectionId: string; role: "initial" | "answer" | "review" }>
  readonly sourceDigest: string
  readonly sourceKind: CapturedLiquidSources["kind"] | CapturedPromptContexts["kind"]
  readonly sourceComplete: boolean
}

/** Facts of the evaluator that issued a phase's evidence, which the frozen evidence itself does not carry. */
export interface PromptPhaseIssuer {
  /** The capture's roots and family roots, in order: the roots its `<index>:` targets refer to. */
  readonly roots: readonly string[]
  readonly familyRoots: readonly string[]
  readonly rootIdentities: ReadonlyArray<string | null>
  readonly basePromptModelId: string
  /** The resolver's logical name of the selected entry (e.g. `name__<model folder>` for a variant). */
  readonly resolvedName: string
}

/**
 * Evidence this module's evaluators issued, keyed by the frozen evidence
 * object itself. `consumed` turns true only when `consume` returned messages
 * for that exact prepared identity. Module-private: no caller can register,
 * mark or read an entry except through `consumedPromptPhaseEvidence`.
 */
const issuedPhaseEvidence = new WeakMap<object, { consumed: boolean; readonly facts: PromptPhaseIssuer }>()

/**
 * Package-internal (not exported from the index): the evidence and issuer
 * facts of a phase this module issued AND consumed, or null for anything else
 * (a structural copy, prepared but never consumed, any other value). Read-only:
 * it grants no rendering authority and attests consumption only, never that a
 * provider ran or that an output was published. Disposal does not revoke it:
 * the facts hold hashes only, never sources.
 */
export function consumedPromptPhaseEvidence(evidence: unknown): Readonly<{ evidence: PromptPhaseEvidence; issuer: PromptPhaseIssuer }> | null {
  const issued = typeof evidence === "object" && evidence !== null ? issuedPhaseEvidence.get(evidence) : undefined
  return issued?.consumed ? Object.freeze({ evidence: evidence as PromptPhaseEvidence, issuer: issued.facts }) : null
}
const captureVersionAncestorIdentities = new WeakMap<object, ReadonlyMap<string, string>>()
const captureRootBindings = new WeakMap<object, ReadonlyMap<string, CapturedRootBinding>>()
const contextCurrentness = new WeakMap<object, () => void>()
const contextEvaluationErrors = new WeakMap<object, ReadonlyMap<number, unknown>>()

/** Local diagnostic cause only; never part of receipts or wire evidence. */
export function promptContextEvaluationError(captured: CapturedPromptContexts, index: number): unknown {
  if (!isCapturedPromptContexts(captured)) throw new TypeError("Expected factory-issued prompt context capture")
  return contextEvaluationErrors.get(captured)?.get(index)
}

/** Validate an operation's recorded observations immediately before admission.
 * This deliberately reads live sources; never call it for an already admitted
 * run, retry or publication. It grants no authority and does not replace any
 * book/source/output/consent guard. Only observed paths are checked: a valid
 * selected pointer never requires an inactive-history listing. */
export function assertPromptContextCaptureCurrent(captured: CapturedPromptContexts): void {
  const validate = contextCurrentness.get(captured)
  if (!validate) throw new TypeError("Expected factory-issued prompt context capture")
  validate()
}

export function isCapturedPromptContexts(value: unknown): value is CapturedPromptContexts {
  return typeof value === "object" && value !== null && contextCaptures.has(value)
}

/**
 * The static evidence of a factory-issued context capture that admitted
 * requests only (no evaluated contexts) and is complete (no render-time target):
 * the capture's own frozen source view, which carries the same `digest`, and
 * its root identities, so that a producer can describe what was admitted
 * without reading anything. Null for any other value. The view is not a
 * factory capture: no engine, resolver or legacy API accepts it, so it grants
 * no rendering authority. Package-internal: not exported from the index.
 */
export function staticContextCaptureEvidence(captured: CapturedPromptContexts): { readonly sources: CapturedLiquidSources; readonly rootIdentities: ReadonlyArray<string | null> } | null {
  const view = isCapturedPromptContexts(captured) ? contextCaptureView(captured) : undefined
  if (!view || captured.evaluations.length > 0 || !captured.complete || !view.complete || view.digest !== captured.digest) return null
  return Object.freeze({ sources: view, rootIdentities: rootIdentities(view.roots, captureRootBindings.get(captured)) })
}

/**
 * The held evidence of any factory-issued context capture, evaluated or not:
 * its own frozen source view (same `digest`) and its root identities, so that
 * a producer can describe one of the capture's own evaluations without reading
 * anything. Null for any other value. Like the static evidence above, the view
 * grants no rendering authority. Package-internal: not exported from the index.
 */
export function evaluatedContextCaptureEvidence(captured: CapturedPromptContexts): { readonly sources: CapturedLiquidSources; readonly rootIdentities: ReadonlyArray<string | null> } | null {
  const view = isCapturedPromptContexts(captured) ? contextCaptureView(captured) : undefined
  if (!view || view.digest !== captured.digest) return null
  return Object.freeze({ sources: view, rootIdentities: rootIdentities(view.roots, captureRootBindings.get(captured)) })
}

function contextCaptureView(value: unknown): CapturedLiquidSources | undefined {
  return typeof value === "object" && value !== null ? contextCaptures.get(value) : undefined
}

function errorChain(error: unknown): Array<Error & { code?: unknown }> {
  const chain: Array<Error & { code?: unknown }> = []
  for (let current = error; current instanceof Error && chain.length < 16; current = (current as { originalError?: unknown }).originalError) chain.push(current)
  return chain
}

function rethrowCaptureMiss(error: unknown): never {
  throw errorChain(error).find((cause) => cause.code === "CAPTURE_MISS") ?? error
}

/** The name a render could not find in any root; null for every other failure. */
function missingLookup(error: unknown): Pick<PromptContextEvidence, "outcome" | "missing"> | null {
  for (const cause of errorChain(error)) {
    const template = /^Prompt template not found: ([\s\S]*)$/.exec(cause.message)
    if (template) return { outcome: "missing-template", missing: template[1] }
    const target = cause.code === "ENOENT" ? /^ENOENT: Failed to lookup "([\s\S]*?)" in "/.exec(cause.message) : null
    if (target) return { outcome: "missing-target", missing: target[1] }
  }
  return null
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex")
}

function exactName(roots: readonly string[], file: string): string {
  const index = roots.findIndex((root) => containsPath(root, file))
  return index < 0 ? file : `${index}:${path.relative(roots[index], file).split(path.sep).join("/")}`
}

function contextError(message: string): TypeError {
  return Object.assign(new TypeError(message), { code: "CONTEXT_NOT_CAPTURABLE" })
}

/**
 * A private copy of a render context and a description of it that keeps
 * value types and key order, both of which a template can observe.
 */
function snapshotContext(value: unknown, where: string, active: Set<object>): { copy: unknown; shape: unknown } {
  if (value === null) return { copy: null, shape: ["null"] }
  if (value === undefined) return { copy: undefined, shape: ["undefined"] }
  if (typeof value === "string") return { copy: value, shape: ["string", value] }
  if (typeof value === "boolean") return { copy: value, shape: ["boolean", value] }
  if (typeof value === "number") return { copy: value, shape: ["number", Object.is(value, -0) ? "-0" : String(value)] }
  if (typeof value === "bigint") return { copy: value, shape: ["bigint", String(value)] }
  if (typeof value !== "object") throw contextError(`Prompt context holds a ${typeof value} at ${where}`)
  const keys = Reflect.ownKeys(value)
  if (keys.some(key => typeof key !== "string")) throw contextError(`Prompt context holds symbol properties at ${where}`)
  const descriptors = Object.getOwnPropertyDescriptors(value)
  for (const key of keys as string[]) {
    if (Array.isArray(value) && key === "length") continue
    const descriptor = descriptors[key]
    if (!descriptor.enumerable || !("value" in descriptor)) throw contextError(`Prompt context holds non-data properties at ${where}.${key}`)
  }
  if (value instanceof Date) {
    if (keys.length) throw contextError(`Prompt context holds Date properties at ${where}`)
    return { copy: new Date(value.getTime()), shape: ["date", value.getTime()] }
  }
  if (active.has(value)) throw contextError(`Prompt context is cyclic at ${where}`)
  active.add(value)
  try {
    if (Array.isArray(value)) {
      const indices = (keys as string[]).filter(key => key !== "length")
      if (Object.getPrototypeOf(value) !== Array.prototype || indices.length !== value.length ||
        indices.some(key => !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)) {
        throw contextError(`Prompt context holds a non-plain array at ${where}`)
      }
      const items = Array.from(value, (item, index) => snapshotContext(item, `${where}[${index}]`, active))
      return { copy: items.map((item) => item.copy), shape: ["array", items.map((item) => item.shape)] }
    }
    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) throw contextError(`Prompt context holds a non-plain object at ${where}`)
    const copy: Record<string, unknown> = {}
    const shape: Array<[string, unknown]> = []
    for (const key of Object.keys(value)) {
      const item = snapshotContext((value as Record<string, unknown>)[key], `${where}.${key}`, active)
      Object.defineProperty(copy, key, { value: item.copy, enumerable: true, writable: true, configurable: true })
      shape.push([key, item.shape])
    }
    return { copy, shape: ["object", shape] }
  } finally {
    active.delete(value)
  }
}

/**
 * Read prompt sources from the roots now, by resolving `requests` and
 * rendering `evaluations` with the real prompt engine, and freeze exactly
 * what those steps observed.
 *
 * Every call reads the roots itself; an earlier capture is not accepted as
 * input. Each lookup is answered by the first observation made in this call,
 * so a file that changes while an evaluation awaits cannot enter twice. The
 * literal include/render/layout targets of every request are captured even
 * when no evaluation reaches them. No directory is walked and no version
 * history is listed, except the single latest-file listing the resolver
 * itself makes for a version directory without a usable pointer.
 *
 * A render-time target is covered only for the contexts evaluated here. The
 * result therefore never claims that some later render, answer or review is
 * closed: `complete` is false whenever such a target exists, and an engine
 * built from the result rejects any lookup it did not observe.
 *
 * A name no root provides ends that evaluation with a `missing-*` outcome and
 * the absences it probed. By default every other failure rejects capture.
 * Operation callers may isolate evaluation failures; those evaluations are
 * never authorized and retain their local diagnostic cause. Initial capture,
 * invalid context data and cancellation still reject the whole preparation.
 */
export async function capturePromptContexts(
  rootsInput: string | readonly string[],
  options: CapturePromptContextsOptions,
): Promise<CapturedPromptContexts> {
  if (typeof rootsInput !== "string" && !Array.isArray(rootsInput)) throw new TypeError("Expected prompt roots: a context capture always reads them itself")
  const signal = options.signal
  const continueOnEvaluationError = options.continueOnEvaluationError === true
  signal?.throwIfAborted()
  const roots = (typeof rootsInput === "string" ? [rootsInput] : [...rootsInput]).map((root) => path.resolve(root))
  const overrides = Object.fromEntries(Object.entries(options.sourceOverrides ?? {}).filter(([file]) => path.basename(file) !== PROMPT_CURRENT_VERSION_FILE).map(([file, source]) => [path.resolve(file), source]))
  const guardOverride = capturePathGuard(roots)
  const installedOverrides = Object.freeze(Object.keys(overrides).filter((file) => {
    try {
      guardOverride(file)
      if (!fs.statSync(file).isFile()) throw new Error(`Capture source is not a regular file: ${file}`)
      return true
    } catch (error) {
      if (!isMissing(error)) throw error
      return false
    }
  }))
  const basePromptModelId = options.basePromptModelId ?? DEFAULT_BASE_PROMPT_MODEL_ID
  // Everything the caller could change later is copied before the first await.
  const evaluations = options.evaluations.map((evaluation, index) => {
    const { copy, shape } = snapshotContext(evaluation.context, `evaluations[${index}].context`, new Set())
    if (shape === undefined || (shape as unknown[])[0] !== "object") throw contextError(`Prompt context must be an object at evaluations[${index}].context`)
    return { name: evaluation.name, modelId: evaluation.modelId, context: copy as Record<string, unknown>, contextDigest: sha256(JSON.stringify(shape)) }
  })
  const requested: LiquidSourceRequest[] = [...options.requests, ...evaluations].map(({ name, modelId }) => ({ name, modelId }))

  const recording = recordingPromptFs(overrides, roots, installedOverrides, true)
  const all: PromptContextLookup[] = []
  const known = new Set<string>()
  /** The recording reader, noting each distinct lookup it answers in `log`. */
  const observing = (log: PromptContextLookup[]): PromptFs => {
    const seen = new Set<string>()
    const note = (key: string, fact: () => PromptContextLookup) => {
      if (seen.has(key)) return
      seen.add(key)
      const lookup = Object.freeze(fact())
      log.push(lookup)
      if (!known.has(key)) { known.add(key); all.push(lookup) }
    }
    const file = (target: string, answer: boolean): boolean => {
      note(`file:${target}`, () => {
        const source = recording.files.get(target)
        const origin = source === undefined ? null : !Object.hasOwn(overrides, target) ? "disk" : installedOverrides.includes(target) ? "override" : "uninstalled-override"
        return { kind: "file", target: exactName(roots, target), present: source !== undefined, origin, sha256: source === undefined ? null : sha256(source), bytes: source === undefined ? null : Buffer.byteLength(source, "utf8"), entries: null }
      })
      return answer
    }
    // A lookup that throws is not an observation: the error leaves the capture.
    return {
      installed: (target) => {
        signal?.throwIfAborted()
        const answer = recording.pfs.installed!(target)
        if (answer || !Object.hasOwn(overrides, target) || installedOverrides.includes(target)) return file(target, answer)
        // A prospective file with nothing on disk is no prompt root; its text was not consulted.
        note(`uninstalled:${target}`, () => ({ kind: "file", target: exactName(roots, target), present: false, origin: "uninstalled-override", sha256: null, bytes: null, entries: null }))
        return answer
      },
      exists: (target) => { signal?.throwIfAborted(); return file(target, recording.pfs.exists(target)) },
      read: (target) => { signal?.throwIfAborted(); file(target, recording.pfs.exists(target)); return recording.pfs.read(target) },
      isOverride: recording.pfs.isOverride,
      dirExists: (dir) => {
        signal?.throwIfAborted()
        const present = recording.pfs.dirExists(dir)
        note(`directory:${dir}`, () => ({ kind: "directory", target: exactName(roots, dir), present, origin: null, sha256: null, bytes: null, entries: null }))
        return present
      },
      listVersions: (dir) => {
        signal?.throwIfAborted()
        const entries = recording.pfs.listVersions(dir)
        note(`listing:${dir}`, () => ({ kind: "listing", target: exactName(roots, dir), present: true, origin: null, sha256: null, bytes: null, entries: Object.freeze([...entries]) }))
        return entries
      },
    }
  }

  const staticLookups: PromptContextLookup[] = []
  const resolved = requestDependencies(roots, observing(staticLookups), requested, true, basePromptModelId)
  const requests = Object.freeze(resolved.map(({ request, modelId, dependencies }): CapturedLiquidRequest => Object.freeze({
    name: request.name, modelId,
    resolved: dependencies.resolution ? exactName(roots, dependencies.resolution.filePath) : null,
    dynamic: dependencies.dynamic,
    missing: Object.freeze([...dependencies.missing]),
  })))

  const evidence: PromptContextEvidence[] = []
  const evaluationErrors = new Map<number, unknown>()
  for (const evaluation of evaluations) {
    signal?.throwIfAborted()
    const entryLookups: PromptContextLookup[] = []
    const dependencyLookups: PromptContextLookup[] = []
    const pfs = observing(entryLookups)
    let resolution: PromptResolution | null = null
    let result: Pick<PromptContextEvidence, "outcome" | "missing"> = { outcome: "rendered", missing: null }
    try {
      // The same steps, engine and tags as `renderPrompt`.
      resolution = resolvePromptTemplate(roots, evaluation.name, { modelId: evaluation.modelId }, basePromptModelId, pfs)
      const source = pfs.read(resolution.filePath)
      await createLiquidEngine(renderRootsForResolution(roots, resolution), observing(dependencyLookups)).parseAndRender(source, evaluation.context)
    } catch (error) {
      signal?.throwIfAborted()
      const missing = missingLookup(error)
      if (!missing && !continueOnEvaluationError) throw error
      evaluationErrors.set(evidence.length, error)
      result = missing ?? { outcome: "failed", missing: null }
    }
    signal?.throwIfAborted()
    const fields = {
      name: evaluation.name,
      modelId: resolvePromptModelId(evaluation.modelId, basePromptModelId),
      resolved: resolution ? exactName(roots, resolution.filePath) : null,
      contextDigest: evaluation.contextDigest,
      ...result,
      entryLookups: Object.freeze(entryLookups), dependencyLookups: Object.freeze(dependencyLookups),
      lookups: Object.freeze([...entryLookups, ...dependencyLookups]),
    }
    evidence.push(Object.freeze({ ...fields, digest: sha256(JSON.stringify(fields)) }))
  }

  const raw = recordedClosure(recording, overrides)
  const sources = [...raw.files].map(([file, source]): [string, string] => [exactName(roots, file), source]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  const digest = sha256(JSON.stringify({
    kind: "captured-prompt-contexts", basePromptModelId,
    requests: requests.map((request) => [request.name, request.modelId, request.resolved, request.dynamic, request.missing]),
    lookups: all, sources,
    evaluations: evidence.map((evaluation) => evaluation.digest),
  }))
  const complete = !requests.some((request) => request.dynamic)
  const view: CapturedLiquidSources = Object.freeze({
    kind: "captured-liquid-sources" as const, scope: "closure" as const, versioned: true, complete, basePromptModelId, digest, requests,
    roots: Object.freeze(roots), familyRoots: Object.freeze(roots), installedOverrides, overrides: Object.freeze([...raw.overrides]),
    uninstalledFiles: Object.freeze(raw.uninstalledFiles), absentFiles: Object.freeze(raw.absentFiles), absentDirectories: Object.freeze(raw.absentDirectories),
    files: sealedMap(raw.files), selectedVersions: sealedMap(raw.selectedVersions),
    versionListings: sealedMap([...raw.versionListings].map(([dir, listing]): [string, readonly string[]] => [dir, Object.freeze([...listing])])),
  })
  const captured: CapturedPromptContexts = Object.freeze({
    kind: "captured-prompt-contexts" as const, basePromptModelId, roots: view.roots, requests, complete,
    staticLookups: Object.freeze(staticLookups), evaluations: Object.freeze(evidence), lookups: Object.freeze(all), digest,
  })
  // The view never enters `captures`: no legacy API takes it for a source capture.
  contextCaptures.set(captured, view)
  captureVersionAncestorIdentities.set(captured, new Map(recording.versionAncestorIdentities))
  captureRootBindings.set(captured, new Map(recording.rootBindings))
  contextEvaluationErrors.set(captured, evaluationErrors)
  contextCurrentness.set(captured, () => {
    const changed = () => Object.assign(new Error("Prompt inputs changed during preparation"), { code: "CONTEXT_INPUT_CHANGED" })
    const guard = capturePathGuard(roots)
    const currentInstalled = Object.keys(overrides).filter(file => {
      try {
        guard(file)
        if (!fs.statSync(file).isFile()) throw changed()
        return true
      } catch (error) {
        if (!isMissing(error)) throw error
        return false
      }
    })
    if (JSON.stringify(currentInstalled) !== JSON.stringify(installedOverrides)) throw changed()
    const current = recordingPromptFs(overrides, roots, currentInstalled, true)
    for (const [file, source] of raw.files) {
      if (!current.pfs.exists(file) || current.pfs.read(file) !== source) throw changed()
    }
    for (const file of raw.absentFiles) if (current.pfs.exists(file)) throw changed()
    for (const [dir, present] of recording.dirs) if (current.pfs.dirExists(dir) !== present) throw changed()
    // Legacy missing/invalid-pointer selection already required this listing
    // during capture. Do not introduce a listing for any other namespace.
    for (const [dir, entries] of raw.versionListings) {
      if (JSON.stringify(current.pfs.listVersions(dir)) !== JSON.stringify(entries)) throw changed()
    }
  })
  return captured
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
  // A capture request may narrow, for this name only, the roots its family comes from.
  roots = [...(pfs.familyRootsFor?.(templateName) ?? roots)]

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
