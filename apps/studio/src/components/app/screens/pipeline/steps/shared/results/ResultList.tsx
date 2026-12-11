import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { cn } from "@/lib/utils"
import { FOCUS_ITEM } from "./ResultsFrame"

const GAP = 12

export interface ResultListProps<T> {
  /** `null` while loading: `skeletonCount` skeleton items in the same boxes. */
  items: readonly T[] | null
  skeletonCount: number
  keyOf: (item: T) => string
  /** Row height in em. */
  rowEm?: number
  selectedKey: string | null
  /** A: arrow keys move the selection. B: they move the focus only. */
  selectOnMove: boolean
  onSelect: (key: string) => void
  onActivate?: (key: string) => void
  renderItem: (item: T, state: { selected: boolean; index: number }) => ReactNode
  renderSkeleton: () => ReactNode
  ariaLabel: string
  /** Scroll padding under the last item (the 96 px dock zone, or 14 px clear of the dock). */
  bottomPad?: number
}

/**
 * The results list (results design §2.3, §2.7, §2.10): rows, virtualised, one tab stop with a roving `tabindex`,
 * `aria-selected`, `aria-setsize` / `posinset`. Rows have a fixed height, so loading, saving and filtering never
 * move a box.
 */
export function ResultList<T>({
  items,
  skeletonCount,
  keyOf,
  rowEm = 3.7,
  selectedKey,
  selectOnMove,
  onSelect,
  onActivate,
  renderItem,
  renderSkeleton,
  ariaLabel,
  bottomPad = 96,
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
  const itemH = Math.round(rowEm * size.fs)
  const itemW = size.width
  const rowGap = 6

  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => itemH + rowGap,
    overscan: 4,
  })
  useEffect(() => {
    virtualizer.measure()
  }, [itemH, virtualizer])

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
      virtualizer.scrollToIndex(clamped, { align: "auto" })
      requestAnimationFrame(() => scrollRef.current?.querySelector<HTMLElement>(`[data-result-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true }))
    },
    [loading, items, keyOf, selectOnMove, onSelect, virtualizer],
  )

  // A selection set from outside (Go to page, a page chip, `?sel=`) scrolls into view.
  const selectedIndex = selectedKey ? keys.indexOf(selectedKey) : -1
  useEffect(() => {
    if (selectedIndex < 0) return
    virtualizer.scrollToIndex(selectedIndex, { align: "auto" })
  }, [selectedIndex]) // scroll when the selection moves

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (loading || !activeKey) return
    const target = event.target as HTMLElement
    if (target.closest("input, textarea, [contenteditable=true]") && !target.hasAttribute("data-result-key")) return
    const index = keys.indexOf(activeKey)
    const perPage = Math.max(1, Math.floor(size.height / (itemH + rowGap)))
    const move: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: perPage, PageUp: -perPage }
    if (event.key in move) {
      event.preventDefault()
      focusIndex(index + move[event.key])
    } else if (event.key === "Home") {
      event.preventDefault()
      focusIndex(0)
    } else if (event.key === "End") {
      event.preventDefault()
      focusIndex(keys.length - 1)
    } else if (event.key === "Enter" && onActivate) {
      event.preventDefault()
      onActivate(activeKey)
    }
  }

  const virtualRows = virtualizer.getVirtualItems()
  return (
    <div
      ref={scrollRef}
      role="listbox"
      aria-label={ariaLabel}
      aria-busy={loading || undefined}
      onKeyDown={onKeyDown}
      className="absolute inset-0 overflow-y-auto overscroll-contain [scrollbar-width:thin]"
    >
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() + bottomPad }}>
        {virtualRows.map((row) => {
          const index = row.index
          if (loading)
            return (
              <div key={row.key} aria-hidden className="absolute left-0 shrink-0" style={{ top: row.start, width: itemW, height: itemH }}>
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
              role="option"
              aria-selected={selected}
              aria-setsize={count}
              aria-posinset={index + 1}
              tabIndex={key === activeKey ? 0 : -1}
              onClick={() => {
                setFocusKey(key)
                onSelect(key)
              }}
              onFocus={(event) => {
                if (event.target === event.currentTarget) setFocusKey(key)
              }}
              className={cn("absolute left-0 shrink-0 cursor-pointer rounded-xl", FOCUS_ITEM)}
              style={{ top: row.start, width: itemW, height: itemH }}
            >
              {renderItem(item, { selected, index })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
