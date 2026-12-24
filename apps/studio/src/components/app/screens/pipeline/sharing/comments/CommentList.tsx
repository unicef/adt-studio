import { memo, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { Check, ChevronDown, ChevronRight } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { showNearest } from "@/components/app/screens/pipeline/shared/showNearest"
import { SELECTED } from "@/components/app/screens/pipeline/steps/shared/bookpage/marks"
import type { DashThread } from "@/components/pipeline/stages/publish/dashboard/dashboard-data"
import { QUIET } from "../link/parts"

const HEAD = 52
const ROW = 34

export interface CommentRow {
  thread: DashThread
  place: string
  /** Resolved a moment ago: still in its place. */
  settled: boolean
}

/**
 * The book's comments under the page, one line each, as the other steps list what needs the person. It follows the
 * filter, the search and the order of the column beside it.
 */
export function CommentList({ rows, title, selectedId, onPick, onNext }: { rows: readonly CommentRow[]; title: ReactNode; selectedId: string | null; onPick: (id: string) => void; onNext: (() => void) | null }) {
  const { t } = useLingui()
  const listId = useId()
  const [open, setOpen] = useState(true)
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (open && selectedId) showNearest(list.current?.querySelector(`[data-need="${CSS.escape(selectedId)}"]`))
  }, [open, selectedId])

  // One stop for the Tab key; the arrows go up and down from there.
  const [stop, setStop] = useState<string | null>(null)
  const has = (id: string | null) => id !== null && rows.some((row) => row.thread.id === id)
  const tabId = has(stop) ? stop : has(selectedId) ? selectedId : (rows[0]?.thread.id ?? null)
  const onArrow = (event: KeyboardEvent<HTMLUListElement>) => {
    const at = rows.findIndex((row) => row.thread.id === (event.target as HTMLElement).closest<HTMLElement>("[data-need]")?.dataset.need)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key]
    if (to === undefined || at < 0) return
    event.preventDefault()
    const row = rows[to]
    if (!row) return
    setStop(row.thread.id)
    list.current?.querySelector<HTMLElement>(`[data-need="${CSS.escape(row.thread.id)}"] button`)?.focus()
  }

  if (rows.length === 0)
    return (
      <section aria-label={t`Comments in the book`} className="flex shrink-0 flex-col border-t px-2 pt-1.5">
        <p data-need-title="" tabIndex={-1} className="flex min-h-[52px] items-center gap-2 rounded text-[15px] font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Check aria-hidden className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={2.4} />
          {title}
        </p>
      </section>
    )

  return (
    <section
      aria-label={t`Comments in the book`}
      className="flex shrink-[1000] flex-col border-t px-2 pt-1.5"
      // The page gives up room first; the list keeps about three rows in a small window and six in a large one.
      style={open ? { minHeight: `min(${HEAD + rows.length * ROW + 8}px, clamp(${HEAD + 3 * ROW}px, calc(93% - 360px), 330px))` } : undefined}
    >
      <div className="flex h-[52px] shrink-0 items-center gap-1.5">
        <button
          type="button"
          data-need-title=""
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {open ? <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
          <span className="line-clamp-2 text-[15px] leading-5 font-semibold text-foreground">{title}</span>
        </button>
        {onNext && (
          <Button size="sm" variant="outline" className={cn(QUIET, "h-[34px] px-3")} onClick={onNext}>
            <Trans>Next waiting</Trans>
          </Button>
        )}
      </div>
      <ul
        id={listId}
        ref={list}
        hidden={!open}
        onKeyDown={onArrow}
        style={{ "--place": `${Math.min(18, Math.max(...rows.map((row) => row.place.length), 7))}ch` } as React.CSSProperties}
        className="-mx-0.5 min-h-0 overflow-y-auto overscroll-contain px-0.5 pb-1 [scrollbar-width:thin]"
      >
        {rows.map((row) => (
          <Row key={row.thread.id} row={row} selected={row.thread.id === selectedId} tabbable={row.thread.id === tabId} onPick={onPick} />
        ))}
      </ul>
    </section>
  )
}

const Row = memo(function Row({ row, selected, tabbable, onPick }: { row: CommentRow; selected: boolean; tabbable: boolean; onPick: (id: string) => void }) {
  const { thread, place, settled } = row
  return (
    <li data-need={thread.id}>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        tabIndex={tabbable ? 0 : -1}
        onClick={() => onPick(thread.id)}
        className={cn(
          "flex h-[34px] w-full items-center gap-3 rounded-lg px-2 text-left text-[13.5px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
          selected ? SELECTED : "hover:bg-muted",
        )}
      >
        <span className="w-[var(--place)] shrink-0 truncate text-muted-foreground tabular-nums">{place}</span>
        <span dir="auto" className={cn("min-w-0 flex-1 truncate", settled ? "text-muted-foreground line-through" : "text-foreground")}>
          {thread.body}
        </span>
        <span dir="auto" className="max-w-[34%] shrink-0 truncate text-muted-foreground">
          {thread.authorName}
        </span>
      </button>
    </li>
  )
})
