/**
 * SPEC-0011 slice B1 (#1366): durable prompt-override storage primitives.
 *
 * INACTIVE. Nothing in production imports this module and it is deliberately not
 * exported from the package index. C (#1367) adds readers, D (#1368) activates
 * mutations. It lives in `@adt/llm` so pipeline, API and CLI can all reach it
 * without importing an API service; roots arrive as parameters.
 *
 * Two contracts every caller must hold until later slices replace them:
 *
 * 1. PUBLICATION IS NOT CONCURRENCY-SAFE. Every mutation re-reads the revision,
 *    then publishes, with nothing between the two but this process's synchronous
 *    execution. Two processes sharing a root, or any future asynchronous caller,
 *    can both pass the check and both publish. The caller MUST hold an external
 *    per-root serialization for the whole call and says so by passing
 *    `externallySerialized: true`. The cross-process writer gate, ownership proof
 *    and recovery are B2; none of the "one winner" guarantees of AC-6 are claimed
 *    here. Reads take no gate and need none: they only follow the pointer to
 *    immutable files.
 *
 * 2. ROOT IDENTITY COMES FROM THE OWNING ADAPTER. `rootId` is mixed into every
 *    revision and never stored in, or derived from, the root's files or physical
 *    path. A copied root (recovered global copy, duplicated or imported book)
 *    therefore produces the same revisions as its source whenever the adapter
 *    supplies the same identity for both, and this module cannot tell them
 *    apart. C/D must supply a distinct identity for each activated root so a
 *    root switch invalidates loaded editor revisions.
 *
 * Layout below a writable override root (book `<book>/prompts`, or the global
 * override root), one namespace per book family or per global candidate:
 *
 *   .prompt-store/<namespace>/namespace.json          immutable marker
 *   .prompt-store/<namespace>/current.json            pointer, replaced atomically
 *   .prompt-store/<namespace>/selections/<id>.json    immutable selection records
 *   .prompt-store/<namespace>/versions/<id>.liquid    immutable bytes
 *   .prompt-store/<namespace>/versions/<id>.json      immutable metadata
 *
 * A namespace is committed only by renaming a fully prepared `.staging-*`
 * directory into place, so its marker and first selection appear together. Only
 * the record named by `current.json` is ever current: version and selection
 * files written by a failed publication stay unreferenced and are never chosen
 * because they sort latest.
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type { z } from "zod"
import {
  PROMPT_STORE_FORMAT_VERSION,
  PromptCandidate,
  PromptNamespaceMarker,
  PromptNamespaceState,
  PromptNamespaceTarget,
  PromptRevision,
  PromptRootId,
  PromptSavedModel,
  PromptSaveIntent,
  PromptSelectionPointer,
  PromptSelectionRecord,
  PromptSha256,
  PromptShippedBase,
  PromptStoreErrorCode,
  PromptTemplateContent,
  PromptVersionMetadata,
  PromptVersionOrigin,
} from "@adt/types"

export const PROMPT_STORE_DIR = ".prompt-store"
const MARKER_FILE = "namespace.json"
const POINTER_FILE = "current.json"
const VERSIONS_DIR = "versions"
const SELECTIONS_DIR = "selections"
const STAGING_PREFIX = ".staging-"

export interface PromptStoreRoot {
  /** Writable override root resolved by the deployment adapter. Must already exist. */
  rootDir: string
  /** Adapter-supplied identity of that root; see contract 2 above. */
  rootId: string
}

export interface PromptStoreWriteContext extends PromptStoreRoot {
  /** The caller holds an external per-root serialization; see contract 1 above. */
  externallySerialized: true
  /** Test-only fault injection: runs after immutable files exist, before the commit. */
  beforeCommit?: () => void
}

interface RevisionInput {
  /** Revision the client loaded. Missing is refused, never treated as "latest". */
  expectedRevision: string | null | undefined
  /**
   * SHA-256 of the inputs outside this namespace that the owning adapter binds
   * into the revision: the captured legacy inputs while no namespace exists, and
   * the inherited effective content otherwise. C defines how it is computed.
   */
  boundInputsDigest: string
}

export interface SavePromptInput extends RevisionInput {
  content: string
  intent: PromptSaveIntent
  savedModel: PromptSavedModel
  shippedBase: PromptShippedBase
  /** Digest of the text currently inherited by this target, when nothing is selected in it. */
  inheritedContentSha256?: string | null
}

export interface RestorePromptInput extends RevisionInput {
  versionId: string
}

export interface UnresolvedSnapshotInput extends RevisionInput {
  entries: Array<{ candidate: PromptCandidate; content: string; savedModel: PromptSavedModel }>
}

export interface PromptMutationResult {
  outcome: "published" | "noop"
  state: PromptNamespaceState
}

export class PromptStoreError extends Error {
  constructor(
    readonly code: PromptStoreErrorCode,
    message: string,
    /** The current readable state, on `PROMPT_CONFLICT`. */
    readonly current?: PromptNamespaceState,
  ) {
    super(message)
    this.name = "PromptStoreError"
  }
}

type Version = { metadata: PromptVersionMetadata; content: string }
type Committed = { pointer: PromptSelectionPointer; record: PromptSelectionRecord }
type NewVersion = { content: string; origin: PromptVersionOrigin; savedModel: PromptSavedModel; shippedBase: PromptShippedBase }
type SelectionDraft =
  | { kind: "version"; cause: "save" | "create-variant" | "restore"; versionId: string }
  | { kind: "inherit" | "shipped-default"; cause: "reset" }
  | { kind: "unresolved"; cause: "migration-unresolved"; snapshot: Array<{ candidate: PromptCandidate; versionId: string }> }

interface Resolved {
  rootReal: string
  rootId: string
  target: PromptNamespaceTarget
  key: string
  boundInputsDigest: string
}

function fail(code: PromptStoreErrorCode, message: string): never {
  throw new PromptStoreError(code, message)
}

function parse<S extends z.ZodTypeAny>(schema: S, value: unknown, label: string): z.infer<S> {
  const result = schema.safeParse(value)
  if (!result.success) return fail("PROMPT_INVALID_INPUT", `Invalid ${label}`)
  return result.data
}

const sha256 = (data: string | Buffer): string => crypto.createHash("sha256").update(data).digest("hex")

function namespaceKey(target: PromptNamespaceTarget): string {
  if (target.scope === "book" || target.candidate.kind === "generic") return target.family
  return `${target.family}__${target.candidate.modelKey}`
}

const candidateId = (candidate: PromptCandidate): string =>
  candidate.kind === "generic" ? "generic" : `model:${candidate.modelId}`

/** Two model ids that share a path-safe key are the same storage candidate. */
const candidateKey = (candidate: PromptCandidate): string => (candidate.kind === "generic" ? "" : candidate.modelKey)

const targetId =(target: PromptNamespaceTarget): string =>
  target.scope === "book" ? `book/${target.family}` : `global/${target.family}/${candidateId(target.candidate)}`

function resolve(root: PromptStoreRoot, target: unknown, boundInputsDigest: unknown): Resolved {
  const parsedTarget = parse(PromptNamespaceTarget, target, "prompt target")
  const rootId = parse(PromptRootId, root.rootId, "prompt root identity")
  let rootReal: string
  try {
    rootReal = fs.realpathSync(root.rootDir)
    if (!fs.statSync(rootReal).isDirectory()) throw new Error("not a directory")
  } catch {
    return fail("PROMPT_INVALID_INPUT", "Prompt override root is not an existing directory")
  }
  return {
    rootReal,
    rootId,
    target: parsedTarget,
    key: namespaceKey(parsedTarget),
    boundInputsDigest: parse(PromptSha256, boundInputsDigest, "bound inputs digest"),
  }
}

/**
 * Walks every component below the root without following links. A symlink or
 * special file anywhere under an otherwise valid root is refused, so no read or
 * write can leave the owning root (AC-10).
 */
function inspect(rootReal: string, parts: string[]): "missing" | "dir" | "file" {
  let current = rootReal
  let kind: "dir" | "file" = "dir"
  for (const part of parts) {
    if (kind !== "dir") return fail("PROMPT_PATH_UNSAFE", `Prompt store path crosses a file: ${parts.join("/")}`)
    current = path.join(current, part)
    let stat: fs.Stats
    try {
      stat = fs.lstatSync(current)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing"
      throw error
    }
    if (stat.isDirectory()) kind = "dir"
    else if (stat.isFile()) kind = "file"
    else return fail("PROMPT_PATH_UNSAFE", `Prompt store path is a link or special file: ${parts.join("/")}`)
  }
  return kind
}

function requireDir(rootReal: string, parts: string[]): string {
  if (inspect(rootReal, parts) !== "dir") fail("PROMPT_STORE_CORRUPT", `Missing prompt store directory: ${parts.join("/")}`)
  return path.join(rootReal, ...parts)
}

function readFile(rootReal: string, parts: string[]): Buffer {
  if (inspect(rootReal, parts) !== "file") fail("PROMPT_STORE_CORRUPT", `Missing prompt store file: ${parts.join("/")}`)
  return fs.readFileSync(path.join(rootReal, ...parts))
}

function readJson<S extends z.ZodTypeAny>(rootReal: string, parts: string[], schema: S): z.infer<S> {
  const bytes = readFile(rootReal, parts)
  try {
    return schema.parse(JSON.parse(bytes.toString("utf8")))
  } catch {
    return fail("PROMPT_STORE_CORRUPT", `Unreadable prompt store file: ${parts.join("/")}`)
  }
}

function readVersion(r: Resolved, versionId: string): Version {
  const dir = [PROMPT_STORE_DIR, r.key, VERSIONS_DIR]
  const metadata = readJson(r.rootReal, [...dir, `${versionId}.json`], PromptVersionMetadata)
  const bytes = readFile(r.rootReal, [...dir, `${versionId}.liquid`])
  if (metadata.versionId !== versionId || bytes.length !== metadata.byteLength || sha256(bytes) !== metadata.contentSha256) {
    fail("PROMPT_STORE_CORRUPT", `Prompt version does not match its recorded identity: ${versionId}`)
  }
  return { metadata, content: bytes.toString("utf8") }
}

/** Missing namespace → null (legacy). Present but incomplete or inconsistent → error, never legacy. */
function loadCommitted(r: Resolved): Committed | null {
  const ns = [PROMPT_STORE_DIR, r.key]
  const kind = inspect(r.rootReal, ns)
  if (kind === "missing") return null
  if (kind !== "dir") fail("PROMPT_STORE_CORRUPT", `Prompt namespace is not a directory: ${r.key}`)
  const marker = readJson(r.rootReal, [...ns, MARKER_FILE], PromptNamespaceMarker)
  if (targetId(marker.target) !== targetId(r.target)) {
    fail("PROMPT_CANDIDATE_COLLISION", `Prompt namespace ${r.key} belongs to ${targetId(marker.target)}`)
  }
  const pointer = readJson(r.rootReal, [...ns, POINTER_FILE], PromptSelectionPointer)
  const record = readJson(r.rootReal, [...ns, SELECTIONS_DIR, `${pointer.selectionId}.json`], PromptSelectionRecord)
  const foreignKind = r.target.scope === "book" ? "shipped-default" : "inherit"
  if (record.selectionId !== pointer.selectionId || record.generation !== pointer.generation || record.kind === foreignKind) {
    fail("PROMPT_STORE_CORRUPT", `Prompt selection does not match its pointer: ${r.key}`)
  }
  return { pointer, record }
}

function revisionOf(r: Resolved, committed: Committed | null): PromptRevision {
  const parts = committed
    ? [committed.record.kind, committed.pointer.generation, committed.pointer.selectionId]
    : ["legacy", 0, null]
  return `pr1-${sha256(JSON.stringify([PROMPT_STORE_FORMAT_VERSION, r.rootId, targetId(r.target), ...parts, r.boundInputsDigest]))}`
}

function stateOf(r: Resolved, committed: Committed | null): PromptNamespaceState {
  const revision = revisionOf(r, committed)
  if (!committed) return { state: "legacy", revision }
  const { record, pointer } = committed
  if (record.kind === "unresolved") {
    const snapshot = record.snapshot.map((entry) => ({ candidate: entry.candidate, ...readVersion(r, entry.versionId) }))
    return { state: "unresolved", revision, generation: pointer.generation, selection: record, snapshot }
  }
  const selected = record.kind === "version" ? readVersion(r, record.versionId) : null
  return { state: "materialized", revision, generation: pointer.generation, selection: record, selected }
}

/**
 * Gate-free read of one namespace. Runs no migration and enumerates no history.
 * A missing or corrupt marker, pointer, record or selected version is an error;
 * it is never reinterpreted as legacy or replaced by another version.
 */
export function readPromptNamespace(root: PromptStoreRoot, target: unknown, boundInputsDigest: string): PromptNamespaceState {
  const r = resolve(root, target, boundInputsDigest)
  return stateOf(r, loadCommitted(r))
}

/** Every retained version of a namespace, oldest first. Only for an explicit Versions request. */
export function listPromptVersions(root: PromptStoreRoot, target: unknown): PromptVersionMetadata[] {
  const r = resolve(root, target, "0".repeat(64))
  if (!loadCommitted(r)) return []
  const dir = requireDir(r.rootReal, [PROMPT_STORE_DIR, r.key, VERSIONS_DIR])
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => readVersion(r, name.slice(0, -".json".length)).metadata)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.versionId.localeCompare(b.versionId))
}

function writeExclusive(file: string, data: string | Buffer): void {
  // "wx" is O_CREAT|O_EXCL: it never replaces a file and never follows a link.
  const fd = fs.openSync(file, "wx", 0o644)
  try {
    fs.writeFileSync(fd, data)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
}

function syncDir(dir: string): void {
  if (process.platform === "win32") return // directories cannot be fsynced there
  const fd = fs.openSync(dir, "r")
  try {
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`

function writeVersion(versionsDir: string, version: NewVersion, createdAt: string): PromptVersionMetadata {
  const bytes = Buffer.from(version.content, "utf8")
  const metadata: PromptVersionMetadata = {
    format: PROMPT_STORE_FORMAT_VERSION,
    versionId: crypto.randomUUID(),
    contentSha256: sha256(bytes),
    byteLength: bytes.length,
    createdAt,
    origin: version.origin,
    savedModel: version.savedModel,
    shippedBase: version.shippedBase,
  }
  writeExclusive(path.join(versionsDir, `${metadata.versionId}.liquid`), bytes)
  writeExclusive(path.join(versionsDir, `${metadata.versionId}.json`), json(metadata))
  return metadata
}

/**
 * Writes immutable versions and one selection record, then commits: a directory
 * rename for a first namespace, an atomic pointer replacement otherwise. Success
 * is reported only after the result reads back through the normal reader.
 */
function publish(
  ctx: PromptStoreWriteContext,
  r: Resolved,
  committed: Committed | null,
  versions: NewVersion[],
  draft: (versionIds: string[]) => SelectionDraft,
): PromptMutationResult {
  const createdAt = new Date().toISOString()
  const ns = [PROMPT_STORE_DIR, r.key]
  let workDir: string
  if (committed) {
    workDir = requireDir(r.rootReal, ns)
    requireDir(r.rootReal, [...ns, VERSIONS_DIR])
    requireDir(r.rootReal, [...ns, SELECTIONS_DIR])
  } else {
    if (inspect(r.rootReal, [PROMPT_STORE_DIR]) === "missing") {
      fs.mkdirSync(path.join(r.rootReal, PROMPT_STORE_DIR))
      syncDir(r.rootReal)
    }
    const storeDir = requireDir(r.rootReal, [PROMPT_STORE_DIR])
    workDir = path.join(storeDir, `${STAGING_PREFIX}${crypto.randomUUID()}`)
    fs.mkdirSync(workDir)
    fs.mkdirSync(path.join(workDir, VERSIONS_DIR))
    fs.mkdirSync(path.join(workDir, SELECTIONS_DIR))
    const marker: PromptNamespaceMarker = { format: PROMPT_STORE_FORMAT_VERSION, target: r.target, createdAt }
    writeExclusive(path.join(workDir, MARKER_FILE), json(marker))
  }

  const versionIds = versions.map((version) => writeVersion(path.join(workDir, VERSIONS_DIR), version, createdAt).versionId)
  const record = PromptSelectionRecord.parse({
    format: PROMPT_STORE_FORMAT_VERSION,
    selectionId: crypto.randomUUID(),
    generation: (committed?.pointer.generation ?? 0) + 1,
    previousSelectionId: committed?.pointer.selectionId ?? null,
    createdAt,
    ...draft(versionIds),
  })
  writeExclusive(path.join(workDir, SELECTIONS_DIR, `${record.selectionId}.json`), json(record))
  const pointer: PromptSelectionPointer = {
    format: PROMPT_STORE_FORMAT_VERSION,
    generation: record.generation,
    selectionId: record.selectionId,
  }
  syncDir(path.join(workDir, VERSIONS_DIR))
  syncDir(path.join(workDir, SELECTIONS_DIR))

  if (committed) {
    const pending = path.join(workDir, `${POINTER_FILE}.${record.selectionId}.tmp`)
    writeExclusive(pending, json(pointer))
    ctx.beforeCommit?.()
    fs.renameSync(pending, path.join(workDir, POINTER_FILE))
    syncDir(workDir)
  } else {
    writeExclusive(path.join(workDir, POINTER_FILE), json(pointer))
    syncDir(workDir)
    ctx.beforeCommit?.()
    // Re-checked immediately before the rename; only the caller's serialization
    // keeps another writer from committing this namespace in between.
    if (inspect(r.rootReal, ns) !== "missing") fail("PROMPT_STORE_CORRUPT", `Prompt namespace appeared during publication: ${r.key}`)
    fs.renameSync(workDir, path.join(r.rootReal, ...ns))
    syncDir(path.join(r.rootReal, PROMPT_STORE_DIR))
  }

  const state = stateOf(r, loadCommitted(r))
  if (state.state === "legacy" || state.selection.selectionId !== record.selectionId) {
    fail("PROMPT_STORE_CORRUPT", `Published prompt selection is not readable: ${r.key}`)
  }
  return { outcome: "published", state }
}

/** Strict precondition: missing revision → 428-class, stale revision → 409-class with current state. */
function begin(ctx: PromptStoreWriteContext, target: unknown, input: RevisionInput) {
  if (ctx.externallySerialized !== true) fail("PROMPT_INVALID_INPUT", "Prompt mutations require an externally serialized caller")
  const r = resolve(ctx, target, input.boundInputsDigest)
  if (input.expectedRevision === undefined || input.expectedRevision === null || input.expectedRevision === "") {
    fail("PROMPT_REVISION_REQUIRED", "A loaded prompt revision is required")
  }
  const expected = parse(PromptRevision, input.expectedRevision, "prompt revision")
  const committed = loadCommitted(r)
  const state = stateOf(r, committed)
  if (state.revision !== expected) {
    throw new PromptStoreError("PROMPT_CONFLICT", "The prompt changed since it was loaded", state)
  }
  return { r, committed, state }
}

function parseContent(value: unknown): string {
  const content = parse(PromptTemplateContent, value, "prompt content")
  if (Buffer.from(content, "utf8").toString("utf8") !== content) fail("PROMPT_INVALID_INPUT", "Prompt content is not well-formed text")
  return content
}

/**
 * Save or explicit create-variant. An ordinary Save that changes neither the
 * effective bytes nor the selection state is a no-op. `create-variant`
 * materializes a missing target even when its bytes equal the inherited text.
 */
export function savePromptVersion(ctx: PromptStoreWriteContext, target: unknown, input: SavePromptInput): PromptMutationResult {
  const { r, committed, state } = begin(ctx, target, input)
  const content = parseContent(input.content)
  const intent = parse(PromptSaveIntent, input.intent, "save intent")
  const savedModel = parse(PromptSavedModel, input.savedModel, "saved model")
  const shippedBase = parse(PromptShippedBase, input.shippedBase, "shipped base")
  const inherited = parse(PromptSha256.nullish(), input.inheritedContentSha256, "inherited content digest")

  const digest = sha256(Buffer.from(content, "utf8"))
  if (state.state === "materialized" && state.selected) {
    if (state.selected.metadata.contentSha256 === digest) return { outcome: "noop", state }
  } else if (state.state !== "unresolved" && intent === "save" && inherited === digest) {
    return { outcome: "noop", state }
  }
  return publish(ctx, r, committed, [{ content, origin: intent, savedModel, shippedBase }], ([versionId]) => ({
    kind: "version",
    cause: intent,
    versionId: versionId!,
  }))
}

/** Selects a retained version through a new selection record; the version is never rewritten. */
export function restorePromptVersion(ctx: PromptStoreWriteContext, target: unknown, input: RestorePromptInput): PromptMutationResult {
  const { r, committed } = begin(ctx, target, input)
  const versionId = parse(PromptVersionMetadata.shape.versionId, input.versionId, "prompt version")
  if (!committed || inspect(r.rootReal, [PROMPT_STORE_DIR, r.key, VERSIONS_DIR, `${versionId}.json`]) !== "file") {
    fail("PROMPT_VERSION_NOT_FOUND", `Prompt version not found: ${versionId}`)
  }
  readVersion(r, versionId)
  return publish(ctx, r, committed, [], () => ({ kind: "version", cause: "restore", versionId }))
}

/** Use default: book → inherit, global → shipped default. Every saved version is retained. */
export function resetPromptSelection(ctx: PromptStoreWriteContext, target: unknown, input: RevisionInput): PromptMutationResult {
  const { r, committed, state } = begin(ctx, target, input)
  const kind = r.target.scope === "book" ? "inherit" : "shipped-default"
  if (state.state === "materialized" && state.selection.kind === kind) return { outcome: "noop", state }
  return publish(ctx, r, committed, [], () => ({ kind, cause: "reset" }))
}

/**
 * First publication of a family whose legacy copies have no single winner: retains
 * an immutable snapshot of the effective per-model selections. Legacy provenance
 * is recorded as unknown. Save, Restore or Use default resolves it later.
 */
export function publishUnresolvedSnapshot(
  ctx: PromptStoreWriteContext,
  target: unknown,
  input: UnresolvedSnapshotInput,
): PromptMutationResult {
  const { r, committed } = begin(ctx, target, input)
  if (committed) fail("PROMPT_INVALID_INPUT", "An unresolved snapshot can only be the first publication of a namespace")
  const entries = input.entries.map((entry) => ({
    candidate: parse(PromptCandidate, entry.candidate, "snapshot candidate"),
    content: parseContent(entry.content),
    savedModel: parse(PromptSavedModel, entry.savedModel, "saved model"),
  }))
  if (entries.length === 0 || new Set(entries.map((e) => candidateKey(e.candidate))).size !== entries.length) {
    fail("PROMPT_INVALID_INPUT", "Snapshot entries must name distinct candidates")
  }
  const versions = entries.map((entry): NewVersion => ({
    content: entry.content,
    origin: "legacy-snapshot",
    savedModel: entry.savedModel,
    shippedBase: { status: "unknown" },
  }))
  return publish(ctx, r, null, versions, (versionIds) => ({
    kind: "unresolved",
    cause: "migration-unresolved",
    snapshot: entries.map((entry, index) => ({ candidate: entry.candidate, versionId: versionIds[index]! })),
  }))
}
