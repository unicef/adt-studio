import { z } from "zod"
import { PageSectioningSection } from "./page-sectioning.js"

/**
 * One section row of the page list. The semantic `sections` of a page use
 * this shape; so do the positioned render owners below.
 */
export const PageSummarySection = z.object({
  sectionId: z.string(),
  sectionIndex: z.number().int().nonnegative(),
  sectionType: z.string(),
  isActivity: z.boolean(),
  isPruned: z.boolean(),
  textPreview: z.string(),
})
export type PageSummarySection = z.infer<typeof PageSummarySection>

/**
 * Read-only view of the tree a page is CURRENTLY rendered from, when that is
 * the dedicated positioned `fixed-layout-sectioning` tree (SPEC-0003: the
 * fixed renderer publishes its positioned tree with the HTML). It uses the
 * same selection as `getRenderSectioningSelection`:
 *
 * - absent (`null`): the page renders from its semantic `page-sectioning`
 *   tree, including JSON-null positioned rows and older books whose
 *   positioned tree was stored in `page-sectioning`. Render owners are then
 *   the page's ordinary `sections`.
 * - `positioned`: the selected positioned row, with its own sections. No
 *   section or leaf ID is compared with the semantic tree.
 * - `unreadable`: the selected positioned row exists but cannot be read.
 *   There is no provable render owner, and the semantic tree is never used
 *   in its place.
 */
export const PageRenderOwners = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("positioned"),
    version: z.number().int().positive(),
    sections: z.array(PageSummarySection),
  }),
  z.object({ status: z.literal("unreadable"), version: z.number().int().positive() }),
])
export type PageRenderOwners = z.infer<typeof PageRenderOwners>

/** The page-detail counterpart of {@link PageRenderOwners}: the full positioned
 *  sections, for read-only display. Never a write target for semantic edits. */
export const PageRenderTree = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("positioned"),
    version: z.number().int().positive(),
    sections: z.array(PageSectioningSection),
  }),
  z.object({ status: z.literal("unreadable"), version: z.number().int().positive() }),
])
export type PageRenderTree = z.infer<typeof PageRenderTree>
