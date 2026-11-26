import { useEffect, useMemo, useState } from "react"
import { useQueries, type UseQueryResult } from "@tanstack/react-query"
import type { PageDetail } from "@/api/client"
import { pageQueryOptions } from "@/hooks/use-pages"

const BATCH = 10

export interface BatchedSearch {
  active: boolean
  /** Pages whose detail has been searched so far, and how many there are. */
  searched: number
  total: number
  /** Matches per page, from the details searched so far. */
  matchesOn: (pageId: string) => number
  shown: number
}

const combine = (results: UseQueryResult<PageDetail>[]) => ({
  details: results.map((result) => result.data),
  done: results.filter((result) => !result.isPending).length,
})

/**
 * Book-wide search over page details without a book-wide endpoint (results design gap 1): details load in
 * batches of 10, the next batch once the current one is in, so a 200-page book never fires 200 requests at
 * once. The count slot shows `Searching {n} of {N} pages…` meanwhile.
 */
export function useBatchedPageSearch(
  label: string,
  pages: readonly { pageId: string }[],
  query: string,
  hitsOf: (detail: PageDetail, query: string) => number,
): BatchedSearch {
  const active = query.trim().length > 0
  const [limit, setLimit] = useState(BATCH)
  useEffect(() => setLimit(BATCH), [query])
  const { details, done } = useQueries({
    queries: pages.map((page, index) => ({ ...pageQueryOptions(label, page.pageId), enabled: active && index < limit })),
    combine,
  })
  const enabled = Math.min(limit, pages.length)
  useEffect(() => {
    if (!active || limit >= pages.length) return
    const loaded = details.slice(0, enabled).filter((detail) => detail !== undefined).length
    if (loaded >= enabled) setLimit((current) => current + BATCH)
  }, [active, details, enabled, limit, pages.length])
  return useMemo(() => {
    const byPage = new Map<string, number>()
    let shown = 0
    if (active)
      details.forEach((detail, index) => {
        if (!detail) return
        const hits = hitsOf(detail, query)
        if (hits > 0) byPage.set(pages[index].pageId, hits)
        shown += hits
      })
    const searched = active ? Math.min(pages.length, details.filter((detail) => detail !== undefined).length) : 0
    return { active, searched, total: pages.length, matchesOn: (pageId: string) => byPage.get(pageId) ?? 0, shown }
  }, [active, details, pages, query, hitsOf, done]) // `done` re-runs as details land
}
