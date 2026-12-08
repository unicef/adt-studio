import { z } from "zod"

/** Server policy result. Missing output is represented separately by exists. */
export const StoryboardClassification = z.enum(["ai", "manual", "unknown", "merge-invalidated"])
export type StoryboardClassification = z.infer<typeof StoryboardClassification>

/** Written only by a committed structural merge, never accepted from an editor
 * or imported bundle. Stored on the new rendering version, not inferred from
 * empty HTML or execution telemetry. A section continuation keeps page origin. */
export const StoryboardMergeState = z.object({
  operationId: z.string().uuid(),
  pageIds: z.array(z.string().min(1)).min(1).max(2),
  scope: z.enum(["page", "section"]),
  sectionIds: z.array(z.string().min(1)),
}).strict()
export type StoryboardMergeState = z.infer<typeof StoryboardMergeState>

/** Intent is separate from the final LLM prompt. It does not grant permission:
 * the server still validates operation, scope and selected versions. */
export const StoryboardRenderOrigin = z.object({
  kind: z.enum(["stage", "editor", "assistant", "page-rerender", "section-rerender", "activity-regenerate", "unprune", "merge-render", "automatic"]),
  userInstruction: z.string().trim().optional(),
  automaticInstruction: z.string().optional(),
  scope: z.enum(["page", "section"]),
}).strict()
export type StoryboardRenderOrigin = z.infer<typeof StoryboardRenderOrigin>

const Receipt = z.string().regex(/^[a-f0-9]{64}$/)
export const StoryboardPageProtection = z.object({
  pageId: z.string().min(1),
  pageNumber: z.number().int(),
  exists: z.boolean(),
  classification: StoryboardClassification,
  renderingVersion: z.number().int().nonnegative(),
  sourceVersion: z.number().int().nonnegative(),
  treeVersion: z.number().int().nonnegative(),
  activityVersion: z.number().int().nonnegative(),
  sectionIds: z.array(z.string().min(1)),
  receipt: Receipt,
  contentReceipt: Receipt,
}).strict()
export type StoryboardPageProtection = z.infer<typeof StoryboardPageProtection>

export const StoryboardProtectionSnapshot = z.object({
  targetLayout: z.enum(["fixed", "reflowable"]),
  layoutSwitch: z.boolean(),
  inputReceipt: Receipt,
  configurationReceipt: Receipt,
  pages: z.array(StoryboardPageProtection),
  workCount: z.number().int().nonnegative(),
  /** Read-only reuse-plan projection for scoped counts, never permission. */
  workPageIds: z.array(z.string().min(1)).optional(),
})
export type StoryboardProtectionSnapshot = z.infer<typeof StoryboardProtectionSnapshot>

/** Receipts come from a request-owned snapshot. Page IDs alone, booleans and
 * caller-provided classification are never replacement authority. */
export const StoryboardConsent = z.object({
  action: z.enum(["stage", "layout-switch", "section", "merge", "unprune", "merge-render", "restore"]),
  inputReceipt: Receipt,
  configurationReceipt: Receipt.optional(),
  pages: z.array(StoryboardPageProtection),
  sectionIds: z.array(z.string().min(1)).default([]),
  operationId: z.string().uuid().optional(),
}).strict()
export type StoryboardConsent = z.infer<typeof StoryboardConsent>

/** Optional owner subset is a consumer's generation plan, never permission to
 * replace protected siblings. Absence means the complete admitted page. */
export const StoryboardWorkItem = z.object({
  pageId: z.string().min(1),
  sectionIds: z.array(z.string().min(1)).optional(),
})
export type StoryboardWorkItem = z.infer<typeof StoryboardWorkItem>
export const StoryboardWorkPlan = z.object({
  work: z.array(StoryboardWorkItem),
  manual: z.array(StoryboardPageProtection),
  unknown: z.array(StoryboardPageProtection),
  workCount: z.number().int().nonnegative(),
})
export type StoryboardWorkPlan = z.infer<typeof StoryboardWorkPlan>

/** Version-bound acceptance information emitted from the guarded transaction.
 * Consumers persist typed evidence for this version inside that transaction. */
export const StoryboardPublicationAcceptance = z.object({
  pageId: z.string().min(1),
  renderingVersion: z.number().int().positive(),
  sectionIds: z.array(z.string().min(1)),
  contentChanged: z.boolean(),
})
export type StoryboardPublicationAcceptance = z.infer<typeof StoryboardPublicationAcceptance>

/** Internal operation plan assembled from validated HTTP input and stable
 * current owners. Every replacement still passes server admission. */
export const StoryboardRenderRequest = z.object({
  pageId: z.string().min(1),
  origin: StoryboardRenderOrigin,
  sectionIds: z.array(z.string().min(1)).default([]),
  consent: StoryboardConsent.optional(),
})
export type StoryboardRenderRequest = z.infer<typeof StoryboardRenderRequest>

export const StoryboardRevertStatus = z.object({
  generatedVersion: z.number().int().positive().nullable(),
  unavailable: z.enum(["none", "unsafe"]).nullable(),
  protection: StoryboardProtectionSnapshot.optional(),
})
export type StoryboardRevertStatus = z.infer<typeof StoryboardRevertStatus>
