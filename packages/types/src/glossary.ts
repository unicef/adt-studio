import { z } from "zod"

export const GlossaryItem = z.object({
  id: z.string().optional(),
  source: z.enum(["ai", "manual"]).optional(),
  word: z.string(),
  definition: z.string(),
  variations: z.array(z.string()),
  emojis: z.array(z.string()),
  pruned: z.boolean().optional(),
  /** Book image (images table id) illustrating the term on glossary pages. */
  imageId: z.string().optional(),
})
export type GlossaryItem = z.infer<typeof GlossaryItem>

export const GlossaryOutput = z.object({
  items: z.array(GlossaryItem),
  pageCount: z.number().int(),
  generatedAt: z.string(),
})
export type GlossaryOutput = z.infer<typeof GlossaryOutput>

/** Versionless legacy editors remain supported conservatively. */
export const GlossaryEditRequest = GlossaryOutput.extend({
  version: z.number().int().min(1).optional(),
  /** Identifies the read-only ID projection shown by the current editor. */
  identitySignature: z.string().optional(),
})
export type GlossaryEditRequest = z.infer<typeof GlossaryEditRequest>

export const glossaryLLMSchema = z.object({
  reasoning: z.string(),
  items: z.array(
    z.object({
      word: z.string(),
      definition: z.string(),
      variations: z.array(z.string()),
      emojis: z.array(z.string()),
    })
  ),
})

/** SPEC-0001 B6 (#1205): accepted whole-document glossary generation. */
export const GLOSSARY_GENERATION_EVIDENCE_NODE = "glossary-generation-evidence"

const GlossaryEvidenceDigest = z.string().regex(/^[a-f0-9]{64}$/)

/**
 * One book-level item, appended only by a successful ordinary generation
 * publication in the same transaction as the glossary version it names
 * (`glossaryVersion`, the proof of that publication). `items` is the published
 * set of `ai` terms (ID and content digest). Freshness evidence only, never
 * authorship; reuse is not bound to the selected version.
 */
export const GlossaryGenerationEvidence = z.object({
  version: z.literal(1),
  glossaryVersion: z.number().int().positive(),
  recipe: GlossaryEvidenceDigest,
  items: z.array(z.object({ id: z.string().min(1), content: GlossaryEvidenceDigest }).strict()),
}).strict()
export type GlossaryGenerationEvidence = z.infer<typeof GlossaryGenerationEvidence>
