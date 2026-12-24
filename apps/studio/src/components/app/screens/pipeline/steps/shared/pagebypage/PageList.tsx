import { memo, useEffect, useMemo, useRef, type MouseEventHandler, type ReactNode } from "react"
import { PanelLeftClose, PanelLeftOpen, PenLine } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { LegendEdited, LegendMark, PageStatusMark, type PageStatus } from "./PageStatus"
import { legendStatuses } from "./legendStatuses"
import { showNearest } from "@/components/app/screens/pipeline/shared/showNearest"

/** What each status mark means in the legend, per step ("Not all described"); waiting and now have defaults. */
export type PageLegendLabels = Partial<Record<PageStatus, ReactNode>>

export interface PageListEntry {
  /** The page id, or a group key ("unplaced"). Matches the group's `data-page-anchor`. */
  key: string
  title: ReactNode
  sub: ReactNode
  /** A `PageThumb` (or `PlainPage`): its height follows the list (`--pt-h`). */
  thumb: ReactNode
  /** The folded rail's label under the mini page ("6", "6–7", "Q3"). */
  short: ReactNode
  /** Tooltip and accessible name of the row ("Go to page 15"). */
  goLabel: string
  /** The page's one status mark (none when done). */
  status?: PageStatus
  /** What the mark means for this page ("1 picture has no description yet"). */
  statusLabel?: string
  /** The person changed something on the page. */
  edited?: boolean
}

/**
 * The page list (page-by-page results figma "Pages sidebar" and "Folded rail"): every page with results, in
 * book order, with a count. The page in view (scroll spy) gets a coloured bar and a tint and
 * `aria-current`; a click scrolls to the page's header and never filters. Folded, it is a 72 px rail of
 * mini pages with their numbers. The list scrolls on its own and keeps the page in view visible. The legend
 * at the bottom lists only the marks the list shows (none: no legend).
 */
export const PageList = memo(function PageList({
  entries,
  active,
  onGo,
  count,
  legendLabels,
  ariaLabel,
  title,
  folded = false,
  onFold,
}: {
  entries: readonly PageListEntry[] | null
  /** The list's heading ("Pages" when left out; "Quizzes by page"). */
  title?: ReactNode
  active: string | null
  onGo: (key: string) => void
  count?: ReactNode
  legendLabels?: PageLegendLabels
  ariaLabel: string
  folded?: boolean
  /** The fold button (left out: no button). */
  onFold?: (folded: boolean) => void
}) {
  const { t } = useLingui()
  const listRef = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (!active) return
    const row = listRef.current?.querySelector<HTMLElement>(`[data-list-key="${CSS.escape(active)}"]`)
    showNearest(row)
  }, [active, folded])
  const legend = useMemo(() => {
    if (!entries) return null
    const shown = legendStatuses(entries)
    if (shown.length === 0) return null
    const defaults: PageLegendLabels = { review: t`May need attention`, waiting: t`Waiting`, now: t`Working on it` }
    return (
      <>
        {shown.map((status) =>
          status === "edited" ? (
            <LegendEdited key={status} />
          ) : (
            <LegendMark key={status} status={status}>
              {legendLabels?.[status] ?? defaults[status]}
            </LegendMark>
          ),
        )}
      </>
    )
  }, [entries, legendLabels, t])
  const foldLabel = folded ? t`Show the page list` : t`Fold the page list`
  const foldButton = onFold && (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={foldLabel}
          aria-expanded={!folded}
          onClick={() => onFold(!folded)}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {folded ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={6}>
        {foldLabel}
      </TooltipContent>
    </Tooltip>
  )
  return (
    <nav
      aria-label={ariaLabel}
      data-folded={folded ? "" : undefined}
      className={cn("flex h-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card", folded ? "[--pt-h:36px]" : "[--pt-h:52px]")}
    >
      <TooltipProvider delayDuration={500}>
        <div className={cn("flex h-12 shrink-0 items-center border-b", folded ? "justify-center" : "gap-1.5 pr-2 pl-3.5")}>
          {!folded && (
            <>
              <span className="truncate text-[13px] font-semibold text-foreground">{title ?? <Trans>Pages</Trans>}</span>
              <span className="text-[12px] text-muted-foreground tabular-nums">{count}</span>
              <span className="flex-1" />
            </>
          )}
          {foldButton}
        </div>
        <ul ref={listRef} className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain py-1.5 [scrollbar-width:thin]", folded ? "px-1" : "px-1.5")}>
          {entries === null
            ? Array.from({ length: 10 }, (_, index) => (folded ? <FoldedSkeleton key={index} /> : <RowSkeleton key={index} />))
            : entries.map((entry) => (
                <li key={entry.key} data-list-key={entry.key}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      {folded ? (
                        <FoldedRow entry={entry} on={entry.key === active} onGo={onGo} editedLabel={t`Edited by you`} />
                      ) : (
                        <Row entry={entry} on={entry.key === active} onGo={onGo} editedLabel={t`Edited by you`} />
                      )}
                    </TooltipTrigger>
                    <TooltipContent side="right" sideOffset={6}>
                      {entry.statusLabel ? `${entry.goLabel} · ${entry.statusLabel}` : entry.goLabel}
                    </TooltipContent>
                  </Tooltip>
                </li>
              ))}
        </ul>
      </TooltipProvider>
      {legend && !folded && (
        <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t px-3.5 py-2 text-[11px] text-muted-foreground">{legend}</div>
      )}
    </nav>
  )
})

interface RowProps {
  entry: PageListEntry
  on: boolean
  onGo: (key: string) => void
  editedLabel: string
  /** Radix's `TooltipTrigger` hands its own click (closes the tooltip) down through the props. */
  onClick?: MouseEventHandler<HTMLButtonElement>
}

const ROW_BASE = "relative w-full rounded-lg text-left transition-[background-color] duration-150 ease-out motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
const ROW_ON = "bg-[color-mix(in_oklab,var(--chrome-hex)_9%,var(--card))]"

function ActiveBar({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute top-2 bottom-2 left-0 w-[3px] rounded-full bg-[color:var(--chrome-hex)] transition-opacity duration-150 motion-reduce:transition-none",
        on ? "opacity-100" : "opacity-0",
      )}
    />
  )
}

/** A row of the open list: thumbnail, "Page 3" over "2 pictures", the pencil and the status mark. */
const Row = memo(function Row({ entry, on, onGo, editedLabel, onClick, ...rest }: RowProps) {
  return (
    <button
      {...rest}
      type="button"
      aria-current={on ? "location" : undefined}
      aria-label={entry.goLabel}
      onClick={(event) => {
        onClick?.(event)
        onGo(entry.key)
      }}
      className={cn(ROW_BASE, "flex min-h-[68px] items-center gap-3 py-2 pr-2 pl-2.5", on ? ROW_ON : "hover:bg-muted")}
    >
      <ActiveBar on={on} />
      <span className="flex shrink-0">{entry.thumb}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13.5px] font-medium text-foreground">{entry.title}</span>
        <span className="truncate text-[12px] text-muted-foreground">{entry.sub}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {entry.edited && <PenLine aria-label={editedLabel} className="size-3.5 text-[color:var(--chrome-hex)]" />}
        {entry.status && <PageStatusMark status={entry.status} label={entry.statusLabel} />}
      </span>
    </button>
  )
})

/** A row of the folded rail: the mini page with its status badge on the corner, the number and the pencil. */
const FoldedRow = memo(function FoldedRow({ entry, on, onGo, editedLabel, onClick, ...rest }: RowProps) {
  return (
    <button
      {...rest}
      type="button"
      aria-current={on ? "location" : undefined}
      aria-label={entry.goLabel}
      onClick={(event) => {
        onClick?.(event)
        onGo(entry.key)
      }}
      className={cn(ROW_BASE, "flex flex-col items-center gap-1 px-1 pt-2 pb-1.5", on ? ROW_ON : "hover:bg-muted")}
    >
      <ActiveBar on={on} />
      <span className="relative flex max-w-full justify-center">
        {entry.thumb}
        {entry.status && (
          <PageStatusMark status={entry.status} label={entry.statusLabel} className="absolute -top-1.5 -right-2 rounded-full bg-card" />
        )}
      </span>
      <span className="flex max-w-full items-center gap-0.5 text-[11.5px] leading-4 text-foreground tabular-nums">
        <span className="truncate">{entry.short}</span>
        {entry.edited && <PenLine aria-label={editedLabel} className="size-3 shrink-0 text-[color:var(--chrome-hex)]" />}
      </span>
    </button>
  )
})

function RowSkeleton() {
  return (
    <li aria-hidden className="flex h-[68px] items-center gap-3 px-2.5">
      <span className="h-[52px] w-10 rounded-[3px] bg-muted motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
      <span className="flex flex-col gap-1.5">
        <span className="h-2.5 w-14 rounded bg-muted-foreground/15" />
        <span className="h-2 w-10 rounded bg-muted" />
      </span>
    </li>
  )
}

function FoldedSkeleton() {
  return (
    <li aria-hidden className="flex flex-col items-center gap-1 pt-2 pb-1.5">
      <span className="h-9 w-[27px] rounded-[3px] bg-muted motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
      <span className="h-2 w-4 rounded bg-muted" />
    </li>
  )
}

