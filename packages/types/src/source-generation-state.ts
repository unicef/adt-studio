import { z } from "zod"

export const SourceGeneratorStep = z.enum(["quiz-generation", "glossary", "toc-generation"])
export type SourceGeneratorStep = z.infer<typeof SourceGeneratorStep>

/** Only the input-selection policy is needed to compare later source edits.
 * Absent policy means legacy output, whose original settings are unproven. */
export const SourceGenerationPolicy = z.object({
  quiz: z.object({ pagesPerQuiz: z.number().int().positive(), quizSectionTypes: z.array(z.string()).optional() }).optional(),
  tocMode: z.enum(["extract", "dynamic"]).optional(),
})
export type SourceGenerationPolicy = z.infer<typeof SourceGenerationPolicy>
export const SourceGenerationState = z.object({
  version: z.literal(1),
  needsUpdate: z.boolean(),
  policy: SourceGenerationPolicy,
  inputSignature: z.string().optional(),
})
export type SourceGenerationState = z.infer<typeof SourceGenerationState>

export const SourceGenerationReceipt = z.object({
  step: SourceGeneratorStep,
  policy: SourceGenerationPolicy,
  inputSignature: z.string(),
})
export type SourceGenerationReceipt = z.infer<typeof SourceGenerationReceipt>

/** Source observations belong to a particular rendering version, so restoring
 * old HTML cannot inherit the baseline of a newer successful rendering. This
 * diagnoses source changes; absence is legacy/unknown, never a read gate. */
export const StoryboardSourceState = z.object({
  version: z.literal(1),
  sections: z.array(z.object({
    sectionId: z.string(),
    layout: z.enum(["fixed", "reflowable"]),
    signature: z.string(),
  })),
})
export type StoryboardSourceState = z.infer<typeof StoryboardSourceState>

/** One stable owner whose selected saved rendering was produced from different
 * saved source than today's. This observes divergence only; it is not a
 * currentness claim and never names a missing/unowned rendering. */
export const StoryboardSourceDifference = z.object({
  pageId: z.string(),
  sectionId: z.string(),
  layout: z.enum(["fixed", "reflowable"]),
})
export type StoryboardSourceDifference = z.infer<typeof StoryboardSourceDifference>
