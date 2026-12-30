import { z } from "zod"
import { AuthoredContent } from "./content-authorship.js"

export const TocEntry = z.object({
  id: z.string(),
  title: z.string(),
  sectionId: z.string(),
  href: z.string(),
  chapterId: z.string(),
  level: z.number().int().min(1).max(6),
})
export type TocEntry = z.infer<typeof TocEntry>

export const TocGenerationOutput = AuthoredContent.extend({
  entries: z.array(TocEntry),
  pageCount: z.number().int(),
  generatedAt: z.string(),
})
export type TocGenerationOutput = z.infer<typeof TocGenerationOutput>

export const tocLLMSchema = z.object({
  reasoning: z.string(),
  entries: z.array(z.object({
    title: z.string(),
    level: z.number().int().min(1).max(6),
    sectionId: z.string(),
  })),
})

/** SPEC-0001 B6 (#1205): accepted generation evidence for one TOC version. */
export const TOC_GENERATION_EVIDENCE_NODE = "toc-generation-evidence"

const Digest = z.string().regex(/^[a-f0-9]{64}$/)

/**
 * Written only by a successful generated publication, in the same transaction
 * as the `ai` TOC version it names, and keyed to that version. A receipt is
 * freshness evidence, never authorship or replacement authority; version
 * numbers stay concurrency guards and `output` binds the receipt to content.
 */
export const TocGenerationEvidence = z.object({
  version: z.literal(1),
  tocVersion: z.number().int().positive(),
  /** Digest of the ordered inputs the generator consumed (its recipe). */
  recipe: Digest,
  /** Digest of the accepted `{ source, entries }`. */
  output: Digest,
}).strict()
export type TocGenerationEvidence = z.infer<typeof TocGenerationEvidence>
