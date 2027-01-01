import { z } from "zod"
import { PageSectioningOutput } from "./page-sectioning.js"
import { AuthoredContent, AuthoredSaveGuard } from "./content-authorship.js"
import { StoryboardMergeState } from "./storyboard-preservation.js"
import { CapturedEvaluatedPromptInput, CapturedPromptInput, CapturedPromptPhaseInput } from "./prompt-inputs.js"

/**
 * Max upscale for a fixed-layout page filling its viewport. Shared by the
 * storyboard editor (`BookPreviewFrame`) and the packaged reader's fit script
 * (`renderPageHtml`) so the preview/export matches the size the user edits at.
 * 2× keeps rasterised art from getting too soft.
 */
export const FIXED_LAYOUT_MAX_SCALE = 2

/**
 * SPEC-0011 AC-12 (C): a late Storyboard prompt phase (activity answer or
 * visual review) the publishing attempt was granted that has no record. The
 * attempt did not render and consume it (`not-consumed`; it may not have run),
 * rendered its prompt more than once (`multiple-renders`), or the record
 * producer refused it (`unsupported`). Explicit, so a missing record is never
 * read as an unread phase, and it claims nothing about what was sent.
 */
const UnrecordedPromptPhase = z.object({
  status: z.literal("unrecorded"),
  reason: z.enum(["not-consumed", "multiple-renders", "unsupported"]),
}).strict()
const StoryboardPromptPhase = z.union([CapturedPromptPhaseInput, UnrecordedPromptPhase])
/**
 * The late phases of one published entry, keyed by role; a role is present
 * only when the publishing attempt was granted it. Each value is the input
 * identity of what that phase consumed (`CapturedPromptPhaseInput`) or an
 * explicit unrecorded state. Never freshness, consent, staleness or
 * provider-execution evidence, and never a whole-section claim.
 */
const StoryboardPromptPhases = z.object({
  answer: StoryboardPromptPhase.optional(),
  review: StoryboardPromptPhase.optional(),
}).strict().refine(phases => (["answer", "review"] as const).every(role => {
  const value = phases[role]
  return !value || !("kind" in value) || value.phase === role
}), { message: "a phase record must be stored under its own role" })

export const SectionRendering = z.object({
  /** Stable owner captured when this rendering is published; never an index. */
  sectionId: z.string().min(1).optional(),
  /** Retained metadata from development ownership repairs. It is not used to
   * resolve ownership or certify freshness; contradictory declarations fail closed. */
  ownerReview: z.object({
    signature: z.string(),
    renderingVersion: z.number().int().positive(),
    sectioningNode: z.enum(["page-sectioning", "fixed-layout-sectioning"]),
    sectioningVersion: z.number().int().positive(),
  }).optional(),
  /** Server-owned (SPEC-0011 AC-12): the prompt inputs the guarded generated
   * publication that wrote this entry captured at admission, and `output`, the
   * Storyboard section output signature (`storyboardSectionOutputSignature`)
   * of the entry it produced. Clients cannot supply it, and writes that change
   * an entry's content drop it. It is inspectable evidence only: it never
   * affects classification or freshness. `answer` is a static answer capture
   * (agent activity tool); `phases` are the late Storyboard phases the
   * publishing attempt consumed, beside the initial `render` record. `render`
   * is the static admission record (no `kind`) or, for an initial prompt
   * reaching a render-time include, the evaluated record (`kind:
   * "prompt-evaluated"`); readers discriminate on `kind`. Every record is input
   * identity only: not freshness, consent, staleness or execution evidence. */
  promptInputs: z.object({
    render: z.union([CapturedPromptInput, CapturedEvaluatedPromptInput]),
    answer: CapturedPromptInput.optional(),
    phases: StoryboardPromptPhases.optional(),
    output: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict().optional(),
  sectionIndex: z.number().int(),
  sectionType: z.string(),
  reasoning: z.string(),
  html: z.string(),
  activityReasoning: z.string().optional(),
  activityAnswers: z
    .record(z.string(), z.union([z.string(), z.boolean(), z.number()]))
    .optional(),
})
export type SectionRendering = z.infer<typeof SectionRendering>

export const WebRenderingOutput = AuthoredContent.extend({
  sections: z.array(SectionRendering),
  /** Import is a trust boundary even when the archive claims AI authorship. */
  imported: z.literal(true).optional(),
  /** Server-owned continuation evidence; never a completed generated baseline. */
  mergeState: StoryboardMergeState.optional(),
  /** Exact positioned-tree partner recorded by successful publication. */
  renderTreeVersion: z.number().int().positive().optional(),
})
export type WebRenderingOutput = z.infer<typeof WebRenderingOutput>

/** Canonical page pair returned by an atomic editor save. Acknowledged guards
 * and values travel together so a delayed GET cannot seed the next draft. */
export const StoryboardSaveResult = z.object({
  sectioningVersion: z.number().int().positive().nullable(),
  renderingVersion: z.number().int().positive().nullable(),
  sectioning: PageSectioningOutput.nullable(),
  rendering: WebRenderingOutput.nullable(),
})
export type StoryboardSaveResult = z.infer<typeof StoryboardSaveResult>

/** Clients edit content, not provenance or structural-operation evidence. */
export const RenderingSave = WebRenderingOutput.pick({ sections: true }).extend(AuthoredSaveGuard.shape)
export type RenderingSave = z.infer<typeof RenderingSave>
export const AiSectionEdit = z.object({
  ...AuthoredSaveGuard.shape,
  renderingBaseVersion: AuthoredSaveGuard.shape.baseVersion,
  instruction: z.string().trim().min(1),
  currentHtml: z.string().optional(),
})
export type AiSectionEdit = z.infer<typeof AiSectionEdit>
export const StoryboardSave = z.object({
  sectioning: PageSectioningOutput.omit({ source: true }).optional(),
  baseVersion: AuthoredSaveGuard.shape.baseVersion.optional(),
  rendering: WebRenderingOutput.pick({ sections: true }).optional(),
  renderingBaseVersion: AuthoredSaveGuard.shape.baseVersion.optional(),
  renderingInSync: z.boolean().default(false),
  /** Server-owned command: mirror the submitted source text into the selected
   * rendering. The server constructs that rendering; client HTML is refused. */
  sourceTextMirror: z.literal(true).optional(),
}).superRefine((value, ctx) => {
  if (value.sourceTextMirror) {
    if (value.rendering) ctx.addIssue({ code: "custom", path: ["rendering"], message: "sourceTextMirror does not accept a submitted rendering" })
    if (!value.sectioning) ctx.addIssue({ code: "custom", path: ["sectioning"], message: "sourceTextMirror requires sectioning" })
    if (value.renderingBaseVersion === undefined) ctx.addIssue({ code: "custom", path: ["renderingBaseVersion"], message: "sourceTextMirror requires renderingBaseVersion" })
  }
  if (value.rendering && value.renderingBaseVersion === undefined) {
    ctx.addIssue({ code: "custom", path: ["renderingBaseVersion"], message: "renderingBaseVersion is required for rendering saves" })
  }
  if (value.sectioning && value.baseVersion === undefined) {
    ctx.addIssue({ code: "custom", path: ["baseVersion"], message: "baseVersion is required for sectioning saves" })
  }
})
export type StoryboardSave = z.infer<typeof StoryboardSave>
/** Client request shape: defaulted fields such as renderingInSync may be omitted. */
export type StoryboardSaveInput = z.input<typeof StoryboardSave>

export const webRenderingLLMSchema = z.object({
  reasoning: z.string(),
  content: z.string(),
})

export const htmlEditLLMSchema = z.object({
  reasoning: z.string(),
  feasible: z
    .boolean()
    .describe(
      "true when the instruction was applied with HTML, text, layout, and styling changes alone; false when it needs new or changed images, a heading rank change, or changes outside this section",
    ),
  unsupported_reason: z
    .string()
    .describe(
      "Empty when feasible is true; otherwise one or two short sentences for a non-technical user, in the language of the instruction, saying what cannot be done and which storyboard tool to use instead",
    ),
  content: z
    .string()
    .describe("The edited section HTML, or the current HTML unchanged when feasible is false"),
})

export const activityAnswersLLMSchema = z.object({
  reasoning: z.string(),
  answers: z.array(
    z.object({
      id: z.string(),
      value: z.union([z.string(), z.boolean(), z.number()]),
    })
  ),
})

export const visualReviewLLMSchema = z.object({
  approved: z.boolean(),
  reasoning: z.string(),
  content: z.string(),
})

export const editVerifyLLMSchema = z.object({
  applied: z.boolean(),
  reason: z.string(),
})
