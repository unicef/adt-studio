import { useMemo } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { getSectionTypeLabel } from "@/lib/section-constants"
import { cn } from "@/lib/utils"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { PAGE_CARD, StateDot } from "../../shared/results/ItemCard"
import { SELECTED_ITEM } from "../../shared/results/ResultsFrame"

const JOINED_PAGE_ID = /^pg(\d{3})(\d{3})$/

/** A joined page is named by both PDF page numbers: **Pages 6–7**, never "Page 6" (design §2.5). */
export function usePageName() {
  const { t } = useLingui()
  return (page: Pick<PipelinePage, "pageId" | "pageNumber">) => {
    const joined = JOINED_PAGE_ID.exec(page.pageId)
    return joined ? t`Pages ${Number(joined[1])}–${Number(joined[2])}` : t`Page ${page.pageNumber}`
  }
}

/** A part's kind as its plain label (`text_and_single_image` → its label, never the key). */
export function partKindLabel(kind: string): string {
  return getSectionTypeLabel(kind) || kind.replace(/_/g, " ")
}

/**
 * Where each part lands in the Storyboard (design §2.6, §8.5): its position among the parts kept in the book, in book
 * order. The Storyboard renders the kept parts in this order, so the same numbers hold after it is built.
 */
export function useStoryboardNumbers(pages: readonly PipelinePage[]) {
  return useMemo(() => {
    const bySection = new Map<string, number>()
    const firstOfPage = new Map<string, number | null>()
    const lastOfPage = new Map<string, number | null>()
    let n = 0
    for (const page of pages) {
      let first: number | null = null
      let last: number | null = null
      for (const section of [...page.sections].sort((a, b) => a.sectionIndex - b.sectionIndex)) {
        if (section.isPruned) continue
        n += 1
        bySection.set(section.sectionId, n)
        first ??= n
        last = n
      }
      firstOfPage.set(page.pageId, first)
      lastOfPage.set(page.pageId, last)
    }
    return { bySection, firstOfPage, lastOfPage, total: n }
  }, [pages])
}

export type StoryboardNumbers = ReturnType<typeof useStoryboardNumbers>

function Chip({ index, kind, leftOut }: { index: number; kind: string; leftOut: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex max-w-[11em] shrink-0 items-center gap-[0.3em] rounded-full border px-[0.5em] py-px text-[0.78em] leading-tight font-medium",
        leftOut ? "border-dashed text-muted-foreground line-through decoration-muted-foreground/60" : "bg-muted/60 text-foreground/85",
      )}
    >
      <span className="font-mono tabular-nums">{index}</span>
      <span className="truncate">{partKindLabel(kind)}</span>
    </span>
  )
}

/** One chip per part (`1 Cover`, `2 Credits` dashed when left out); more than three: `+2`. */
export function PartChips({ page }: { page: PipelinePage }) {
  const sections = [...page.sections].sort((a, b) => a.sectionIndex - b.sectionIndex)
  const shown = sections.slice(0, 3)
  const more = sections.length - shown.length
  return (
    <span className="flex min-w-0 items-center gap-[0.3em] overflow-hidden">
      {shown.map((section, index) => (
        <Chip key={section.sectionId} index={index + 1} kind={section.sectionType} leftOut={section.isPruned} />
      ))}
      {more > 0 && <span className="shrink-0 font-mono text-[0.78em] text-muted-foreground">+{more}</span>}
    </span>
  )
}

/** `→ Storyboard page 1 · 1 part left out` / `→ Not in the book`. */
export function StoryboardLine({ page, numbers }: { page: PipelinePage; numbers: StoryboardNumbers }) {
  const { t } = useLingui()
  const first = numbers.firstOfPage.get(page.pageId) ?? null
  const last = numbers.lastOfPage.get(page.pageId) ?? null
  const leftOut = page.sections.filter((section) => section.isPruned).length
  if (first == null) return <span className="truncate text-[0.82em] text-muted-foreground">{t`→ Not in the book`}</span>
  const where = last != null && last !== first ? t`→ Storyboard pages ${first}–${last}` : t`→ Storyboard page ${first}`
  return (
    <span className="truncate text-[0.82em] text-muted-foreground">
      <span className="font-medium text-[color-mix(in_oklab,var(--chrome-hex)_78%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_62%,white)]">{where}</span>
      {leftOut > 0 && <> · {t`${plural(leftOut, { one: "# part left out", other: "# parts left out" })}`}</>}
    </span>
  )
}

/**
 * Sectioning's page card (design §3.3): the page, `Page 1 · 2 parts`, a chip per part, then where it goes in the
 * Storyboard. Same box as the Review desk page card (`PAGE_CARD`), so loading and filtering never move it. No part
 * boxes on the card: where a part sits is only known for fixed-layout pages, and never guessed (§8.5).
 */
export function PartCard({
  src,
  page,
  name,
  numbers,
  selected = false,
  toCheck = false,
}: {
  src: string
  page: PipelinePage
  name: string
  numbers: StoryboardNumbers
  selected?: boolean
  toCheck?: boolean
}) {
  const { t } = useLingui()
  const notInBook = (numbers.firstOfPage.get(page.pageId) ?? null) == null
  return (
    <div
      className={cn(
        "flex size-full flex-col overflow-hidden rounded-xl border bg-card transition-[border-color] duration-100 hover:border-foreground/20 motion-reduce:transition-none",
        notInBook && "border-dashed bg-transparent",
        toCheck && "border-[#d97706] dark:border-[#fbbf24]",
        selected && SELECTED_ITEM,
      )}
    >
      <div className="relative min-h-0 flex-[0_0_auto] overflow-hidden bg-muted" style={{ height: `calc(100% - ${PAGE_CARD.footerEm}em)` }}>
        <img aria-hidden src={src} alt="" loading="lazy" className="absolute inset-0 size-full scale-110 object-cover opacity-40 blur-md" />
        <img src={src} alt="" loading="lazy" className={cn("absolute inset-0 size-full object-contain p-[6%]", notInBook && "opacity-60")} />
        {toCheck && (
          <span className="absolute top-1.5 right-1.5 rounded-full bg-[#f59e0b]/90 px-1.5 text-[0.72em] font-semibold text-white dark:bg-[#fbbf24] dark:text-[#1b1b20]">
            <Trans>To check</Trans>
          </span>
        )}
      </div>
      <div className="flex flex-col gap-[0.3em] border-t px-[0.75em] py-[0.55em]" style={{ height: `${PAGE_CARD.footerEm}em` }}>
        <span className="flex items-center gap-[0.5em] text-[0.92em] leading-tight">
          <span className="font-semibold text-foreground">{name}</span>
          <span className="min-w-0 flex-1 truncate text-[0.88em] text-muted-foreground">
            {page.sectionCount > 0 ? t`${plural(page.sectionCount, { one: "# part", other: "# parts" })}` : t`No parts`}
          </span>
          <StateDot dot={page.sectionCount === 0 ? "missing" : null} />
        </span>
        <PartChips page={page} />
        <StoryboardLine page={page} numbers={numbers} />
      </div>
    </div>
  )
}
