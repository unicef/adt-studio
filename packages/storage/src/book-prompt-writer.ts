/**
 * SPEC-0011 slice B2 (#1366): book-only prompt writer adapter.
 *
 * It is reachable only through the `@adt/storage/internal/book-prompt-writer`
 * subpath and is kept out of the package index. Its one production consumer is
 * the book prompt family service (`book-prompt-family.ts`), which slice D
 * (#1368) uses for the activated `page_sectioning` family. It supplies the external per-root serialization the B1 primitives
 * (`@adt/llm` `prompt-store.ts`) require, for a book's `<book>/prompts` root
 * only, by reusing the existing book writer admission unchanged. It adds no
 * lock, wait protocol, recovery rule or cleanup of its own.
 *
 * Contracts every caller must hold:
 *
 * 1. ONE ADMISSION, ONE PUBLICATION, NO WAITING. A mutation is admitted by
 *    `withBookWriter` or refused with `BOOK_BUSY`; contention is never queued or
 *    retried here. From admission to the primitive's read-back the call is
 *    synchronous, so no other async context of this process can interleave, and
 *    no other process is admitted while this one's lease is live.
 *
 *    A call made inside a scope that already holds this book's writer (an outer
 *    `withBookWriter`, or a `prepare` that calls `mutateBookPrompt` again) joins
 *    that admission instead of taking a new one: each such call is its own
 *    publication, and the lease is released by the outermost scope, not here.
 *
 * 2. `prepare` RUNS INSIDE THE GATE, MUST BE SYNCHRONOUS, AND IS TRUSTED. It is
 *    where the caller computes the trusted digests (B1 contract 3) from the
 *    files as they are under the serialization. It must return exactly
 *    `{ kind, input }` as plain data; a thenable or any other top-level key is
 *    refused before this call writes anything. The writer witness, the identity
 *    (device and inode) of the prompts directory and its containment are
 *    re-checked after `prepare` returns, immediately before the single primitive
 *    call. `prepare` is caller code holding the gate: whatever it does itself,
 *    including a nested mutation of the same family, is its own side effect and
 *    is not undone or accounted for here. A nested mutation that publishes makes
 *    the outer call's loaded revision stale, so the outer call then conflicts.
 *
 * 3. OUTCOMES. "Not committed" below speaks only of this call's single primitive
 *    invocation, never of what `prepare` did. That invocation published nothing
 *    when the call throws `BOOK_BUSY`, or `PROMPT_INVALID_INPUT` or another of
 *    B1's five pre-write codes. EVERY `PROMPT_PATH_UNSAFE` IS AN UNKNOWN OUTCOME,
 *    including the ones this adapter raises before the primitive runs: the error
 *    carries no provenance, B1 can raise the same code after its commit rename,
 *    and a caller must not infer which it was. `BookPromptOutcomeUnknownError`
 *    means the lease could not be released after the primitive was invoked: it
 *    carries the primitive's result or error and the release failure. In both
 *    cases, and for every other error (B1 contract 4), the caller MUST re-read
 *    the namespace before reporting or retrying. None is reported as success.
 *
 * 4. A MISSING `<book>/prompts` IS REFUSED, for reads and mutations alike. This
 *    adapter creates no directory; C and D own that case.
 *
 * Reads take no gate, write nothing and clean nothing, so they stay available
 * while a writer is live, paused, dead or unverifiable.
 */
import fs from "node:fs"
import path from "node:path"
import {
  BookPromptMutationEnvelope,
  BookPromptRoot,
  PromptFamilyName,
  type BookPromptMutation,
  type BookPromptMutationKind,
  type BookPromptOutcomeUnknownCode,
  type PromptMutationResult,
  type PromptNamespaceState,
  type PromptNamespaceTarget,
  type PromptStoreWriteContext,
  type PromptVersionMetadata,
} from "@adt/types"
import {
  PromptStoreError,
  listPromptVersions,
  materializePromptNamespace,
  mutateMaterializedBookFamily,
  publishUnresolvedSnapshot,
  readPromptNamespace,
  readPromptVersion,
  resetPromptSelection,
  restorePromptVersion,
  savePromptVersion,
} from "@adt/llm/internal/prompt-store"
import { captureCurrentBookWriter, withBookWriter } from "./book-writer.js"

export { PromptStoreError }

const PROMPTS_DIR = "prompts"

/** What `prepare` may read while the book writer gate is held. */
export type BookPromptGate = Readonly<{ canonicalBookDir: string; promptsDir: string }>
export type BookPromptPrepare = (gate: BookPromptGate) => BookPromptMutation
/**
 * Synchronous re-check run inside the gate immediately before the commit
 * rename: the namespace rename of a `materialize`, or the pointer rename of a
 * `save`, `restore` or `reset` of a book family materialized from legacy
 * evidence (the primitive refuses the guard on any other namespace before
 * writing). Throwing refuses the publication with nothing committed. It cannot
 * exclude a writer that ignores the book writer gate (a released pre-D build)
 * between its last read and the rename.
 */
export type BookPromptCommitGuard = (gate: BookPromptGate) => void

type Settled = { result: PromptMutationResult } | { error: unknown }

/** The lease release failed after the storage primitive was invoked; see contract 3. */
export class BookPromptOutcomeUnknownError extends Error {
  readonly code: BookPromptOutcomeUnknownCode = "BOOK_PROMPT_OUTCOME_UNKNOWN"
  constructor(
    /** Why the book writer lease could not be released. Its evidence is retained on disk. */
    readonly releaseFailure: unknown,
    /** What the storage primitive itself reported before the release failed. */
    readonly mutation: Settled,
  ) {
    super("BOOK_PROMPT_OUTCOME_UNKNOWN: The prompt change may or may not have been saved. Reload the prompt before retrying.")
    this.name = "BookPromptOutcomeUnknownError"
    this.cause = releaseFailure
  }
}

function fail(code: "PROMPT_INVALID_INPUT" | "PROMPT_PATH_UNSAFE", message: string): never {
  throw new PromptStoreError(code, message)
}

function parseRoot(root: unknown, family: unknown): { bookDir: string; rootId: string; target: PromptNamespaceTarget } {
  const parsedRoot = BookPromptRoot.safeParse(root)
  const parsedFamily = PromptFamilyName.safeParse(family)
  if (!parsedRoot.success) return fail("PROMPT_INVALID_INPUT", "Invalid book prompt root")
  if (!parsedFamily.success) return fail("PROMPT_INVALID_INPUT", "Invalid prompt family")
  let bookDir: string
  let isDirectory: boolean
  try {
    bookDir = fs.realpathSync(parsedRoot.data.bookDir)
    isDirectory = fs.statSync(bookDir).isDirectory()
  } catch {
    return fail("PROMPT_INVALID_INPUT", "Book directory does not exist")
  }
  if (!isDirectory) return fail("PROMPT_INVALID_INPUT", "The book path is not a directory")
  return { bookDir, rootId: parsedRoot.data.rootId, target: { scope: "book", family: parsedFamily.data } }
}

type PromptsDir = { dir: string; dev: bigint; ino: bigint }

/**
 * `<canonical book>/prompts`, only when it is a real directory whose canonical
 * path is exactly that one (so not a link or a file) and whose name is stored in
 * the book directory as exactly `prompts`. The stored name is read from the
 * directory listing: on a filesystem that ignores case `lstat` and `realpath`
 * both answer for a stored `Prompts` and keep the spelling they were given, and
 * history written there would be unreachable once the book is copied to a
 * filesystem that respects case.
 * Everything below it is walked link-free by the primitives themselves.
 *
 * With `admitted`, the directory seen before `prepare`, it must first still be
 * that same directory by device and inode, so a real directory swapped in under
 * the same name is refused; containment is then established again.
 */
function containedPromptsDir(canonicalBookDir: string, admitted?: PromptsDir): PromptsDir {
  const dir = path.join(canonicalBookDir, PROMPTS_DIR)
  let stat: fs.BigIntStats
  try {
    stat = fs.lstatSync(dir, { bigint: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    if (admitted) return fail("PROMPT_PATH_UNSAFE", "The book prompts directory changed")
    return fail("PROMPT_INVALID_INPUT", "This book has no prompts directory")
  }
  if (admitted && (stat.dev !== admitted.dev || stat.ino !== admitted.ino)) {
    return fail("PROMPT_PATH_UNSAFE", "The book prompts directory changed")
  }
  if (!stat.isDirectory() || fs.realpathSync(dir) !== dir || !fs.readdirSync(canonicalBookDir).includes(PROMPTS_DIR)) {
    return fail("PROMPT_PATH_UNSAFE", "The book prompts directory is not a real directory at its canonical path")
  }
  return { dir, dev: stat.dev, ino: stat.ino }
}

/**
 * Under the caller's lease only: creates `<book>/prompts` when nothing at all
 * exists at that name (`lstat` ENOENT). Returns whether it created it. Any
 * other condition (a link, a file, an unreadable or read-only volume) is left
 * to `containedPromptsDir` or propagates; it is never treated as absence.
 */
function createAbsentPromptsDir(canonicalBookDir: string): boolean {
  const dir = path.join(canonicalBookDir, PROMPTS_DIR)
  try {
    fs.lstatSync(dir)
    return false
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  try {
    fs.mkdirSync(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false
    throw error
  }
  return true
}

/** Removes a directory this mutation created when nothing was kept in it. */
function removeIfEmpty(dir: string): void {
  try {
    fs.rmdirSync(dir)
  } catch {
    // Not empty (something was published or staged there) or already gone: leave it.
  }
}

/** `<canonical book>/prompts` for a gate-free read, or the absent path when nothing exists there (no namespace). */
function readablePromptsDir(canonicalBookDir: string): string {
  const dir = path.join(canonicalBookDir, PROMPTS_DIR)
  try {
    fs.lstatSync(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return dir
    throw error
  }
  return containedPromptsDir(canonicalBookDir).dir
}

/** Gate-free read of one book family. Takes no admission and writes nothing. */
export function readBookPromptNamespace(root: BookPromptRoot, family: string, boundInputsDigest: string): PromptNamespaceState {
  const { bookDir, rootId, target } = parseRoot(root, family)
  return readPromptNamespace({ rootDir: readablePromptsDir(bookDir), rootId }, target, boundInputsDigest)
}

/** Gate-free committed version history of one book family. Takes no admission and writes nothing. */
export function listBookPromptVersions(root: BookPromptRoot, family: string): PromptVersionMetadata[] {
  const { bookDir, rootId, target } = parseRoot(root, family)
  return listPromptVersions({ rootDir: readablePromptsDir(bookDir), rootId }, target)
}

/** Gate-free read of one committed version of one book family (verified bytes), or null. Writes nothing. */
export function readBookPromptVersion(root: BookPromptRoot, family: string, versionId: string): { metadata: PromptVersionMetadata; content: string } | null {
  const { bookDir, rootId, target } = parseRoot(root, family)
  return readPromptVersion({ rootDir: readablePromptsDir(bookDir), rootId }, target, versionId)
}

/**
 * Runs `prepare` and refuses anything but a synchronous plain-data mutation of
 * exactly `{ kind, input }`.
 * A rejected promise is marked handled so the refusal cannot surface later as
 * an unhandled rejection. The returned copy holds no caller code, so nothing of
 * the caller's can run between the final witness check and publication.
 */
function prepareMutation(prepare: BookPromptPrepare, gate: BookPromptGate): { kind: BookPromptMutationKind; input: unknown } {
  const prepared: unknown = prepare(gate)
  if ((typeof prepared !== "object" && typeof prepared !== "function") || prepared === null) {
    return fail("PROMPT_INVALID_INPUT", "The prompt mutation was not prepared")
  }
  let then: unknown
  try {
    then = (prepared as { then?: unknown }).then
  } catch {
    return fail("PROMPT_INVALID_INPUT", "The prompt mutation could not be inspected")
  }
  if (typeof then === "function") {
    try {
      then.call(prepared, undefined, () => {})
    } catch { /* Refused below either way. */ }
    return fail("PROMPT_INVALID_INPUT", "The prompt mutation must be prepared synchronously inside the book writer gate")
  }
  let copy: unknown
  try {
    copy = structuredClone(prepared)
  } catch {
    return fail("PROMPT_INVALID_INPUT", "The prompt mutation must be plain data")
  }
  // Strict at the top level only. `input` is validated by the primitive, which
  // keeps a missing revision (`PROMPT_REVISION_REQUIRED`) distinct from invalid input.
  const envelope = BookPromptMutationEnvelope.safeParse(copy)
  if (!envelope.success) return fail("PROMPT_INVALID_INPUT", "The prompt mutation must be exactly a known kind and its input")
  return { kind: envelope.data.kind, input: envelope.data.input }
}

function publish(
  ctx: PromptStoreWriteContext,
  target: PromptNamespaceTarget,
  kind: BookPromptMutationKind,
  input: unknown,
  beforeCommit: (() => void) | undefined,
): PromptMutationResult {
  if (beforeCommit && (kind === "save" || kind === "restore" || kind === "reset")) {
    return mutateMaterializedBookFamily(ctx, target, kind, input, beforeCommit)
  }
  switch (kind) {
    case "save": return savePromptVersion(ctx, target, input as never)
    case "restore": return restorePromptVersion(ctx, target, input as never)
    case "reset": return resetPromptSelection(ctx, target, input as never)
    case "unresolved-snapshot": return publishUnresolvedSnapshot(ctx, target, input as never)
    case "materialize": return materializePromptNamespace(ctx, target, input as never, beforeCommit)
  }
}

/**
 * Publishes at most one selection for one book family under the book writer
 * gate. `legacyRetentionVerified` is the caller's acknowledgement required by
 * B1; this adapter verifies no legacy history itself. Only a `materialize`
 * mutation retains legacy copies. `beforeCommit` is accepted for `materialize`
 * and for a managed change of a D-materialized family, never for an
 * `unresolved-snapshot`.
 */
export function mutateBookPrompt(
  root: BookPromptRoot,
  family: string,
  legacyRetentionVerified: true,
  prepare: BookPromptPrepare,
  beforeCommit?: BookPromptCommitGuard,
): PromptMutationResult {
  const { bookDir, rootId, target } = parseRoot(root, family)
  if (legacyRetentionVerified !== true) fail("PROMPT_INVALID_INPUT", "Legacy history retention must be verified by the caller")
  if (typeof prepare !== "function") fail("PROMPT_INVALID_INPUT", "A prepare callback is required")
  if (beforeCommit !== undefined && typeof beforeCommit !== "function") fail("PROMPT_INVALID_INPUT", "A commit guard must be a function")

  const progress = { invoked: false, settled: undefined as Settled | undefined }
  const run = (): PromptMutationResult => {
    const witness = captureCurrentBookWriter(bookDir)
    // The only place `<book>/prompts` is created: under this lease, when nothing
    // at all exists there, for a first materialization. Reads never create it.
    const created = createAbsentPromptsDir(witness.canonicalBookDir)
    let kept = false
    try {
      const admitted = containedPromptsDir(witness.canonicalBookDir)
      const { kind, input } = prepareMutation(prepare, Object.freeze({ canonicalBookDir: witness.canonicalBookDir, promptsDir: admitted.dir }))
      if (created && kind !== "materialize") fail("PROMPT_INVALID_INPUT", "This book has no prompts directory")
      // `prepare` is caller code: re-establish the directory's identity, its containment and ownership after it.
      containedPromptsDir(witness.canonicalBookDir, admitted)
      const result = publishAdmitted(witness, admitted, kind, input)
      kept = true
      return result
    } finally {
      if (created && !kept) removeIfEmpty(path.join(witness.canonicalBookDir, PROMPTS_DIR))
    }
  }
  const publishAdmitted = (witness: ReturnType<typeof captureCurrentBookWriter>, admitted: PromptsDir, kind: BookPromptMutationKind, input: unknown): PromptMutationResult => {
    const ctx: PromptStoreWriteContext = { rootDir: admitted.dir, rootId, externallySerialized: true, legacyRetentionVerified: true }
    if (beforeCommit && kind === "unresolved-snapshot") {
      fail("PROMPT_INVALID_INPUT", "A commit guard applies only to a materialization or a managed change of a materialized family")
    }
    const gate = Object.freeze({ canonicalBookDir: witness.canonicalBookDir, promptsDir: admitted.dir })
    witness.assertActive()
    progress.invoked = true
    return publish(ctx, target, kind, input, beforeCommit && (() => beforeCommit(gate)))
  }

  try {
    // The operation never throws and never returns a promise, so an error from
    // `withBookWriter` is either a refused admission or a failed lease release.
    withBookWriter(bookDir, () => {
      try {
        progress.settled = { result: run() }
      } catch (error) {
        progress.settled = { error }
      }
    })
  } catch (gateFailure) {
    const settled = progress.settled
    if (progress.invoked && settled) throw new BookPromptOutcomeUnknownError(gateFailure, settled)
    // Refused before the primitive ran, which therefore published nothing. The release
    // failure outranks the refusal it interrupted, which is kept as its cause.
    if (settled && "error" in settled && gateFailure instanceof Error && gateFailure.cause === undefined) {
      gateFailure.cause = settled.error
    }
    throw gateFailure
  }
  const settled = progress.settled
  if (!settled) throw new Error("Book prompt mutation did not run")
  if ("error" in settled) throw settled.error
  return settled.result
}
