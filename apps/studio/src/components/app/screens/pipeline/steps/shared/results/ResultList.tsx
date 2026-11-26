import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { cn } from "@/lib/utils"
import { fitCols } from "./fitCols"
import { FOCUS_ITEM } from "./ResultsFrame"

const GAP = 12

export interface GridGeometry {
  min: number
  max: number
  heightOf: (width: number, fontSize: number) => number
  /** Few items: cards may grow up to this factor to fill the area (RV02). */
  grow?: number
}

export interface ResultListProps<T> {
  /** `null` while loading: `skeletonCount` skeleton items in the same boxes. */
  items: readonly T[] | null
  skeletonCount: number
  keyOf: (item: T) => string
  mode: "grid" | "rows"
  grid?: GridGeometry
  /** Row height in em (3.7 rows, 5.1 two-text rows) or a fixed px height. */
  rowEm?: number
  selectedKey: string | null
  /** A: arrow keys move the selection. B: they move the focus only. */
  selectOnMove: boolean
  onSelect: (key: string) => void
  onActivate?: (key: string) => void
  onOpen?: (key: string) => void
  onRemove?: (key: string) => void
  renderItem: (item: T, state: { selected: boolean; index: number }) => ReactNode
  renderSkeleton: () => ReactNode
  ariaLabel: string
  /** Scroll padding under the last item (the 96 px dock zone, or 14 px clear of the dock). */
  bottomPad?: number
  /** The line under a list that ends early (`22 words · Add word`). */
  endLine?: ReactNode
  /** Grid: report the fitted geometry (the skeleton and B's card layout use it). */
  onGeometry?: (geometry: { cols: number; width: number; height: number }) => void
}

/**
 * The results list (results design §2.3, §2.7, §2.10): a card grid fitted with `fitCols`, or rows; both
 * virtualised by row, one tab stop with a roving `tabindex`, `aria-selected`, `aria-setsize` / `posinset`.
 * Cards have a fixed size for a column count, so loading, saving and filtering never move a box.
 */
export function ResultList<T>({
  items,
  skeletonCount,
  keyOf,
  mode,
  grid,
  rowEm = 3.7,
  selectedKey,
  selectOnMove,
  onSelect,
  onActivate,
  onOpen,
  onRemove,
  renderItem,
  renderSkeleton,
  ariaLabel,
  bottomPad = 96,
  endLine,
  onGeometry,
}: ResultListProps<T>) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0, fs: 14 })
  useLayoutEffect(() => {
    const node = scrollRef.current
    if (!node) return
    const measure = () => setSize({ width: node.clientWidth, height: node.clientHeight, fs: parseFloat(getComputedStyle(node).fontSize) || 14 })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const loading = items === null
  const count = loading ? skeletonCount : items.length
  const gridFit =
    mode === "grid" && grid && size.width > 0
      ? fitCols(count, size.width, Math.max(0, size.height - bottomPad), { min: grid.min, max: grid.max, gap: GAP, grow: grid.grow, heightOf: (w) => grid.heightOf(w, size.fs) })
      : null
  const cols = gridFit?.cols ?? 1
  const itemH = mode === "grid" ? (gridFit?.height ?? 200) : Math.round(rowEm * size.fs)
  const itemW = mode === "grid" ? (gridFit?.width ?? size.width) : size.width
  const rows = Math.ceil(count / cols)
  const rowGap = mode === "grid" ? GAP : 6

  useEffect(() => {
    if (gridFit) onGeometry?.({ cols: gridFit.cols, width: gridFit.width, height: gridFit.height })
  }, [gridFit?.cols, gridFit?.width, gridFit?.height]) // report on change only

  const virtualizer = useVirtualizer({
    count: rows,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => itemH + rowGap,
    overscan: 4,
  })
  useEffect(() => {
    virtualizer.measure()
  }, [itemH, cols, virtualizer])

  // Roving focus: the selected (A) or last focused (B) item is the one tab stop.
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const keys = loading ? [] : items.map(keyOf)
  const activeKey = (focusKey && keys.includes(focusKey) ? focusKey : null) ?? (selectedKey && keys.includes(selectedKey) ? selectedKey : (keys[0] ?? null))

  const focusIndex = useCallback(
    (index: number) => {
      if (loading || items.length === 0) return
      const clamped = Math.max(0, Math.min(items.length - 1, index))
      const key = keyOf(items[clamped])
      setFocusKey(key)
      if (selectOnMove) onSelect(key)
      virtualizer.scrollToIndex(Math.floor(clamped / cols), { align: "auto" })
      requestAnimationFrame(() => scrollRef.current?.querySelector<HTMLElement>(`[data-result-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true }))
    },
    [loading, items, keyOf, selectOnMove, onSelect, virtualizer, cols],
  )

  // A selection set from outside (Go to page, a page chip, `?sel=`) scrolls into view.
  const selectedIndex = selectedKey ? keys.indexOf(selectedKey) : -1
  useEffect(() => {
    if (selectedIndex < 0) return
    virtualizer.scrollToIndex(Math.floor(selectedIndex / cols), { align: "auto" })
  }, [selectedIndex, cols]) // scroll when the selection moves

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (loading || !activeKey) return
    const target = event.target as HTMLElement
    if (target.closest("input, textarea, [contenteditable=true]") && !target.hasAttribute("data-result-key")) return
    const index = keys.indexOf(activeKey)
    const perPage = Math.max(1, Math.floor(size.height / (itemH + rowGap))) * cols
    const move: Record<string, number> = {
      ArrowDown: cols,
      ArrowUp: -cols,
      ArrowRight: mode === "grid" ? 1 : 0,
      ArrowLeft: mode === "grid" ? -1 : 0,
      PageDown: perPage,
      PageUp: -perPage,
    }
    if (event.key in move && move[event.key] !== 0) {
      event.preventDefault()
      focusIndex(index + move[event.key])
    } else if (event.key === "Home") {
      event.preventDefault()
      focusIndex(0)
    } else if (event.key === "End") {
      event.preventDefault()
      focusIndex(keys.length - 1)
    } else if (event.key === "Enter" && event.shiftKey && onOpen) {
      event.preventDefault()
      onOpen(activeKey)
    } else if (event.key === "Enter" && onActivate) {
      event.preventDefault()
      onActivate(activeKey)
    } else if ((event.key === "Backspace" || event.key === "Delete") && onRemove) {
      event.preventDefault()
      onRemove(activeKey)
    }
  }

  const virtualRows = virtualizer.getVirtualItems()
  return (
    <div
      ref={scrollRef}
      role={mode === "grid" ? "grid" : "listbox"}
      aria-label={ariaLabel}
      aria-busy={loading || undefined}
      onKeyDown={onKeyDown}
      className="absolute inset-0 overflow-y-auto overscroll-contain [scrollbar-width:thin]"
    >
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() + bottomPad }}>
        {virtualRows.map((row) => (
          <div
            key={row.key}
            role={mode === "grid" ? "row" : undefined}
            className="absolute left-0 flex w-full"
            style={{ top: row.start, height: itemH, gap: GAP }}
          >
            {Array.from({ length: cols }, (_, column) => {
              const index = row.index * cols + column
              if (index >= count) return null
              if (loading)
                return (
                  <div key={column} aria-hidden className="shrink-0" style={{ width: itemW, height: itemH }}>
                    {renderSkeleton()}
                  </div>
                )
              const item = items[index]
              const key = keyOf(item)
              const selected = key === selectedKey
              return (
                <div
                  key={key}
                  data-result-key={key}
                  role={mode === "grid" ? "gridcell" : "option"}
                  aria-selected={selected}
                  aria-setsize={count}
                  aria-posinset={index + 1}
                  tabIndex={key === activeKey ? 0 : -1}
                  onClick={() => {
                    setFocusKey(key)
                    onSelect(key)
                  }}
                  onDoubleClick={() => onOpen?.(key)}
                  onFocus={(event) => {
                    if (event.target === event.currentTarget) setFocusKey(key)
                  }}
                  className={cn("shrink-0 cursor-pointer rounded-xl", FOCUS_ITEM)}
                  style={{ width: itemW, height: itemH }}
                >
                  {renderItem(item, { selected, index })}
                </div>
              )
            })}
          </div>
        ))}
        {endLine && !loading && (
          <div className="absolute left-0 w-full pt-3 text-center text-[0.85em] text-muted-foreground" style={{ top: virtualizer.getTotalSize() }}>
            {endLine}
          </div>
        )}
      </div>
    </div>
  )
}
