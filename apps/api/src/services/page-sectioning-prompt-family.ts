/**
 * SPEC-0011 slice D (#1368): the API's one seam to the book prompt
 * family service, for the one activated family (`page_sectioning`). Every
 * other prompt name, a custom Sectioning prompt name and every sibling
 * included, keeps its legacy handler unchanged.
 *
 * Wire: the `@adt/types` prompt-family wire (`prompt-family-wire.ts`).
 * Every value below is built from the store's own results and parsed with those
 * schemas before it is returned; nothing here defines a wire shape of its own.
 * - Reads: `PromptFamilyReadMetadata` (`revision` and `family` of one coherent
 *   read, beside that read's prompt content).
 * - Writes: `publication` is the write's own outcome. Published: the receipt
 *   from `done.result.state` and the admitted request, plus the same call's
 *   `postCommit`. Noop: the store's unchanged state under the presented
 *   revision, plus the same call's real `postCommit`. Refused / unknown: under
 *   `details.publication`; `expectedRevision` only when a valid one was
 *   presented. A later read is carried beside, never as the receipt.
 * - Restore: a `PromptFamilyRestoreTarget` (a committed version, or a legacy
 *   file at any location) mapped again inside the writer gate by exact
 *   identity; a gone target is refused, with no same-name fallback.
 */
import path from "node:path"
import { PromptInputUnavailableError } from "@adt/llm"
import {
  ACTIVATED_BOOK_PROMPT_FAMILY,
  BookPromptOutcomeUnknownError,
  BookPromptFamilyConflictError,
  BookPromptFamilyUnavailableError,
  BookPromptRestoreTargetNotFoundError,
  PromptStoreError,
  admitBookPromptFamilyOnce,
  captureBookPrompts,
  listBookPromptVersions,
  materializeBookPromptFamily,
  mutateBookPromptFamily,
  readBookPromptFamily,
  readBookPromptRestoreCandidates,
  readBookPromptRestorePreview,
  readBookPromptVersion,
  sameBookPromptLegacySource,
  type BookPromptAdmission,
  type BookPromptCapture,
  type BookPromptFamilyChange,
  type BookPromptFamilyContext,
  type BookPromptFamilyRead,
} from "@adt/storage/internal/book-prompt-family"
import {
  DEFAULT_BASE_PROMPT_MODEL_ID,
  PromptFamilyFailedOutcome,
  PromptFamilyReadMetadata,
  PromptFamilyReadState,
  PromptFamilyRestoreInventory,
  PromptFamilyRestorePreview,
  PromptFamilySettledOutcome,
  PromptFamilyWriteErrorBody,
  PromptFamilyWriteSuccessMetadata,
  type BookPromptRoot,
  type MaterializeSelection,
  type PromptFamilyOperation,
  type PromptFamilyRequestContext,
  type PromptFamilyRestoreTarget,
  type PromptFamilySelectionSummary,
  type PromptNamespaceState,
  type PromptVersionMetadata,
} from "@adt/types"

export { ACTIVATED_BOOK_PROMPT_FAMILY, captureBookPrompts, type BookPromptCapture }

export const isActivatedPromptFamily = (name: string): boolean => name === ACTIVATED_BOOK_PROMPT_FAMILY

export function familyRoot(booksDir: string, label: string): BookPromptRoot {
  return { bookDir: path.join(path.resolve(booksDir), label), rootId: label }
}

/** The revision is per effective model: a read and the write presenting its revision pass the same one. */
export function familyContext(promptsDir: string, effectiveModelId: string, basePromptModelId: string | undefined): BookPromptFamilyContext {
  return { promptsRoot: promptsDir, modelId: effectiveModelId, basePromptModelId: basePromptModelId ?? DEFAULT_BASE_PROMPT_MODEL_ID }
}

export function readFamily(root: BookPromptRoot, context: BookPromptFamilyContext): BookPromptFamilyRead {
  return readBookPromptFamily(root, ACTIVATED_BOOK_PROMPT_FAMILY, context)
}

export function familyVersions(root: BookPromptRoot): PromptVersionMetadata[] {
  return listBookPromptVersions(root, ACTIVATED_BOOK_PROMPT_FAMILY)
}

/** A committed version's verified bytes (the store checks its recorded digest and length); a listed version that is gone is corrupt. */
export function familyVersionContent(root: BookPromptRoot, versionId: string): string {
  const version = readBookPromptVersion(root, ACTIVATED_BOOK_PROMPT_FAMILY, versionId)
  if (!version) throw new PromptStoreError("PROMPT_STORE_CORRUPT", `A listed version is missing: ${versionId}`)
  return version.content
}

/**
 * One coherent read: `build` derives the response content from the read, and a
 * second read must report the same revision, else the read fails closed
 * (`changed-during-read`) and no revision is issued. So a body's content and its
 * `revision` / `family` always come from the same observation.
 */
export function readFamilyCoherently<T>(root: BookPromptRoot, context: BookPromptFamilyContext, build: (read: BookPromptFamilyRead) => T): { read: BookPromptFamilyRead; value: T } {
  const read = readFamily(root, context)
  const value = build(read)
  if (readFamily(root, context).state.revision !== read.state.revision) {
    throw new BookPromptFamilyUnavailableError(ACTIVATED_BOOK_PROMPT_FAMILY, "changed-during-read", ".")
  }
  return { read, value }
}

function selectionSummary(state: Exclude<PromptNamespaceState, { state: "legacy" }>): PromptFamilySelectionSummary {
  const selection = state.selection
  const base = { selectionId: selection.selectionId, generation: selection.generation }
  switch (selection.kind) {
    case "version":
      if (selection.cause === "create-variant") throw new PromptStoreError("PROMPT_STORE_CORRUPT", "A book family has no variant selection")
      return { kind: "version", ...base, cause: selection.cause, versionId: selection.versionId }
    case "inherit": return { kind: "inherit", ...base, cause: selection.cause }
    case "unresolved": return { kind: "unresolved", ...base, cause: selection.cause }
    case "shipped-default": throw new PromptStoreError("PROMPT_STORE_CORRUPT", "A book family has no shipped-default selection")
  }
}

/** `PromptFamilyReadState` of one observation: the state and its divergence fields as that observation found them. */
export function familyReadState(
  context: PromptFamilyRequestContext,
  observation: Pick<BookPromptFamilyRead, "state" | "diverged" | "differingKeys" | "outsideChanges">,
): PromptFamilyReadState {
  const state = observation.state
  return PromptFamilyReadState.parse({
    context,
    revision: state.revision,
    state: state.state,
    generation: state.state === "legacy" ? 0 : state.generation,
    selection: state.state === "legacy" ? null : selectionSummary(state),
    diverged: observation.diverged,
    differingKeys: [...observation.differingKeys],
    outsideChanges: observation.outsideChanges.map((change) => ({ source: change.source, sha256: change.sha256, byteLength: change.byteLength })),
    // The unresolved record's snapshot, verbatim: no candidate is marked as chosen.
    ...(state.state === "unresolved" ? { candidates: state.selection.snapshot } : {}),
  })
}

/** The read metadata a read body carries beside its content, validated. */
export function familyReadMetadata(context: PromptFamilyRequestContext, read: BookPromptFamilyRead): PromptFamilyReadMetadata {
  const family = familyReadState(context, read)
  return PromptFamilyReadMetadata.parse({ revision: family.revision, family })
}

/** What one managed write asks for, from the route's validated body. */
export type FamilyWrite =
  | { kind: "save"; content: string; savedModel: string | null }
  | { kind: "reset" }
  | { kind: "restore"; target: PromptFamilyRestoreTarget }

/** The admitted request a write's outcome names: its context, operation and the revision it presented (absent when none was). */
export interface FamilyWriteRequest {
  readonly context: PromptFamilyRequestContext
  readonly operation: PromptFamilyOperation
  readonly expectedRevision?: string
}

export type FamilyWriteOutcome =
  | { status: "settled"; publication: PromptFamilySettledOutcome }
  | { status: "failed"; httpStatus: 400 | 404 | 409 | 428 | 500; publication: PromptFamilyFailedOutcome }

export type FamilyWriteFailure = Extract<FamilyWriteOutcome, { status: "failed" }>

const UNKNOWN = "The prompt change may or may not have been saved. Reload the prompt before retrying."

/** A refusal of `request`: known not published. `differingKeys` is the write's own in-gate observation, when it has one. */
export function familyRefusal(request: FamilyWriteRequest, httpStatus: 400 | 404 | 409 | 428, code: string, error: string, differingKeys?: readonly string[]): FamilyWriteFailure {
  return {
    status: "failed",
    httpStatus,
    publication: PromptFamilyFailedOutcome.parse({
      outcome: "refused",
      request: request.context,
      operation: request.operation,
      ...(request.expectedRevision !== undefined ? { expectedRevision: request.expectedRevision } : {}),
      code,
      error,
      ...(differingKeys ? { differingKeys: [...differingKeys] } : {}),
    }),
  }
}

function familyUnknown(request: FamilyWriteRequest, code: string): FamilyWriteFailure {
  return {
    status: "failed",
    httpStatus: 500,
    publication: PromptFamilyFailedOutcome.parse({
      outcome: "unknown",
      request: request.context,
      operation: request.operation,
      ...(request.expectedRevision !== undefined ? { expectedRevision: request.expectedRevision } : {}),
      code,
      error: UNKNOWN,
    }),
  }
}

/**
 * One managed write of the family. A legacy family's first managed action is
 * its first publication (`materialize`, with the user's own cause); a
 * committed family's is a managed change. The outcome is built from the
 * store's own result of this call; a receipt that cannot be built and
 * validated from it is `unknown`, never synthesized.
 */
export function writeFamily(
  root: BookPromptRoot,
  context: BookPromptFamilyContext,
  request: FamilyWriteRequest & { expectedRevision: string },
  write: FamilyWrite,
  acceptLegacyChanges: boolean,
): FamilyWriteOutcome {
  const expectedRevision = request.expectedRevision
  let done: { result: { outcome: "published" | "noop"; state: PromptNamespaceState }; postCommit: { status: "matched" | "diverged" | "failed" } }
  let current: BookPromptFamilyRead
  try {
    current = readFamily(root, context)
  } catch {
    // Before any write: known not published.
    return familyRefusal(request, 409, "BOOK_PROMPT_FAMILY_UNAVAILABLE", "The book's prompt files cannot be read safely. Nothing was saved.")
  }
  try {
    if (current.state.state === "legacy") {
      const select = (legacy: { copies: readonly { source: Parameters<typeof sameBookPromptLegacySource>[0] }[] }): MaterializeSelection => {
        switch (write.kind) {
          case "save": return { kind: "save", content: write.content, savedModel: write.savedModel, shippedBase: { status: "unknown" } }
          case "reset": return { kind: "reset" }
          case "restore": {
            if (write.target.kind === "version") throw new PromptStoreError("PROMPT_VERSION_NOT_FOUND", "That saved version no longer exists")
            // Mapped again inside the gate, from the writer's own fresh observation, by exact identity.
            const wanted = write.target.source
            const copy = legacy.copies.findIndex((item) => sameBookPromptLegacySource(item.source, wanted))
            if (copy < 0) throw new PromptStoreError("PROMPT_CONFLICT", "The prompt files changed since they were loaded. Nothing was saved.")
            return { kind: "restore", copy }
          }
        }
      }
      done = materializeBookPromptFamily(root, ACTIVATED_BOOK_PROMPT_FAMILY, context, expectedRevision, select)
    } else {
      const accept = acceptLegacyChanges ? { acceptLegacyChanges: true as const } : {}
      let change: BookPromptFamilyChange
      if (write.kind === "save") change = { kind: "save", content: write.content, savedModel: write.savedModel, shippedBase: { status: "unknown" }, ...accept }
      else if (write.kind === "reset") change = { kind: "reset", ...accept }
      else if (write.target.kind === "version") change = { kind: "restore", versionId: write.target.versionId, ...accept }
      else change = { kind: "restore", legacySource: write.target.source, acceptLegacyChanges: true }
      done = mutateBookPromptFamily(root, ACTIVATED_BOOK_PROMPT_FAMILY, context, expectedRevision, change)
    }
  } catch (error) {
    return refusalOf(request, error)
  }
  // From here the store returned: the outcome is what it reported. A receipt that fails validation is unknown.
  const admitted = { ...request.context, operation: request.operation, expectedRevision }
  const state = done.result.state
  const parsed = PromptFamilySettledOutcome.safeParse(
    done.result.outcome === "published"
      ? {
          outcome: "published",
          receipt: { request: admitted, committedRevision: state.revision, selection: state.state === "legacy" ? null : selectionSummary(state) },
          postCommit: done.postCommit.status,
        }
      : {
          outcome: "noop",
          request: admitted,
          // A no-op passed the in-gate check that nothing diverged (a resolution is never a no-op), so the
          // in-gate observation has no differing keys; the same call's re-observation is `postCommit`.
          state: familyReadState(request.context, { state, diverged: false, differingKeys: [], outsideChanges: [] }),
          postCommit: done.postCommit.status,
        },
  )
  if (!parsed.success) return familyUnknown(request, "PROMPT_OUTCOME_UNKNOWN")
  return { status: "settled", publication: parsed.data }
}

function refusalOf(request: FamilyWriteRequest, error: unknown): FamilyWriteOutcome {
  if (error instanceof BookPromptOutcomeUnknownError) return familyUnknown(request, error.code)
  if (error instanceof BookPromptFamilyConflictError) {
    if (error.conflict === "diverged") {
      // The explicit acceptance is the only resolution; a plain retry is refused again (the client offers the acceptance).
      return familyRefusal(request, 409, "PROMPT_LEGACY_DIVERGED", "This prompt was changed outside this version of ADT Studio. Nothing was saved. Review the outside change and accept it explicitly to continue.", error.differingKeys)
    }
    // Nothing to accept any more, or the chosen outside file is gone: a plain conflict, never a divergence.
    return familyRefusal(request, 409, "PROMPT_CONFLICT", error.conflict === "settled"
      ? "The outside change is no longer there. Nothing was saved. Reload the prompt before saving again."
      : "That outside file is no longer available to restore. Nothing was saved. Reload the prompt and choose again.")
  }
  if (error instanceof BookPromptFamilyUnavailableError) return familyRefusal(request, 409, error.code, "The book's prompt files cannot be read safely. Nothing was saved.")
  if (error instanceof PromptStoreError) {
    switch (error.code) {
      case "PROMPT_REVISION_REQUIRED": return familyRefusal(request, 428, error.code, "Reload the prompt before saving: a loaded revision is required.")
      case "PROMPT_CONFLICT": return familyRefusal(request, 409, error.code, "The prompt changed since it was loaded. Nothing was saved.")
      case "PROMPT_VERSION_NOT_FOUND": return familyRefusal(request, 404, error.code, "That saved version no longer exists")
      case "PROMPT_INVALID_INPUT": return familyRefusal(request, 400, error.code, error.message.slice(0, 4096) || "Invalid input")
      // Corrupt store, unsafe path or anything from the commit on: the outcome is not known.
      default: return familyUnknown(request, error.code)
    }
  }
  return familyUnknown(request, "PROMPT_OUTCOME_UNKNOWN")
}

/** A 2xx write body: the later read's content and metadata (both absent when that read failed) beside `publication`. Validated. */
export function familySuccessBody(publication: PromptFamilySettledOutcome, later: ({ revision: string; family: PromptFamilyReadState } & Record<string, unknown>) | undefined): Record<string, unknown> {
  const body = { ...(later ?? {}), publication }
  PromptFamilyWriteSuccessMetadata.parse(body)
  return body
}

/** An error write body: `details` holds only the outcome and, when that separate read succeeded, `current`. Validated. */
export function familyErrorBody(publication: PromptFamilyFailedOutcome, current: ({ revision: string; family: PromptFamilyReadState } & Record<string, unknown>) | undefined) {
  const body = { error: publication.error, code: publication.code, details: { publication, ...(current ? { current } : {}) } }
  PromptFamilyWriteErrorBody.parse(body)
  return body
}

/** The Restore candidates of one coherent read, bound to its revision. An incoherent or unreadable read throws (an error response, not an inventory). */
export function familyRestoreInventory(root: BookPromptRoot, context: BookPromptFamilyContext, request: PromptFamilyRequestContext): PromptFamilyRestoreInventory {
  const candidates = readBookPromptRestoreCandidates(root, ACTIVATED_BOOK_PROMPT_FAMILY, context)
  return PromptFamilyRestoreInventory.parse({
    context: request,
    revision: candidates.read.state.revision,
    entries: [
      ...[...candidates.versions].reverse().map((metadata) => ({
        kind: "version",
        target: { kind: "version", versionId: metadata.versionId },
        origin: metadata.origin,
        savedModel: metadata.savedModel,
        createdAt: metadata.createdAt,
        ...(metadata.origin === "legacy-snapshot" && metadata.legacySource ? { legacySource: metadata.legacySource } : {}),
      })),
      ...candidates.legacy.map((file) => ({ kind: "legacy", target: { kind: "legacy", source: file.source }, sha256: file.sha256, byteLength: file.byteLength })),
    ],
  })
}

/**
 * One target's bytes bound to the revision of the coherent read they were read
 * in; `unavailable` (no revision) when the target is gone or the read fails.
 */
export function familyRestorePreview(root: BookPromptRoot, context: BookPromptFamilyContext, request: PromptFamilyRequestContext, target: PromptFamilyRestoreTarget): { httpStatus: 200 | 404 | 409; preview: PromptFamilyRestorePreview } {
  try {
    const { read, content } = readBookPromptRestorePreview(root, ACTIVATED_BOOK_PROMPT_FAMILY, context, target)
    return { httpStatus: 200, preview: PromptFamilyRestorePreview.parse({ context: request, revision: read.state.revision, target, availability: "readable", content }) }
  } catch (error) {
    if (error instanceof BookPromptRestoreTargetNotFoundError) {
      return { httpStatus: 404, preview: PromptFamilyRestorePreview.parse({ context: request, target, availability: "unavailable", code: error.code, error: "That version or file is no longer available to restore. Reload the list." }) }
    }
    if (error instanceof BookPromptFamilyUnavailableError || error instanceof PromptInputUnavailableError || (error instanceof PromptStoreError && error.code !== "PROMPT_INVALID_INPUT")) {
      return { httpStatus: 409, preview: PromptFamilyRestorePreview.parse({ context: request, target, availability: "unavailable", code: "BOOK_PROMPT_FAMILY_UNAVAILABLE", error: "The book's prompt files cannot be read safely." }) }
    }
    throw error
  }
}

/** Stage admission error for a family whose legacy files changed outside D (§146: operation and recovery, before provider calls). */
export class PromptFamilyDivergedError extends Error {
  readonly code = "PROMPT_LEGACY_DIVERGED"
  constructor(readonly family: string) {
    super(`PROMPT_LEGACY_DIVERGED: The ${family} prompt was changed outside this version of ADT Studio. Sectioning did not run and nothing was replaced. Open the prompt in Sectioning settings, review the outside change and accept it explicitly, then run again.`)
    this.name = "PromptFamilyDivergedError"
  }
}

/**
 * SPEC-0011 §164 admission: capture once; a legacy family attempts its
 * migration ONCE. Published and matched → capture again over the committed
 * namespace (same choice and bytes, so the consent element is unchanged).
 * Refused before publication → keep the read-only legacy capture, no second
 * attempt. Published but diverged → refuse before any provider call.
 */
export function admitSectioningPrompts(
  root: BookPromptRoot,
  promptsDir: string,
  requests: ReadonlyArray<{ name: string; modelId: string }>,
  basePromptModelId: string | undefined,
): { captured: BookPromptCapture; admission: BookPromptAdmission } {
  const base = basePromptModelId ?? DEFAULT_BASE_PROMPT_MODEL_ID
  const first = captureBookPrompts(root, promptsDir, requests, base)
  const request = requests.find((entry) => entry.name === ACTIVATED_BOOK_PROMPT_FAMILY)
  if (!request) return { captured: first, admission: { kind: "committed" } }
  const admission = admitBookPromptFamilyOnce(root, familyContext(promptsDir, request.modelId, base), first.fact)
  if (admission.kind === "migrated-diverged") throw new PromptFamilyDivergedError(ACTIVATED_BOOK_PROMPT_FAMILY)
  if (admission.kind === "migrated") return { captured: captureBookPrompts(root, promptsDir, requests, base), admission }
  return { captured: first, admission }
}
