/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Collapsible } from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"
import type { PagesProps } from "../LabContext"
import { Skipped } from "./GridPicker"
import { applyPreset, Presets, presetOf, SplitRow, Summary, Thumb, usePick, useRange, useSkips, type Range, type Skips } from "./model"
import { PageActions, Status } from "./Preview"

const CELL = 62
const GAP = 6

/**
 * B · Filmstrip: look first, then decide. The page on view large (See pages, merged in) with
 * Start here / End here / Leave out under it; every page in a strip below (only what's in view is
 * drawn), the range a band on the strip with a handle at each end to drag. ← → move through
 * the pages, Shift extends the range, [ and ] set its ends, X leaves a page out.
 */
export function StripPicker({ rec, pageCount }: PagesProps) {
  const r = useRange(pageCount)
  const skips = useSkips(r.file, r)
  const pick = usePick(r)
  const preset = presetOf(r, rec)
  const [custom, setCustom] = useState(false)
  const [page, setPage] = useState(r.start)
  const go = (n: number) => setPage(Math.max(1, Math.min(r.total, n)))
  return (
    <div className="lc-surface flex flex-col gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <Summary r={r} skips={skips} />
        {!r.split && (
          <Presets
            value={custom ? "custom" : preset}
            r={r}
            rec={rec}
            onChange={(p) => {
              setCustom(p === "custom")
              applyPreset(p, r, rec)
              if (p === "try") go(tryStart(r, rec))
            }}
          />
        )}
      </div>
      <Collapsible shown={!r.split}>
        <div inert={r.split} className="flex flex-col gap-3">
          <div className="relative h-[clamp(140px,calc(100vh-690px),460px)] overflow-hidden rounded-[16px] bg-[var(--lc-stage)]">
            <span className={cn("absolute inset-x-16 inset-y-3 flex items-center justify-center", skips.has(page) && "opacity-45")}>
              <Thumb key={page} file={r.file} page={page} width={360} className="rounded-[3px] bg-white shadow-[0_18px_40px_-20px_rgba(15,23,42,0.55)] ring-1 ring-black/5 animate-in fade-in duration-150 motion-reduce:animate-none" />
            </span>
            <span className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-[var(--lc-bubble)]/90 py-1 pl-3 pr-1.5 text-[12.5px] font-semibold tabular-nums shadow-sm backdrop-blur">
              Page {page} of {r.total}
              <Status page={page} r={r} skips={skips} />
            </span>
            <button type="button" onClick={() => go(page - 1)} disabled={page <= 1} aria-label="Previous page" className={ARROW + " left-3"}>
              <ChevronLeft className="size-5" />
            </button>
            <button type="button" onClick={() => go(page + 1)} disabled={page >= r.total} aria-label="Next page" className={ARROW + " right-3"}>
              <ChevronRight className="size-5" />
            </button>
            <PageActions page={page} r={r} skips={skips} pick={pick} className="absolute bottom-3 left-1/2 -translate-x-1/2 flex-nowrap rounded-full bg-[var(--lc-bubble)]/85 p-1 shadow-sm backdrop-blur" />
          </div>
          <Strip r={r} skips={skips} page={page} go={go} />
        </div>
      </Collapsible>
      <SplitRow r={r}>{skips.list.length > 0 && <Skipped skips={skips} />}</SplitRow>
    </div>
  )
}

const tryStart = (r: Range, rec: PagesProps["rec"]) => Math.min(r.total, Math.max(1, rec.pageRange?.start ?? 2))

const ARROW = "absolute top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-[var(--lc-bubble)]/90 text-foreground shadow-[0_6px_18px_-8px_rgba(15,23,42,0.5)] ring-1 ring-border backdrop-blur transition-[background-color,transform,opacity] hover:bg-[var(--lc-bubble)] active:scale-[0.95] disabled:opacity-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"

/** The strip: windowed thumbnails, the range band, two draggable ends. */
function Strip({ r, skips, page, go }: { r: Range; skips: Skips; page: number; go: (n: number) => void }) {
  const extend = (n: number) => r.set(Math.abs(n - r.start) <= Math.abs(n - r.end) ? r.end : r.start, n)
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  const [left, setLeft] = useState(0)
  const drag = useRef<0 | 1 | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => setWidth(el.clientWidth)
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const step = CELL + GAP
  const x = (n: number) => 8 + (n - 1) * step
  const first = Math.max(1, Math.floor(left / step) - 2)
  const last = Math.min(r.total, Math.ceil((left + width) / step) + 2)
  // The page on view stays in the strip's view.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const at = x(page)
    if (at < el.scrollLeft + 8) el.scrollTo({ left: at - 40, behavior: "smooth" })
    else if (at + CELL > el.scrollLeft + el.clientWidth - 8) el.scrollTo({ left: at + CELL - el.clientWidth + 40, behavior: "smooth" })
  }, [page])

  const pageAt = (clientX: number) => {
    const el = box.current!
    const rect = el.getBoundingClientRect()
    return Math.max(1, Math.min(r.total, Math.round((clientX - rect.left + el.scrollLeft - 8 - CELL / 2) / step) + 1))
  }
  const onMove = (e: PointerEvent) => {
    if (drag.current === null) return
    const el = box.current!
    const rect = el.getBoundingClientRect()
    if (e.clientX > rect.right - 30) el.scrollLeft += 14
    else if (e.clientX < rect.left + 30) el.scrollLeft -= 14
    const n = pageAt(e.clientX)
    if (drag.current === 0) r.set(Math.min(n, r.end), r.end)
    else r.set(r.start, Math.max(n, r.start))
    go(n)
  }
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).getAttribute("role") === "slider") return
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "PageDown" ? 10 : e.key === "PageUp" ? -10 : 0
    if (d) {
      e.preventDefault()
      const n = Math.max(1, Math.min(r.total, page + d))
      go(n)
      if (e.shiftKey) extend(n)
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault()
      go(e.key === "Home" ? 1 : r.total)
    } else if (e.key === "[") r.set(page, Math.max(page, r.end))
    else if (e.key === "]") r.set(Math.min(page, r.start), page)
    else if ((e.key === "x" || e.key === "X") && page >= r.start && page <= r.end && r.start !== r.end) skips.toggle(page)
  }
  // Keyboard focus follows the page on view while it is in the strip.
  useEffect(() => {
    const active = document.activeElement
    if (!active?.closest("[data-strip]") || active.getAttribute("role") === "slider") return
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-page="${page}"]`)?.focus({ preventScroll: true }))
  }, [page])

  const handle = (which: 0 | 1) => {
    const n = which === 0 ? r.start : r.end
    return (
      <span
        role="slider"
        tabIndex={0}
        aria-label={which === 0 ? "First page" : "Last page"}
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
          const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : e.key === "PageUp" ? 10 : e.key === "PageDown" ? -10 : 0
          let to = d ? n + d : e.key === "Home" ? 1 : e.key === "End" ? r.total : null
          if (to === null) return
          e.preventDefault()
          to = Math.max(1, Math.min(r.total, to))
          if (which === 0) r.set(Math.min(to, r.end), r.end)
          else r.set(r.start, Math.max(to, r.start))
          go(which === 0 ? Math.min(to, r.end) : Math.max(to, r.start))
        }}
        className="absolute top-0 z-[3] flex h-full w-4 cursor-ew-resize touch-none items-center justify-center outline-none focus-visible:[&>span]:ring-2 focus-visible:[&>span]:ring-brand-500 focus-visible:[&>span]:ring-offset-2"
        style={{ left: which === 0 ? x(n) - 12 : x(n) + CELL - 4 }}
      >
        <span className="h-[70%] w-[6px] rounded-full bg-[var(--lc-accent)] shadow-[0_2px_6px_rgba(43,127,255,0.5)] transition-transform hover:scale-x-125" />
      </span>
    )
  }

  const thumbs = []
  for (let n = first; n <= last; n++) {
    const inside = n >= r.start && n <= r.end
    const out = skips.has(n)
    thumbs.push(
      <button
        key={n}
        type="button"
        data-page={n}
        tabIndex={n === page ? 0 : -1}
        aria-label={`Page ${n}${inside ? (out ? ", left out" : ", converted") : ""}`}
        aria-current={n === page ? "page" : undefined}
        onClick={(e) => {
          go(n)
          if (e.shiftKey) extend(n)
        }}
        className="group absolute top-[6px] z-[2] flex flex-col items-center gap-0.5 outline-none"
        style={{ left: x(n), width: CELL }}
      >
        <span className={cn("grid h-[72px] w-full place-items-center overflow-hidden rounded-[4px] bg-white ring-1 transition-[transform,box-shadow,opacity] duration-150 group-focus-visible:ring-2 group-focus-visible:ring-brand-500 motion-reduce:transition-none", n === page ? "-translate-y-0.5 shadow-[0_6px_14px_-6px_rgba(15,23,42,0.5)] ring-[2.5px] ring-foreground/80" : "ring-black/10 group-hover:-translate-y-0.5", !inside && "opacity-50", out && "opacity-30")}>
          <Thumb file={r.file} page={n} width={CELL} />
        </span>
        <span className={cn("text-[10.5px] font-semibold tabular-nums", inside && !out ? "text-[var(--lc-accent-text)]" : "text-muted-foreground", out && "line-through")}>{n}</span>
      </button>,
    )
  }
  return (
    <div
      ref={box}
      data-strip=""
      role="group"
      aria-label="All pages"
      onKeyDown={onKey}
      onScroll={(e) => setLeft(e.currentTarget.scrollLeft)}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) go(pageAt(e.clientX))
      }}
      className="relative h-[108px] overflow-x-auto overflow-y-hidden rounded-[14px] bg-[var(--lc-stage)]/60 [scrollbar-width:thin]"
    >
      <div className="relative h-full" style={{ width: x(r.total) + CELL + 8 }}>
        <span aria-hidden className="absolute bottom-[4px] top-[2px] z-[1] rounded-[10px] bg-[var(--lc-accent-soft)] ring-1 ring-brand-200 transition-[left,width] duration-150 motion-reduce:transition-none dark:ring-brand-800" style={{ left: x(r.start) - 6, width: x(r.end) - x(r.start) + CELL + 12 }} />
        {thumbs}
        {handle(0)}
        {handle(1)}
      </div>
    </div>
  )
}
