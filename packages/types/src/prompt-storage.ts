import { z } from "zod"
import { BookWriterOwner } from "./output-freshness.js"

/**
 * SPEC-0011 slice B1 (#1366): durable prompt-override storage schemas.
 *
 * C (#1367) adds the read projection; slice D (#1368) uses these schemas for
 * the mutations of the activated `page_sectioning` book family.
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
 * Content of a retained legacy copy. Unlike a managed Save, it may be empty:
 * the legacy reader renders a zero-byte file, so every such file is retained
 * and can be selected.
 */
export const PromptLegacySnapshotContent = z
  .string()
  .max(PROMPT_TEMPLATE_MAX_LENGTH)
  .refine((value) => !LONE_SURROGATE.test(value), "prompt content must be well-formed text")
export type PromptLegacySnapshotContent = z.infer<typeof PromptLegacySnapshotContent>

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


/**
 * SPEC-0011 slice D (#1368): legacy-state evidence of one book family, recorded
 * when the family is first published so that a later write by a pre-D build is
 * detected (transition, mixed-version book compatibility).
 *
 * The inventory is bounded to the locations the supported legacy reader
 * (`prompt.ts`) can reach for the family under `<book>/prompts`:
 *
 * - `versions`: the directory `.versions/<family>` (`variant: null`) or
 *   `.versions/<family>__<segment>`. `pointer`: `.current` names an existing
 *   file, and the reader uses it without listing the directory. `listing`: no
 *   usable pointer, so the reader takes the code-unit last `.liquid` name. That
 *   order is the old reader's compatibility rule, not a chronology.
 * - `flat`: `<family>.liquid` (`variant: null`) or `<family>__<segment>.liquid`.
 * - `model-folder`: `<segment>/<family>.liquid`.
 *
 * Only present locations are entries. An unreadable location cannot be
 * recorded as absent: the adapter records nothing and does not materialize.
 * Names are identities. Entries are in ascending `promptLegacyEvidenceKey` order
 * so that one observation has one representation, not to order history. The
 * evidence detects a changed `.current`, a changed recorded file, and a
 * location that appeared or disappeared. It does not detect a file added to a
 * `listing` directory that leaves the recorded last name unchanged, or any edit
 * that leaves every recorded location unchanged.
 */
export const PROMPT_LEGACY_EVIDENCE_FORMAT = "legacy-evidence-v1" as const

/** Upper bound on the recorded locations of one family. */
export const PROMPT_LEGACY_INVENTORY_MAX_ENTRIES = 1024

/** A model segment the legacy reader can reach: the output of its model-id folder sanitizer. */
export const PromptLegacyModelSegment = z.string().min(1).max(256).regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/)
export type PromptLegacyModelSegment = z.infer<typeof PromptLegacyModelSegment>

/** A legacy history file name, as the reader accepts it in `.current`: a `.liquid` name with no separator or `..`. */
export const PromptLegacyVersionFileName = z
  .string()
  .min(".liquid".length + 1)
  .max(255)
  .refine(
    (name) => name.endsWith(".liquid") && !/[/\\\0]/.test(name) && !name.includes(".."),
    "a legacy version file name is one path segment ending in .liquid",
  )
export type PromptLegacyVersionFileName = z.infer<typeof PromptLegacyVersionFileName>

/** The bytes of one recorded legacy file. Empty files are recorded as such. */
export const PromptLegacyFileFact = z
  .object({ sha256: PromptSha256, byteLength: z.number().int().nonnegative() })
  .strict()
export type PromptLegacyFileFact = z.infer<typeof PromptLegacyFileFact>

const legacyNamedFile = PromptLegacyFileFact.extend({ name: PromptLegacyVersionFileName }).strict()

export const PromptLegacyEvidenceEntry = z.discriminatedUnion("location", [
  z
    .object({
      location: z.literal("versions"),
      variant: PromptLegacyModelSegment.nullable(),
      selection: z.discriminatedUnion("via", [
        /** `current`: the raw bytes of `.current`; `file`: the file it names. */
        z.object({ via: z.literal("pointer"), currentSha256: PromptSha256, file: legacyNamedFile }).strict(),
        /** `current`: raw bytes of an unusable `.current`, or null when there is none; `file`: null for no `.liquid` file. */
        z.object({ via: z.literal("listing"), currentSha256: PromptSha256.nullable(), file: legacyNamedFile.nullable() }).strict(),
      ]),
    })
    .strict(),
  PromptLegacyFileFact.extend({ location: z.literal("flat"), variant: PromptLegacyModelSegment.nullable() }).strict(),
  PromptLegacyFileFact.extend({ location: z.literal("model-folder"), folder: PromptLegacyModelSegment }).strict(),
])
export type PromptLegacyEvidenceEntry = z.infer<typeof PromptLegacyEvidenceEntry>

/** Identity of a recorded location: at most one entry per key. */
export const promptLegacyEvidenceKey = (
  entry: Pick<PromptLegacyEvidenceEntry, "location"> & { variant?: string | null; folder?: string },
): string => (entry.location === "model-folder" ? `model-folder:${entry.folder}` : `${entry.location}:${entry.variant ?? ""}`)

const ascendingKeys = (keys: string[]): boolean => keys.every((key, index) => index === 0 || keys[index - 1]! < key)

/**
 * The exact text whose SHA-256 is `PromptLegacyEvidence.digest`. The hash is
 * the adapter's, computed from a fresh observation; it is never taken from a
 * client.
 */
export const promptLegacyEvidenceCanonical = (family: string, entries: readonly PromptLegacyEvidenceEntry[]): string =>
  JSON.stringify([
    PROMPT_LEGACY_EVIDENCE_FORMAT,
    family,
    entries.map((entry) => {
      if (entry.location === "versions") {
        const { via, currentSha256, file } = entry.selection
        return [entry.location, entry.variant, via, currentSha256, file && [file.name, file.sha256, file.byteLength]]
      }
      return [entry.location, entry.location === "flat" ? entry.variant : entry.folder, entry.sha256, entry.byteLength]
    }),
  ])

export const PromptLegacyEvidence = z
  .object({
    format: z.literal(PROMPT_LEGACY_EVIDENCE_FORMAT),
    family: PromptFamilyName,
    entries: z.array(PromptLegacyEvidenceEntry).max(PROMPT_LEGACY_INVENTORY_MAX_ENTRIES),
    /** SHA-256 of `promptLegacyEvidenceCanonical(family, entries)`. */
    digest: PromptSha256,
  })
  .strict()
  .refine((value) => ascendingKeys(value.entries.map(promptLegacyEvidenceKey)), {
    message: "legacy evidence entries must be distinct and in ascending key order",
    path: ["entries"],
  })
export type PromptLegacyEvidence = z.infer<typeof PromptLegacyEvidence>

/** Where a retained legacy copy was read: a location of the family's evidence, plus the file name inside a `versions` directory. */
export const PromptLegacyCopySource = z.discriminatedUnion("location", [
  z.object({ location: z.literal("versions"), variant: PromptLegacyModelSegment.nullable(), name: PromptLegacyVersionFileName }).strict(),
  z.object({ location: z.literal("flat"), variant: PromptLegacyModelSegment.nullable() }).strict(),
  z.object({ location: z.literal("model-folder"), folder: PromptLegacyModelSegment }).strict(),
])
export type PromptLegacyCopySource = z.infer<typeof PromptLegacyCopySource>

/**
 * Immutable sidecar of one immutable version file. `legacySource` names the
 * legacy file a `legacy-snapshot` version was copied from, so that a consent
 * receipt can recognise the same legacy choice after first publication.
 */
export const PromptVersionMetadata = z
  .object({
    format: z.literal(PROMPT_STORE_FORMAT_VERSION),
    versionId: UUID,
    contentSha256: PromptSha256,
    /** Zero only for a `legacy-snapshot` version of an empty legacy file. */
    byteLength: z.number().int().nonnegative(),
    createdAt: z.string().datetime(),
    origin: PromptVersionOrigin,
    savedModel: PromptSavedModel,
    shippedBase: PromptShippedBase,
    legacySource: PromptLegacyCopySource.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.legacySource !== undefined && value.origin !== "legacy-snapshot") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "only a legacy-snapshot version names a legacy source", path: ["legacySource"] })
    }
    if (value.byteLength === 0 && value.origin !== "legacy-snapshot") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "only a legacy-snapshot version can be empty", path: ["byteLength"] })
    }
  })
export type PromptVersionMetadata = z.infer<typeof PromptVersionMetadata>

/**
 * `legacyEvidence` is written by the first publication of a book family (slice D)
 * and never changes. It is absent for a global target, and for a book
 * namespace that B1 published without it.
 */
export const PromptNamespaceMarker = z
  .object({
    format: z.literal(PROMPT_STORE_FORMAT_VERSION),
    target: PromptNamespaceTarget,
    createdAt: z.string().datetime(),
    legacyEvidence: PromptLegacyEvidence.optional(),
  })
  .strict()
  .refine(
    (value) => value.legacyEvidence === undefined || (value.target.scope === "book" && value.legacyEvidence.family === value.target.family),
    { message: "legacy evidence belongs to its own book family only", path: ["legacyEvidence"] },
  )
export type PromptNamespaceMarker = z.infer<typeof PromptNamespaceMarker>

export const PromptUnresolvedSnapshotEntry = z
  .object({ candidate: PromptCandidate, versionId: UUID })
  .strict()
export type PromptUnresolvedSnapshotEntry = z.infer<typeof PromptUnresolvedSnapshotEntry>

/** Upper bound on the legacy copies one publication retains. */
export const PROMPT_MATERIALIZE_MAX_COPIES = 10_000

/**
 * A committed record's reference to the resolution record whose evidence is in
 * effect: the carrier's selection id and the digest of the evidence it must carry.
 */
export const PromptLegacyEvidenceRef = z.object({ selectionId: UUID, digest: PromptSha256 }).strict()
export type PromptLegacyEvidenceRef = z.infer<typeof PromptLegacyEvidenceRef>

const selectionBase = {
  format: z.literal(PROMPT_STORE_FORMAT_VERSION),
  selectionId: UUID,
  /** Monotonic per namespace, so a managed A→B→A sequence is detectable. */
  generation: z.number().int().positive(),
  previousSelectionId: UUID.nullable(),
  createdAt: z.string().datetime(),
  /**
   * History membership: the versions a publication retained from legacy files,
   * one per retained copy, in copy order. Carried only by a book family's first
   * publication (generation 1, no previous selection) and by a resolution
   * record (one that carries `legacyEvidence`). Records are immutable and every
   * later selection chains back through them, so no later selection can remove
   * a member. Absent on every other record and on namespaces published without
   * legacy retention; `[]` when the publication retained no copy. These ids are
   * history only after the publication committed: nothing outside the committed
   * selection chain is ever a member.
   */
  retainedVersionIds: z.array(UUID).max(PROMPT_MATERIALIZE_MAX_COPIES).optional(),
  /**
   * Resolution record only: the fresh legacy evidence an explicit managed Save,
   * Restore or Use default accepted for a book family whose legacy files had
   * diverged from the evidence in effect. It becomes the family's effective
   * evidence. Never on a first publication (the marker's evidence applies).
   */
  legacyEvidence: PromptLegacyEvidence.optional(),
  /**
   * Every later record of a family that has been resolved: the resolution record
   * whose `legacyEvidence` is in effect, and that evidence's digest. The digest
   * authenticates the referenced record as the carrier; the record itself is
   * only read, never trusted, without it.
   */
  legacyEvidenceRef: PromptLegacyEvidenceRef.optional(),
}

type SelectionHistoryRecord = {
  kind: string
  cause: string
  selectionId: string
  generation: number
  previousSelectionId: string | null
  retainedVersionIds?: string[]
  legacyEvidence?: PromptLegacyEvidence
  legacyEvidenceRef?: PromptLegacyEvidenceRef
  versionId?: string
  snapshot?: Array<{ versionId: string }>
}

/** A resolution publishes only the user's explicit managed action. */
const RESOLUTION_CAUSES: Readonly<Record<string, readonly string[]>> = { version: ["save", "restore"], inherit: ["reset"] }

/**
 * Consistency of one record's history fields. Each record is exactly one of:
 *
 * - first publication (generation 1, no previous selection): may retain
 *   versions, which must agree with what it selected (a migration or restore
 *   selects a retained copy; a save adds a version that is not one); never
 *   carries evidence or a reference (the marker's evidence applies);
 * - resolution (carries `legacyEvidence`): generation 2 or later, retains
 *   versions (possibly none), is an explicit Save, Restore or Use default, and
 *   carries no reference; a save adds a version that is not retained;
 * - referencing (carries `legacyEvidenceRef`): generation 3 or later, names
 *   another record, retains nothing and carries no evidence;
 * - plain: none of the three.
 *
 * Book-family scope, marker evidence and the referenced carrier are cross-file
 * checks left to the reader.
 */
const checkSelectionHistory = (record: SelectionHistoryRecord, ctx: z.RefinementCtx, path: (string | number)[]) => {
  const at = (key: string) => (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [...path, key] })
  const retainedIssue = at("retainedVersionIds")
  const evidenceIssue = at("legacyEvidence")
  const refIssue = at("legacyEvidenceRef")
  const first = record.generation === 1 && record.previousSelectionId === null
  const bookOnly = record.kind !== "shipped-default" && record.cause !== "create-variant"
  const retained = record.retainedVersionIds
  const members = new Set(retained ?? [])

  if (record.legacyEvidence !== undefined) {
    if (record.generation < 2 || record.previousSelectionId === null) evidenceIssue("only a later explicit publication resolves legacy evidence")
    if (!(RESOLUTION_CAUSES[record.kind] ?? []).includes(record.cause)) evidenceIssue("a resolution is an explicit Save, Restore or Use default")
    if (retained === undefined) retainedIssue("a resolution records the versions it retained")
    if (record.legacyEvidenceRef !== undefined) refIssue("a resolution carries its own evidence, not a reference")
  }
  if (record.legacyEvidenceRef !== undefined) {
    if (record.generation < 3 || record.previousSelectionId === null) refIssue("only a record after a resolution references its evidence")
    if (record.legacyEvidenceRef.selectionId === record.selectionId) refIssue("a record cannot reference itself")
    if (!bookOnly) refIssue("only a book family references legacy evidence")
    if (retained !== undefined) retainedIssue("a referencing record retains no versions")
  }
  if (retained === undefined) return
  if (new Set(retained).size !== retained.length) retainedIssue("retained versions must be distinct")
  if (!first && record.legacyEvidence === undefined) retainedIssue("only a first publication or a resolution retains versions")
  if (!bookOnly) retainedIssue("only a book family retains versions")
  if (record.kind === "version" && record.versionId !== undefined) {
    const isMember = members.has(record.versionId)
    if (record.cause === "save" && isMember) retainedIssue("a saved version is not a retained copy")
    // A resolution's Restore may also select an earlier committed version, which only the store can check.
    if (first && record.cause !== "save" && !isMember) retainedIssue("the selected version must be a retained copy")
  }
  if (record.kind === "unresolved" && (record.snapshot ?? []).some((entry) => !members.has(entry.versionId))) {
    retainedIssue("every snapshot version must be a retained copy")
  }
}

export const PromptVersionSelection = z
  .object({
    ...selectionBase,
    kind: z.literal("version"),
    /** `migration`: the legacy winner chosen at first publication, not a user action. */
    cause: z.enum(["save", "create-variant", "restore", "migration"]),
    versionId: UUID,
  })
  .strict()
export const PromptInheritSelection = z
  .object({ ...selectionBase, kind: z.literal("inherit"), cause: z.enum(["reset", "migration"]) })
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
export const PromptSelectionRecord = z
  .discriminatedUnion("kind", [
    PromptVersionSelection,
    PromptInheritSelection,
    PromptShippedDefaultSelection,
    PromptUnresolvedSelection,
  ])
  .superRefine((record, ctx) => checkSelectionHistory(record, ctx, []))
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

const selectedVersionShape = { metadata: PromptVersionMetadata, content: PromptLegacySnapshotContent }
/** Empty content only for an empty `legacy-snapshot` version: content is empty exactly when the recorded length is zero. */
const consistentSelectedVersion = (value: { metadata: PromptVersionMetadata; content: string }, ctx: z.RefinementCtx) => {
  if ((value.content.length === 0) !== (value.metadata.byteLength === 0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "selected content must be empty exactly when its version is", path: ["content"] })
  }
}
const SelectedVersion = z.object(selectedVersionShape).strict().superRefine(consistentSelectedVersion)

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
        /**
         * The effective legacy evidence: the latest resolution's (the current
         * record's own, or the one its reference names), else the marker's.
         */
        legacyEvidence: PromptLegacyEvidence.optional(),
        /** The resolution record that carries the effective evidence; absent when it is the marker's. */
        legacyEvidenceSelectionId: UUID.optional(),
      })
      .strict(),
    z
      .object({
        state: z.literal("unresolved"),
        revision: PromptRevision,
        generation: z.number().int().positive(),
        selection: PromptUnresolvedSelection,
        snapshot: z
          .array(z.object({ ...selectedVersionShape, candidate: PromptCandidate }).strict().superRefine(consistentSelectedVersion))
          .min(1)
          .max(PROMPT_SNAPSHOT_MAX_ENTRIES),
        /**
         * The effective legacy evidence: the latest resolution's (the current
         * record's own, or the one its reference names), else the marker's.
         */
        legacyEvidence: PromptLegacyEvidence.optional(),
        /** The resolution record that carries the effective evidence; absent when it is the marker's. */
        legacyEvidenceSelectionId: UUID.optional(),
      })
      .strict(),
  ])
  .superRefine((value, ctx) => {
    if (value.state === "legacy") return
    const issue = (message: string, key: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [key] })
    if (value.generation !== value.selection.generation) issue("generation must be the selection record's", "generation")
    checkSelectionHistory(value.selection, ctx, ["selection"])
    // The effective evidence a state reports is exactly the one its record makes authoritative.
    const selection = value.selection
    const authority = selection.legacyEvidence
      ? { selectionId: selection.selectionId, digest: selection.legacyEvidence.digest }
      : selection.legacyEvidenceRef
    if (authority) {
      if (value.legacyEvidence?.digest !== authority.digest) issue("effective evidence must be the one the selection names", "legacyEvidence")
      if (value.legacyEvidenceSelectionId !== authority.selectionId) issue("effective evidence must name the record that carries it", "legacyEvidenceSelectionId")
    } else if (value.legacyEvidenceSelectionId !== undefined) {
      issue("evidence from the marker names no record", "legacyEvidenceSelectionId")
    }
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

const legacyCopySourceId = (source: PromptLegacyCopySource): string =>
  source.location === "versions" ? `${promptLegacyEvidenceKey(source)}/${source.name}` : promptLegacyEvidenceKey(source)

/** One legacy file retained as an immutable `legacy-snapshot` version with unknown shipped provenance. */
export const PromptLegacyCopy = z
  .object({ source: PromptLegacyCopySource, content: PromptLegacySnapshotContent, savedModel: PromptSavedModel })
  .strict()
export type PromptLegacyCopy = z.infer<typeof PromptLegacyCopy>

/** Index of a copy in the `copies` of the same input. */
const copyRef = z.number().int().nonnegative()

/** Distinct copy sources, each from a location the evidence records. */
const checkLegacyCopies = (evidence: PromptLegacyEvidence, copies: readonly PromptLegacyCopy[], ctx: z.RefinementCtx) => {
  const issue = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: ["copies"] })
  const sources = copies.map((copy) => legacyCopySourceId(copy.source))
  if (new Set(sources).size !== sources.length) issue("copy sources must be distinct")
  const recorded = new Set(evidence.entries.map(promptLegacyEvidenceKey))
  if (copies.some((copy) => !recorded.has(promptLegacyEvidenceKey(copy.source)))) {
    issue("every copy must come from a location the evidence records")
  }
}

/**
 * Acceptance of a detected legacy divergence by an explicit managed Save,
 * Restore or Use default of a book family. Composed by the server inside the
 * writer gate from a fresh observation; never a client value.
 *
 * Checked here: the evidence's shape, distinct copy sources, each from a
 * location the evidence records. Left to the primitive, which has the
 * committed state and can hash: the target is a book family with marker
 * evidence; the evidence digest is recomputed and differs from the effective
 * evidence (else there is nothing to resolve); the evidence family is the
 * target's; a copy of every recorded file (zero-byte included) of every
 * location that is new or whose recorded fact differs from the effective
 * evidence, plus every `.liquid` file of each such `versions` directory, each
 * copy's bytes equal to what the evidence records. No copy is skipped as a
 * duplicate of an existing member. A mutation carrying a resolution always
 * publishes a new generation: it is never a no-op.
 */
export const PromptLegacyResolution = z
  .object({
    legacyEvidence: PromptLegacyEvidence,
    copies: z.array(PromptLegacyCopy).max(PROMPT_MATERIALIZE_MAX_COPIES),
  })
  .strict()
  .superRefine((value, ctx) => checkLegacyCopies(value.legacyEvidence, value.copies, ctx))
export type PromptLegacyResolution = z.infer<typeof PromptLegacyResolution>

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
    /** Book family only: accept a detected legacy divergence with this Save. */
    legacyResolution: PromptLegacyResolution.optional(),
  })
  .strict()
  .refine((value) => value.legacyResolution === undefined || value.intent === "save", {
    message: "only a Save resolves legacy evidence; create-variant never does",
    path: ["legacyResolution"],
  })
export type SavePromptInput = z.infer<typeof SavePromptInput>

/**
 * Exactly one of `versionId` (a version already in the committed history) or
 * `copy` (a copy retained by this same resolution, which `copy` requires).
 */
export const RestorePromptInput = z
  .object({
    ...revisionInput,
    versionId: UUID.optional(),
    copy: copyRef.optional(),
    /** Book family only: accept a detected legacy divergence with this Restore. */
    legacyResolution: PromptLegacyResolution.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const issue = (message: string, key: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [key] })
    if ((value.versionId === undefined) === (value.copy === undefined)) issue("restore exactly one version or one retained copy", "versionId")
    if (value.copy !== undefined) {
      if (value.legacyResolution === undefined) issue("a retained copy is restored only by the resolution that retains it", "copy")
      else if (value.copy >= value.legacyResolution.copies.length) issue("a restore must name a retained copy", "copy")
    }
  })
export type RestorePromptInput = z.infer<typeof RestorePromptInput>

export const ResetPromptInput = z
  .object({
    ...revisionInput,
    /** Book family only: accept a detected legacy divergence with this Use default. */
    legacyResolution: PromptLegacyResolution.optional(),
  })
  .strict()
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

/**
 * The single selection a first publication commits, over the retained copies:
 *
 * - `migration-version` / `migration-inherit` / `migration-unresolved`: the
 *   legacy projection's result, published with cause `migration` (unresolved:
 *   `migration-unresolved`). No user action is recorded.
 * - `save` / `restore` / `reset`: the user's first managed action, published
 *   with its own cause in the same publication, so that a Save whose bytes
 *   equal the legacy winner is still a managed change (consent translation).
 */
export const MaterializeSelection = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("migration-version"), copy: copyRef }).strict(),
  z.object({ kind: z.literal("migration-inherit") }).strict(),
  z
    .object({
      kind: z.literal("migration-unresolved"),
      snapshot: z
        .array(z.object({ candidate: PromptCandidate, copy: copyRef }).strict())
        .min(1)
        .max(PROMPT_SNAPSHOT_MAX_ENTRIES)
        .refine(distinctCandidates, "snapshot candidates must be distinct"),
    })
    .strict(),
  z
    .object({ kind: z.literal("save"), content: PromptTemplateContent, savedModel: PromptSavedModel, shippedBase: PromptShippedBase })
    .strict(),
  z.object({ kind: z.literal("restore"), copy: copyRef }).strict(),
  z.object({ kind: z.literal("reset") }).strict(),
])
export type MaterializeSelection = z.infer<typeof MaterializeSelection>

/**
 * First publication of one book family that has no committed namespace: every
 * retained copy, the recorded legacy evidence and exactly one selection, in one
 * publication (generation 1). Valid only while the namespace is absent.
 *
 * Checked here: the evidence's shape and order; distinct copy sources, each
 * naming a location present in the evidence; a copy of every file the evidence
 * records (zero-byte files included); every copy reference in range. The other
 * history files of each `versions` directory are not in the evidence: the
 * adapter lists each such directory once and retains every `.liquid` file.
 * Left to the primitive, which can hash: the evidence digest, each copy's bytes
 * against its recorded location where the evidence records them, and the
 * evidence family against the target.
 */
export const MaterializePromptInput = z
  .object({
    ...revisionInput,
    legacyEvidence: PromptLegacyEvidence,
    copies: z.array(PromptLegacyCopy).max(PROMPT_MATERIALIZE_MAX_COPIES),
    selection: MaterializeSelection,
  })
  .strict()
  .superRefine((value, ctx) => {
    const issue = (message: string, key: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [key] })
    checkLegacyCopies(value.legacyEvidence, value.copies, ctx)
    const retained = new Set(value.copies.map((copy) => legacyCopySourceId(copy.source)))
    const recordedFiles = value.legacyEvidence.entries.flatMap((entry) => {
      if (entry.location !== "versions") return [promptLegacyEvidenceKey(entry)]
      const file = entry.selection.file
      return file ? [`${promptLegacyEvidenceKey(entry)}/${file.name}`] : []
    })
    if (recordedFiles.some((file) => !retained.has(file))) issue("every recorded legacy file must be retained", "copies")
    const selection = value.selection
    const refs =
      selection.kind === "migration-version" || selection.kind === "restore"
        ? [selection.copy]
        : selection.kind === "migration-unresolved"
          ? selection.snapshot.map((entry) => entry.copy)
          : []
    if (refs.some((ref) => ref >= value.copies.length)) issue("a selection must name a retained copy", "selection")
  })
export type MaterializePromptInput = z.infer<typeof MaterializePromptInput>

/**
 * The materialize mutation of the book writer. Not yet a member of
 * `BookPromptMutation`: it joins that union together with the writer's
 * dispatch of it, so that the union never admits a kind the writer cannot
 * publish.
 */
export const BookPromptMaterializeMutation = z
  .object({ kind: z.literal("materialize"), input: MaterializePromptInput })
  .strict()
export type BookPromptMaterializeMutation = z.infer<typeof BookPromptMaterializeMutation>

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
 * SPEC-0011 slice B2 (#1366): the book-only prompt writer adapter, used by
 * slice D (#1368) for the activated `page_sectioning` book family.
 *
 * A book's override root is always `<bookDir>/prompts`; the caller names the
 * book and the adapter-supplied root identity, never a root directory, a scope
 * or a global target.
 */
export const BookPromptRoot = z.object({ bookDir: z.string().min(1).max(4096), rootId: PromptRootId }).strict()
export type BookPromptRoot = z.infer<typeof BookPromptRoot>

export const BookPromptMutationKind = z.enum(["save", "restore", "reset", "unresolved-snapshot", "materialize"])
export type BookPromptMutationKind = z.infer<typeof BookPromptMutationKind>

/** The single mutation a book prompt writer call publishes, prepared inside the book writer gate. */
export const BookPromptMutation = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("save"), input: SavePromptInput }).strict(),
  z.object({ kind: z.literal("restore"), input: RestorePromptInput }).strict(),
  z.object({ kind: z.literal("reset"), input: ResetPromptInput }).strict(),
  z.object({ kind: z.literal("unresolved-snapshot"), input: UnresolvedSnapshotInput }).strict(),
  BookPromptMaterializeMutation,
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
export const GlobalPromptMutationKind = z.enum(["save", "restore", "reset", "unresolved-snapshot"])
export type GlobalPromptMutationKind = z.infer<typeof GlobalPromptMutationKind>
/** Legacy files and their resolution belong to book families only. */
const withoutLegacyResolution = { message: "a global prompt has no legacy evidence to resolve", path: ["legacyResolution"] }
const noLegacyResolution = (input: { legacyResolution?: unknown }) => input.legacyResolution === undefined
export const GlobalPromptMutation = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("save"), input: SavePromptInput.refine(noLegacyResolution, withoutLegacyResolution) }).strict(),
  z.object({ kind: z.literal("restore"), input: RestorePromptInput.refine(noLegacyResolution, withoutLegacyResolution) }).strict(),
  z.object({ kind: z.literal("reset"), input: ResetPromptInput.refine(noLegacyResolution, withoutLegacyResolution) }).strict(),
  z.object({ kind: z.literal("unresolved-snapshot"), input: UnresolvedSnapshotInput }).strict(),
])
export type GlobalPromptMutation = z.infer<typeof GlobalPromptMutation>
/**
 * Exactly a known `kind` and an `input`; `input` is left to the primitive, as
 * for books. Global kinds are listed on their own: the book-only `materialize`
 * kind never reaches a global target.
 */
export const GlobalPromptMutationEnvelope = z.object({ kind: GlobalPromptMutationKind, input: z.unknown() }).strict()
export type GlobalPromptMutationEnvelope = z.infer<typeof GlobalPromptMutationEnvelope>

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
