import { useEffect, useRef } from "react"
import { Link2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { getPageThumbnailUrl, type PageSummaryItem, type TocEntry } from "@/api/client"
import { cn } from "@/lib/utils"
import type { PageAspect } from "../../../shared/usePageAspect"
import { usePageWords } from "../../shared/list/pageWords"
import { showNearest } from "@/components/app/screens/pipeline/shared/showNearest"

/**
 * "All pages" (24d-27): every page with a tab naming the entry that opens there. The selected entry's page is outlined. In "Change page" mode a page shows "Opens here" on hover and a
 * click points the entry at it (pages with no section can't be picked).
 */
export function ContentsPages({
  label,
  pages,
  aspect,
  byPage,
  currentPage,
  picking,
  canPick,
  onPick,
  onOpenEntry,
}: {
  label: string
  pages: readonly PageSummaryItem[]
  aspect: PageAspect
  byPage: ReadonlyMap<number, TocEntry[]>
  /** The page the selected entry opens on (outlined). */
  currentPage: number | null
  /** "Change page" is on for the selected entry. */
  picking: boolean
  canPick: (pageNumber: number) => boolean
  onPick: (pageNumber: number) => void
  onOpenEntry: (entryId: string) => void
}) {
  const { t } = useLingui()
  const pageWords = usePageWords()
  const list = useRef<HTMLUListElement>(null)
  // The entry's page is in view when the pages open, and when another entry is selected.
  useEffect(() => {
    if (currentPage !== null) showNearest(list.current?.querySelector(`[data-page="${currentPage}"]`))
  }, [currentPage])
  return (
    <ul ref={list} aria-label={t`Pages`} className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-x-4 gap-y-5">
      {pages.map((page) => {
        const here = byPage.get(page.pageNumber) ?? []
        const current = page.pageNumber === currentPage
        const pickable = picking && !current && canPick(page.pageNumber)
        const thumb = (
          <span
            className={cn(
              "relative block overflow-hidden rounded-[4px] border bg-card",
              current && "border-2 border-[color:var(--step-ink)]",
              pickable && "group-hover:border-2 group-hover:border-foreground",
            )}
            style={{ aspectRatio: aspect.ratioOf(page) }}
          >
            <img src={getPageThumbnailUrl(label, page.pageId, 240)} alt="" loading="lazy" className={cn("size-full", aspect.fitOf(page) === "cover" ? "object-cover" : "object-contain")} />
            {pickable && (
              <span className="absolute inset-0 hidden items-center justify-center bg-background/40 group-hover:flex group-focus-visible:flex">
                <span className="flex items-center gap-1.5 rounded-md bg-foreground px-2.5 py-1.5 text-[12.5px] font-medium text-background">
                  <Link2 aria-hidden className="size-3.5" />
                  <Trans>Opens here</Trans>
                </span>
              </span>
            )}
          </span>
        )
        return (
          <li key={page.pageId} data-page={page.pageNumber} className="flex min-w-0 flex-col gap-1.5">
            <span className="flex h-7 min-w-0 items-end">
              {here.length > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenEntry(here[0].id)}
                  title={here.map((entry) => entry.title).join(" · ")}
                  className={cn(
                    "max-w-full truncate rounded-t-md px-2 py-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset text-left text-[13px] hover:bg-muted",
                    current ? "bg-[color:var(--step-ink-on-paper)] text-white hover:bg-[color:var(--step-ink-on-paper)]" : "bg-muted text-foreground",
                  )}
                >
                  {here[0].title}
                  {here.length > 1 && <span className="ml-1 opacity-75">{t`+${here.length - 1}`}</span>}
                </button>
              )}
            </span>
            {pickable ? (
              <button type="button" onClick={() => onPick(page.pageNumber)} aria-label={t`Open the entry on page ${page.pageNumber}`} className="group block rounded-[3px] text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                {thumb}
              </button>
            ) : (
              thumb
            )}
            <span className={cn("text-[13px] text-muted-foreground tabular-nums", current && "font-semibold text-foreground")}>
              {pageWords.page(page)}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
