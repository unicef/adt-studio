import { z } from "zod"
import { StepName, StageName } from "./pipeline.js"
import { StepWarning } from "./step-warning.js"

export const ProgressEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("step-start"),
    step: StepName,
  }),
  z.object({
    type: z.literal("step-progress"),
    step: StepName,
    publishedPageId: z.string().optional(),
    message: z.string(),
    page: z.number().int().optional(),
    totalPages: z.number().int().optional(),
  }),
  z.object({
    type: z.literal("step-complete"),
    step: StepName,
    outputComplete: z.boolean().optional(),
    /** English text for the CLI and the log; with warnings, their English rendering. */
    message: z.string().optional(),
    /** What the user should check after this step (SPEC-0021, §Step warnings). */
    warnings: z.array(StepWarning).optional(),
  }),
  z.object({
    type: z.literal("step-skip"),
    step: StepName,
    message: z.string().optional(),
  }),
  z.object({
    type: z.literal("step-error"),
    step: StepName,
    error: z.string(),
  }),
  z.object({
    type: z.literal("stage-complete"),
    stage: StageName,
  }),
  z.object({
    type: z.literal("stage-error"),
    stage: StageName,
    error: z.string(),
  }),
  z.object({
    type: z.literal("llm-log"),
    step: StepName,
    itemId: z.string(),
    promptName: z.string(),
    modelId: z.string(),
    cacheHit: z.boolean(),
    durationMs: z.number(),
    inputTokens: z.number().optional(),
    outputTokens: z.number().optional(),
    validationErrors: z.array(z.string()).optional(),
  }),
])
export type ProgressEvent = z.infer<typeof ProgressEvent>
