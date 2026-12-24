import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual"
import { prefersReducedMotion } from "@/lib/utils"
import { isAmber, typeAheadIndex, type RailEntry } from "./railModel"

export type RailListLayout = "rows" | "strip" | "grid"

export interface RailListProps {
  entries: readonly RailEntry[]
  layout: RailListLayout
  /** grid: cells per row. */
  columns?: number
  /** Row pitch (row height + gap) in px; the virtualiser uses it as the exact size. */
  pitch: number
  /** Row height (pitch minus the gap). */
  rowHeight: number
  selectedKey: string | null
  /** Open the entry (click, Enter, or after the rest when moving with the keys). */
  onSelect: (key: string) => void
  /** ms of rest after a key move before the page opens; `null` = only Enter / click open. */
  commitDelayMs: number | null
  /** Enter: open now, then focus the page (canvas or the pane's first field). */
  onEnter?: (key: string) => void
  /** Space: open / close the preview card for the focused row. */
  onPreview?: (key: string, element: HTMLElement) => void
  /** Hover on a row (preview card), `null` when the pointer leaves the list. */
  onHover?: (key: string | null, element: HTMLElement | null) => void
  /** A row got the focus (the keys, Tab, a click). */
  onRowFocus?: (key: string, element: HTMLElement) => void
  onEscape?: () => void
  /** The list scrolled (the preview card never opens while it scrolls). */
  onScroll?: () => void
  ariaLabel: string
  renderItem: (entry: RailEntry, state: { selected: boolean; focused: boolean; index: number }) => ReactNode
  endLine?: ReactNode
  /** A: ticks in the scroll track for failed / out-of-date pages and the selected one (§3.4). */
  track?: boolean
  padX?: number
  /** Rows of another height (group captions); `null` = the pitch. Rows only (one column). */
  sizeOf?: (entry: RailEntry) => number | null
}

const TYPE_AHEAD_MS = 700

/**
 * The rail's list (left-rail design §2.8, §2.9): a virtualised listbox (B: a grid) with a fixed pitch, roving focus,
 * a delayed open while the arrows move, digit type-ahead and `Space` for the preview. The focused row stays
 * mounted while it is scrolled out, so focus is never lost in a 200-page book.
 */
export function RailList({
  entries,
  layout,
  columns = 1,
  pitch,
  rowHeight,
  selectedKey,
  onSelect,
  commitDelayMs,
  onEnter,
  onPreview,
  onHover,
  onRowFocus,
  onEscape,
  onScroll,
  ariaLabel,
  renderItem,
  endLine,
  track = false,
  padX = 10,
  sizeOf,
}: RailListProps) {
  const cols = layout === "grid" ? Math.max(1, columns) : 1
  const rowCount = Math.ceil(entries.length / cols)
  const selectedIndex = useMemo(() => entries.findIndex((entry) => entry.key === selectedKey), [entries, selectedKey])
  const [focusIndex, setFocusIndex] = useState(() => Math.max(0, selectedIndex))
  const focus = Math.min(Math.max(0, focusIndex), Math.max(0, entries.length - 1))
  const scrollRef = useRef<HTMLDivElement>(null)
  const focusRow = Math.floor(focus / cols)
  const endLineHeight = endLine ? 36 : 0

  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range)
      return indexes.includes(focusRow) || focusRow >= rowCount ? indexes : [...indexes, focusRow].sort((a, b) => a - b)
    },
    [focusRow, rowCount],
  )
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (cols === 1 && sizeOf ? (sizeOf(entries[index]) ?? pitch) : pitch),
    overscan: 6,
    rangeExtractor,
    paddingStart: 6,
    paddingEnd: 6 + endLineHeight,
  })
  const sizeKey = sizeOf ? entries.map((entry) => sizeOf(entry) ?? "").join(",") : ""
  useEffect(() => {
    virtualizer.measure()
  }, [pitch, cols, virtualizer, sizeKey])

  // The focus follows the selection when it changes from outside (URL, canvas arrows, another view).
  const lastSelected = useRef(selectedKey)
  useEffect(() => {
    if (lastSelected.current === selectedKey) return
    lastSelected.current = selectedKey
    if (selectedIndex < 0) return
    setFocusIndex(selectedIndex)
    const node = scrollRef.current
    if (!node) return
    const row = Math.floor(selectedIndex / cols)
    const top = row * pitch
    const near = Math.abs(top - node.scrollTop) < node.clientHeight
    virtualizer.scrollToIndex(row, { align: "auto", behavior: near && !prefersReducedMotion() ? "smooth" : "auto" })
  }, [selectedKey, selectedIndex, cols, pitch, virtualizer])

  // First frame: put the selected row in view without animating.
  const placed = useRef(false)
  // React's development double mount also mounts the virtualizer again, which scrolls back to the top: place it again.
  useEffect(() => () => {
    placed.current = false
  }, [])
  useEffect(() => {
    if (placed.current || selectedIndex < 0 || rowCount === 0) return
    placed.current = true
    virtualizer.scrollToIndex(Math.floor(selectedIndex / cols), { align: "center" })
  }, [selectedIndex, rowCount, cols, virtualizer])

  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (commitTimer.current) clearTimeout(commitTimer.current)
  }, [])
  const typed = useRef({ text: "", at: 0 })

  const focusEntry = (index: number) => {
    const target = Math.max(0, Math.min(entries.length - 1, index))
    setFocusIndex(target)
    virtualizer.scrollToIndex(Math.floor(target / cols), { align: "auto" })
    requestAnimationFrame(() => scrollRef.current?.querySelector<HTMLElement>(`[data-rail-index="${target}"] [data-rail-key]`)?.focus({ preventScroll: true }))
    return target
  }

  const moveTo = (index: number) => {
    // Group captions are not options: the keys step over them.
    const dir = index < focus ? -1 : 1
    let next = Math.max(0, Math.min(entries.length - 1, index))
    while (entries[next]?.kind === "caption" && next + dir >= 0 && next + dir < entries.length) next += dir
    if (entries[next]?.kind === "caption") return
    const target = focusEntry(next)
    const key = entries[target]?.key
    if (!key || commitDelayMs == null) return
    if (commitTimer.current) clearTimeout(commitTimer.current)
    commitTimer.current = setTimeout(() => onSelect(key), commitDelayMs)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (entries.length === 0) return
    const perScreen = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? pitch * 5) / pitch)) * cols
    const key = event.key
    const grid = layout === "grid"
    let target: number | null = null
    if (key === "ArrowDown") target = focus + cols
    else if (key === "ArrowUp") target = focus - cols
    else if (grid && key === "ArrowRight") target = focus + 1
    else if (grid && key === "ArrowLeft") target = focus - 1
    else if (key === "Home") target = 0
    else if (key === "End") target = entries.length - 1
    else if (key === "PageDown") target = focus + perScreen
    else if (key === "PageUp") target = focus - perScreen
    if (target != null) {
      event.preventDefault()
      moveTo(target)
      return
    }
    const entry = entries[focus]
    if (key === "Enter" && entry) {
      event.preventDefault()
      if (commitTimer.current) clearTimeout(commitTimer.current)
      if (onEnter) onEnter(entry.key)
      else onSelect(entry.key)
      return
    }
    if (key === " " && entry && onPreview) {
      event.preventDefault()
      const element = scrollRef.current?.querySelector<HTMLElement>(`[data-rail-index="${focus}"] [data-rail-key]`)
      if (element) onPreview(entry.key, element)
      return
    }
    if (key === "Escape" && onEscape) {
      event.preventDefault()
      onEscape()
      return
    }
    if (/^[0-9a-z]$/i.test(key) && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const now = performance.now()
      const text = now - typed.current.at < TYPE_AHEAD_MS ? typed.current.text + key : key
      typed.current = { text, at: now }
      const found = typeAheadIndex(entries, text, text.length > 1 ? focus : focus + 1)
      if (found >= 0) {
        event.preventDefault()
        moveTo(found)
      }
    }
  }

  const ticks = useMemo(() => {
    if (!track || entries.length < 2) return []
    const out: { index: number; kind: "amber" | "selected" }[] = []
    entries.forEach((entry, index) => {
      if (isAmber(entry.state)) out.push({ index, kind: "amber" })
    })
    if (selectedIndex >= 0) out.push({ index: selectedIndex, kind: "selected" })
    return out
  }, [track, entries, selectedIndex])

  const items = virtualizer.getVirtualItems()
  return (
    <div className="relative size-full">
      <div
        ref={scrollRef}
        role={layout === "grid" ? "grid" : "listbox"}
        aria-label={ariaLabel}
        aria-orientation={layout === "grid" ? undefined : "vertical"}
        aria-rowcount={layout === "grid" ? rowCount : undefined}
        onKeyDown={onKeyDown}
        onScroll={onScroll}
        onMouseLeave={() => onHover?.(null, null)}
        className="absolute inset-0 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] [scrollbar-width:thin]"
      >
        <div style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
          {items.map((row) => {
            const first = row.index * cols
            const slice = entries.slice(first, first + cols)
            return (
              <div
                key={row.key}
                role={layout === "grid" ? "row" : undefined}
                aria-rowindex={layout === "grid" ? row.index + 1 : undefined}
                className={layout === "grid" ? "absolute top-0 left-0 grid w-full" : "absolute top-0 left-0 w-full"}
                style={{
                  transform: `translateY(${row.start}px)`,
                  height: row.size === pitch ? rowHeight : row.size,
                  paddingInline: padX,
                  ...(layout === "grid" ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, columnGap: 8 } : {}),
                }}
              >
                {slice.map((entry, offset) => {
                  const index = first + offset
                  return (
                    <div
                      key={entry.key}
                      data-rail-index={index}
                      className="h-full min-w-0"
                      onMouseEnter={(event) => {
                        // A button is down: something is being dragged over the row.
                        if (event.buttons === 0) onHover?.(entry.key, event.currentTarget.firstElementChild as HTMLElement | null)
                      }}
                      onFocus={(event) => {
                        setFocusIndex(index)
                        onRowFocus?.(entry.key, event.target)
                      }}
                    >
                      {renderItem(entry, { selected: entry.key === selectedKey, focused: index === focus, index })}
                    </div>
                  )
                })}
              </div>
            )
          })}
          {endLine && (
            <div className="absolute left-0 w-full" style={{ top: virtualizer.getTotalSize() - endLineHeight - 6, height: endLineHeight, paddingInline: padX }}>
              {endLine}
            </div>
          )}
        </div>
      </div>
      {ticks.length > 0 && (
        <div aria-hidden className="pointer-events-none absolute top-1.5 right-0 bottom-1.5 w-1.5">
          {ticks.map((tick) => (
            <button
              key={`${tick.kind}-${tick.index}`}
              type="button"
              tabIndex={-1}
              onClick={() => focusEntry(tick.index)}
              className={
                tick.kind === "amber"
                  ? "pointer-events-auto absolute right-0 h-[3px] w-1.5 rounded-full bg-[#f59e0b] dark:bg-[#fbbf24]"
                  : "pointer-events-auto absolute right-0 h-[3px] w-1.5 rounded-full bg-[color-mix(in_oklab,var(--rail-hex)_78%,black)] dark:bg-[color-mix(in_oklab,var(--rail-hex)_62%,white)]"
              }
              style={{ top: `${(tick.index / entries.length) * 100}%` }}
            />
          ))}
        </div>
      )}
    </div>
  )
}
