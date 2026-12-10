import { z } from "zod"

/**
 * Where text and pictures sit on one source PDF page, read from the PDF itself (no AI, before Extract
 * has run). Boxes are fractions of the page (0..1, top-left origin), so a client can draw them over a
 * page image of any size. Used by Extract's not-run mark-up.
 */
export const SourcePdfBlockKind = z.enum(["text", "image", "furniture"])
export type SourcePdfBlockKind = z.infer<typeof SourcePdfBlockKind>

export const SourcePdfBlock = z.object({
  /** "furniture": a short line at the page's top or bottom edge, such as a page number or running header. */
  kind: SourcePdfBlockKind,
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  /** Words in a text block; 0 for pictures. */
  words: z.number().int().nonnegative(),
})
export type SourcePdfBlock = z.infer<typeof SourcePdfBlock>

export const SourcePdfPageLayout = z.object({
  page: z.number().int().min(1),
  /** Page width / height. */
  ratio: z.number().positive(),
  blocks: z.array(SourcePdfBlock),
})
export type SourcePdfPageLayout = z.infer<typeof SourcePdfPageLayout>
