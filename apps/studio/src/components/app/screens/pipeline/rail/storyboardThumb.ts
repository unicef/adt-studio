import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"

type ThumbPage = Pick<PipelinePage, "pageId" | "sections" | "renderingVersion" | "hasRendering" | "isDiscarded">

/**
 * A Storyboard rail page's picture. Only a built page that is in the book has a screenshot. A page left out of the book
 * or not built yet gets none (`sectionIndex: null`), so its thumb draws the PDF page instead of asking the server for a
 * screenshot that does not exist (a 404 on every load of the rail).
 */
export function storyboardThumb(page: ThumbPage) {
  const shot = page.hasRendering && !page.isDiscarded
  return {
    pageId: page.pageId,
    sectionIndex: shot ? (page.sections[0]?.sectionIndex ?? null) : null,
    cacheKey: page.renderingVersion,
    layered: true,
  }
}
