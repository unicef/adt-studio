/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react"
import { EyeOff, Undo2 } from "lucide-react"
import { Collapsible } from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"
import type { PagesProps } from "../LabContext"
import { applyPreset, NeedsBackend, Presets, presetOf, SplitRow, Summary, Thumb, usePick, useRange, useSkips, type Range, type Skips } from "./model"
import { Preview } from "./Preview"

const GAP = 10
const MIN = 92
const LABEL = 22

/**
 * A · Grid: every page as a thumbnail (only the rows in view are drawn, so a 400-page book stays
 * quick), the range shaded on it; click the first page then the last (or drag, or Shift-click),
 * leave single pages out with the eye button or X. Beside it the page under the pointer or focus,
 * large (See pages, merged in), with Start here / End here / Leave out.
 */
export function GridPicker({ rec, pageCount }: PagesProps) {
  const r = useRange(pageCount)
  const skips = useSkips(r.file, r)
  const pick = usePick(r)
  const preset = presetOf(r, rec)
  const [custom, setCustom] = useState(false)
  const [cursor, setCursor] = useState(r.start)
  const [hover, setHover] = useState<number | null>(null)
  const shown = hover ?? cursor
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
              if (p === "custom") pick.cancel()
              applyPreset(p, r, rec)
            }}
          />
        )}
      </div>
      <Collapsible shown={!r.split}>
        <div inert={r.split} className="flex flex-col gap-2">
          <Hint anchor={pick.anchor} />
          <div className="flex gap-4">
            <Grid r={r} skips={skips} pick={pick} cursor={cursor} setCursor={setCursor} onHover={setHover} />
            <Preview file={r.file} page={shown} r={r} skips={skips} pick={pick} className="w-[268px]" />
          </div>
        </div>
      </Collapsible>
      <SplitRow r={r}>{skips.list.length > 0 && <Skipped skips={skips} />}</SplitRow>
    </div>
  )
}

function Kbd({ children }: { children: string }) {
  return <kbd className="rounded-[5px] bg-[var(--lc-stage)] px-1.5 py-px font-sans text-[11.5px] font-semibold text-foreground/80 ring-1 ring-border">{children}</kbd>
}

/** What a click does now (it changes once a first page is picked). */
export function Hint({ anchor }: { anchor: number | null }) {
  return (
    <p aria-live="polite" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted-foreground">
      {anchor !== null ? (
        <span className="font-semibold text-[var(--lc-accent-text)]">From page {anchor}. Now click the last page.</span>
      ) : (
        <>
          <span>Click the first page, then the last.</span>
          <span className="hidden lg:inline">
            Drag across, or <Kbd>Shift</Kbd>-click to extend · <Kbd>X</Kbd> leaves a page out
          </span>
        </>
      )}
    </p>
  )
}

export function Skipped({ skips }: { skips: Skips }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted-foreground">
      Left out:
      {skips.list.map((p) => (
        <button key={p} type="button" onClick={() => skips.toggle(p)} aria-label={`Put page ${p} back`} className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--lc-stage)] px-2 text-[12px] font-semibold tabular-nums text-foreground/80 ring-1 ring-border transition-colors hover:bg-[var(--lc-accent-soft)] focus-visible:outline-2 focus-visible:outline-brand-500">
          p. {p}
          <Undo2 className="size-3" />
        </button>
      ))}
      <NeedsBackend />
    </span>
  )
}

type Pick = ReturnType<typeof usePick>

/** The thumbnails, windowed: rows outside the scroll view aren't rendered. */
function Grid({ r, skips, pick, cursor, setCursor, onHover }: { r: Range; skips: Skips; pick: Pick; cursor: number; setCursor: (n: number) => void; onHover: (n: number | null) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(560)
  const [height, setHeight] = useState(320)
  const [top, setTop] = useState(0)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => {
      setWidth(el.clientWidth)
      setHeight(el.clientHeight)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const cols = Math.max(3, Math.floor((width - 16 + GAP) / (MIN + GAP)))
  const cell = (width - 16 - GAP * (cols - 1)) / cols
  const rowH = cell * (4 / 3) + LABEL + GAP
  const rows = Math.ceil(r.total / cols)
  const first = Math.max(0, Math.floor(top / rowH) - 1)
  const last = Math.min(rows - 1, Math.ceil((top + height) / rowH) + 1)
  const keyed = useRef(false)

  // The focused page stays in view, and keeps focus as rows come and go.
  useEffect(() => {
    if (!keyed.current) return
    keyed.current = false
    const el = box.current
    if (!el) return
    const row = Math.floor((cursor - 1) / cols)
    const y = row * rowH
    if (y < el.scrollTop) el.scrollTop = y
    else if (y + rowH > el.scrollTop + el.clientHeight) el.scrollTop = y + rowH - el.clientHeight
    requestAnimationFrame(() => el.querySelector<HTMLElement>(`[data-page="${cursor}"]`)?.focus({ preventScroll: true }))
  }, [cursor])

  const move = (to: number, e: KeyboardEvent) => {
    const n = Math.max(1, Math.min(r.total, to))
    e.preventDefault()
    keyed.current = true
    setCursor(n)
    if (e.shiftKey) pick.press(n, true)
  }
  const onKey = (e: KeyboardEvent) => {
    const page = cursor
    const pageRows = Math.max(1, Math.floor(height / rowH))
    if (e.key === "ArrowRight") move(page + 1, e)
    else if (e.key === "ArrowLeft") move(page - 1, e)
    else if (e.key === "ArrowDown") move(page + cols, e)
    else if (e.key === "ArrowUp") move(page - cols, e)
    else if (e.key === "PageDown") move(page + cols * pageRows, e)
    else if (e.key === "PageUp") move(page - cols * pageRows, e)
    else if (e.key === "Home") move(1, e)
    else if (e.key === "End") move(r.total, e)
    else if (e.key === "x" || e.key === "X" || e.key === "Delete" || e.key === "Backspace") {
      if (page >= r.start && page <= r.end) {
        e.preventDefault()
        skips.toggle(page)
      }
    } else if (e.key === "Escape" && pick.anchor !== null) {
      e.preventDefault()
      e.stopPropagation()
      pick.cancel()
    }
  }

  const cells = []
  for (let row = first; row <= last; row++) {
    for (let c = 0; c < cols; c++) {
      const n = row * cols + c + 1
      if (n > r.total) break
      cells.push(<Cell key={n} n={n} x={c * (cell + GAP)} y={row * rowH} w={cell} r={r} skips={skips} pick={pick} focus={n === cursor} onFocus={() => setCursor(n)} onHover={onHover} />)
    }
  }
  return (
    <div
      ref={box}
      role="grid"
      aria-label="Pages of the PDF"
      aria-rowcount={rows}
      aria-colcount={cols}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      onKeyDown={onKey}
      onPointerUp={pick.up}
      onPointerLeave={() => {
        pick.up()
        onHover(null)
      }}
      className="relative h-[clamp(200px,calc(100vh-600px),560px)] min-w-0 flex-1 touch-none select-none overflow-y-auto overflow-x-hidden rounded-[14px] bg-[var(--lc-stage)]/60 p-2 [scrollbar-gutter:stable]"
    >
      <div className="relative" style={{ height: rows * rowH - GAP }}>
        {cells}
      </div>
    </div>
  )
}

function Cell({ n, x, y, w, r, skips, pick, focus, onFocus, onHover }: { n: number; x: number; y: number; w: number; r: Range; skips: Skips; pick: Pick; focus: boolean; onFocus: () => void; onHover: (n: number | null) => void }) {
  const inside = n >= r.start && n <= r.end
  const left = skips.has(n)
  const edge = n === r.start ? "From" : n === r.end ? "To" : null
  return (
    <div role="gridcell" aria-selected={inside && !left} className="group absolute" style={{ left: x, top: y, width: w }}>
      <button
        type="button"
        data-page={n}
        tabIndex={focus ? 0 : -1}
        aria-label={`Page ${n}${inside ? (left ? ", left out" : ", converted") : ""}${n === pick.anchor ? ", first page picked" : ""}`}
        onFocus={onFocus}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.preventDefault()
          ;(e.currentTarget as HTMLElement).focus({ preventScroll: true })
          onFocus()
          pick.down(n, e.shiftKey)
        }}
        onPointerEnter={() => {
          onHover(n)
          pick.enter(n)
        }}
        onClick={(e) => e.detail === 0 && pick.press(n, e.shiftKey)}
        className={cn(
          "relative block w-full rounded-[8px] p-1 outline-none transition-[background-color] duration-100 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1",
          inside ? "bg-[var(--lc-accent-soft)]" : "hover:bg-[var(--lc-bubble)]",
        )}
      >
        <span
          className={cn(
            "grid aspect-[3/4] w-full place-items-center overflow-hidden rounded-[4px] bg-white shadow-[0_2px_8px_-5px_rgba(15,23,42,0.5)] ring-1 transition-[opacity,box-shadow] duration-150",
            inside && !left ? "ring-2 ring-brand-500" : "ring-border",
            !inside && "opacity-55 group-hover:opacity-90",
            left && "opacity-35",
            n === pick.anchor && "ring-[3px] ring-brand-600",
          )}
        >
          <Thumb file={r.file} page={n} width={Math.round(w)} />
        </span>
        {left && <span aria-hidden className="pointer-events-none absolute inset-1 bottom-[22px] rounded-[4px] bg-[repeating-linear-gradient(135deg,transparent_0_7px,rgba(15,23,42,0.14)_7px_9px)]" />}
        <span className="mt-1 flex h-[16px] items-center justify-center gap-1 text-[11px] font-semibold tabular-nums">
          {edge ? <span className="rounded-full bg-[var(--lc-accent)] px-1.5 text-white">{edge} {n}</span> : <span className={inside && !left ? "text-[var(--lc-accent-text)]" : "text-muted-foreground"}>{n}</span>}
        </span>
      </button>
      {inside && r.start !== r.end && (
        <button
          type="button"
          tabIndex={-1}
          onClick={() => skips.toggle(n)}
          aria-label={left ? `Put page ${n} back` : `Leave page ${n} out`}
          title={left ? "Put back" : "Leave out (X)"}
          className={cn("absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-[var(--lc-bubble)]/95 text-foreground/80 shadow ring-1 ring-border transition-opacity duration-100 hover:text-foreground", left ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100")}
        >
          {left ? <Undo2 className="size-3.5" /> : <EyeOff className="size-3.5" />}
        </button>
      )}
    </div>
  )
}
