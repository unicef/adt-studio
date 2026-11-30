/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { ArrowLeftToLine, ArrowRightToLine, ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"
import { reducedMotion, Thumb, type Range } from "./model"

/**
 * Looking at the pages, shared by the variants: the page on view large (the Stage) and every page
 * in a strip (only what's in view is drawn). Looking never changes the choice: a click on a page,
 * the arrows and ← → only change the page on view. Choosing is explicit: Start here / End here
 * (or [ and ]), or dragging one of the strip's two blue ends.
 */

/** Where a page stands: converted or not. */
export function Status({ page, r }: { page: number; r: Range }) {
  const inside = page >= r.start && page <= r.end
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-semibold", inside ? "bg-[var(--lc-accent-soft)] text-[var(--lc-accent-text)]" : "bg-[var(--lc-stage)] text-muted-foreground ring-1 ring-border")}>
      <span className="size-1.5 rounded-full bg-current" />
      {inside ? "Converted" : "Not converted"}
    </span>
  )
}

const PILL =
  "inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--lc-bubble)] px-3.5 text-[13px] font-semibold text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.08)] ring-1 ring-foreground/15 transition-[background-color,color,transform] duration-150 hover:bg-brand-50 hover:text-brand-800 hover:ring-brand-400 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 aria-disabled:cursor-default aria-disabled:opacity-45 aria-disabled:hover:bg-[var(--lc-bubble)] aria-disabled:hover:text-foreground aria-disabled:hover:ring-foreground/15 aria-disabled:active:scale-100 motion-reduce:transition-none"

/** Start here / End here for the page on view. */
export function EndButtons({ page, r, className }: { page: number; r: Range; className?: string }) {
  return (
    <div className={cn("flex gap-1.5", className)}>
      {/* aria-disabled, not disabled: the button keeps focus after it's used (a disabled one drops it to the page). */}
      <button type="button" className={PILL} onClick={() => !(page === r.start && !r.split) && r.startAt(page)} aria-disabled={!r.split && page === r.start} aria-keyshortcuts="[">
        <ArrowRightToLine aria-hidden className="size-4" />
        Start here
      </button>
      <button type="button" className={PILL} onClick={() => !(page === r.end && !r.split) && r.endAt(page)} aria-disabled={!r.split && page === r.end} aria-keyshortcuts="]">
        <ArrowLeftToLine aria-hidden className="size-4" />
        End here
      </button>
    </div>
  )
}

const ARROW =
  "absolute top-1/2 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-[var(--lc-bubble)]/90 text-foreground shadow-[0_6px_18px_-8px_rgba(15,23,42,0.5)] ring-1 ring-border backdrop-blur transition-[background-color,transform,opacity] hover:bg-[var(--lc-bubble)] active:scale-[0.95] aria-disabled:cursor-default aria-disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none"

/** The page on view, as large as the stage allows, with the arrows and the two ends. */
export function Stage({ r, page, go, className, res = 520 }: { r: Range; page: number; go: (n: number) => void; className?: string; res?: number }) {
  return (
    <div className={cn("relative overflow-hidden rounded-[16px] bg-[var(--lc-stage)]", className)}>
      <span className="absolute inset-x-16 bottom-[60px] top-12 flex items-center justify-center">
        <Thumb key={page} file={r.file} page={page} width={res} className="rounded-[3px] bg-white shadow-[0_18px_40px_-20px_rgba(15,23,42,0.55)] ring-1 ring-black/5 animate-in fade-in duration-150 motion-reduce:animate-none" />
      </span>
      <span className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-[var(--lc-bubble)]/90 py-1 pl-3 pr-1.5 text-[12.5px] font-semibold tabular-nums shadow-sm backdrop-blur">
        Page {page} of {r.total}
        <Status page={page} r={r} />
      </span>
      <button type="button" onClick={() => go(page - 1)} aria-disabled={page <= 1} aria-label="Previous page" className={cn(ARROW, "left-3")}>
        <ChevronLeft className="size-5" />
      </button>
      <button type="button" onClick={() => go(page + 1)} aria-disabled={page >= r.total} aria-label="Next page" className={cn(ARROW, "right-3")}>
        <ChevronRight className="size-5" />
      </button>
      <EndButtons page={page} r={r} className="absolute bottom-3 left-1/2 -translate-x-1/2" />
    </div>
  )
}

/**
 * Keys for a looking area: ← → (↑ ↓ too) move the page on view, PageUp/PageDown by 10, Home/End;
 * [ and ] set the start or end to it. Fields and the strip's ends keep their own keys.
 */
export function lookKeys(e: KeyboardEvent, r: Range, page: number, go: (n: number) => void) {
  const t = e.target as HTMLElement
  if (t.closest("input, [role=slider], [role=radiogroup]")) return
  const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "PageDown" ? 10 : e.key === "PageUp" ? -10 : 0
  if (d) {
    e.preventDefault()
    go(page + d)
  } else if (e.key === "Home" || e.key === "End") {
    e.preventDefault()
    go(e.key === "Home" ? 1 : r.total)
  } else if (e.key === "[") r.startAt(page)
  else if (e.key === "]") r.endAt(page)
}

/**
 * Every page in a strip, horizontal or vertical. Only the pages in view (and a few around them) are
 * drawn, so a 300-page book mounts about 20. The range is a band behind the pages with a blue end
 * at each side to drag (or focus and move with the arrows). A click on a page only looks at it.
 */
export function Strip({ r, page, go, vertical = false, className }: { r: Range; page: number; go: (n: number) => void; vertical?: boolean; className?: string }) {
  const cellW = vertical ? 76 : 58
  const thumbH = vertical ? 96 : 70
  const cellMain = vertical ? thumbH + 20 : cellW
  const GAP = vertical ? 4 : 6
  const step = cellMain + GAP
  const pos = (n: number) => 10 + (n - 1) * step
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ size: 800, at: 0 })
  const drag = useRef<0 | 1 | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => setView({ size: vertical ? el.clientHeight : el.clientWidth, at: vertical ? el.scrollTop : el.scrollLeft })
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [vertical])
  const first = Math.max(1, Math.floor(view.at / step) - 3)
  const last = Math.min(r.total, Math.ceil((view.at + view.size) / step) + 3)

  // The page on view stays in the strip's view.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const at = pos(page)
    const scroll = vertical ? el.scrollTop : el.scrollLeft
    const size = vertical ? el.clientHeight : el.clientWidth
    const to = at < scroll + 8 ? at - 40 : at + cellMain > scroll + size - 8 ? at + cellMain - size + 40 : null
    if (to !== null) el.scrollTo({ [vertical ? "top" : "left"]: to, behavior: reducedMotion() ? "auto" : "smooth" })
  }, [page, vertical])
  // Keyboard focus follows the page on view while it is in the strip.
  useEffect(() => {
    const active = document.activeElement
    if (!active || !box.current?.contains(active) || active.getAttribute("role") === "slider") return
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-page="${page}"]`)?.focus({ preventScroll: true }))
  }, [page])

  /** The page under the pointer (the strip may sit inside the step's zoom: rects are zoomed, scroll isn't). */
  const pageAt = (e: PointerEvent) => {
    const el = box.current!
    const rect = el.getBoundingClientRect()
    const zoom = (vertical ? rect.height / el.offsetHeight : rect.width / el.offsetWidth) || 1
    const along = vertical ? (e.clientY - rect.top) / zoom + el.scrollTop : (e.clientX - rect.left) / zoom + el.scrollLeft
    return Math.max(1, Math.min(r.total, Math.round((along - 10 - cellMain / 2) / step) + 1))
  }
  const onMove = (e: PointerEvent) => {
    if (drag.current === null) return
    const el = box.current!
    const rect = el.getBoundingClientRect()
    const c = vertical ? e.clientY : e.clientX
    const [lo, hi] = vertical ? [rect.top, rect.bottom] : [rect.left, rect.right]
    if (c > hi - 30) el[vertical ? "scrollTop" : "scrollLeft"] += 14
    else if (c < lo + 30) el[vertical ? "scrollTop" : "scrollLeft"] -= 14
    const n = pageAt(e)
    if (drag.current === 0) r.set(Math.min(n, r.end), r.end)
    else r.set(r.start, Math.max(n, r.start))
    go(n)
  }

  const handle = (which: 0 | 1) => {
    const n = which === 0 ? r.start : r.end
    const at = which === 0 ? pos(n) - 13 : pos(n) + cellMain - 3
    return (
      <span
        role="slider"
        tabIndex={0}
        aria-label={which === 0 ? "First page to convert" : "Last page to convert"}
        aria-orientation={vertical ? "vertical" : "horizontal"}
        aria-valuemin={1}
        aria-valuemax={r.total}
        aria-valuenow={n}
        aria-valuetext={`Page ${n}`}
        onPointerDown={(e) => {
          e.preventDefault()
          e.stopPropagation()
          ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
          drag.current = which
        }}
        onPointerMove={onMove}
        onPointerUp={() => (drag.current = null)}
        onKeyDown={(e) => {
          const up = vertical ? e.key === "ArrowDown" || e.key === "ArrowRight" : e.key === "ArrowRight" || e.key === "ArrowUp"
          const down = vertical ? e.key === "ArrowUp" || e.key === "ArrowLeft" : e.key === "ArrowLeft" || e.key === "ArrowDown"
          const d = up ? 1 : down ? -1 : e.key === "PageDown" ? 10 : e.key === "PageUp" ? -10 : 0
          let to = d ? n + d : e.key === "Home" ? 1 : e.key === "End" ? r.total : null
          if (to === null) return
          e.preventDefault()
          e.stopPropagation()
          to = Math.max(1, Math.min(r.total, to))
          const v = which === 0 ? Math.min(to, r.end) : Math.max(to, r.start)
          if (which === 0) r.set(v, r.end)
          else r.set(r.start, v)
          go(v)
        }}
        className={cn(
          "absolute z-[3] flex cursor-ew-resize touch-none items-center justify-center outline-none focus-visible:[&>span]:ring-2 focus-visible:[&>span]:ring-brand-500 focus-visible:[&>span]:ring-offset-2",
          vertical ? "inset-x-0 h-4 cursor-ns-resize" : "inset-y-0 w-4",
        )}
        style={vertical ? { top: at } : { left: at }}
      >
        <span className={cn("rounded-full bg-[var(--lc-accent)] shadow-[0_2px_6px_rgba(43,127,255,0.5)] transition-transform motion-reduce:transition-none", vertical ? "h-[6px] w-[70%] hover:scale-y-125" : "h-[70%] w-[6px] hover:scale-x-125")} />
      </span>
    )
  }

  const thumbs = []
  for (let n = first; n <= last; n++) {
    const inside = !r.split && n >= r.start && n <= r.end
    thumbs.push(
      <button
        key={n}
        type="button"
        data-page={n}
        tabIndex={n === page ? 0 : -1}
        aria-label={`Page ${n}${inside ? ", converted" : ""}`}
        aria-current={n === page ? "true" : undefined}
        onClick={() => go(n)}
        className="group absolute z-[2] flex flex-col items-center gap-0.5 outline-none"
        style={vertical ? { top: pos(n), left: "50%", width: cellW, marginLeft: -cellW / 2 } : { left: pos(n), top: 8, width: cellW }}
      >
        <span style={{ height: thumbH }} className={cn("grid w-full place-items-center overflow-hidden rounded-[4px] bg-white ring-1 transition-[transform,box-shadow,opacity] duration-150 group-focus-visible:ring-2 group-focus-visible:ring-brand-500 group-focus-visible:ring-offset-2 motion-reduce:transition-none", n === page ? "shadow-[0_6px_14px_-6px_rgba(15,23,42,0.5)] ring-[2.5px] ring-foreground/80" : "ring-black/10 group-hover:-translate-y-0.5", !inside && "opacity-50")}>
          <Thumb file={r.file} page={n} width={cellW} />
        </span>
        <span className={cn("rounded-full px-1.5 text-[10.5px] font-semibold tabular-nums", n === page ? "bg-foreground text-background" : inside ? "text-[var(--lc-accent-text)]" : "text-muted-foreground")}>{n}</span>
      </button>,
    )
  }
  const length = pos(r.total) + cellMain + 10
  return (
    <div
      ref={box}
      role="group"
      aria-label="All pages"
      onScroll={(e) => {
        const el = e.currentTarget
        setView((v) => ({ ...v, at: vertical ? el.scrollTop : el.scrollLeft }))
      }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.track !== undefined) go(pageAt(e))
      }}
      className={cn("relative rounded-[14px] bg-[var(--lc-stage)]/60 [scrollbar-width:thin]", vertical ? "overflow-y-auto overflow-x-hidden" : "h-[106px] overflow-x-auto overflow-y-hidden", className)}
    >
      <div data-track="" className="relative" style={vertical ? { height: length } : { width: length, height: "100%" }}>
        {!r.split && (
          <span
            aria-hidden
            className="absolute z-[1] rounded-[10px] bg-[var(--lc-accent-soft)] ring-1 ring-brand-200 transition-[left,width,top,height] duration-150 motion-reduce:transition-none dark:ring-brand-800"
            style={vertical ? { left: 6, right: 6, top: pos(r.start) - 6, height: pos(r.end) - pos(r.start) + cellMain + 12 } : { top: 3, bottom: 3, left: pos(r.start) - 6, width: pos(r.end) - pos(r.start) + cellMain + 12 }}
          />
        )}
        {thumbs}
        {!r.split && handle(0)}
        {!r.split && handle(1)}
      </div>
    </div>
  )
}

/** The hint under a looking area: what a click does, and the keys. */
export function LookHint({ className }: { className?: string }) {
  return (
    <p className={cn("flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12.5px] text-muted-foreground", className)}>
      <span>Clicking a page only shows it.</span>
      <span>
        Set the range with <b className="font-semibold text-foreground/80">Start here</b> / <b className="font-semibold text-foreground/80">End here</b>, or drag the blue ends.
      </span>
      <span className="hidden lg:inline">
        <Kbd>←</Kbd> <Kbd>→</Kbd> look · <Kbd>[</Kbd> <Kbd>]</Kbd> start / end
      </span>
    </p>
  )
}

export function Kbd({ children }: { children: string }) {
  return <kbd className="rounded-[5px] bg-[var(--lc-stage)] px-1.5 py-px font-sans text-[11.5px] font-semibold text-foreground/80 ring-1 ring-border">{children}</kbd>
}
