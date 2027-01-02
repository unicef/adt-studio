import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react"
import { Check, ChevronDown, EyeOff, History, PenLine, Plus } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { ActionMenu } from "@/components/ui/action-menu"
import { cn } from "@/lib/utils"
import { SELECTED } from "../../shared/bookpage/marks"
import type { GlossaryRow } from "../glossaryRows"
import type { GlossarySort } from "../SortMenu"
import { wordOrigin, type WordOrigin } from "./wordSentences"
import { showNearest } from "@/components/app/screens/pipeline/shared/showNearest"

const ROW =
  "flex h-[50px] w-full min-w-0 flex-col justify-center rounded-[10px] px-2.5 text-left transition-colors duration-150 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"

/** The word with a mark when edited or added, and how often it is in the book; its meaning under it. */
function WordRow({
  row,
  origin,
  count,
  selected,
  tabbable,
  onSelect,
  onKeyDown,
}: {
  row: GlossaryRow
  origin: WordOrigin
  count: number | undefined
  selected: boolean
  /** The one tab stop of the list (roving tabindex). */
  tabbable: boolean
  onSelect: () => void
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
}) {
  const { t } = useLingui()
  const hidden = row.pruned === true
  return (
    <li>
      <button type="button" data-word-key={row._key} aria-current={selected ? "true" : undefined} tabIndex={tabbable ? 0 : -1} onClick={onSelect} onKeyDown={onKeyDown} className={cn(ROW, selected ? SELECTED : "hover:bg-muted")}>
        <span className="flex w-full min-w-0 items-center gap-2">
          <span className={cn("min-w-0 truncate text-[15px] font-semibold", hidden ? "text-muted-foreground" : "text-foreground")}>{row.word}</span>
          {origin === "edited" && !hidden && <PenLine role="img" aria-label={t`Edited by you`} className="size-3.5 shrink-0 text-muted-foreground" />}
          {origin === "older" && !hidden && <History role="img" aria-label={t`From an older version`} className="size-3.5 shrink-0 text-muted-foreground" />}
          {origin === "added" && !hidden && <Plus role="img" aria-label={t`Added by you`} className="size-3.5 shrink-0 text-muted-foreground" />}
          <span className="flex-1" />
          {hidden ? (
            <span className="flex shrink-0 items-center gap-1 text-[13px] text-muted-foreground">
              <EyeOff aria-hidden className="size-3.5" />
              <Trans>Hidden</Trans>
            </span>
          ) : count === undefined ? (
            <span aria-hidden className="h-2.5 w-10 shrink-0 rounded bg-muted-foreground/20" />
          ) : (
            <span className="shrink-0 text-[13px] whitespace-nowrap text-muted-foreground tabular-nums">{t`${plural(count, { one: "# time", other: "# times" })}`}</span>
          )}
        </span>
        <span className="w-full truncate text-[13px] leading-[18px] text-muted-foreground">{row.definition}</span>
      </button>
    </li>
  )
}

/** The words in the page list's place: hidden words stay (greyed), ↑ / ↓ move the selection, the order is chosen on top. */
export function WordList({
  rows,
  selectedKey,
  onSelect,
  countOf,
  sort,
  onSort,
  empty,
}: {
  rows: readonly GlossaryRow[]
  selectedKey: string | null
  onSelect: (key: string) => void
  countOf: (row: GlossaryRow) => number | undefined
  sort: GlossarySort
  onSort: (sort: GlossarySort) => void
  /** In place of the words when the search or a filter leaves none. */
  empty: ReactNode
}) {
  const { t } = useLingui()
  const listRef = useRef<HTMLUListElement>(null)
  // Keep the selected row in view (a selection from ↑ / ↓, Add word or a cleared filter, or another order).
  useEffect(() => {
    if (!selectedKey) return
    showNearest(listRef.current?.querySelector<HTMLElement>(`[data-word-key="${CSS.escape(selectedKey)}"]`))
  }, [selectedKey, sort])
  // One tab stop: the selected row, else the first.
  const tabKey = rows.some((row) => row._key === selectedKey) ? selectedKey : (rows[0]?._key ?? null)
  const move = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    const to = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1 }[event.key]
    if (to === undefined) return
    event.preventDefault()
    const next = rows[Math.min(rows.length - 1, Math.max(0, to))]
    if (!next) return
    onSelect(next._key)
    listRef.current?.querySelector<HTMLElement>(`[data-word-key="${CSS.escape(next._key)}"]`)?.focus()
  }
  const sortLabels: Record<GlossarySort, string> = { az: t`A–Z`, za: t`Z–A`, book: t`Book order`, usage: t`Most used`, rare: t`Least used` }
  return (
    <nav aria-label={t`Words`} className="-ml-2 flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 pr-0.5 pl-2">
        <span className="min-w-0 truncate text-[13px] text-muted-foreground tabular-nums">{t`${plural(rows.length, { one: "# word", other: "# words" })}`}</span>
        <ActionMenu
          trigger={
            <>
              {sortLabels[sort]}
              <ChevronDown aria-hidden className="size-3.5" />
            </>
          }
          triggerAriaLabel={t`Order of the words: ${sortLabels[sort]}`}
          triggerClassName="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] whitespace-nowrap text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          menuClassName="min-w-[170px] rounded-[10px] p-1 [&_[role=menuitem]]:rounded-md [&_[role=menuitem]]:text-[13px]"
          items={(Object.keys(sortLabels) as GlossarySort[]).map((value) => ({
            icon: value === sort ? Check : undefined,
            label: value === sort ? sortLabels[value] : <span className="pl-6">{sortLabels[value]}</span>,
            onClick: () => onSort(value),
          }))}
        />
      </div>
      {rows.length === 0 ? (
        <div className="px-2">{empty}</div>
      ) : (
        <ul ref={listRef} className="min-h-0 flex-1 scroll-pb-[calc(var(--dock-room)+8px)] overflow-y-auto overscroll-contain pb-[var(--dock-room)] [scrollbar-width:thin]">
          {rows.map((row, index) => (
            <WordRow
              key={row._key}
              row={row}
              origin={wordOrigin(row)}
              count={countOf(row)}
              selected={row._key === selectedKey}
              tabbable={row._key === tabKey}
              onSelect={() => onSelect(row._key)}
              onKeyDown={(event) => move(index, event)}
            />
          ))}
        </ul>
      )}
    </nav>
  )
}

/** The list while the words load (same row height, so nothing moves when they arrive). */
export function WordListSkeleton() {
  return (
    <div data-skeleton="glossary-words" aria-hidden className="-ml-2 flex min-h-0 flex-col overflow-hidden">
      <div className="flex h-9 shrink-0 items-center px-2">
        <span className="h-2.5 w-16 rounded bg-muted" />
      </div>
      {Array.from({ length: 12 }, (_, index) => (
        <div key={index} className="flex h-[50px] shrink-0 flex-col justify-center gap-2 px-2.5">
          <span className="h-3 w-20 rounded bg-muted-foreground/20" />
          <span className="h-2.5 w-4/5 rounded bg-muted-foreground/12" />
        </div>
      ))}
    </div>
  )
}
