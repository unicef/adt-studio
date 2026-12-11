import { memo, useEffect, useRef, type ReactNode } from "react"
import { PenLine } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export interface PageListEntry {
  /** The page id, or a group key ("unplaced"). Matches the group's `data-page-anchor`. */
  key: string
  title: ReactNode
  sub: ReactNode
  thumb: ReactNode
  /** Tooltip and accessible name of the row ("Go to page 15"). */
  goLabel: string
  /** Something on the page needs attention (the step's legend says what). */
  attention?: boolean
  /** The person changed something on the page. */
  edited?: boolean
}

/**
 * The page list (page-by-page results): every page with results, in book order, with a count. The page in
 * view (scroll spy) gets a coloured bar and a tint and `aria-current`; a click scrolls to the page's header
 * and never filters. The list scrolls on its own and keeps the page in view visible.
 */
export const PageList = memo(function PageList({
  entries,
  active,
  onGo,
  count,
  legend,
  ariaLabel,
}: {
  entries: readonly PageListEntry[] | null
  active: string | null
  onGo: (key: string) => void
  count?: ReactNode
  legend?: ReactNode
  ariaLabel: string
}) {
  const { t } = useLingui()
  const listRef = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (!active) return
    const row = listRef.current?.querySelector<HTMLElement>(`[data-list-key="${CSS.escape(active)}"]`)
    row?.scrollIntoView({ block: "nearest" })
  }, [active])
  return (
    <nav aria-label={ariaLabel} className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
      <div className="flex h-11 shrink-0 items-center justify-between px-3.5">
        <span className="text-[13px] font-semibold text-foreground">
          <Trans>Pages</Trans>
        </span>
        <span className="text-[12px] text-muted-foreground tabular-nums">{count}</span>
      </div>
      <TooltipProvider delayDuration={500}>
        <ul ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5 [scrollbar-width:thin]">
          {entries === null
            ? Array.from({ length: 12 }, (_, index) => (
                <li key={index} aria-hidden className="flex h-[50px] items-center gap-2.5 px-2">
                  <span className="h-9 w-7 rounded-[3px] bg-muted motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
                  <span className="flex flex-col gap-1.5">
                    <span className="h-2.5 w-14 rounded bg-muted-foreground/15" />
                    <span className="h-2 w-10 rounded bg-muted" />
                  </span>
                </li>
              ))
            : entries.map((entry) => {
                const on = entry.key === active
                return (
                  <li key={entry.key} data-list-key={entry.key}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-current={on ? "location" : undefined}
                          aria-label={entry.goLabel}
                          onClick={() => onGo(entry.key)}
                          className={cn(
                            "relative flex h-[50px] w-full items-center gap-2.5 rounded-lg px-2 text-left",
                            "transition-[background-color] duration-150 ease-out motion-reduce:transition-none",
                            "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                            on ? "bg-[color-mix(in_oklab,var(--chrome-hex)_9%,var(--card))]" : "hover:bg-muted",
                          )}
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-full bg-[color:var(--chrome-hex)] transition-opacity duration-150 motion-reduce:transition-none",
                              on ? "opacity-100" : "opacity-0",
                            )}
                          />
                          {entry.thumb}
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-[13px] font-medium text-foreground">{entry.title}</span>
                            <span className="truncate text-[11.5px] text-muted-foreground">{entry.sub}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            {entry.edited && (
                              <PenLine aria-label={t`Edited by you`} className="size-3.5 text-[color:var(--chrome-hex)]" />
                            )}
                            {entry.attention && <span role="img" aria-label={t`Needs attention`} className="size-1.5 rounded-full bg-[#f59e0b]" />}
                          </span>
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="right" sideOffset={6}>
                        {entry.goLabel}
                      </TooltipContent>
                    </Tooltip>
                  </li>
                )
              })}
        </ul>
      </TooltipProvider>
      {legend && <div className="flex h-9 shrink-0 items-center gap-3 border-t px-3.5 text-[11px] text-muted-foreground">{legend}</div>}
    </nav>
  )
})

/** Legend items for the page list's footer. */
export function LegendDot({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden className="size-1.5 rounded-full bg-[#f59e0b]" />
      {children}
    </span>
  )
}

export function LegendEdited() {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <PenLine aria-hidden className="size-3 text-[color:var(--chrome-hex)]" />
      <Trans>Edited by you</Trans>
    </span>
  )
}
