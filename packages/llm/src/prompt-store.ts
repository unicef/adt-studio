/**
 * SPEC-0011 slice B1 (#1366): durable prompt-override storage primitives.
 *
 * INACTIVE. Nothing in production imports this module and it is deliberately not
 * exported from the package index. C (#1367) adds readers, D (#1368) activates
 * mutations. It lives in `@adt/llm` so pipeline, API and CLI can all reach it
 * without importing an API service; roots arrive as parameters. Every exported
 * input, root and result shape is a Zod schema in `@adt/types`; each call parses
 * its whole input against it before touching the filesystem.
 *
 * Four contracts every caller must hold until later slices replace them:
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
 * Before publication, the adapter must verify retention of all legacy history
 * and acknowledge it with `legacyRetentionVerified: true`. B1 does not migrate
 * that history; D must supply this guarantee before activating any caller.
 *
 * 2. ROOT IDENTITY COMES FROM THE OWNING ADAPTER. `rootId` is mixed into every
 *    revision and never stored in, or derived from, the root's files or physical
 *    path. A copied root (recovered global copy, duplicated or imported book)
 *    therefore produces the same revisions as its source whenever the adapter
 *    supplies the same identity for both, and this module cannot tell them
 *    apart. C/D must supply a distinct identity for each activated root so a
 *    root switch invalidates loaded editor revisions.
 *
 * 3. DIGESTS ARE TRUSTED ADAPTER INPUT. `boundInputsDigest` feeds both the
 *    current revision and its comparison with `expectedRevision`, and
 *    `currentEffectiveContentSha256` decides whether a Save is a no-op. This
 *    module cannot check either against anything. The adapter MUST compute both
 *    from the files it resolves at mutation time, inside its serialization. A
 *    digest echoed back from the client makes the legacy revision binding and the
 *    no-op check verify nothing. Only `expectedRevision` comes from the client.
 *
 * 4. A THROWN MUTATION CAN STILL HAVE COMMITTED. These refusals are raised before
 *    anything is written and mean "not committed": `PROMPT_REVISION_REQUIRED`,
 *    `PROMPT_CONFLICT`, `PROMPT_INVALID_INPUT`, `PROMPT_VERSION_NOT_FOUND`,
 *    `PROMPT_VARIANT_EXISTS`. Every other error has an UNKNOWN outcome: a raw
 *    filesystem error (including Windows `EPERM`/`EBUSY` on the pointer rename),
 *    `PROMPT_STORE_CORRUPT`, `PROMPT_PATH_UNSAFE` or `PROMPT_CANDIDATE_COLLISION`
 *    can surface after the commit rename, from the directory sync or the
 *    read-back. The caller must re-read the namespace before reporting failure
 *    or retrying, and retry only with the re-read revision; an identical Save is
 *    then a no-op, so the retry cannot duplicate a version.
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
 * `<namespace>` is `<family>` for a book family or the global generic candidate,
 * and `<family>__<sha256 of the exact model id>` for a global model variant. The
 * hash keeps the name path-safe and identical on case-insensitive filesystems
 * without folding model ids that differ only by case or punctuation into one
 * namespace. The marker records the exact target, and every read compares it
 * with the requested target, so a namespace is never served to another identity.
 *
 * A namespace is committed only by renaming a fully prepared `.staging-*`
 * directory into place, so its marker and first selection appear together. Only
 * the record named by `current.json` is ever current, and history is only what
 * the chain of selection records behind it references. Version and selection
 * files written by an interrupted or failed publication stay unreferenced: they
 * are never selected, listed or restorable, whatever they contain.
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type { z } from "zod"
import {
  PROMPT_STORE_FORMAT_VERSION,
  PromptMutationResult,
  PromptNamespaceMarker,
  PromptNamespaceState,
  PromptNamespaceTarget,
  PromptRevision,
  PromptSelectionPointer,
  PromptSelectionRecord,
  PromptSha256,
  PromptStoreErrorCode,
  PromptStoreRoot,
  PromptStoreWriteContext,
  PromptVersionMetadata,
  PromptVersionOrigin,
  PromptSavedModel,
  PromptShippedBase,
  PromptUnresolvedSnapshotEntry,
  ResetPromptInput,
  RestorePromptInput,
  SavePromptInput,
  UnresolvedSnapshotInput,
  promptCandidateId,
} from "@adt/types"

export const PROMPT_STORE_DIR = ".prompt-store"
const MARKER_FILE = "namespace.json"
const POINTER_FILE = "current.json"
const VERSIONS_DIR = "versions"
const SELECTIONS_DIR = "selections"
const STAGING_PREFIX = ".staging-"

export class PromptStoreError extends Error {
  constructor(
    readonly code: PromptStoreErrorCode,
    message: string,
    /** The current readable state, on `PROMPT_CONFLICT` and `PROMPT_VARIANT_EXISTS`. */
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
  | { kind: "unresolved"; cause: "migration-unresolved"; snapshot: PromptUnresolvedSnapshotEntry[] }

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

/**
 * Directory name of a target's namespace. Collision-safe: a model variant is
 * keyed by the SHA-256 of its exact id, never by a lossy path-safe rendering.
 */
export function promptNamespaceKey(target: PromptNamespaceTarget): string {
  if (target.scope === "book" || target.candidate.kind === "generic") return target.family
  return `${target.family}__${sha256(Buffer.from(target.candidate.modelId, "utf8"))}`
}

/** Exact identity of a target; model ids are compared byte for byte. */
const targetId = (target: PromptNamespaceTarget): string =>
  target.scope === "book" ? `book/${target.family}` : `global/${target.family}/${promptCandidateId(target.candidate)}`

function resolve(root: unknown, target: unknown, boundInputsDigest: unknown): Resolved {
  const { rootDir, rootId } = parse(PromptStoreRoot, root, "prompt store root")
  const parsedTarget = parse(PromptNamespaceTarget, target, "prompt target")
  const digest = parse(PromptSha256, boundInputsDigest, "bound inputs digest")
  let rootReal: string
  try {
    rootReal = fs.realpathSync(rootDir)
    if (!fs.statSync(rootReal).isDirectory()) throw new Error("not a directory")
  } catch {
    return fail("PROMPT_INVALID_INPUT", "Prompt override root is not an existing directory")
  }
  return { rootReal, rootId, target: parsedTarget, key: promptNamespaceKey(parsedTarget), boundInputsDigest: digest }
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

const readSelection = (r: Resolved, selectionId: string): PromptSelectionRecord =>
  readJson(r.rootReal, [PROMPT_STORE_DIR, r.key, SELECTIONS_DIR, `${selectionId}.json`], PromptSelectionRecord)

/** A global namespace holds one candidate, so its snapshot is exactly that candidate. */
function snapshotFitsTarget(target: PromptNamespaceTarget, candidates: Array<{ candidate: PromptUnresolvedSnapshotEntry["candidate"] }>): boolean {
  if (target.scope === "book") return true
  return candidates.length === 1 && promptCandidateId(candidates[0]!.candidate) === promptCandidateId(target.candidate)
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
  const record = readSelection(r, pointer.selectionId)
  const foreignKind = r.target.scope === "book" ? "shipped-default" : "inherit"
  if (
    record.selectionId !== pointer.selectionId ||
    record.generation !== pointer.generation ||
    record.kind === foreignKind ||
    (record.kind === "unresolved" && !snapshotFitsTarget(r.target, record.snapshot))
  ) {
    fail("PROMPT_STORE_CORRUPT", `Prompt selection does not match its pointer or target: ${r.key}`)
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
  let state: PromptNamespaceState
  if (!committed) {
    state = { state: "legacy", revision }
  } else if (committed.record.kind === "unresolved") {
    const record = committed.record
    const snapshot = record.snapshot.map((entry) => ({ candidate: entry.candidate, ...readVersion(r, entry.versionId) }))
    state = { state: "unresolved", revision, generation: committed.pointer.generation, selection: record, snapshot }
  } else {
    const record = committed.record
    const selected = record.kind === "version" ? readVersion(r, record.versionId) : null
    state = { state: "materialized", revision, generation: committed.pointer.generation, selection: record, selected }
  }
  // The exported state schema is the contract C and D read: never hand out a state it rejects.
  const checked = PromptNamespaceState.safeParse(state)
  if (!checked.success) return fail("PROMPT_STORE_CORRUPT", `Prompt namespace state is inconsistent: ${r.key}`)
  return checked.data
}

/**
 * Version ids of the committed history, oldest first, found only by following
 * `previousSelectionId` back from the current record. Files that no committed
 * selection references (an interrupted or failed publication, a stray file)
 * are never opened, so they cannot break or enter the history.
 */
function committedVersionIds(r: Resolved, committed: Committed): string[] {
  const chain: PromptSelectionRecord[] = []
  let record = committed.record
  for (;;) {
    chain.push(record)
    if (record.previousSelectionId === null) {
      if (record.generation !== 1) fail("PROMPT_STORE_CORRUPT", `Prompt selection history is broken: ${r.key}`)
      break
    }
    const previous = readSelection(r, record.previousSelectionId)
    // The generation strictly decreases, so a cycle cannot loop.
    if (previous.selectionId !== record.previousSelectionId || previous.generation !== record.generation - 1) {
      fail("PROMPT_STORE_CORRUPT", `Prompt selection history is broken: ${r.key}`)
    }
    record = previous
  }
  const ids = new Set<string>()
  for (const entry of chain.reverse()) {
    if (entry.kind === "version") ids.add(entry.versionId)
    else if (entry.kind === "unresolved") for (const item of entry.snapshot) ids.add(item.versionId)
  }
  return [...ids]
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

/**
 * Every version a committed selection of this namespace has referenced, in the
 * order it first entered the history. Only for an explicit Versions request: it
 * reads the whole selection chain and verifies each listed version's bytes.
 */
export function listPromptVersions(root: PromptStoreRoot, target: unknown): PromptVersionMetadata[] {
  const r = resolve(root, target, "0".repeat(64))
  const committed = loadCommitted(r)
  if (!committed) return []
  return committedVersionIds(r, committed).map((versionId) => readVersion(r, versionId).metadata)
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
 * is reported only after the result reads back through the normal reader. An
 * error raised from the commit rename onwards has an unknown outcome (contract 4).
 */
function publish(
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
    fs.renameSync(pending, path.join(workDir, POINTER_FILE))
    syncDir(workDir)
  } else {
    writeExclusive(path.join(workDir, POINTER_FILE), json(pointer))
    syncDir(workDir)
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

/**
 * Validates the whole call before any filesystem access, then enforces the
 * strict precondition: missing revision → 428-class, stale revision → 409-class
 * with the current state.
 */
function begin<S extends z.ZodType<{ expectedRevision: string; boundInputsDigest: string }, z.ZodTypeDef, unknown>>(
  ctx: unknown,
  target: unknown,
  rawInput: unknown,
  schema: S,
) {
  const { rootDir, rootId } = parse(PromptStoreWriteContext, ctx, "prompt store write context (an externally serialized caller is required)")
  if (typeof rawInput !== "object" || rawInput === null) fail("PROMPT_INVALID_INPUT", "Invalid prompt mutation input")
  const expected = (rawInput as { expectedRevision?: unknown }).expectedRevision
  if (expected === undefined || expected === null || expected === "") {
    fail("PROMPT_REVISION_REQUIRED", "A loaded prompt revision is required")
  }
  const input: z.infer<S> = parse(schema, rawInput, "prompt mutation input")
  const r = resolve({ rootDir, rootId }, target, input.boundInputsDigest)
  const committed = loadCommitted(r)
  const state = stateOf(r, committed)
  if (state.revision !== input.expectedRevision) {
    throw new PromptStoreError("PROMPT_CONFLICT", "The prompt changed since it was loaded", state)
  }
  return { r, committed, state, input }
}

/**
 * Save or explicit create-variant.
 *
 * `save`: a no-op when the bytes equal the selected version, or, with nothing
 * selected, the adapter-supplied current effective content. Saving an
 * unresolved family always publishes, since that resolves it.
 *
 * `create-variant`: only for a global model target with no namespace, which it
 * materializes even when the bytes equal the inherited text. The adapter must
 * also have established that no legacy file exists for that variant (bound in
 * the legacy revision). On an existing namespace it never publishes: identical
 * selected bytes are a no-op (a retry), anything else is `PROMPT_VARIANT_EXISTS`
 * carrying the current state, so a retry cannot replace an edit.
 */
export function savePromptVersion(ctx: PromptStoreWriteContext, target: unknown, rawInput: SavePromptInput): PromptMutationResult {
  const { r, committed, state, input } = begin(ctx, target, rawInput, SavePromptInput)
  const digest = sha256(Buffer.from(input.content, "utf8"))
  const selected = state.state === "materialized" ? state.selected : null

  if (input.intent === "create-variant") {
    if (r.target.scope !== "global" || r.target.candidate.kind !== "model") {
      fail("PROMPT_INVALID_INPUT", "Only a global model variant can be created")
    }
    if (committed) {
      if (selected?.metadata.contentSha256 === digest) return { outcome: "noop", state }
      throw new PromptStoreError("PROMPT_VARIANT_EXISTS", "This prompt variant already exists; it was not overwritten", state)
    }
  } else if (selected) {
    if (selected.metadata.contentSha256 === digest) return { outcome: "noop", state }
  } else if (state.state !== "unresolved" && input.currentEffectiveContentSha256 === digest) {
    return { outcome: "noop", state }
  }

  const version: NewVersion = { content: input.content, origin: input.intent, savedModel: input.savedModel, shippedBase: input.shippedBase }
  return publish(r, committed, [version], ([versionId]) => ({ kind: "version", cause: input.intent, versionId: versionId! }))
}

/**
 * Selects a version from the committed history through a new selection record;
 * the version is never rewritten. Restoring the already selected version still
 * publishes a new generation. An unreferenced version file is not restorable.
 */
export function restorePromptVersion(ctx: PromptStoreWriteContext, target: unknown, rawInput: RestorePromptInput): PromptMutationResult {
  const { r, committed, input } = begin(ctx, target, rawInput, RestorePromptInput)
  const { versionId } = input
  if (!committed || !committedVersionIds(r, committed).includes(versionId)) {
    fail("PROMPT_VERSION_NOT_FOUND", `Prompt version not found: ${versionId}`)
  }
  readVersion(r, versionId)
  return publish(r, committed, [], () => ({ kind: "version", cause: "restore", versionId }))
}

/** Use default: book → inherit, global → shipped default. Every saved version is retained. */
export function resetPromptSelection(ctx: PromptStoreWriteContext, target: unknown, rawInput: ResetPromptInput): PromptMutationResult {
  const { r, committed, state } = begin(ctx, target, rawInput, ResetPromptInput)
  const kind = r.target.scope === "book" ? "inherit" : "shipped-default"
  if (state.state === "materialized" && state.selection.kind === kind) return { outcome: "noop", state }
  return publish(r, committed, [], () => ({ kind, cause: "reset" }))
}

/**
 * First publication of a family whose legacy copies have no single winner: retains
 * an immutable snapshot of the effective per-model selections. Legacy provenance
 * is recorded as unknown. Save, Restore or Use default resolves it later. A book
 * family may snapshot several distinct candidates; a global namespace holds one
 * candidate, so its snapshot must be exactly that candidate.
 */
export function publishUnresolvedSnapshot(
  ctx: PromptStoreWriteContext,
  target: unknown,
  rawInput: UnresolvedSnapshotInput,
): PromptMutationResult {
  const { r, committed, input } = begin(ctx, target, rawInput, UnresolvedSnapshotInput)
  if (committed) fail("PROMPT_INVALID_INPUT", "An unresolved snapshot can only be the first publication of a namespace")
  const { entries } = input
  if (!snapshotFitsTarget(r.target, entries)) {
    fail("PROMPT_INVALID_INPUT", "A global snapshot must hold exactly the target's own candidate")
  }
  const versions = entries.map((entry): NewVersion => ({
    content: entry.content,
    origin: "legacy-snapshot",
    savedModel: entry.savedModel,
    shippedBase: { status: "unknown" },
  }))
  return publish(r, null, versions, (versionIds) => ({
    kind: "unresolved",
    cause: "migration-unresolved",
    snapshot: entries.map((entry, index) => ({ candidate: entry.candidate, versionId: versionIds[index]! })),
  }))
}
