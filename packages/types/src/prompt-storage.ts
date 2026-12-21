import { z } from "zod"
import { sanitizeModelIdForPath } from "./model-id.js"

/**
 * SPEC-0011 slice B1 (#1366): durable prompt-override storage schemas.
 *
 * Inactive: no production reader or writer uses these yet. C (#1367) adds the
 * read projection, D (#1368) activates mutations.
 */
export const PROMPT_STORE_FORMAT_VERSION = 1 as const

/** UTF-16 length cap; the store also enforces well-formed UTF-8. */
export const PROMPT_TEMPLATE_MAX_LENGTH = 1_000_000

const SHA256_HEX = /^[a-f0-9]{64}$/
const UUID = z.string().uuid()

/** Logical prompt family, e.g. `page_sectioning`. `__` is reserved as the model separator. */
export const PromptFamilyName = z
  .string()
  .max(96)
  .regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/)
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

export const PromptTemplateContent = z.string().min(1).max(PROMPT_TEMPLATE_MAX_LENGTH)
export type PromptTemplateContent = z.infer<typeof PromptTemplateContent>

const PromptModelId = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => value === value.trim().toLowerCase(), "model id must be canonical lower case")

/** Generic template, or the exact-model variant keyed by its canonical model id. */
export const PromptCandidate = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("generic") }).strict(),
    z
      .object({
        kind: z.literal("model"),
        modelId: PromptModelId,
        modelKey: z.string().max(128).regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/),
      })
      .strict(),
  ])
  .refine((value) => value.kind === "generic" || sanitizeModelIdForPath(value.modelId) === value.modelKey, {
    message: "modelKey must be the path-safe form of modelId",
    path: ["modelKey"],
  })
export type PromptCandidate = z.infer<typeof PromptCandidate>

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

/**
 * Immutable selection record. `inherit` is the book Use default, `shipped-default`
 * the global one. `unresolved` carries the compatibility snapshot of effective
 * per-model selections that readers use instead of latest-history discovery.
 */
export const PromptSelectionRecord = z.discriminatedUnion("kind", [
  z
    .object({
      ...selectionBase,
      kind: z.literal("version"),
      cause: z.enum(["save", "create-variant", "restore"]),
      versionId: UUID,
    })
    .strict(),
  z.object({ ...selectionBase, kind: z.literal("inherit"), cause: z.literal("reset") }).strict(),
  z.object({ ...selectionBase, kind: z.literal("shipped-default"), cause: z.literal("reset") }).strict(),
  z
    .object({
      ...selectionBase,
      kind: z.literal("unresolved"),
      cause: z.literal("migration-unresolved"),
      snapshot: z
        .array(PromptUnresolvedSnapshotEntry)
        .min(1)
        .refine(
          (entries) =>
            new Set(entries.map((e) => (e.candidate.kind === "model" ? e.candidate.modelKey : ""))).size ===
            entries.length,
          "snapshot candidates must be distinct",
        ),
    })
    .strict(),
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
 */
export const PromptNamespaceState = z.discriminatedUnion("state", [
  z.object({ state: z.literal("legacy"), revision: PromptRevision }).strict(),
  z
    .object({
      state: z.literal("materialized"),
      revision: PromptRevision,
      generation: z.number().int().positive(),
      selection: PromptSelectionRecord,
      /** Null for an inherit / shipped-default selection. */
      selected: SelectedVersion.nullable(),
    })
    .strict(),
  z
    .object({
      state: z.literal("unresolved"),
      revision: PromptRevision,
      generation: z.number().int().positive(),
      selection: PromptSelectionRecord,
      snapshot: z.array(SelectedVersion.extend({ candidate: PromptCandidate }).strict()).min(1),
    })
    .strict(),
])
export type PromptNamespaceState = z.infer<typeof PromptNamespaceState>

/** `PROMPT_REVISION_REQUIRED` maps to HTTP 428 and `PROMPT_CONFLICT` to 409 when D adds routes. */
export const PromptStoreErrorCode = z.enum([
  "PROMPT_REVISION_REQUIRED",
  "PROMPT_CONFLICT",
  "PROMPT_INVALID_INPUT",
  "PROMPT_PATH_UNSAFE",
  "PROMPT_STORE_CORRUPT",
  "PROMPT_VERSION_NOT_FOUND",
  "PROMPT_CANDIDATE_COLLISION",
])
export type PromptStoreErrorCode = z.infer<typeof PromptStoreErrorCode>
