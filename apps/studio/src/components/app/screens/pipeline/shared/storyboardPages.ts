import { hasPositionedOwners, storyboardSections } from "@/components/pipeline/stages/storyboard/lib/render-owners"
import type { PipelinePage } from "./usePipelineState"

/**
 * The book's pages as Storyboard works on them (develop's #1206). A fixed-layout page is drawn from the PDF as one
 * piece with its own section; the sections Sectioning made of it are edited there, and never stand in for it here.
 */
export function storyboardPages(pages: PipelinePage[]): PipelinePage[] {
  if (!pages.some(hasPositionedOwners)) return pages
  return pages.map((page) => {
    if (!hasPositionedOwners(page)) return page
    const sections = [...storyboardSections(page)]
    return { ...page, sections, isDiscarded: sections.length > 0 && sections.every((section) => section.isPruned) }
  })
}
