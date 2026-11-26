import { type CSSProperties, type ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { useVariant } from "@/components/app/lab/variants"
import { cn } from "@/lib/utils"
import { BuiltPagesWall } from "./BuiltPagesWall"
import { LANDING_TILE, LandingCanvasFrame, PAGE_CHIP, tileEntrance } from "./LandingCanvasFrame"
import type { KeptSection } from "./useKeptSections"
import type { TextBlock, TextBlocksData } from "./useTextBlocks"

/** How many text blocks the canvas draws before it switches to a "+N more" row. */
const MAX_BLOCKS = 24
const SKELETON_ROWS = 6
/** Narrowest a column gets before the rows scroll sideways (many target languages). */
const ORIGINAL_MIN = 220
const SLOT_MIN = 150

/** One right-hand column: where the stage's output for each block will go. */
export interface TextSlot {
  key: string
  header: ReactNode
}

/** Dashed outline in the stage accent (`--tint` comes from StepLandingShell). */
const SLOT = "rounded-lg bg-card/40 px-3 py-2.5 outline-[1.5px] outline-offset-[-1.5px] outline-dashed outline-(--tint)"

function rowColumns(slotCount: number): CSSProperties {
  return {
    // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS grid template, not UI copy
    gridTemplateColumns: `minmax(0, 1.15fr) repeat(${slotCount}, minmax(0, 1fr))`,
    minWidth: ORIGINAL_MIN + slotCount * SLOT_MIN,
  }
}

function SlotCard({ header, bars = true }: { header: ReactNode; bars?: boolean }) {
  return (
    <div className={cn(SLOT, "flex min-w-0 flex-col gap-2")}>
      <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground">{header}</div>
      {bars && (
        <div className="flex flex-col gap-1.5">
          <span className="h-1.5 w-11/12 rounded-full bg-muted-foreground/15" />
          <span className="h-1.5 w-7/12 rounded-full bg-muted-foreground/15" />
        </div>
      )}
    </div>
  )
}

interface PageGroup {
  pageNumber: number
  /** Index of the group's first block in the whole list, for the staggered entrance. */
  start: number
  blocks: TextBlock[]
}

function groupByPage(blocks: readonly TextBlock[]): PageGroup[] {
  const groups: PageGroup[] = []
  blocks.forEach((block, index) => {
    const last = groups[groups.length - 1]
    if (last && last.pageNumber === block.pageNumber) last.blocks.push(block)
    else groups.push({ pageNumber: block.pageNumber, start: index, blocks: [block] })
  })
  return groups
}

export function EmptyText() {
  const { t } = useLingui()
  return (
    <div className="grid h-full min-h-[360px] place-items-center animate-in fade-in duration-300 motion-reduce:animate-none">
      <p className="max-w-sm text-center text-[13px] leading-relaxed text-muted-foreground">{t`No text found in the built pages yet.`}</p>
    </div>
  )
}

/**
 * The not-run canvas for stages that rework the book's text (Easy Read, Languages): each real text block
 * on the left, and a dashed slot per output on the right showing where the result will go.
 * With the `nrwall=pages` lab variant it shows the built pages wall instead, with a per-page badge.
 */
export function TextBlocksCanvas({
  bookLabel,
  data,
  slots,
  emptySlot,
  summary,
  note,
  noteKey,
  renderPageBadge,
}: {
  bookLabel: string
  data: TextBlocksData
  /** One column per output. When empty, `emptySlot` fills a single dashed column instead. */
  slots: readonly TextSlot[]
  emptySlot?: ReactNode
  summary?: ReactNode
  note?: ReactNode
  noteKey?: string
  renderPageBadge?: (section: KeptSection) => ReactNode
}) {
  const { t } = useLingui()
  const wall = useVariant("nrwall")
  const empty = !data.isPending && data.total === 0

  if (empty) {
    return (
      <LandingCanvasFrame>
        <EmptyText />
      </LandingCanvasFrame>
    )
  }

  const frameProps = data.isPending ? {} : { summary, note, noteKey }

  if (wall === "pages") {
    return (
      <LandingCanvasFrame {...frameProps}>
        <BuiltPagesWall bookLabel={bookLabel} sections={data.sections} renderBadge={renderPageBadge} />
      </LandingCanvasFrame>
    )
  }

  const columnCount = Math.max(1, slots.length)
  const columns = rowColumns(columnCount)
  const shown = data.blocks.slice(0, MAX_BLOCKS)
  const hidden = data.total - shown.length
  const renderSlots = () =>
    slots.length > 0 ? (
      slots.map((slot) => <SlotCard key={slot.key} header={slot.header} />)
    ) : (
      <SlotCard header={emptySlot} bars={false} />
    )

  return (
    <LandingCanvasFrame {...frameProps}>
      <div className="overflow-x-auto [scrollbar-width:thin]">
        {data.isPending ? (
          <div className="flex flex-col gap-3">
            {Array.from({ length: SKELETON_ROWS }, (_, index) => (
              <div key={index} className="grid gap-3" style={columns}>
                <div className={cn(LANDING_TILE, "h-[76px] bg-muted motion-safe:animate-pulse")} />
                {Array.from({ length: columnCount }, (_, slot) => (
                  <div key={slot} className="h-[76px] rounded-lg bg-muted/60 motion-safe:animate-pulse" />
                ))}
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {groupByPage(shown).map((group) => (
              <section key={group.pageNumber} className="flex flex-col gap-2.5">
                <span className={cn(PAGE_CHIP, "self-start")}>{t`p. ${group.pageNumber}`}</span>
                {group.blocks.map((block, index) => {
                  const entrance = tileEntrance(group.start + index)
                  return (
                    <div key={block.id} className={cn("grid items-stretch gap-3", entrance.className)} style={{ ...columns, ...entrance.style }}>
                      <p className={cn(LANDING_TILE, "line-clamp-4 px-3 py-2.5 text-[12.5px] leading-relaxed whitespace-pre-line text-foreground")}>
                        {block.text}
                      </p>
                      {renderSlots()}
                    </div>
                  )
                })}
              </section>
            ))}
            {hidden > 0 && (
              <p className="rounded-lg border border-dashed px-3 py-2.5 text-center text-[12px] text-muted-foreground">
                {t`${plural(hidden, { one: "+# more text block", other: "+# more text blocks" })}`}
              </p>
            )}
          </div>
        )}
      </div>
    </LandingCanvasFrame>
  )
}
