import { usePage, usePages } from "@/hooks/use-pages"
import type { EasyReadSectionBlock } from "@/api/client"
import { lowResThumbnail, pageViewThumbnailUrl } from "@/components/app/screens/pipeline/shared/page-thumbnail/pageThumbnail"

/**
 * One page of Easy Read for the inspector (results design gap 2): the existing page query (`usePage`, no new
 * API route) for the preview, the page text and the loading / error / refresh states, plus the page's
 * blocks from the book-wide Easy Read document.
 */
export function useEasyReadPageData(label: string, pageId: string, blocks: readonly EasyReadSectionBlock[]) {
  const query = usePage(label, pageId)
  const summary = usePages(label, { enabled: false }).data?.find((candidate) => candidate.pageId === pageId)
  const page = query.data
  return {
    query,
    page,
    summary,
    blocks,
    status: query.isError && !page ? ("error" as const) : !page ? ("loading" as const) : ("ready" as const),
    refreshFailed: !!page && query.isRefetchError,
    pageSrc: pageViewThumbnailUrl(label, pageId),
    lowSrc: lowResThumbnail(label, pageId),
    pageSize: summary?.pageWidth && summary.pageHeight ? { w: summary.pageWidth, h: summary.pageHeight } : null,
  }
}
