/**
 * SPEC-0011 slice B2 (#1366): the global prompt mutation adapter.
 *
 * INACTIVE and private to @adt/storage. Nothing in production imports this
 * module; it is not in the package barrel or the package.json exports map. C
 * (#1367) adds readers and D (#1368) chooses, provisions and activates the
 * global root. It supplies the external per-root serialization the B1
 * primitives (`@adt/llm` `prompt-store.ts`) require for a global root, by
 * reusing the global prompt writer gate unchanged. It adds no lock, wait
 * protocol, recovery rule or cleanup of its own. It mirrors the book prompt
 * adapter; only the root, its gate and the target differ.
 *
 * Contracts every caller must hold:
 *
 * 1. TWO IDENTITIES. `rootDir` is the physical directory: the gate admits a
 *    mutation for its canonical path, device and inode, and B1 publishes below
 *    that canonical path (`<root>/.prompt-store`). `rootId` is the logical
 *    identity B1 mixes into every revision. It selects, joins and grants no
 *    lock: one directory named with two ids is one lock and two revision spaces,
 *    and two directories sharing an id are two locks. A missing root, or one
 *    that is not a directory, is refused with `PROMPT_INVALID_INPUT` before any
 *    admission, for reads and mutations alike; nothing is created.
 *
 * 2. ONE ADMISSION, ONE PUBLICATION, NO WAITING. A mutation is admitted by
 *    `withGlobalPromptWriter` or refused with `GLOBAL_PROMPTS_BUSY`; contention
 *    is never queued or retried here. From admission to the primitive's
 *    read-back the call is synchronous. A call made in a scope that already
 *    holds this root (an outer `withGlobalPromptWriter`, or a `prepare` that
 *    calls `mutateGlobalPrompt` again) joins that admission: each call is its
 *    own publication, and the lease is released by the last scope to settle.
 *
 * 3. `prepare` RUNS INSIDE THE GATE, MUST BE SYNCHRONOUS, AND IS TRUSTED. It is
 *    where the caller computes the trusted digests (B1 contract 3) from the files
 *    as they are under the serialization. It must return exactly `{ kind, input }`
 *    as plain data; a thenable or any other top-level key is refused before this
 *    call writes anything. After `prepare` returns, the root is resolved again and
 *    must still be the admitted directory, then the writer witness is re-checked,
 *    immediately before the single primitive call. These are path-based checks:
 *    they do not exclude a replacement made between a check and the call that
 *    follows it. Whatever `prepare` does itself, including a nested mutation, is
 *    its own side effect and is not undone or accounted for here. A nested
 *    mutation that publishes makes the outer call's loaded revision stale, so
 *    the outer call then conflicts.
 *
 * 4. OUTCOMES. "Not committed" speaks only of this call's single primitive
 *    invocation, never of what `prepare` did. That invocation published nothing
 *    when the call throws `GLOBAL_PROMPTS_BUSY` as an admission refusal, or
 *    `PROMPT_INVALID_INPUT` or another of B1's five pre-write codes. EVERY
 *    `PROMPT_PATH_UNSAFE` IS AN UNKNOWN OUTCOME, including the one this adapter
 *    raises before the primitive runs. `GlobalPromptOutcomeUnknownError` means
 *    the lease could not be released after the primitive was invoked: it carries
 *    the primitive's result or error and the release failure, and it is never a
 *    busy refusal. A release that fails before the primitive was invoked is the
 *    gate's `GlobalPromptReleaseError`, carrying this call's refusal. In all of
 *    these cases, and for every other error (B1 contract 4), the caller MUST
 *    re-read the namespace before reporting or retrying. Nothing is rolled back.
 *
 * Reads take no gate, write nothing and clean nothing, so they stay available
 * while a writer is live, paused, dead or unverifiable.
 */
import fs from "node:fs"
import {
  GlobalPromptMutationEnvelope,
  GlobalPromptRoot,
  GlobalPromptTarget,
  type GlobalPromptMutation,
  type GlobalPromptMutationKind,
  type GlobalPromptOutcomeUnknownCode,
  type PromptMutationResult,
  type PromptNamespaceState,
  type PromptNamespaceTarget,
  type PromptStoreWriteContext,
  type PromptVersionMetadata,
} from "@adt/types"
import {
  PromptStoreError,
  listPromptVersions,
  publishUnresolvedSnapshot,
  readPromptNamespace,
  resetPromptSelection,
  restorePromptVersion,
  savePromptVersion,
} from "@adt/llm/internal/prompt-store"
import { GlobalPromptReleaseError, captureCurrentGlobalPromptWriter, withGlobalPromptWriter } from "./global-prompt-writer.js"

export { PromptStoreError }

/** What `prepare` may read while the global writer gate is held. */
export type GlobalPromptGate = Readonly<{ canonicalRootDir: string }>
export type GlobalPromptPrepare = (gate: GlobalPromptGate) => GlobalPromptMutation

type Settled = { result: PromptMutationResult } | { error: unknown }

/** The lease release failed after the storage primitive was invoked; see contract 4. */
export class GlobalPromptOutcomeUnknownError extends Error {
  readonly code: GlobalPromptOutcomeUnknownCode = "GLOBAL_PROMPT_OUTCOME_UNKNOWN"
  constructor(
    /** Why the global writer lease could not be released. Its evidence is retained on disk. */
    readonly releaseFailure: unknown,
    /** What the storage primitive itself reported before the release failed. */
    readonly mutation: Settled,
  ) {
    super("GLOBAL_PROMPT_OUTCOME_UNKNOWN: The global prompt change may or may not have been saved. Reload the prompt before retrying.")
    this.name = "GlobalPromptOutcomeUnknownError"
    this.cause = releaseFailure
  }
}

function fail(code: "PROMPT_INVALID_INPUT" | "PROMPT_PATH_UNSAFE", message: string): never {
  throw new PromptStoreError(code, message)
}

type Physical = { dir: string; dev: bigint; ino: bigint }

/** The root as the operating system resolves it now. Never creates it. */
function physical(rootDir: string): Physical {
  let dir: string
  let stat: fs.BigIntStats
  try {
    dir = fs.realpathSync.native(rootDir)
    stat = fs.lstatSync(dir, { bigint: true })
  } catch {
    return fail("PROMPT_INVALID_INPUT", "The global prompt folder does not exist")
  }
  if (!stat.isDirectory()) return fail("PROMPT_INVALID_INPUT", "The global prompt folder is not a directory")
  return { dir, dev: stat.dev, ino: stat.ino }
}

/** The admitted directory is still the one at its canonical path, by device and inode. */
function assertUnmoved(admitted: Physical): void {
  let current: Physical | undefined
  try { current = physical(admitted.dir) } catch { /* Refused below. */ }
  if (!current || current.dir !== admitted.dir || current.dev !== admitted.dev || current.ino !== admitted.ino) {
    fail("PROMPT_PATH_UNSAFE", "The global prompt folder changed")
  }
}

function parse(root: unknown, target: unknown): { rootDir: string; rootId: string; target: PromptNamespaceTarget } {
  const parsedRoot = GlobalPromptRoot.safeParse(root)
  const parsedTarget = GlobalPromptTarget.safeParse(target)
  if (!parsedRoot.success) return fail("PROMPT_INVALID_INPUT", "Invalid global prompt root")
  if (!parsedTarget.success) return fail("PROMPT_INVALID_INPUT", "Invalid global prompt target")
  const { family, candidate } = parsedTarget.data
  return { rootDir: physical(parsedRoot.data.rootDir).dir, rootId: parsedRoot.data.rootId, target: { scope: "global", family, candidate } }
}

/** Gate-free read of one global candidate. Takes no admission and writes nothing. */
export function readGlobalPromptNamespace(root: GlobalPromptRoot, target: GlobalPromptTarget, boundInputsDigest: string): PromptNamespaceState {
  const { rootDir, rootId, target: parsed } = parse(root, target)
  return readPromptNamespace({ rootDir, rootId }, parsed, boundInputsDigest)
}

/** Gate-free committed version history of one global candidate. Takes no admission and writes nothing. */
export function listGlobalPromptVersions(root: GlobalPromptRoot, target: GlobalPromptTarget): PromptVersionMetadata[] {
  const { rootDir, rootId, target: parsed } = parse(root, target)
  return listPromptVersions({ rootDir, rootId }, parsed)
}

/**
 * Runs `prepare` and refuses anything but a synchronous plain-data mutation of
 * exactly `{ kind, input }`. A rejected promise is marked handled so the refusal
 * cannot surface later as an unhandled rejection. The returned copy holds no
 * caller code, so nothing of the caller's runs between the final checks and
 * publication.
 */
function prepareMutation(prepare: GlobalPromptPrepare, gate: GlobalPromptGate): { kind: GlobalPromptMutationKind; input: unknown } {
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
    return fail("PROMPT_INVALID_INPUT", "The prompt mutation must be prepared synchronously inside the global writer gate")
  }
  let copy: unknown
  try {
    copy = structuredClone(prepared)
  } catch {
    return fail("PROMPT_INVALID_INPUT", "The prompt mutation must be plain data")
  }
  const envelope = GlobalPromptMutationEnvelope.safeParse(copy)
  if (!envelope.success) return fail("PROMPT_INVALID_INPUT", "The prompt mutation must be exactly a known kind and its input")
  return { kind: envelope.data.kind, input: envelope.data.input }
}

function publish(ctx: PromptStoreWriteContext, target: PromptNamespaceTarget, kind: GlobalPromptMutationKind, input: unknown): PromptMutationResult {
  switch (kind) {
    case "save": return savePromptVersion(ctx, target, input as never)
    case "restore": return restorePromptVersion(ctx, target, input as never)
    case "reset": return resetPromptSelection(ctx, target, input as never)
    case "unresolved-snapshot": return publishUnresolvedSnapshot(ctx, target, input as never)
  }
}

/**
 * Publishes at most one selection for one global candidate under the global
 * writer gate. `legacyRetentionVerified` is the caller's acknowledgement
 * required by B1; this adapter verifies no legacy history and migrates nothing.
 */
export function mutateGlobalPrompt(
  root: GlobalPromptRoot,
  target: GlobalPromptTarget,
  legacyRetentionVerified: true,
  prepare: GlobalPromptPrepare,
): PromptMutationResult {
  const { rootDir, rootId, target: parsed } = parse(root, target)
  if (legacyRetentionVerified !== true) fail("PROMPT_INVALID_INPUT", "Legacy history retention must be verified by the caller")
  if (typeof prepare !== "function") fail("PROMPT_INVALID_INPUT", "A prepare callback is required")

  const progress = { invoked: false, settled: undefined as Settled | undefined }
  const run = (): PromptMutationResult => {
    const witness = captureCurrentGlobalPromptWriter(rootDir)
    const admitted = physical(witness.canonicalRootDir)
    const { kind, input } = prepareMutation(prepare, Object.freeze({ canonicalRootDir: witness.canonicalRootDir }))
    // `prepare` is caller code: re-establish the root's identity, then ownership, after it.
    assertUnmoved(admitted)
    const ctx: PromptStoreWriteContext = { rootDir: admitted.dir, rootId, externallySerialized: true, legacyRetentionVerified: true }
    witness.assertActive()
    progress.invoked = true
    return publish(ctx, parsed, kind, input)
  }

  try {
    // The operation never throws and never returns a promise, so an error from
    // the gate is either a refused admission or a failed lease release.
    withGlobalPromptWriter(rootDir, () => {
      try {
        progress.settled = { result: run() }
      } catch (error) {
        progress.settled = { error }
      }
    })
  } catch (gateFailure) {
    const settled = progress.settled
    if (progress.invoked && settled) throw new GlobalPromptOutcomeUnknownError(gateFailure, settled)
    // Refused before the primitive ran, which therefore published nothing. The
    // release failure outranks the refusal it interrupted, and carries it.
    if (settled && gateFailure instanceof GlobalPromptReleaseError) throw new GlobalPromptReleaseError(gateFailure.releaseFailure, settled)
    throw gateFailure
  }
  const settled = progress.settled
  if (!settled) throw new Error("Global prompt mutation did not run")
  if ("error" in settled) throw settled.error
  return settled.result
}
