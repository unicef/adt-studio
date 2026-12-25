import { z } from "zod"

export const STORYBOARD_GENERATION_EVIDENCE_NODE = "storyboard-generation-evidence"

const Digest = z.string().regex(/^[a-f0-9]{64}$/)
export { StoryboardImageWitness } from "./storyboard-image-witness.js"

const FreshReviewPrompt = z.object({ name: z.literal("visual_review_flexible"), digest: Digest })
const OwnerRecipe = z.object({ sectionId: z.string().min(1), index: z.number().int().nonnegative(), signature: Digest,
  freshReviewPrompt: FreshReviewPrompt.optional() })

/** Content receipts, not replacement authority. The preservation planner owns
 * admission. Recipes contain no node-version counters or attempt completion. */
export const StoryboardGenerationRecipe = z.object({
  version: z.literal(1),
  pageId: z.string().min(1),
  layout: z.enum(["reflowable", "fixed"]),
  signature: Digest,
  owners: z.array(OwnerRecipe),
}).refine(value => new Set(value.owners.map(owner => owner.sectionId)).size === value.owners.length,
  "Recipe owners must be unique")
export type StoryboardGenerationRecipe = z.infer<typeof StoryboardGenerationRecipe>

/** Each digest describes the resolved resource actually consumed, including
 * model/backend/effective parameters rather than its display name alone. */
export const StoryboardRenderResources = z.object({
  prompt: Digest.optional(),
  model: Digest.optional(),
  answerPrompt: Digest.optional(),
  answerModel: Digest.optional(),
  template: Digest.optional(),
  reviewPrompt: Digest.optional(),
  reviewModel: Digest.optional(),
  screenshotRuntime: Digest.optional(),
  freshReviewPrompt: FreshReviewPrompt.optional(),
})
export type StoryboardRenderResources = z.infer<typeof StoryboardRenderResources>

export const StoryboardGenerationEvidence = z.object({
  version: z.literal(1),
  pageId: z.string().min(1),
  renderingVersion: z.number().int().positive(),
  /** Links accepted output/evidence to the immutable inspectable attempt logs. */
  operationId: z.string().uuid().optional(),
  page: z.object({ recipe: Digest, output: Digest }).optional(),
  freshSections: z.array(z.object({ sectionId: z.string().min(1), recipe: Digest, output: Digest,
    freshReviewPrompt: FreshReviewPrompt.optional() })),
}).refine(value => new Set(value.freshSections.map(owner => owner.sectionId)).size === value.freshSections.length,
  "Accepted fresh owners must be unique")
export type StoryboardGenerationEvidence = z.infer<typeof StoryboardGenerationEvidence>

/** Debug-log read projection, beside (never inside) a stored attempt record:
 * the attempt's operation had this page's output committed by the guarded
 * writer at these rendering versions (historical, from all retained evidence
 * versions). Not a claim that this response/candidate was accepted or that its
 * exact cache entry is current; absence proves no discard. */
export const LlmLogOperationAcceptance = z.object({
  scope: z.literal("operation"),
  operationId: z.string().uuid(),
  pageId: z.string().min(1),
  renderingVersions: z.array(z.number().int().positive()).nonempty(),
}).strict()
export type LlmLogOperationAcceptance = z.infer<typeof LlmLogOperationAcceptance>
