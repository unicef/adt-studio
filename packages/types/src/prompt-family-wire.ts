import { z } from "zod"
import { BookLabel } from "./book.js"
import {
  PROMPT_LEGACY_INVENTORY_MAX_ENTRIES,
  PROMPT_SNAPSHOT_MAX_ENTRIES,
  PromptCandidate,
  PromptFamilyName,
  PromptInheritSelection,
  PromptLegacyCopySource,
  PromptLegacyFileFact,
  PromptLegacySnapshotContent,
  PromptModelId,
  PromptRevision,
  PromptSavedModel,
  PromptTemplateContent,
  PromptUnresolvedSelection,
  PromptUnresolvedSnapshotEntry,
  PromptVersionOrigin,
  PromptVersionSelection,
  promptCandidateId,
  promptLegacyEvidenceKey,
} from "./prompt-storage.js"

/**
 * SPEC-0011 slice D (#1368): the HTTP wire of a managed book prompt family (Save,
 * Use default, Restore and their reads). Endpoint-specific metadata that
 * travels alongside the existing prompt response content; it carries no
 * filesystem path, legacy bytes except a preview's, storage inventory, copy
 * index or client-computed digest. The server validates every value it emits;
 * an echoed value is never client authority.
 *
 * Composition: a response body is the existing prompt response content (parsed
 * with its own schema) with these metadata fields beside it. The envelope
 * schemas below therefore ignore keys they do not define at their top level
 * (and in `details.current`, which carries a whole read body); every object
 * they define is strict.
 */

const UUID = z.string().uuid()
const issueAt = (ctx: z.RefinementCtx, key: (string | number)[], message: string) =>
  ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: key })

/** The admitted read or write context: the book, the family and the model the revision is per. */
export const PromptFamilyRequestContext = z
  .object({
    book: BookLabel,
    family: PromptFamilyName,
    /** The model the request named, if any. */
    requestedModelId: PromptModelId.nullable(),
    /** The model the server resolved and bound the revision to. */
    effectiveModelId: PromptModelId,
  })
  .strict()
export type PromptFamilyRequestContext = z.infer<typeof PromptFamilyRequestContext>

const sameContext = (a: PromptFamilyRequestContext, b: PromptFamilyRequestContext): boolean =>
  a.book === b.book && a.family === b.family && a.requestedModelId === b.requestedModelId && a.effectiveModelId === b.effectiveModelId

export const PromptFamilyOperation = z.enum(["save", "reset", "restore"])
export type PromptFamilyOperation = z.infer<typeof PromptFamilyOperation>

/** A managed write's context: the request context, the operation and the revision it presented. */
export const PromptFamilyOperationContext = PromptFamilyRequestContext.extend({
  operation: PromptFamilyOperation,
  expectedRevision: PromptRevision,
}).strict()
export type PromptFamilyOperationContext = z.infer<typeof PromptFamilyOperationContext>

const contextOf = (value: PromptFamilyOperationContext): PromptFamilyRequestContext => ({
  book: value.book, family: value.family, requestedModelId: value.requestedModelId, effectiveModelId: value.effectiveModelId,
})

/**
 * The committed selection of a book family, as recorded. A version selection
 * names its version; inherit and unresolved name none. Book families have no
 * `shipped-default` selection and no `create-variant` cause.
 */
export const PromptFamilySelectionSummary = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("version"),
    selectionId: UUID,
    generation: z.number().int().positive(),
    cause: PromptVersionSelection.shape.cause.exclude(["create-variant"]),
    versionId: UUID,
  }).strict(),
  z.object({
    kind: z.literal("inherit"),
    selectionId: UUID,
    generation: z.number().int().positive(),
    cause: PromptInheritSelection.shape.cause,
  }).strict(),
  z.object({
    kind: z.literal("unresolved"),
    selectionId: UUID,
    generation: z.number().int().positive(),
    cause: PromptUnresolvedSelection.shape.cause,
  }).strict(),
])
export type PromptFamilySelectionSummary = z.infer<typeof PromptFamilySelectionSummary>

/** A legacy evidence location key (`promptLegacyEvidenceKey`) whose observation differs from the evidence in effect. */
const DifferingKeys = z
  .array(z.string().min(1).max(1024))
  .max(PROMPT_LEGACY_INVENTORY_MAX_ENTRIES)
  .refine((keys) => new Set(keys).size === keys.length, "differing keys must be distinct")

/** Identity of a legacy copy source: its evidence location key, plus the file name for a `versions` file. */
const sourceId = (source: PromptLegacyCopySource): string =>
  source.location === "versions" ? `${promptLegacyEvidenceKey(source)}/${source.name}` : promptLegacyEvidenceKey(source)

/**
 * A changed legacy location whose fresh bytes are restorable: the file the
 * fresh observation reads there (for `versions`, the file its pointer or
 * listing selects) with its fresh digest and length. A location that
 * disappeared has a differing key but no entry here.
 */
export const PromptFamilyOutsideChange = PromptLegacyFileFact.extend({ source: PromptLegacyCopySource }).strict()
export type PromptFamilyOutsideChange = z.infer<typeof PromptFamilyOutsideChange>

const OutsideChanges = z
  .array(PromptFamilyOutsideChange)
  .max(PROMPT_LEGACY_INVENTORY_MAX_ENTRIES)
  .refine((changes) => new Set(changes.map((change) => promptLegacyEvidenceKey(change.source))).size === changes.length, "one outside change per location")

/**
 * The recorded compatibility candidates of an unresolved family (the
 * selection's snapshot): an exact candidate and its retained version. None is
 * selected; each version is a Restore target.
 */
const UnresolvedCandidates = z
  .array(PromptUnresolvedSnapshotEntry)
  .min(1)
  .max(PROMPT_SNAPSHOT_MAX_ENTRIES)
  .refine((entries) => new Set(entries.map((entry) => promptCandidateId(entry.candidate))).size === entries.length, "candidates must be distinct")
  .refine((entries) => new Set(entries.map((entry) => entry.versionId)).size === entries.length, "candidate versions must be distinct")

/**
 * Metadata of one coherent family read, sent alongside that read's prompt
 * content. `revision` is the token a later write presents. Only consistent
 * combinations parse: legacy is generation 0 with no selection and never
 * diverged; a namespace state is generation 1 or later with the selection of
 * that generation (materialized: version or inherit; unresolved: unresolved);
 * differing keys and outside changes only while diverged, each outside
 * change at a differing location; candidates exactly when unresolved.
 */
export const PromptFamilyReadState = z
  .object({
    context: PromptFamilyRequestContext,
    revision: PromptRevision,
    state: z.enum(["legacy", "materialized", "unresolved"]),
    generation: z.number().int().nonnegative(),
    selection: PromptFamilySelectionSummary.nullable(),
    diverged: z.boolean(),
    differingKeys: DifferingKeys,
    outsideChanges: OutsideChanges,
    /** Present exactly when `state` is `unresolved`. */
    candidates: UnresolvedCandidates.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.state === "legacy") {
      if (value.generation !== 0) issueAt(ctx, ["generation"], "a legacy family has generation 0")
      if (value.selection !== null) issueAt(ctx, ["selection"], "a legacy family has no selection")
      if (value.diverged) issueAt(ctx, ["diverged"], "a legacy family has no recorded evidence to diverge from")
    } else {
      if (value.generation < 1) issueAt(ctx, ["generation"], "a committed family has generation 1 or later")
      const selection = value.selection
      if (selection === null) issueAt(ctx, ["selection"], "a committed family has a selection")
      else {
        if (selection.generation !== value.generation) issueAt(ctx, ["selection", "generation"], "the selection is the state's generation")
        const fits = value.state === "unresolved" ? selection.kind === "unresolved" : selection.kind !== "unresolved"
        if (!fits) issueAt(ctx, ["selection", "kind"], "the selection kind must match the state")
      }
    }
    if (!value.diverged && value.differingKeys.length > 0) issueAt(ctx, ["differingKeys"], "differing keys only while diverged")
    const differing = new Set(value.differingKeys)
    value.outsideChanges.forEach((change, index) => {
      if (!differing.has(promptLegacyEvidenceKey(change.source))) issueAt(ctx, ["outsideChanges", index, "source"], "an outside change is at a differing location")
    })
    if ((value.state === "unresolved") !== (value.candidates !== undefined)) {
      issueAt(ctx, ["candidates"], "candidates are present exactly for an unresolved family")
    }
  })
export type PromptFamilyReadState = z.infer<typeof PromptFamilyReadState>

/** The cause each managed operation records (first publication or later change alike). */
const RECEIPT_SELECTION: Record<PromptFamilyOperation, { kind: "version" | "inherit"; cause: string }> = {
  save: { kind: "version", cause: "save" },
  restore: { kind: "version", cause: "restore" },
  reset: { kind: "inherit", cause: "reset" },
}

/**
 * The publication a managed write committed, taken from the store primitive's
 * own `published` result (selection and revision under the admitted bound
 * inputs), never from a later read.
 */
export const PromptFamilyPublicationReceipt = z
  .object({
    request: PromptFamilyOperationContext,
    committedRevision: PromptRevision,
    selection: PromptFamilySelectionSummary,
  })
  .strict()
  .superRefine((value, ctx) => {
    const expected = RECEIPT_SELECTION[value.request.operation]
    if (value.selection.kind !== expected.kind || value.selection.cause !== expected.cause) {
      issueAt(ctx, ["selection"], `a ${value.request.operation} publishes a ${expected.kind} selection with cause ${expected.cause}`)
    }
    if (value.committedRevision === value.request.expectedRevision) {
      issueAt(ctx, ["committedRevision"], "a publication changes the revision")
    }
  })
export type PromptFamilyPublicationReceipt = z.infer<typeof PromptFamilyPublicationReceipt>

/** The same call's re-observation of the legacy files after the store returned. */
export const PromptFamilyPostCommit = z.enum(["matched", "diverged", "failed"])
export type PromptFamilyPostCommit = z.infer<typeof PromptFamilyPostCommit>

const failure = { code: z.string().min(1).max(128), error: z.string().min(1).max(4096) }

const PublishedOutcome = z.object({
  outcome: z.literal("published"),
  receipt: PromptFamilyPublicationReceipt,
  postCommit: PromptFamilyPostCommit,
}).strict()
const NoopOutcome = z.object({
  outcome: z.literal("noop"),
  request: PromptFamilyOperationContext,
  state: PromptFamilyReadState,
  postCommit: PromptFamilyPostCommit,
}).strict()
const RefusedOutcome = z.object({
  outcome: z.literal("refused"),
  request: PromptFamilyRequestContext,
  operation: PromptFamilyOperation,
  expectedRevision: PromptRevision.optional(),
  ...failure,
  /** The locations the write's own fresh observation found changed, for a legacy divergence refusal. */
  differingKeys: DifferingKeys.optional(),
}).strict()
const UnknownOutcome = z.object({
  outcome: z.literal("unknown"),
  request: PromptFamilyRequestContext,
  operation: PromptFamilyOperation,
  expectedRevision: PromptRevision.optional(),
  ...failure,
}).strict()

type AnyOutcome = z.infer<typeof PublishedOutcome> | z.infer<typeof NoopOutcome> | z.infer<typeof RefusedOutcome> | z.infer<typeof UnknownOutcome>

const outcomeContext = (value: AnyOutcome): PromptFamilyRequestContext =>
  value.outcome === "published" ? contextOf(value.receipt.request) : value.outcome === "noop" ? contextOf(value.request) : value.request

const checkOutcome = (value: AnyOutcome, ctx: z.RefinementCtx, path: (string | number)[] = []) => {
  if (value.outcome !== "noop") return
  if (!sameContext(value.state.context, outcomeContext(value))) issueAt(ctx, [...path, "state", "context"], "a read must be of the same context")
  if (value.state.revision !== value.request.expectedRevision) issueAt(ctx, [...path, "state", "revision"], "a no-op leaves the presented revision in effect")
  if (value.state.state === "legacy") issueAt(ctx, [...path, "state", "state"], "a no-op is a committed family's")
}

/**
 * Outcome of one managed write:
 *
 * - `published`: the receipt of the committed publication and the same call's
 *   re-observation.
 * - `noop`: nothing was written; `state` is the store's unchanged state under
 *   the presented revision; the re-observation is reported the same way.
 * - `refused`: known not published. `expectedRevision` is absent when the
 *   request presented none; it is never fabricated.
 * - `unknown`: neither published nor not published is known.
 *
 * A later read is never part of an outcome; the envelopes carry it beside.
 */
export const PromptFamilyMutationOutcome = z
  .discriminatedUnion("outcome", [PublishedOutcome, NoopOutcome, RefusedOutcome, UnknownOutcome])
  .superRefine((value, ctx) => checkOutcome(value, ctx))
export type PromptFamilyMutationOutcome = z.infer<typeof PromptFamilyMutationOutcome>

/** The outcome a successful (2xx) write response carries. */
export const PromptFamilySettledOutcome = z
  .discriminatedUnion("outcome", [PublishedOutcome, NoopOutcome])
  .superRefine((value, ctx) => checkOutcome(value, ctx))
export type PromptFamilySettledOutcome = z.infer<typeof PromptFamilySettledOutcome>

/** The outcome an error write response carries. */
export const PromptFamilyFailedOutcome = z
  .discriminatedUnion("outcome", [RefusedOutcome, UnknownOutcome])
  .superRefine((value, ctx) => checkOutcome(value, ctx))
export type PromptFamilyFailedOutcome = z.infer<typeof PromptFamilyFailedOutcome>

const readFields = { revision: PromptRevision, family: PromptFamilyReadState }
const checkRead = (value: { revision?: string; family?: PromptFamilyReadState }, ctx: z.RefinementCtx, path: (string | number)[] = []) => {
  if (value.family && value.revision !== value.family.revision) issueAt(ctx, [...path, "revision"], "the read revision is its family's")
}

/**
 * Metadata of a family read body (GET, task read, and `details.current`): the
 * existing top-level `revision` and the family state of the same read, beside
 * that read's prompt content.
 */
export const PromptFamilyReadMetadata = z.object(readFields).superRefine((value, ctx) => checkRead(value, ctx))
export type PromptFamilyReadMetadata = z.infer<typeof PromptFamilyReadMetadata>

/**
 * Metadata of a successful write body. `publication` is the outcome from the
 * write itself. `revision` and `family` are those of the read the body's
 * content comes from, taken after the write; both are absent, with the
 * content, when that read failed. They are never the receipt.
 */
export const PromptFamilyWriteSuccessMetadata = z
  .object({ publication: PromptFamilySettledOutcome, revision: PromptRevision.optional(), family: PromptFamilyReadState.optional() })
  .superRefine((value, ctx) => {
    if ((value.revision === undefined) !== (value.family === undefined)) issueAt(ctx, ["family"], "a read's revision and family come together")
    checkRead(value, ctx)
    if (value.family && !sameContext(value.family.context, outcomeContext(value.publication))) issueAt(ctx, ["family", "context"], "a read must be of the same context")
  })
export type PromptFamilyWriteSuccessMetadata = z.infer<typeof PromptFamilyWriteSuccessMetadata>

/**
 * An error write body. The outcome and the current read are under `details`,
 * the part of an error body a client keeps. `details.current` is a whole read
 * body (content and `PromptFamilyReadMetadata`) of the same context, absent
 * when that read failed; it is never the outcome.
 */
export const PromptFamilyWriteErrorBody = z
  .object({
    error: z.string().min(1).max(4096),
    code: z.string().min(1).max(128),
    details: z
      .object({ publication: PromptFamilyFailedOutcome, current: PromptFamilyReadMetadata.optional() })
      .strict(),
  })
  .superRefine((value, ctx) => {
    const publication = value.details.publication
    if (value.code !== publication.code) issueAt(ctx, ["code"], "the body code is the outcome's")
    if (value.error !== publication.error) issueAt(ctx, ["error"], "the body error is the outcome's")
    const current = value.details.current
    if (current && !sameContext(current.family.context, publication.request)) issueAt(ctx, ["details", "current", "family", "context"], "a read must be of the same context")
  })
export type PromptFamilyWriteErrorBody = z.infer<typeof PromptFamilyWriteErrorBody>

/** Explicit acceptance of the observed outside change, for this operation on the presented revision only. */
const acceptance = { acceptLegacyChanges: z.literal(true).optional() }

export const PromptFamilySaveRequest = z
  .object({ expectedRevision: PromptRevision, content: PromptTemplateContent, ...acceptance })
  .strict()
export type PromptFamilySaveRequest = z.infer<typeof PromptFamilySaveRequest>

export const PromptFamilyResetRequest = z.object({ expectedRevision: PromptRevision, ...acceptance }).strict()
export type PromptFamilyResetRequest = z.infer<typeof PromptFamilyResetRequest>

/**
 * A server-issued logical identity of a Restore candidate: a committed version,
 * or a legacy file by its location (every legacy location class). Not a path;
 * the server maps it under the writer gate and refuses it when it is gone.
 */
export const PromptFamilyRestoreTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("version"), versionId: UUID }).strict(),
  z.object({ kind: z.literal("legacy"), source: PromptLegacyCopySource }).strict(),
])
export type PromptFamilyRestoreTarget = z.infer<typeof PromptFamilyRestoreTarget>

/** A legacy target always requires the explicit acceptance. */
export const PromptFamilyRestoreRequest = z
  .object({ expectedRevision: PromptRevision, target: PromptFamilyRestoreTarget, ...acceptance })
  .strict()
  .superRefine((value, ctx) => {
    if (value.target.kind === "legacy" && value.acceptLegacyChanges !== true) {
      issueAt(ctx, ["acceptLegacyChanges"], "restoring a legacy file requires explicit acceptance")
    }
  })
export type PromptFamilyRestoreRequest = z.infer<typeof PromptFamilyRestoreRequest>

/**
 * One Restore candidate the server offers, by its logical target and the
 * existing metadata that tells equal names in different locations apart.
 */
export const PromptFamilyRestoreEntry = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("version"),
    target: z.object({ kind: z.literal("version"), versionId: UUID }).strict(),
    origin: PromptVersionOrigin,
    savedModel: PromptSavedModel,
    createdAt: z.string().datetime(),
    /** The legacy file a `legacy-snapshot` version was copied from. */
    legacySource: PromptLegacyCopySource.optional(),
  }).strict(),
  PromptLegacyFileFact.extend({
    kind: z.literal("legacy"),
    target: z.object({ kind: z.literal("legacy"), source: PromptLegacyCopySource }).strict(),
  }).strict(),
])
export type PromptFamilyRestoreEntry = z.infer<typeof PromptFamilyRestoreEntry>

const targetId = (target: PromptFamilyRestoreTarget): string =>
  target.kind === "version" ? `version:${target.versionId}` : `legacy:${sourceId(target.source)}`

/**
 * The Restore candidates of one coherent family read, bound to its revision.
 * A read that cannot be made coherently is an error response, not an inventory.
 */
export const PromptFamilyRestoreInventory = z
  .object({ context: PromptFamilyRequestContext, revision: PromptRevision, entries: z.array(PromptFamilyRestoreEntry) })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>()
    value.entries.forEach((entry, index) => {
      if (entry.kind === "version" && entry.legacySource !== undefined && entry.origin !== "legacy-snapshot") {
        issueAt(ctx, ["entries", index, "legacySource"], "only a legacy-snapshot version names a legacy source")
      }
      const key = targetId(entry.target)
      if (seen.has(key)) issueAt(ctx, ["entries", index, "target"], "targets must be distinct")
      seen.add(key)
    })
  })
export type PromptFamilyRestoreInventory = z.infer<typeof PromptFamilyRestoreInventory>

/**
 * One Restore candidate's bytes, bound to the family read revision they were
 * observed with (zero bytes allowed). When a coherent read fails the preview is
 * `unavailable` and carries no revision, so it cannot authorize a write.
 */
export const PromptFamilyRestorePreview = z.discriminatedUnion("availability", [
  z.object({
    context: PromptFamilyRequestContext,
    revision: PromptRevision,
    target: PromptFamilyRestoreTarget,
    availability: z.literal("readable"),
    content: PromptLegacySnapshotContent,
  }).strict(),
  z.object({
    context: PromptFamilyRequestContext,
    target: PromptFamilyRestoreTarget,
    availability: z.literal("unavailable"),
    ...failure,
  }).strict(),
])
export type PromptFamilyRestorePreview = z.infer<typeof PromptFamilyRestorePreview>
