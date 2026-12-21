import { useMemo, useRef } from "react"
import { useQuery } from "@tanstack/react-query"
import { useBookRun } from "@/hooks/use-book-run"
import { useBookConfig } from "@/hooks/use-book-config"
import { sourcePdfLayoutQuery, useSourcePdfInfo } from "@/hooks/use-source-pdf-info"
import { groupPages } from "@/components/app/screens/pipeline/shared/groupPages"
import { pdfPagesOf } from "@/components/app/screens/pipeline/shared/pdfPages"
import { rememberedSingleRatio, runRatio } from "@/components/app/screens/pipeline/shared/usePageAspect"

/** A book page Extract has not read yet: the PDF pages it will be made from, and the id and number it will have. */
export interface PlannedPage {
  pageId: string
  pageNumber: number
  pdfPages: readonly number[]
}

const PORTRAIT = 3 / 4

/**
 * What a run of Extract still has to read, from the PDF and the book's page range and spreads (board card 6), so its
 * grid can show every page from the start. `ratio` is the shape its cards will have; null until the book's page shape
 * is known. Nothing while no run is `active`, nor in one that reads no pages (a resume that only goes on with the
 * pictures).
 */
export function usePlannedPages(label: string, pages: readonly { pageId: string; pageNumber: number }[], active: boolean): { planned: readonly PlannedPage[]; ratio: number | null } {
  const pageCount = useSourcePdfInfo(label).data?.pageCount ?? 0
  const config = useBookConfig(label).data?.config
  const start = config?.start_page != null ? Number(config.start_page) : 1
  const end = Math.min(pageCount, config?.end_page != null ? Number(config.end_page) : pageCount)
  const spread = config?.spread_mode === true
  const pairs = config?.spread_pairs

  // Kept once the reading is over: the last pages can reach the page list a moment after it.
  const readState = useBookRun().stepState("extract")
  const reads = useRef(false)
  if (!active) reads.current = false
  else if (readState !== "done" && readState !== "skipped") reads.current = true
  const reading = reads.current

  const planned = useMemo(() => {
    if (!reading || !config) return []
    const read = new Set(pages.flatMap((page) => pdfPagesOf(page)))
    return groupPages(start, end, spread, Array.isArray(pairs) ? pairs.map(Number) : [])
      .filter((group) => !group.some((page) => read.has(page)))
      .map((group) => ({ pageId: `pg${group.map((page) => String(page).padStart(3, "0")).join("")}`, pageNumber: group[0], pdfPages: group }))
  }, [reading, config, pages, start, end, spread, pairs])

  // The shape of one PDF page: remembered from this book's pages, else read from the PDF.
  const remembered = active ? rememberedSingleRatio(label) : null
  const layout = useQuery({ ...sourcePdfLayoutQuery(label, start), enabled: active && remembered === null && pageCount > 0 })
  const single = remembered ?? layout.data?.ratio ?? (layout.isError ? PORTRAIT : null)
  return { planned, ratio: active && config && single !== null ? runRatio({ ratio: single, single }, spread) : null }
}
