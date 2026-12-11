import { useEffect, useRef, type KeyboardEvent } from "react"
import { EyeOff, PenLine, Plus } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import type { GlossaryRow } from "../glossaryRows"
import type { WordOrigin } from "./wordSentences"

const ROW =
  "flex h-[52px] w-full min-w-0 items-center gap-2.5 rounded-lg px-3 text-left transition-colors duration-150 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"

/** A list row (Glossary B ②): the word in the book's serif, a mark when edited or added, the meaning, then the count. */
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
    <li className="border-b last:border-b-0 has-[button[aria-current=true]]:border-transparent [&:has(+li_button[aria-current=true])]:border-transparent">
      <button type="button" data-word-key={row._key} aria-current={selected} tabIndex={tabbable ? 0 : -1} onClick={onSelect} onKeyDown={onKeyDown} className={cn(ROW, selected ? "bg-muted" : "hover:bg-muted/50")}>
        <span className={cn("shrink-0 font-serif text-[15.5px] font-semibold", hidden ? "text-muted-foreground/70" : "text-foreground")}>{row.word}</span>
        {origin === "edited" && !hidden && <PenLine aria-label={t`Edited by you`} className="size-3.5 shrink-0 text-muted-foreground" />}
        {origin === "added" && !hidden && <Plus aria-label={t`Added by you`} className="size-3.5 shrink-0 text-muted-foreground" />}
        <span className={cn("min-w-0 flex-1 truncate text-[13px]", hidden ? "text-muted-foreground/60" : "text-muted-foreground")}>{row.definition}</span>
        {hidden ? (
          <span className="flex shrink-0 items-center gap-1 text-[12.5px] text-muted-foreground">
            <EyeOff aria-hidden className="size-3.5" />
            <Trans>Hidden</Trans>
          </span>
        ) : count === undefined ? (
          <span aria-hidden className="h-2.5 w-12 shrink-0 rounded bg-muted-foreground/20" />
        ) : (
          <span className="shrink-0 text-[12.5px] whitespace-nowrap text-muted-foreground tabular-nums">{t`${plural(count, { one: "# time", other: "# times" })}`}</span>
        )}
      </button>
    </li>
  )
}

/** Glossary B's plain word list: one row per word, hidden words stay in place (faded). ↑ / ↓ move the selection. */
export function WordList({
  rows,
  selectedKey,
  onSelect,
  originOf,
  countOf,
  ariaLabel,
}: {
  rows: readonly GlossaryRow[]
  selectedKey: string | null
  onSelect: (key: string) => void
  originOf: (row: GlossaryRow) => WordOrigin
  countOf: (row: GlossaryRow) => number | undefined
  ariaLabel: string
}) {
  const listRef = useRef<HTMLUListElement>(null)
  // Keep the selected row in view (a selection from ↑ / ↓, Add word or a cleared filter).
  useEffect(() => {
    if (!selectedKey) return
    listRef.current?.querySelector<HTMLElement>(`[data-word-key="${CSS.escape(selectedKey)}"]`)?.scrollIntoView({ block: "nearest" })
  }, [selectedKey])
  // One tab stop: the selected row, else the first.
  const tabKey = rows.some((row) => row._key === selectedKey) ? selectedKey : (rows[0]?._key ?? null)
  const move = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0
    if (!step) return
    event.preventDefault()
    const next = rows[Math.min(rows.length - 1, Math.max(0, index + step))]
    if (!next) return
    onSelect(next._key)
    listRef.current?.querySelector<HTMLElement>(`[data-word-key="${CSS.escape(next._key)}"]`)?.focus()
  }
  return (
    <ul ref={listRef} aria-label={ariaLabel} className="flex flex-col">
      {rows.map((row, index) => (
        <WordRow
          key={row._key}
          row={row}
          origin={originOf(row)}
          count={countOf(row)}
          selected={row._key === selectedKey}
          tabbable={row._key === tabKey}
          onSelect={() => onSelect(row._key)}
          onKeyDown={(event) => move(index, event)}
        />
      ))}
    </ul>
  )
}

/** The list while the words load (same row height, so nothing moves when they arrive). */
export function WordListSkeleton() {
  return (
    <ul data-skeleton="glossary-words" aria-hidden className="flex flex-col">
      {Array.from({ length: 12 }, (_, index) => (
        <li key={index} className="flex h-[52px] items-center gap-3 border-b px-3">
          <span className="h-3.5 w-24 rounded bg-muted-foreground/20" />
          <span className="h-2.5 flex-1 rounded bg-muted-foreground/12" />
          <span className="h-2.5 w-12 rounded bg-muted-foreground/15" />
        </li>
      ))}
    </ul>
  )
}
