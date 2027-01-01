/**
 * SPEC-0011 slice B1 (#1366): durable prompt-override storage primitives.
 *
 * It is deliberately not exported from the package index: production reaches it
 * only through `prompt-store-read.ts` (readers, C #1367) and the
 * `@adt/llm/internal/prompt-store` subpath, whose book writer adapter slice D
 * (#1368) uses for the activated `page_sectioning` family. It lives in `@adt/llm` so pipeline, API and CLI can all reach it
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
  MaterializePromptInput,
  PROMPT_STORE_FORMAT_VERSION,
  PromptLegacyCopySource,
  PromptLegacyEvidence,
  PromptLegacyEvidenceRef,
  PromptLegacyResolution,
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
  promptLegacyEvidenceCanonical,
  promptLegacyEvidenceKey,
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
type Committed = { marker: PromptNamespaceMarker; pointer: PromptSelectionPointer; record: PromptSelectionRecord }
type NewVersion = {
  content: string
  origin: PromptVersionOrigin
  savedModel: PromptSavedModel
  shippedBase: PromptShippedBase
  /** Only for a `legacy-snapshot` copy: the legacy file it was read from. */
  legacySource?: PromptLegacyCopySource
}
/**
 * Exactly the causes `PromptSelectionRecord` admits per kind. `retainedVersionIds`
 * is set only by the first publication of a materialization, never by B1's
 * save/restore/reset/unresolved drafts.
 */
type Retained = { retainedVersionIds?: string[]; legacyEvidence?: PromptLegacyEvidence; legacyEvidenceRef?: PromptLegacyEvidenceRef }
type SelectionDraft =
  | ({ kind: "version"; cause: "save" | "create-variant" | "restore" | "migration"; versionId: string } & Retained)
  | ({ kind: "inherit"; cause: "reset" | "migration" } & Retained)
  | { kind: "shipped-default"; cause: "reset" }
  | ({ kind: "unresolved"; cause: "migration-unresolved"; snapshot: PromptUnresolvedSnapshotEntry[] } & Retained)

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

/**
 * Reads only: nothing at all exists at the root path (`lstat` ENOENT, so not a
 * dangling link or anything else), so no namespace can exist there. Every other
 * condition, including an unreadable path, is left to `resolve`'s refusal.
 */
function rootAbsent(root: unknown): boolean {
  const { rootDir } = parse(PromptStoreRoot, root, "prompt store root")
  try {
    fs.lstatSync(rootDir)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
  }
}

/** The legacy state of a namespace whose root does not exist: the same revision an empty root gives. Touches nothing. */
function absentState(root: unknown, target: unknown, boundInputsDigest: unknown): PromptNamespaceState {
  const { rootDir, rootId } = parse(PromptStoreRoot, root, "prompt store root")
  const parsedTarget = parse(PromptNamespaceTarget, target, "prompt target")
  const digest = parse(PromptSha256, boundInputsDigest, "bound inputs digest")
  return stateOf({ rootReal: path.resolve(rootDir), rootId, target: parsedTarget, key: promptNamespaceKey(parsedTarget), boundInputsDigest: digest }, null)
}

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
  return { marker, pointer, record }
}

function revisionOf(r: Resolved, committed: Committed | null): PromptRevision {
  const parts = committed
    ? [committed.record.kind, committed.pointer.generation, committed.pointer.selectionId]
    : ["legacy", 0, null]
  return `pr1-${sha256(JSON.stringify([PROMPT_STORE_FORMAT_VERSION, r.rootId, targetId(r.target), ...parts, r.boundInputsDigest]))}`
}

/**
 * Both directions, on the generation-1 record: retained membership exists
 * exactly when the marker records legacy evidence (a D materialization).
 * Either without the other is corrupt, never reinterpreted.
 */
function requireMembershipMatchesMarker(r: Resolved, marker: PromptNamespaceMarker, first: PromptSelectionRecord): void {
  const hasMembership = "retainedVersionIds" in first && first.retainedVersionIds !== undefined
  if (hasMembership !== (marker.legacyEvidence !== undefined)) {
    fail("PROMPT_STORE_CORRUPT", `Prompt history membership does not match its namespace marker: ${r.key}`)
  }
}

/**
 * Authenticates evidence by recomputing its canonical digest: a self-declared
 * digest is never trusted, whichever file carries it.
 */
function requireAuthentic(r: Resolved, evidence: PromptLegacyEvidence): void {
  if (evidence.family !== r.target.family || sha256(Buffer.from(promptLegacyEvidenceCanonical(evidence.family, evidence.entries), "utf8")) !== evidence.digest) {
    fail("PROMPT_STORE_CORRUPT", `Recorded legacy evidence is not authentic: ${r.key}`)
  }
}

/** Evidence or a reference on a record requires a book family whose marker records evidence. */
function requireEvidenceScope(r: Resolved, marker: PromptNamespaceMarker, record: PromptSelectionRecord): void {
  if ((record.legacyEvidence || record.legacyEvidenceRef) && (r.target.scope !== "book" || !marker.legacyEvidence)) {
    fail("PROMPT_STORE_CORRUPT", `Legacy evidence outside a materialized book family: ${r.key}`)
  }
}

type Effective = { evidence?: PromptLegacyEvidence; selectionId?: string }

/**
 * SPEC-0011 slice D, divergence resolution: the evidence in effect for the current record, at a bounded
 * cost. The record's own (a resolution), else exactly one read of the carrier
 * its reference names, else the marker's. The carrier must be an older record
 * with that id carrying evidence whose recomputed digest equals both its own
 * field and the reference's; a reference is only ever copied from the current
 * committed record, so a stray or interrupted resolution file is never named.
 */
function effectiveEvidence(r: Resolved, committed: Committed): Effective {
  const { record, marker } = committed
  requireEvidenceScope(r, marker, record)
  if (record.legacyEvidence) {
    requireAuthentic(r, record.legacyEvidence)
    return { evidence: record.legacyEvidence, selectionId: record.selectionId }
  }
  const ref = record.legacyEvidenceRef
  if (ref) {
    const carrier = readSelection(r, ref.selectionId)
    if (carrier.selectionId !== ref.selectionId || !carrier.legacyEvidence || carrier.generation >= record.generation) {
      fail("PROMPT_STORE_CORRUPT", `Referenced legacy evidence is not a committed resolution: ${r.key}`)
    }
    requireAuthentic(r, carrier.legacyEvidence)
    if (carrier.legacyEvidence.digest !== ref.digest) fail("PROMPT_STORE_CORRUPT", `Referenced legacy evidence does not match its reference: ${r.key}`)
    return { evidence: carrier.legacyEvidence, selectionId: ref.selectionId }
  }
  if (marker.legacyEvidence) {
    requireAuthentic(r, marker.legacyEvidence)
    return { evidence: marker.legacyEvidence }
  }
  return {}
}

/** The reference every non-resolution publication after a resolution carries: copied from the current record only. */
function carriedRef(committed: Committed | null): PromptLegacyEvidenceRef | undefined {
  const record = committed?.record
  if (!record) return undefined
  if (record.legacyEvidence) return { selectionId: record.selectionId, digest: record.legacyEvidence.digest }
  return record.legacyEvidenceRef
}

function stateOf(r: Resolved, committed: Committed | null): PromptNamespaceState {
  if (committed && committed.record.generation === 1) requireMembershipMatchesMarker(r, committed.marker, committed.record)
  const effective = committed ? effectiveEvidence(r, committed) : {}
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
  if (state.state !== "legacy") {
    if (effective.evidence) state.legacyEvidence = effective.evidence
    if (effective.selectionId) state.legacyEvidenceSelectionId = effective.selectionId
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
  // The walk ended at generation 1, whose membership must match the marker. A later
  // record retains versions only as a resolution (schema).
  requireMembershipMatchesMarker(r, committed.marker, chain[chain.length - 1]!)
  // Ancestor defence: every reference names a resolution on this chain, with its digest.
  const onChain = new Map(chain.map((entry) => [entry.selectionId, entry]))
  for (const entry of chain) {
    requireEvidenceScope(r, committed.marker, entry)
    const ref = entry.legacyEvidenceRef
    if (!ref) continue
    const carrier = onChain.get(ref.selectionId)
    if (!carrier?.legacyEvidence || carrier.generation >= entry.generation || carrier.legacyEvidence.digest !== ref.digest) {
      fail("PROMPT_STORE_CORRUPT", `A legacy evidence reference names no resolution of this history: ${r.key}`)
    }
  }
  const ids = new Set<string>()
  for (const entry of chain.reverse()) {
    // Oldest first: a record's retained copies enter before its own selection, deduplicated.
    if ("retainedVersionIds" in entry) for (const id of entry.retainedVersionIds ?? []) ids.add(id)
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
  // A root that does not exist holds no namespace: legacy, read without any write.
  if (rootAbsent(root)) return absentState(root, target, boundInputsDigest)
  const r = resolve(root, target, boundInputsDigest)
  return stateOf(r, loadCommitted(r))
}

/**
 * Every version a committed selection of this namespace has referenced, in the
 * order it first entered the history. Only for an explicit Versions request: it
 * reads the whole selection chain and verifies each listed version's bytes.
 */
export function listPromptVersions(root: PromptStoreRoot, target: unknown): PromptVersionMetadata[] {
  if (rootAbsent(root)) return []
  const r = resolve(root, target, "0".repeat(64))
  const committed = loadCommitted(r)
  if (!committed) return []
  return committedVersionIds(r, committed).map((versionId) => readVersion(r, versionId).metadata)
}

/**
 * One committed version of this namespace with its verified bytes, or null when
 * the namespace has none by that id (never a version outside its history).
 * Gate-free and read-only, like `listPromptVersions`.
 */
export function readPromptVersion(root: PromptStoreRoot, target: unknown, versionId: string): { metadata: PromptVersionMetadata; content: string } | null {
  if (rootAbsent(root)) return null
  const r = resolve(root, target, "0".repeat(64))
  const committed = loadCommitted(r)
  if (!committed || !committedVersionIds(r, committed).includes(versionId)) return null
  return readVersion(r, versionId)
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
    ...(version.legacySource ? { legacySource: version.legacySource } : {}),
  }
  writeExclusive(path.join(versionsDir, `${metadata.versionId}.liquid`), bytes)
  writeExclusive(path.join(versionsDir, `${metadata.versionId}.json`), json(metadata))
  return metadata
}

/**
 * A publication's extras: the legacy evidence a first publication's marker
 * records, and a synchronous guard run immediately before the commit rename
 * (the namespace rename of a first publication, the pointer rename of a later
 * one). A guard that throws leaves nothing committed and its error is rethrown:
 * a first publication's staging directory is removed; a later publication's
 * pending pointer is removed and the committed pointer is untouched, so the
 * version and selection files it wrote stay unreferenced, which no reader and
 * no history walk ever opens. The guard cannot exclude a writer that ignores
 * the caller's serialization between its own last read and the rename.
 */
type PublicationExtras = { legacyEvidence?: PromptLegacyEvidence; beforeCommit?: () => void }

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
  first: PublicationExtras = {},
): PromptMutationResult {
  if (committed && first.legacyEvidence) fail("PROMPT_INVALID_INPUT", "Legacy evidence is recorded only by a first publication")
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
    const marker: PromptNamespaceMarker = {
      format: PROMPT_STORE_FORMAT_VERSION,
      target: r.target,
      createdAt,
      ...(first.legacyEvidence ? { legacyEvidence: first.legacyEvidence } : {}),
    }
    writeExclusive(path.join(workDir, MARKER_FILE), json(marker))
  }

  const versionIds = versions.map((version) => writeVersion(path.join(workDir, VERSIONS_DIR), version, createdAt).versionId)
  const record = PromptSelectionRecord.parse({
    format: PROMPT_STORE_FORMAT_VERSION,
    selectionId: crypto.randomUUID(),
    generation: (committed?.pointer.generation ?? 0) + 1,
    previousSelectionId: committed?.pointer.selectionId ?? null,
    createdAt,
    ...withCarriedRef(committed, draft(versionIds)),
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
    if (first.beforeCommit) {
      try {
        first.beforeCommit()
      } catch (error) {
        // Never committed: the pointer still names the previous selection; this call's files are unreferenced.
        try { fs.rmSync(pending, { force: true }) } catch { /* unreferenced either way */ }
        throw error
      }
    }
    fs.renameSync(pending, path.join(workDir, POINTER_FILE))
    syncDir(workDir)
  } else {
    writeExclusive(path.join(workDir, POINTER_FILE), json(pointer))
    syncDir(workDir)
    // Re-checked immediately before the rename; only the caller's serialization
    // keeps another writer from committing this namespace in between.
    if (inspect(r.rootReal, ns) !== "missing") fail("PROMPT_STORE_CORRUPT", `Prompt namespace appeared during publication: ${r.key}`)
    if (first.beforeCommit) {
      try {
        first.beforeCommit()
      } catch (error) {
        // Never committed: the staging directory is this call's own and referenced by nothing.
        // A failed removal leaves an unreferenced staging directory and must not replace the guard's refusal.
        try { fs.rmSync(workDir, { recursive: true, force: true }) } catch { /* unreferenced either way */ }
        throw error
      }
    }
    fs.renameSync(workDir, path.join(r.rootReal, ...ns))
    syncDir(path.join(r.rootReal, PROMPT_STORE_DIR))
  }

  const state = stateOf(r, loadCommitted(r))
  if (state.state === "legacy" || state.selection.selectionId !== record.selectionId) {
    fail("PROMPT_STORE_CORRUPT", `Published prompt selection is not readable: ${r.key}`)
  }
  return { outcome: "published", state }
}

/** A non-resolution record after a resolution references the evidence in effect; a resolution carries its own. */
function withCarriedRef(committed: Committed | null, draft: SelectionDraft): SelectionDraft {
  if (draft.kind === "shipped-default" || draft.legacyEvidence) return draft
  const ref = carriedRef(committed)
  return ref ? { ...draft, legacyEvidenceRef: ref } : draft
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

type Begun<I> = { r: Resolved; committed: Committed | null; state: PromptNamespaceState; input: I }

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
  return saveFrom(begin(ctx, target, rawInput, SavePromptInput), {})
}

function saveFrom(begun: Begun<SavePromptInput>, extras: PublicationExtras): PromptMutationResult {
  // A resolution is never a no-op: dispatched before every no-op branch.
  if (begun.input.legacyResolution !== undefined) return publishResolution(begun, begun.input.legacyResolution, { kind: "save", input: begun.input }, extras)
  const { r, committed, state, input } = begun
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
  return publish(r, committed, [version], ([versionId]) => ({ kind: "version", cause: input.intent, versionId: versionId! }), extras)
}

/**
 * Selects a version from the committed history through a new selection record;
 * the version is never rewritten. Restoring the already selected version still
 * publishes a new generation. An unreferenced version file is not restorable.
 */
export function restorePromptVersion(ctx: PromptStoreWriteContext, target: unknown, rawInput: RestorePromptInput): PromptMutationResult {
  return restoreFrom(begin(ctx, target, rawInput, RestorePromptInput), {})
}

function restoreFrom(begun: Begun<RestorePromptInput>, extras: PublicationExtras): PromptMutationResult {
  // Dispatched before the `versionId` narrowing: a resolution may restore one of its own copies.
  if (begun.input.legacyResolution !== undefined) return publishResolution(begun, begun.input.legacyResolution, { kind: "restore", input: begun.input }, extras)
  const { r, committed, input } = begun
  const { versionId } = input
  // The schema admits exactly one of `versionId` / `copy`, and `copy` only with a resolution.
  if (versionId === undefined) return fail("PROMPT_INVALID_INPUT", "A retained copy is restored only by the resolution that retains it")
  if (!committed || !committedVersionIds(r, committed).includes(versionId)) {
    fail("PROMPT_VERSION_NOT_FOUND", `Prompt version not found: ${versionId}`)
  }
  readVersion(r, versionId)
  return publish(r, committed, [], () => ({ kind: "version", cause: "restore", versionId }), extras)
}

/** Use default: book → inherit, global → shipped default. Every saved version is retained. */
export function resetPromptSelection(ctx: PromptStoreWriteContext, target: unknown, rawInput: ResetPromptInput): PromptMutationResult {
  return resetFrom(begin(ctx, target, rawInput, ResetPromptInput), {})
}

function resetFrom(begun: Begun<ResetPromptInput>, extras: PublicationExtras): PromptMutationResult {
  // A resolution is never a no-op: dispatched before the inherit / shipped-default no-op.
  if (begun.input.legacyResolution !== undefined) return publishResolution(begun, begun.input.legacyResolution, { kind: "reset" }, extras)
  const { r, committed, state } = begun
  const kind = r.target.scope === "book" ? "inherit" : "shipped-default"
  if (state.state === "materialized" && state.selection.kind === kind) return { outcome: "noop", state }
  return publish(r, committed, [], () => ({ kind, cause: "reset" }), extras)
}

/**
 * SPEC-0011 slice D (#1368): a managed Save, Restore or Use default of a book family
 * that slice D materialized (its marker records legacy evidence), with the adapter's
 * synchronous guard run immediately before the pointer rename. Any other target
 * or namespace (global, legacy, or a book namespace without marker evidence) is
 * refused with `PROMPT_INVALID_INPUT` before any write; the unguarded exports
 * keep their behaviour for every other consumer. A no-op never runs the guard,
 * since nothing is committed. Outcomes follow contract 4.
 */
export function mutateMaterializedBookFamily(
  ctx: PromptStoreWriteContext,
  target: unknown,
  kind: "save" | "restore" | "reset",
  rawInput: unknown,
  beforeCommit: () => void,
): PromptMutationResult {
  if (typeof beforeCommit !== "function") fail("PROMPT_INVALID_INPUT", "A commit guard must be a function")
  const guarded = <I>(begun: Begun<I>): Begun<I> => {
    if (begun.r.target.scope !== "book" || !begun.committed?.marker.legacyEvidence) {
      fail("PROMPT_INVALID_INPUT", "A commit guard applies only to a book family materialized from legacy evidence")
    }
    return begun
  }
  const extras: PublicationExtras = { beforeCommit }
  switch (kind) {
    case "save": return saveFrom(guarded(begin(ctx, target, rawInput, SavePromptInput)), extras)
    case "restore": return restoreFrom(guarded(begin(ctx, target, rawInput, RestorePromptInput)), extras)
    case "reset": return resetFrom(guarded(begin(ctx, target, rawInput, ResetPromptInput)), extras)
    default: return fail("PROMPT_INVALID_INPUT", "Only Save, Restore or Use default is a guarded managed change")
  }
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

type ResolutionAction =
  | { kind: "save"; input: SavePromptInput }
  | { kind: "restore"; input: RestorePromptInput }
  | { kind: "reset" }

/** Canonical form of one entry, for comparing a location's recorded fact between two evidences. */
const entryCanonical = (family: string, entry: PromptLegacyEvidence["entries"][number]): string => promptLegacyEvidenceCanonical(family, [entry])

/**
 * SPEC-0011 slice D, divergence resolution: an explicit managed Save, Restore or Use default that accepts
 * a detected legacy divergence. Never a no-op. Valid only for a committed book
 * family whose marker records evidence; the fresh evidence must be authentic,
 * of the target's family, and differ from the evidence in effect.
 *
 * Copies: exactly the new or changed locations' files. Every recorded file of
 * each such location must be copied (zero-byte included) with the bytes the
 * evidence records; a `versions` directory's other history files may be copied
 * too (the adapter lists them; completeness of that listing is the adapter's,
 * as for a first materialization). No copy is skipped as a duplicate of an
 * existing member. The record carries the evidence and one member per copy.
 */
function publishResolution(begun: Begun<unknown>, rawResolution: PromptLegacyResolution, action: ResolutionAction, extras: PublicationExtras): PromptMutationResult {
  const { r, committed } = begun
  if (r.target.scope !== "book" || !committed?.marker.legacyEvidence) {
    fail("PROMPT_INVALID_INPUT", "Only a materialized book family resolves legacy evidence")
  }
  const resolution = parse(PromptLegacyResolution, rawResolution, "legacy resolution")
  const evidence = resolution.legacyEvidence
  if (evidence.family !== r.target.family) fail("PROMPT_INVALID_INPUT", "The legacy evidence belongs to another family")
  if (sha256(Buffer.from(promptLegacyEvidenceCanonical(evidence.family, evidence.entries), "utf8")) !== evidence.digest) {
    fail("PROMPT_INVALID_INPUT", "The legacy evidence digest does not match its entries")
  }
  const effective = effectiveEvidence(r, committed).evidence!
  if (evidence.digest === effective.digest) fail("PROMPT_INVALID_INPUT", "The legacy evidence has not diverged from the evidence in effect")
  const before = new Map(effective.entries.map((entry) => [promptLegacyEvidenceKey(entry), entryCanonical(effective.family, entry)]))
  const changed = new Set(evidence.entries.filter((entry) => before.get(promptLegacyEvidenceKey(entry)) !== entryCanonical(evidence.family, entry)).map(promptLegacyEvidenceKey))
  const copied = new Set(resolution.copies.map((copy) => `${promptLegacyEvidenceKey(copy.source)}${copy.source.location === "versions" ? `/${copy.source.name}` : ""}`))
  for (const copy of resolution.copies) {
    if (!changed.has(promptLegacyEvidenceKey(copy.source))) fail("PROMPT_INVALID_INPUT", "A resolution copies only new or changed legacy locations")
    const fact = recordedFact(evidence, copy.source)
    const bytes = Buffer.from(copy.content, "utf8")
    if (fact && (bytes.length !== fact.byteLength || sha256(bytes) !== fact.sha256)) {
      fail("PROMPT_INVALID_INPUT", "A legacy copy does not match the bytes its evidence records")
    }
  }
  for (const entry of evidence.entries) {
    const key = promptLegacyEvidenceKey(entry)
    if (!changed.has(key)) continue
    const file = entry.location === "versions" ? entry.selection.file : entry
    if (file && !copied.has(entry.location === "versions" ? `${key}/${entry.selection.file!.name}` : key)) {
      fail("PROMPT_INVALID_INPUT", "A resolution must retain every recorded file of each changed legacy location")
    }
  }

  const versions: NewVersion[] = resolution.copies.map((copy) => ({
    content: copy.content,
    origin: "legacy-snapshot",
    savedModel: copy.savedModel,
    shippedBase: { status: "unknown" },
    legacySource: copy.source,
  }))
  let restoredVersionId: string | undefined
  if (action.kind === "save") {
    versions.push({ content: action.input.content, origin: "save", savedModel: action.input.savedModel, shippedBase: action.input.shippedBase })
  } else if (action.kind === "restore" && action.input.versionId !== undefined) {
    restoredVersionId = action.input.versionId
    if (!committedVersionIds(r, committed).includes(restoredVersionId)) fail("PROMPT_VERSION_NOT_FOUND", `Prompt version not found: ${restoredVersionId}`)
    readVersion(r, restoredVersionId)
  }
  const count = resolution.copies.length
  return publish(r, committed, versions, (ids): SelectionDraft => {
    const retained = { retainedVersionIds: ids.slice(0, count), legacyEvidence: evidence }
    switch (action.kind) {
      case "save": return { kind: "version", cause: "save", versionId: ids[ids.length - 1]!, ...retained }
      case "restore": return { kind: "version", cause: "restore", versionId: restoredVersionId ?? ids[action.input.copy!]!, ...retained }
      case "reset": return { kind: "inherit", cause: "reset", ...retained }
    }
  }, extras)
}

/** Bytes a copy's evidence records for it, or null for an unrecorded history file of a `versions` directory. */
function recordedFact(evidence: PromptLegacyEvidence, source: PromptLegacyCopySource): { sha256: string; byteLength: number } | null {
  const entry = evidence.entries.find((item) => promptLegacyEvidenceKey(item) === promptLegacyEvidenceKey(source))
  if (!entry) return fail("PROMPT_INVALID_INPUT", "A legacy copy names a location the evidence does not record")
  if (entry.location !== "versions") return entry
  const file = entry.selection.file
  return source.location === "versions" && file?.name === source.name ? file : null
}

/**
 * SPEC-0011 slice D (#1368): the first publication of one book family. Retains every
 * legacy copy as an immutable `legacy-snapshot` version (unknown shipped
 * provenance, its `legacySource`, empty files included), records the legacy
 * evidence in the marker, and commits exactly one generation-1 selection: the
 * migration result, or the user's first managed action with its own cause, so a
 * Save whose bytes equal the legacy winner still publishes as `save`.
 *
 * Valid only while the namespace is absent; it never replaces a selection and
 * never touches a legacy file. The evidence digest, its family, and each copy's
 * bytes where the evidence records them are verified here; the adapter owns the
 * observation itself, the completeness of the history it lists, and the guard.
 * Outcomes follow contract 4.
 */
export function materializePromptNamespace(
  ctx: PromptStoreWriteContext,
  target: unknown,
  rawInput: MaterializePromptInput,
  beforeCommit?: () => void,
): PromptMutationResult {
  const { r, committed, input } = begin(ctx, target, rawInput, MaterializePromptInput)
  if (committed) fail("PROMPT_INVALID_INPUT", "A namespace can be materialized only by its first publication")
  if (r.target.scope !== "book") fail("PROMPT_INVALID_INPUT", "Only a book family is materialized from legacy files")
  const evidence = input.legacyEvidence
  if (evidence.family !== r.target.family) fail("PROMPT_INVALID_INPUT", "The legacy evidence belongs to another family")
  if (sha256(Buffer.from(promptLegacyEvidenceCanonical(evidence.family, evidence.entries), "utf8")) !== evidence.digest) {
    fail("PROMPT_INVALID_INPUT", "The legacy evidence digest does not match its entries")
  }
  for (const copy of input.copies) {
    const fact = recordedFact(evidence, copy.source)
    const bytes = Buffer.from(copy.content, "utf8")
    if (fact && (bytes.length !== fact.byteLength || sha256(bytes) !== fact.sha256)) {
      fail("PROMPT_INVALID_INPUT", "A legacy copy does not match the bytes its evidence records")
    }
  }

  const versions: NewVersion[] = input.copies.map((copy) => ({
    content: copy.content,
    origin: "legacy-snapshot",
    savedModel: copy.savedModel,
    shippedBase: { status: "unknown" },
    legacySource: copy.source,
  }))
  const selection = input.selection
  if (selection.kind === "save") {
    versions.push({ content: selection.content, origin: "save", savedModel: selection.savedModel, shippedBase: selection.shippedBase })
  }
  const draft = (ids: string[]): SelectionDraft => {
    // Exactly one member per copy, in `copies` order; an appended `save` version is not a member.
    const retainedVersionIds = ids.slice(0, input.copies.length)
    return { ...selected(ids), retainedVersionIds }
  }
  const selected = (ids: string[]): Exclude<SelectionDraft, { kind: "shipped-default" }> => {
    switch (selection.kind) {
      case "migration-version": return { kind: "version", cause: "migration", versionId: ids[selection.copy]! }
      case "migration-inherit": return { kind: "inherit", cause: "migration" }
      case "migration-unresolved":
        return { kind: "unresolved", cause: "migration-unresolved", snapshot: selection.snapshot.map((entry) => ({ candidate: entry.candidate, versionId: ids[entry.copy]! })) }
      case "save": return { kind: "version", cause: "save", versionId: ids[ids.length - 1]! }
      case "restore": return { kind: "version", cause: "restore", versionId: ids[selection.copy]! }
      case "reset": return { kind: "inherit", cause: "reset" }
    }
  }
  return publish(r, null, versions, draft, { legacyEvidence: evidence, ...(beforeCommit ? { beforeCommit } : {}) })
}
