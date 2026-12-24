import { useCallback } from "react"
import { useQueries, type UseQueryResult } from "@tanstack/react-query"
import type { PageDetail } from "@/api/client"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { pageQueryOptions } from "@/hooks/use-pages"

/** The details of the pages that are loaded already; only the open page is asked for here. */
export function usePageDetails(label: string, pages: readonly PipelinePage[], open: string | null): ReadonlyMap<string, PageDetail> {
  const combine = useCallback(
    (results: UseQueryResult<PageDetail>[]) => new Map(results.flatMap(({ data }, index) => (data ? [[pages[index].pageId, data] as const] : []))),
    [pages],
  )
  return useQueries({ queries: pages.map((page) => ({ ...pageQueryOptions(label, page.pageId), enabled: page.pageId === open })), combine })
}
