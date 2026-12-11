import { Link2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { getPageThumbnailUrl, type PageSummaryItem, type TocEntry } from "@/api/client"
import { cn } from "@/lib/utils"
import type { PageAspect } from "../../../shared/usePageAspect"

/**
 * Contents A's pages view (Design source 10858:4674): every page with a bookmark tab naming the entry that opens
 * there. The open entry's page is outlined. In "Change page" mode a page shows "Opens here" on hover and a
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
  /** The page the open entry opens on (outlined). */
  currentPage: number | null
  /** "Change page" is on for the open entry. */
  picking: boolean
  canPick: (pageNumber: number) => boolean
  onPick: (pageNumber: number) => void
  onOpenEntry: (entryId: string) => void
}) {
  const { t } = useLingui()
  return (
    <ul aria-label={t`Pages`} className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-x-4 gap-y-5">
      {pages.map((page) => {
        const here = byPage.get(page.pageNumber) ?? []
        const current = page.pageNumber === currentPage
        const pickable = picking && !current && canPick(page.pageNumber)
        const thumb = (
          <span
            className={cn(
              "relative block overflow-hidden rounded-[3px] border bg-card",
              current && "border-2 border-[color:var(--chrome-hex)]",
              pickable && "group-hover:border-2 group-hover:border-dashed group-hover:border-[color:var(--chrome-hex)]",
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
                    "max-w-full truncate rounded-t-md border border-b-0 px-2 py-1 text-left font-serif text-[12.5px] text-foreground hover:bg-muted",
                    current ? "border-[color:var(--chrome-hex)] bg-[color-mix(in_oklab,var(--chrome-hex)_10%,var(--card))]" : "bg-muted/60",
                  )}
                >
                  {here[0].title}
                  {here.length > 1 && <span className="ml-1 text-muted-foreground">{t`+${here.length - 1}`}</span>}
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
              <Trans>Page {page.pageNumber}</Trans>
            </span>
          </li>
        )
      })}
    </ul>
  )
}
