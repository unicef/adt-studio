/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Check, EyeOff, Plus } from "lucide-react"
import { Collapsible } from "@/components/ui/collapsible"
import { PageRangeField } from "@/components/ui/page-range-field"
import { cn } from "@/lib/utils"
import type { PagesProps } from "../LabContext"
import { Skipped } from "./GridPicker"
import { applyPreset, presetOf, SplitRow, Summary, Thumb, tryRange, useRange, useSkips, type Preset, type Range, type Skips } from "./model"

/**
 * C · Presets first: three big choices (all pages, a few to try, choose pages), each showing the
 * pages it takes. Choose pages opens a ribbon with one notch per page (fine for 400 pages, no
 * thumbnails until you point at one), two ends to drag, From / To, and the pages left out as chips.
 */
export function PresetsPicker({ rec, pageCount }: PagesProps) {
  const r = useRange(pageCount)
  const skips = useSkips(r.file, r)
  const preset = presetOf(r, rec)
  const [custom, setCustom] = useState(preset === "custom")
  const value: Preset = custom ? "custom" : preset
  const [a, b] = tryRange(rec, r.total)
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const choose = (p: Preset) => {
    setCustom(p === "custom")
    applyPreset(p, r, rec)
  }
  const cards: { v: Preset; title: string; sub: string; pages: number[] }[] = [
    { v: "all", title: `All ${r.total} pages`, sub: "The whole book, converted here.", pages: [1, Math.ceil(r.total / 2), r.total] },
    { v: "try", title: "A few to try first", sub: a === b ? `Page ${a}: a quick, cheap first look.` : `Pages ${a}–${b}: a quick, cheap first look.`, pages: [a, Math.round((a + b) / 2), b] },
    { v: "custom", title: "Choose pages…", sub: value === "custom" ? `Pages ${r.start}–${r.end}` : "From one page to another, leaving some out.", pages: [r.start, r.end] },
  ]
  const onKey = (e: KeyboardEvent, i: number) => {
    const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0
    if (!d) return
    e.preventDefault()
    const j = (i + d + cards.length) % cards.length
    choose(cards[j]!.v)
    refs.current[j]?.focus()
  }
  return (
    <div className="flex flex-col gap-3">
      {!r.split && (
        <div role="radiogroup" aria-label="Which pages" className="grid grid-cols-3 gap-3">
          {cards.map((c, i) => {
            const on = c.v === value
            return (
              <button
                key={c.v}
                ref={(el) => {
                  refs.current[i] = el
                }}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                onClick={() => choose(c.v)}
                onKeyDown={(e) => onKey(e, i)}
                className={cn(
                  "lc-surface group relative flex flex-col gap-2.5 p-3 text-left transition-[box-shadow,transform] duration-150 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500",
                  on ? "shadow-[0_0_0_2px_var(--brand-500),var(--lc-shadow)]" : "hover:shadow-[0_0_0_1px_var(--brand-300),var(--lc-shadow)]",
                )}
              >
                <Fan file={r.file} pages={c.pages} on={on} plus={c.v === "custom"} />
                <span className="flex items-start gap-2 px-1">
                  <span className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ring-[1.5px] transition-colors", on ? "bg-[var(--lc-accent)] text-white ring-[var(--lc-accent)]" : "ring-border")}>{on && <Check className="size-3 stroke-[3]" />}</span>
                  <span className="flex min-w-0 flex-col">
                    <span className="text-[15px] font-semibold leading-tight">{c.title}</span>
                    <span className="text-[12.5px] leading-snug text-muted-foreground">{c.sub}</span>
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      )}
      <div className="lc-surface flex flex-col gap-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <Summary r={r} skips={skips} />
          {!r.split && value === "custom" && (
            <div className="w-full sm:w-[340px]">
              <PageRangeField value={[r.start, r.end]} min={1} max={r.total} onChange={([x, y]) => (x !== r.start ? r.set(x, Math.max(x, y)) : r.set(Math.min(x, y), y))} />
            </div>
          )}
        </div>
        <Collapsible shown={!r.split && value === "custom"}>
          <div inert={r.split || value !== "custom"} className="flex flex-col gap-3 pt-1">
            <Ribbon r={r} skips={skips} />
            <LeaveOut r={r} skips={skips} />
          </div>
        </Collapsible>
        <SplitRow r={r}>{skips.list.length > 0 && <Skipped skips={skips} />}</SplitRow>
      </div>
    </div>
  )
}

/** Up to three pages fanned out, like a small stack of the pages a choice takes. */
function Fan({ file, pages, on, plus }: { file: File | null; pages: number[]; on: boolean; plus?: boolean }) {
  const shown = [...new Set(pages)]
  return (
    <span className="relative grid h-[clamp(84px,calc(100vh-720px),132px)] place-items-center overflow-hidden rounded-[12px] bg-[var(--lc-stage)]">
      <span className="relative flex h-[78%] items-center justify-center">
        {shown.map((p, i) => {
          const mid = (shown.length - 1) / 2
          return (
            <span
              key={`${p}-${i}`}
              className={cn("relative -mx-3 grid aspect-[3/4] h-full place-items-center overflow-hidden rounded-[3px] bg-white shadow-[0_6px_14px_-8px_rgba(15,23,42,0.6)] ring-1 ring-black/10 transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none", on && "group-hover:scale-[1.03]")}
              style={{ transform: `rotate(${(i - mid) * (on ? 9 : 6)}deg) translateY(${Math.abs(i - mid) * 4}px)`, zIndex: i === Math.round(mid) ? 2 : 1 }}
            >
              <Thumb file={file} page={p} width={70} />
            </span>
          )
        })}
        {plus && (
          <span className="absolute -right-5 -top-1 z-[3] grid size-6 place-items-center rounded-full bg-[var(--lc-bubble)] text-[var(--lc-accent-text)] shadow ring-1 ring-border">
            <Plus className="size-3.5" />
          </span>
        )}
      </span>
    </span>
  )
}

/** One notch per page; the range a band with two ends; pointing at a notch shows its page. */
function Ribbon({ r, skips }: { r: Range; skips: Skips }) {
  const bar = useRef<HTMLDivElement>(null)
  const [peek, setPeek] = useState<{ page: number; x: number } | null>(null)
  const drag = useRef<0 | 1 | null>(null)
  const pageAt = (clientX: number) => {
    const rect = bar.current!.getBoundingClientRect()
    return Math.max(1, Math.min(r.total, Math.floor(((clientX - rect.left) / rect.width) * r.total) + 1))
  }
  const pct = (n: number) => ((n - 1) / r.total) * 100
  const onMove = (e: PointerEvent) => {
    const n = pageAt(e.clientX)
    const rect = bar.current!.getBoundingClientRect()
    setPeek({ page: n, x: Math.max(40, Math.min(rect.width - 40, e.clientX - rect.left)) })
    if (drag.current === 0) r.set(Math.min(n, r.end), r.end)
    else if (drag.current === 1) r.set(r.start, Math.max(n, r.start))
  }
  const handle = (which: 0 | 1): ReactNode => {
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
          bar.current?.setPointerCapture(e.pointerId)
          drag.current = which
        }}
        onKeyDown={(e) => {
          const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : e.key === "PageUp" ? 10 : e.key === "PageDown" ? -10 : 0
          const to = d ? n + d : e.key === "Home" ? 1 : e.key === "End" ? r.total : null
          if (to === null) return
          e.preventDefault()
          const t = Math.max(1, Math.min(r.total, to))
          if (which === 0) r.set(Math.min(t, r.end), r.end)
          else r.set(r.start, Math.max(t, r.start))
        }}
        onFocus={() => setPeek(null)}
        className="absolute top-1/2 z-[3] grid size-6 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize touch-none place-items-center rounded-full bg-[var(--lc-bubble)] shadow-[0_2px_8px_rgba(15,23,42,0.3)] ring-2 ring-[var(--lc-accent)] outline-none focus-visible:ring-4 focus-visible:ring-brand-400"
        style={{ left: `${which === 0 ? pct(n) : pct(n + 1)}%` }}
      >
        <span className="h-2.5 w-0.5 rounded-full bg-[var(--lc-accent)]" />
      </span>
    )
  }
  const dense = r.total > 160
  return (
    <div className="flex flex-col gap-1.5">
      <div
        ref={bar}
        onPointerMove={onMove}
        onPointerLeave={() => !drag.current && setPeek(null)}
        onPointerUp={() => (drag.current = null)}
        onPointerDown={(e) => {
          // A press on the ribbon moves the nearer end there.
          const n = pageAt(e.clientX)
          drag.current = Math.abs(n - r.start) <= Math.abs(n - r.end) ? 0 : 1
          bar.current?.setPointerCapture(e.pointerId)
          onMove(e)
        }}
        className="relative mx-3 h-12 touch-none select-none"
      >
        <span aria-hidden className="absolute inset-y-2 left-0 right-0 flex overflow-hidden rounded-[8px] bg-[var(--lc-stage)]">
          {Array.from({ length: r.total }, (_, i) => {
            const n = i + 1
            const inside = n >= r.start && n <= r.end
            const out = skips.has(n)
            return <span key={n} className={cn("h-full flex-1", !dense && "border-r border-[var(--lc-bubble)]/70 last:border-0", inside ? (out ? "bg-amber-300/70" : "bg-[var(--lc-accent)]/80") : "bg-transparent", n === peek?.page && "brightness-75")} />
          })}
        </span>
        {handle(0)}
        {handle(1)}
        {peek && <Peek file={r.file} page={drag.current === 0 ? r.start : drag.current === 1 ? r.end : peek.page} x={peek.x} bar={bar.current} />}
      </div>
      <div aria-hidden className="mx-3 flex justify-between text-[11px] tabular-nums text-muted-foreground">
        <span>1</span>
        <span>{Math.ceil(r.total / 2)}</span>
        <span>{r.total}</span>
      </div>
    </div>
  )
}

/** The page under the pointer, floating above the ribbon (over the page, so the fold around the ribbon can't clip it). */
function Peek({ file, page, x, bar }: { file: File | null; page: number; x: number; bar: HTMLElement | null }) {
  const rect = bar?.getBoundingClientRect()
  if (!rect) return null
  return createPortal(
    <span aria-hidden className="lc-root pointer-events-none fixed z-[60] flex -translate-x-1/2 -translate-y-full flex-col items-center gap-1 rounded-[10px] bg-[var(--lc-bubble)] p-1.5 shadow-[0_14px_30px_-12px_rgba(15,23,42,0.5)] ring-1 ring-black/5" style={{ left: rect.left + x, top: rect.top - 4 }}>
      <span className="grid h-[104px] w-[78px] place-items-center overflow-hidden rounded-[3px] bg-white ring-1 ring-black/5">
        <Thumb file={file} page={page} width={78} />
      </span>
      <span className="text-[11px] font-semibold tabular-nums">p. {page}</span>
    </span>,
    document.body,
  )
}

/** Leave single pages out: by number, or the cover in one press. */
function LeaveOut({ r, skips }: { r: Range; skips: Skips }) {
  const [n, setN] = useState("")
  const page = parseInt(n)
  const ok = page >= r.start && page <= r.end && r.start !== r.end && !skips.has(page)
  const add = () => {
    if (!ok) return
    skips.toggle(page)
    setN("")
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px]">
      <EyeOff className="size-4 text-muted-foreground" />
      <label htmlFor="lab-leave-out" className="text-muted-foreground">
        Leave out page
      </label>
      <input
        id="lab-leave-out"
        inputMode="numeric"
        value={n}
        onChange={(e) => setN(e.target.value.replace(/\D/g, ""))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            e.stopPropagation()
            add()
          }
        }}
        placeholder={String(r.start)}
        className="h-8 w-16 rounded-[8px] border border-border bg-[var(--lc-bubble)] px-2 text-center tabular-nums focus-visible:outline-2 focus-visible:outline-brand-500"
      />
      <button type="button" onClick={add} disabled={!ok} className="inline-flex h-8 items-center rounded-full bg-[var(--lc-stage)] px-3 font-semibold ring-1 ring-border transition-colors hover:bg-[var(--lc-accent-soft)] disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-brand-500">
        Leave out
      </button>
      {r.start === 1 && r.end > 1 && !skips.has(1) && (
        <button type="button" onClick={() => skips.toggle(1)} className="inline-flex h-8 items-center rounded-full px-3 font-semibold text-[var(--lc-accent-text)] underline decoration-brand-300 underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-500">
          Leave out the cover (p. 1)
        </button>
      )}
    </div>
  )
}
