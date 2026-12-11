import { memo } from "react"
import { EyeOff, ScanText } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { PAGE_CARD_INTERACTIVE } from "../shared/pageCard"
import { CARD_SELECTED, NeedsLookTag } from "../shared/oldgrid/NeedsLookTag"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { isSharedPage } from "../shared/pageMotion"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { usePartWords, type PartWords } from "./page/partWords"

/** Every part of the page is left out of the book. */
export const allLeftOut = (page: { sectionCount: number; prunedSections: number[] }) => page.sectionCount > 0 && page.prunedSections.length >= page.sectionCount

/** The card's kind line (design G2): "Chapter opener", or "3 parts · Text, Activity…". */
export function kindLine(page: PipelinePage, words: PartWords): string {
  const inBook = page.sections.filter((section) => !section.isPruned)
  if (page.sectionCount === 0) return words.parts(0)
  if (page.sections.length === 1) return words.kind(page.sections[0].sectionType)
  const kinds = [...new Set((inBook.length > 0 ? inBook : page.sections).map((section) => words.kind(section.sectionType)))]
  return `${words.parts(page.sectionCount)} · ${kinds.join(", ")}`
}

/** The card's second line: the page's text, or (all left out) the text of its left-out parts — never "No text" for a page that has text (G3). */
export function previewLine(page: PipelinePage): string {
  const own = page.textPreview?.replace(/\n/g, " ").trim()
  if (own) return own
  return page.sections
    .map((section) => section.textPreview?.replace(/\n/g, " ").trim())
    .filter(Boolean)
    .join(" ")
}

export const SectioningPageCard = memo(function SectioningPageCard({
  label,
  page,
  onOpen,
  aspect = 3 / 4,
  fit = "cover",
  needsLook = false,
  reason = null,
  showReason = false,
  selected = false,
}: {
  label: string
  page: PipelinePage
  onOpen: (pageId: string) => void
  aspect?: number
  fit?: "cover" | "contain"
  needsLook?: boolean
  /** Why the page needs a look, in words ("Not in the book"). */
  reason?: string | null
  /** The L size: the tag reads the reason itself. */
  showReason?: boolean
  selected?: boolean
}) {
  const { t } = useLingui()
  const words = usePartWords()
  const out = allLeftOut(page)
  const name = words.page(page)
  const kind = kindLine(page, words)
  const preview = previewLine(page)
  const label2 = needsLook ? (reason ? t`Open ${name}, needs a look: ${reason}` : t`Open ${name}, needs a look`) : t`Open ${name}`
  return (
    <button
      type="button"
      onClick={() => onOpen(page.pageId)}
      data-page-card={page.pageId}
      data-left-out={out || undefined}
      aria-current={selected || undefined}
      aria-label={label2}
      className={cn("relative flex w-full flex-col overflow-hidden rounded-xl border bg-card text-left", PAGE_CARD_INTERACTIVE, selected && CARD_SELECTED)}
    >
      {/* Lab `pagemotion` B: the picture the page view grows out of (and back into). */}
      <div data-page-shot={page.pageId} data-shared-shot={isSharedPage(page.pageId) || undefined}>
        <PageThumb
          label={label}
          pageId={page.pageId}
          sectionIndex={null}
          className={cn("w-full rounded-none border-0 border-b transition-opacity duration-200 ease-out motion-reduce:transition-none", out && "border-b-2 border-dashed border-b-zinc-400 opacity-55 dark:border-b-zinc-500")}
          style={{ aspectRatio: aspect }}
          fit={fit}
        />
      </div>
      {needsLook && <NeedsLookTag reason={reason ?? undefined} showReason={showReason} />}
      <div className="flex flex-col gap-0.5 px-2.5 py-2">
        <div className="flex h-[18px] min-w-0 items-center justify-between gap-2">
          <span className="shrink-0 text-[12px] font-medium">{name}</span>
          <span className="flex min-w-0 items-center gap-1.5">
            {page.extractionWarning && (
              <span role="img" aria-label={t`Scanned: text was read from the page picture`} title={t`Scanned: text was read from the page picture`} className="flex shrink-0 items-center text-muted-foreground">
                <ScanText className="size-3" aria-hidden="true" />
              </span>
            )}
            {out ? (
              <span className="flex h-[18px] shrink-0 items-center gap-1 rounded-full border border-dashed border-zinc-400 px-1.5 text-[10.5px] font-semibold text-muted-foreground dark:border-zinc-500" title={kind}>
                <EyeOff className="size-2.5" aria-hidden />
                {words.leftOut}
              </span>
            ) : (
              <span className="min-w-0 truncate text-[11px] text-muted-foreground" title={kind} data-card-kind="">
                {kind}
              </span>
            )}
          </span>
        </div>
        <p className="line-clamp-2 min-h-[2lh] text-[11px] leading-relaxed text-muted-foreground">{preview || t`No text on this page`}</p>
      </div>
    </button>
  )
})
