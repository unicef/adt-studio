import { z } from "zod"
import { BookWriterOwner } from "./output-freshness.js"

/**
 * SPEC-0011 slice B1 (#1366): durable prompt-override storage schemas.
 *
 * Inactive: no production reader or writer uses these yet. C (#1367) adds the
 * read projection, D (#1368) activates mutations.
 */
export const PROMPT_STORE_FORMAT_VERSION = 1 as const

/** UTF-16 length cap. Content must also be well-formed (no lone surrogate). */
export const PROMPT_TEMPLATE_MAX_LENGTH = 1_000_000

/** Upper bound on the candidates of one unresolved compatibility snapshot. */
export const PROMPT_SNAPSHOT_MAX_ENTRIES = 64

const SHA256_HEX = /^[a-f0-9]{64}$/
const UUID = z.string().uuid()

/** Logical prompt family, including `_`-prefixed partials. `__` is reserved as the model separator. */
export const PromptFamilyName = z
  .string()
  .max(96)
  .regex(/^_?[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/)
export type PromptFamilyName = z.infer<typeof PromptFamilyName>

export const PromptSha256 = z.string().regex(SHA256_HEX)
export type PromptSha256 = z.infer<typeof PromptSha256>

/**
 * Identity of a writable override root, supplied by the adapter that owns it
 * (book identity, configured global root identity). Never a filesystem path.
 */
export const PromptRootId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/)
export type PromptRootId = z.infer<typeof PromptRootId>

/** Opaque mutation concurrency token; not an effective-content cache key. */
export const PromptRevision = z.string().regex(/^pr1-[a-f0-9]{64}$/)
export type PromptRevision = z.infer<typeof PromptRevision>

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

export const PromptTemplateContent = z
  .string()
  .min(1)
  .max(PROMPT_TEMPLATE_MAX_LENGTH)
  .refine((value) => !LONE_SURROGATE.test(value), "prompt content must be well-formed text")
export type PromptTemplateContent = z.infer<typeof PromptTemplateContent>

/**
 * The exact model id of a variant. It is an identity, so it is never trimmed,
 * lower-cased or otherwise normalized here: ids that differ only by case are
 * different candidates (model ids are case-sensitive, see `model-id.ts`). The
 * owning adapter supplies the canonical qualified id; this only bounds its shape.
 */
export const PromptModelId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,256}$/)
export type PromptModelId = z.infer<typeof PromptModelId>

/** Generic template, or the exact-model variant identified by its exact model id. */
export const PromptCandidate = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("generic") }).strict(),
  z.object({ kind: z.literal("model"), modelId: PromptModelId }).strict(),
])
export type PromptCandidate = z.infer<typeof PromptCandidate>

/** Exact, case-preserving identity of a candidate. Two candidates are the same only if this is equal. */
export const promptCandidateId = (candidate: PromptCandidate): string =>
  candidate.kind === "generic" ? "generic" : `model:${candidate.modelId}`

const distinctCandidates = (entries: Array<{ candidate: PromptCandidate }>): boolean =>
  new Set(entries.map((entry) => promptCandidateId(entry.candidate))).size === entries.length

/** State is per book family, and per `(family, candidate)` for globals. */
export const PromptNamespaceTarget = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("book"), family: PromptFamilyName }).strict(),
  z.object({ scope: z.literal("global"), family: PromptFamilyName, candidate: PromptCandidate }).strict(),
])
export type PromptNamespaceTarget = z.infer<typeof PromptNamespaceTarget>

/** Shipped-base provenance. Unknown stays unknown; it is never a guessed attribution. */
export const PromptShippedBase = z.discriminatedUnion("status", [
  z.object({ status: z.literal("known"), identity: z.string().min(1).max(256) }).strict(),
  z.object({ status: z.literal("unknown") }).strict(),
])
export type PromptShippedBase = z.infer<typeof PromptShippedBase>

/**
 * `create-variant` is the explicit Create-prompt-files action: it only
 * materializes a global model target that has no namespace yet, and never
 * replaces a selection. Everything else is `save`.
 */
export const PromptSaveIntent = z.enum(["save", "create-variant"])
export type PromptSaveIntent = z.infer<typeof PromptSaveIntent>

export const PromptVersionOrigin = z.enum(["save", "create-variant", "legacy-snapshot"])
export type PromptVersionOrigin = z.infer<typeof PromptVersionOrigin>

/** The model in effect at Save: a label, not an applicability restriction. */
export const PromptSavedModel = z.string().min(1).max(256).nullable()
export type PromptSavedModel = z.infer<typeof PromptSavedModel>

/** Immutable sidecar of one immutable version file. */
export const PromptVersionMetadata = z
  .object({
    format: z.literal(PROMPT_STORE_FORMAT_VERSION),
    versionId: UUID,
    contentSha256: PromptSha256,
    byteLength: z.number().int().positive(),
    createdAt: z.string().datetime(),
    origin: PromptVersionOrigin,
    savedModel: PromptSavedModel,
    shippedBase: PromptShippedBase,
  })
  .strict()
export type PromptVersionMetadata = z.infer<typeof PromptVersionMetadata>

export const PromptNamespaceMarker = z
  .object({
    format: z.literal(PROMPT_STORE_FORMAT_VERSION),
    target: PromptNamespaceTarget,
    createdAt: z.string().datetime(),
  })
  .strict()
export type PromptNamespaceMarker = z.infer<typeof PromptNamespaceMarker>

export const PromptUnresolvedSnapshotEntry = z
  .object({ candidate: PromptCandidate, versionId: UUID })
  .strict()
export type PromptUnresolvedSnapshotEntry = z.infer<typeof PromptUnresolvedSnapshotEntry>

const selectionBase = {
  format: z.literal(PROMPT_STORE_FORMAT_VERSION),
  selectionId: UUID,
  /** Monotonic per namespace, so a managed A→B→A sequence is detectable. */
  generation: z.number().int().positive(),
  previousSelectionId: UUID.nullable(),
  createdAt: z.string().datetime(),
}

export const PromptVersionSelection = z
  .object({
    ...selectionBase,
    kind: z.literal("version"),
    cause: z.enum(["save", "create-variant", "restore"]),
    versionId: UUID,
  })
  .strict()
export const PromptInheritSelection = z
  .object({ ...selectionBase, kind: z.literal("inherit"), cause: z.literal("reset") })
  .strict()
export const PromptShippedDefaultSelection = z
  .object({ ...selectionBase, kind: z.literal("shipped-default"), cause: z.literal("reset") })
  .strict()
export const PromptUnresolvedSelection = z
  .object({
    ...selectionBase,
    kind: z.literal("unresolved"),
    cause: z.literal("migration-unresolved"),
    snapshot: z
      .array(PromptUnresolvedSnapshotEntry)
      .min(1)
      .max(PROMPT_SNAPSHOT_MAX_ENTRIES)
      .refine(distinctCandidates, "snapshot candidates must be distinct"),
  })
  .strict()

/**
 * Immutable selection record. `inherit` is the book Use default, `shipped-default`
 * the global one. `unresolved` carries the compatibility snapshot of effective
 * per-model selections that readers use instead of latest-history discovery.
 */
export const PromptSelectionRecord = z.discriminatedUnion("kind", [
  PromptVersionSelection,
  PromptInheritSelection,
  PromptShippedDefaultSelection,
  PromptUnresolvedSelection,
])
export type PromptSelectionRecord = z.infer<typeof PromptSelectionRecord>

/** The only mutable file of a namespace: names the current selection record. */
export const PromptSelectionPointer = z
  .object({
    format: z.literal(PROMPT_STORE_FORMAT_VERSION),
    generation: z.number().int().positive(),
    selectionId: UUID,
  })
  .strict()
export type PromptSelectionPointer = z.infer<typeof PromptSelectionPointer>

const SelectedVersion = z.object({ metadata: PromptVersionMetadata, content: PromptTemplateContent }).strict()

/**
 * What a gate-free read of one namespace reports. `legacy` means no committed
 * namespace exists; the legacy projection itself belongs to C.
 *
 * Only consistent combinations parse: a materialized state never carries an
 * unresolved record, `selected` is present exactly when the record selects a
 * version (and is that version), the generation is the record's, and an
 * unresolved state lists exactly the versions of its record's snapshot, in order.
 */
export const PromptNamespaceState = z
  .discriminatedUnion("state", [
    z.object({ state: z.literal("legacy"), revision: PromptRevision }).strict(),
    z
      .object({
        state: z.literal("materialized"),
        revision: PromptRevision,
        generation: z.number().int().positive(),
        selection: z.discriminatedUnion("kind", [
          PromptVersionSelection,
          PromptInheritSelection,
          PromptShippedDefaultSelection,
        ]),
        /** Null for an inherit / shipped-default selection. */
        selected: SelectedVersion.nullable(),
      })
      .strict(),
    z
      .object({
        state: z.literal("unresolved"),
        revision: PromptRevision,
        generation: z.number().int().positive(),
        selection: PromptUnresolvedSelection,
        snapshot: z
          .array(SelectedVersion.extend({ candidate: PromptCandidate }).strict())
          .min(1)
          .max(PROMPT_SNAPSHOT_MAX_ENTRIES),
      })
      .strict(),
  ])
  .superRefine((value, ctx) => {
    if (value.state === "legacy") return
    const issue = (message: string, key: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [key] })
    if (value.generation !== value.selection.generation) issue("generation must be the selection record's", "generation")
    if (value.state === "materialized") {
      const selection = value.selection
      const consistent =
        selection.kind === "version" ? value.selected?.metadata.versionId === selection.versionId : value.selected === null
      if (!consistent) issue("selected version must match the selection record", "selected")
      return
    }
    const recorded = value.selection.snapshot
    const consistent =
      recorded.length === value.snapshot.length &&
      recorded.every((entry, index) => {
        const read = value.snapshot[index]!
        return (
          entry.versionId === read.metadata.versionId &&
          promptCandidateId(entry.candidate) === promptCandidateId(read.candidate)
        )
      })
    if (!consistent) issue("snapshot must match the selection record", "snapshot")
  })
export type PromptNamespaceState = z.infer<typeof PromptNamespaceState>

/**
 * A writable override root as resolved by the deployment adapter: the directory
 * (which must already exist) and the adapter-supplied identity of that root.
 */
export const PromptStoreRoot = z.object({ rootDir: z.string().min(1).max(4096), rootId: PromptRootId }).strict()
export type PromptStoreRoot = z.infer<typeof PromptStoreRoot>

/** A root plus the caller's acknowledgement that it holds an external per-root serialization. */
export const PromptStoreWriteContext = PromptStoreRoot.extend({
  externallySerialized: z.literal(true),
  /** Adapter verified source history is retained before first managed publication.
   * This is an acknowledgement, not migration: D must retain every legacy version
   * and supply the captured legacy revision before calling these primitives. */
  legacyRetentionVerified: z.literal(true),
}).strict()
export type PromptStoreWriteContext = z.infer<typeof PromptStoreWriteContext>

const revisionInput = {
  /** Revision the client loaded. Missing is refused, never treated as "latest". */
  expectedRevision: PromptRevision,
  /**
   * SHA-256 of the inputs outside this namespace that the owning adapter binds
   * into the revision: the captured legacy inputs while no namespace exists, and
   * the inherited effective content otherwise. Computed by the adapter from the
   * files at mutation time; never a value echoed back from a client.
   */
  boundInputsDigest: PromptSha256,
}

export const SavePromptInput = z
  .object({
    ...revisionInput,
    content: PromptTemplateContent,
    intent: PromptSaveIntent,
    savedModel: PromptSavedModel,
    shippedBase: PromptShippedBase,
    /**
     * SHA-256 of the bytes currently in effect for this target, as the owning
     * adapter resolves them at mutation time: the legacy projection (including a
     * legacy override of this very target) while no namespace exists, and the
     * inherited or shipped text after Use default. Null only when nothing is in
     * effect. Required, so an ordinary Save can never be judged a no-op against
     * the wrong text. Ignored while a version is selected in the namespace: the
     * store's own selected bytes are authoritative then.
     */
    currentEffectiveContentSha256: PromptSha256.nullable(),
  })
  .strict()
export type SavePromptInput = z.infer<typeof SavePromptInput>

export const RestorePromptInput = z.object({ ...revisionInput, versionId: UUID }).strict()
export type RestorePromptInput = z.infer<typeof RestorePromptInput>

export const ResetPromptInput = z.object(revisionInput).strict()
export type ResetPromptInput = z.infer<typeof ResetPromptInput>

export const UnresolvedSnapshotInput = z
  .object({
    ...revisionInput,
    entries: z
      .array(z.object({ candidate: PromptCandidate, content: PromptTemplateContent, savedModel: PromptSavedModel }).strict())
      .min(1)
      .max(PROMPT_SNAPSHOT_MAX_ENTRIES)
      .refine(distinctCandidates, "snapshot candidates must be distinct"),
  })
  .strict()
export type UnresolvedSnapshotInput = z.infer<typeof UnresolvedSnapshotInput>

/** `noop` means nothing was written and `state` is the unchanged current state. */
export const PromptMutationResult = z
  .object({ outcome: z.enum(["published", "noop"]), state: PromptNamespaceState })
  .strict()
export type PromptMutationResult = z.infer<typeof PromptMutationResult>

/**
 * `PROMPT_REVISION_REQUIRED` maps to HTTP 428 and `PROMPT_CONFLICT` to 409 when D adds routes.
 * `PROMPT_VARIANT_EXISTS`: create-variant on a target that already has a namespace
 * whose selected bytes differ; nothing is overwritten.
 */
export const PromptStoreErrorCode = z.enum([
  "PROMPT_REVISION_REQUIRED",
  "PROMPT_CONFLICT",
  "PROMPT_INVALID_INPUT",
  "PROMPT_PATH_UNSAFE",
  "PROMPT_STORE_CORRUPT",
  "PROMPT_VERSION_NOT_FOUND",
  "PROMPT_CANDIDATE_COLLISION",
  "PROMPT_VARIANT_EXISTS",
])
export type PromptStoreErrorCode = z.infer<typeof PromptStoreErrorCode>

/**
 * SPEC-0011 slice B2 (#1366): the book-only prompt writer adapter. Inactive.
 *
 * A book's override root is always `<bookDir>/prompts`; the caller names the
 * book and the adapter-supplied root identity, never a root directory, a scope
 * or a global target.
 */
export const BookPromptRoot = z.object({ bookDir: z.string().min(1).max(4096), rootId: PromptRootId }).strict()
export type BookPromptRoot = z.infer<typeof BookPromptRoot>

export const BookPromptMutationKind = z.enum(["save", "restore", "reset", "unresolved-snapshot"])
export type BookPromptMutationKind = z.infer<typeof BookPromptMutationKind>

/** The single mutation a book prompt writer call publishes, prepared inside the book writer gate. */
export const BookPromptMutation = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("save"), input: SavePromptInput }).strict(),
  z.object({ kind: z.literal("restore"), input: RestorePromptInput }).strict(),
  z.object({ kind: z.literal("reset"), input: ResetPromptInput }).strict(),
  z.object({ kind: z.literal("unresolved-snapshot"), input: UnresolvedSnapshotInput }).strict(),
])
export type BookPromptMutation = z.infer<typeof BookPromptMutation>

/**
 * The top level of a prepared mutation as the adapter enforces it: exactly a
 * known `kind` and an `input`, nothing else. `input` is deliberately left to the
 * storage primitive, whose own parse keeps a missing revision
 * (`PROMPT_REVISION_REQUIRED`) distinct from invalid input.
 */
export const BookPromptMutationEnvelope = z.object({ kind: BookPromptMutationKind, input: z.unknown() }).strict()
export type BookPromptMutationEnvelope = z.infer<typeof BookPromptMutationEnvelope>

/**
 * The book writer lease could not be released after the storage primitive was
 * invoked. Whether the mutation committed is unknown to the caller, who must
 * re-read the namespace before reporting or retrying.
 */
export const BookPromptOutcomeUnknownCode = z.literal("BOOK_PROMPT_OUTCOME_UNKNOWN")
export type BookPromptOutcomeUnknownCode = z.infer<typeof BookPromptOutcomeUnknownCode>

/**
 * Owner evidence of the global prompt writer admission protocol. The required
 * `format` is what separates the two domains: a book owner has no such key and
 * the strict book schema rejects it, so neither schema accepts the other's
 * record. The remaining fields are the book owner's, so the existing process
 * proof predicates read this record unchanged. There is deliberately no
 * `coordinatedDatabases`: the global root has no database mutex.
 */
export const GlobalPromptWriterOwner = z.object({
  format: z.literal("adt-global-prompt-owner-v1"),
  token: BookWriterOwner.shape.token,
  pid: BookWriterOwner.shape.pid,
  host: BookWriterOwner.shape.host,
  linuxProcess: BookWriterOwner.shape.linuxProcess,
}).strict()
export type GlobalPromptWriterOwner = z.infer<typeof GlobalPromptWriterOwner>

/** Immutable global admission reservation: the book's chain shape, its own format. */
export const GlobalPromptWriterReservation = z.object({
  format: z.literal("adt-global-prompt-admission-v1"),
  rootToken: z.string().uuid(),
  owner: GlobalPromptWriterOwner,
  previous: GlobalPromptWriterOwner.optional(),
  predecessorToken: z.string().uuid().optional(),
}).strict()
export type GlobalPromptWriterReservation = z.infer<typeof GlobalPromptWriterReservation>

export const GlobalPromptBusyCode = z.literal("GLOBAL_PROMPTS_BUSY")
export type GlobalPromptBusyCode = z.infer<typeof GlobalPromptBusyCode>

/**
 * SPEC-0011 slice B2 (#1366): the global prompt mutation adapter. Inactive.
 *
 * Two identities, never interchangeable. `rootDir` names the physical directory
 * whose writer gate authorizes a mutation: the gate keys its lock on that
 * directory's canonical path, device and inode. `rootId` is the logical identity
 * B1 mixes into revisions; it selects, joins and grants no lock. The caller
 * names a directory that already exists; the adapter creates none.
 */
export const GlobalPromptRoot = z.object({ rootDir: z.string().min(1).max(4096), rootId: PromptRootId }).strict()
export type GlobalPromptRoot = z.infer<typeof GlobalPromptRoot>

/** One global candidate of one family; the scope is fixed by the adapter. */
export const GlobalPromptTarget = z.object({ family: PromptFamilyName, candidate: PromptCandidate }).strict()
export type GlobalPromptTarget = z.infer<typeof GlobalPromptTarget>

/**
 * The same four kinds and input shapes as a book mutation. B1 decides what each
 * means for a global target: reset publishes a shipped-default selection,
 * create-variant applies only to a model candidate, and an unresolved snapshot
 * holds exactly the target's own candidate.
 */
export const GlobalPromptMutationKind = BookPromptMutationKind
export type GlobalPromptMutationKind = BookPromptMutationKind
export const GlobalPromptMutation = BookPromptMutation
export type GlobalPromptMutation = BookPromptMutation
/** Exactly a known `kind` and an `input`; `input` is left to the primitive, as for books. */
export const GlobalPromptMutationEnvelope = BookPromptMutationEnvelope
export type GlobalPromptMutationEnvelope = BookPromptMutationEnvelope

/**
 * The global writer lease could not be released after the storage primitive was
 * invoked. Whether the mutation committed is unknown to the caller, who must
 * re-read the namespace before reporting or retrying. It is never a busy refusal.
 */
export const GlobalPromptOutcomeUnknownCode = z.literal("GLOBAL_PROMPT_OUTCOME_UNKNOWN")
export type GlobalPromptOutcomeUnknownCode = z.infer<typeof GlobalPromptOutcomeUnknownCode>

/**
 * SPEC-0011 slice C (#1367): the pure legacy book-family selection projection. Inactive.
 *
 * Input is what an adapter observed, frozen, for one book family that has no
 * committed namespace: the effective model of every consuming task (resolved
 * upstream from `STEP_TASK_MODEL_TARGETS` and the operation's config snapshot),
 * and the supported legacy reader's result over the book root alone for each
 * of those models and for the base family. A source id is the identity of the
 * file the reader selected (for example the capture's logical name); two
 * sources with equal bytes are still two sources.
 */
export const PromptLegacySourceId = z.string().min(1).max(1024)
export type PromptLegacySourceId = z.infer<typeof PromptLegacySourceId>

/** `unavailable`: the reader could not decide. It is never treated as absence. */
export const PromptLegacyObservation = z.discriminatedUnion("status", [
  z.object({ status: z.literal("present"), sourceId: PromptLegacySourceId, contentSha256: PromptSha256 }).strict(),
  z.object({ status: z.literal("absent") }).strict(),
  z.object({ status: z.literal("unavailable") }).strict(),
])
export type PromptLegacyObservation = z.infer<typeof PromptLegacyObservation>

/** A task (its `configKey`) that renders the family, with its frozen effective model. */
export const PromptLegacyConsumer = z.object({ task: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), modelId: PromptModelId }).strict()
export type PromptLegacyConsumer = z.infer<typeof PromptLegacyConsumer>

/** What `readPromptNamespace` returned for the family, or the store error code it threw. */
export const PromptLegacyNamespaceObservation = z.union([
  PromptNamespaceState,
  z.object({ state: z.literal("unreadable"), code: PromptStoreErrorCode }).strict(),
])
export type PromptLegacyNamespaceObservation = z.infer<typeof PromptLegacyNamespaceObservation>

export const LegacyFamilyProjectionInput = z
  .object({
    family: PromptFamilyName,
    namespace: PromptLegacyNamespaceObservation,
    consumers: z.array(PromptLegacyConsumer).min(1).max(PROMPT_SNAPSHOT_MAX_ENTRIES),
    /** Exactly one per distinct consumer model, none for a model no consumer uses. */
    modelEdits: z
      .array(z.object({ modelId: PromptModelId, observation: PromptLegacyObservation }).strict())
      .max(PROMPT_SNAPSHOT_MAX_ENTRIES),
    baseEdit: PromptLegacyObservation,
  })
  .strict()
  .superRefine((value, ctx) => {
    const issue = (message: string, key: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [key] })
    if (new Set(value.consumers.map((c) => c.task)).size !== value.consumers.length) issue("consumer tasks must be distinct", "consumers")
    const observed = new Set(value.modelEdits.map((m) => m.modelId))
    if (observed.size !== value.modelEdits.length) issue("model observations must be distinct", "modelEdits")
    const used = new Set(value.consumers.map((c) => c.modelId))
    if (used.size !== observed.size || [...used].some((model) => !observed.has(model))) {
      issue("every consumer model needs exactly one observation, and only those", "modelEdits")
    }
    const sources = new Map<string, { sha: string; base: boolean }>()
    const present = [
      ...value.modelEdits.map((m) => ({ observation: m.observation, base: false })),
      { observation: value.baseEdit, base: true },
    ]
    for (const { observation, base } of present) {
      if (observation.status !== "present") continue
      const seen = sources.get(observation.sourceId)
      if (seen && (seen.sha !== observation.contentSha256 || seen.base !== base)) {
        issue("one source cannot have two contents or be both a base and a model edit", "modelEdits")
      }
      sources.set(observation.sourceId, { sha: observation.contentSha256, base })
    }
  })
export type LegacyFamilyProjectionInput = z.infer<typeof LegacyFamilyProjectionInput>

export const PromptLegacyEditSelection = z
  .object({ kind: z.literal("edit"), candidate: PromptCandidate, sourceId: PromptLegacySourceId, contentSha256: PromptSha256 })
  .strict()
export const PromptLegacyConsumerSelection = z
  .object({
    task: PromptLegacyConsumer.shape.task,
    modelId: PromptModelId,
    selected: z.discriminatedUnion("kind", [PromptLegacyEditSelection, z.object({ kind: z.literal("inherit") }).strict()]),
  })
  .strict()
export type PromptLegacyConsumerSelection = z.infer<typeof PromptLegacyConsumerSelection>

/**
 * `initialized`: a committed namespace exists, so it, not this projection, is
 * authoritative. `unavailable`: a consulted observation could not be decided.
 * `selected`: the family selection D would materialize; for an edit chosen as a
 * common winner, `candidates` lists every candidate through which the reader
 * reached that one source. `unresolved`: the per-model edits D would retain as
 * a compatibility snapshot; inheriting consumers have no entry. `perConsumer`
 * covers exactly the supplied consumers and nothing else: it is evidence for a
 * later consent comparison, not a claim of consent equivalence.
 */
export const LegacyFamilyProjection = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("initialized"), state: z.enum(["materialized", "unresolved"]) }).strict(),
  z
    .object({
      outcome: z.literal("unavailable"),
      cause: z.enum(["namespace-unreadable", "model-edit-unavailable", "base-edit-unavailable"]),
      code: PromptStoreErrorCode.nullable(),
    })
    .strict(),
  z
    .object({
      outcome: z.literal("selected"),
      rule: z.enum(["common", "base-edit"]),
      selection: z.discriminatedUnion("kind", [
        z
          .object({
            kind: z.literal("edit"),
            sourceId: PromptLegacySourceId,
            contentSha256: PromptSha256,
            candidates: z.array(PromptCandidate).min(1),
          })
          .strict(),
        z.object({ kind: z.literal("inherit") }).strict(),
      ]),
      perConsumer: z.array(PromptLegacyConsumerSelection).min(1),
    })
    .strict(),
  z
    .object({
      outcome: z.literal("unresolved"),
      snapshot: z.array(PromptLegacyEditSelection).min(1).max(PROMPT_SNAPSHOT_MAX_ENTRIES),
      perConsumer: z.array(PromptLegacyConsumerSelection).min(2),
    })
    .strict(),
])
export type LegacyFamilyProjection = z.infer<typeof LegacyFamilyProjection>
