/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { useStore } from "@tanstack/react-form"
import type { SetupRecommendation } from "@adt/types"
import { Scissors } from "lucide-react"
import { Collapsible } from "@/components/ui/collapsible"
import { PageRangeField } from "@/components/ui/page-range-field"
import { cn } from "@/lib/utils"
import { SCOPE_LINK, SplitExplained } from "../../../../core/fields/scope"
import { usePageThumb } from "../../../../core/pdf/usePageThumb"
import { useWizardForm } from "../../../../core/wizardForm"

/**
 * The pages to convert, as the form keeps them: one continuous range (or all, or split). The same
 * rules as the shipped Pages screen: moving an end picks a range, the whole book is "whole", and a
 * typed field (`setEnd`) changes only its own end while typing.
 */
export function useRange(pageCount: number) {
  const form = useWizardForm()
  const file = useStore(form.store, (s) => s.values.file) as File | null
  const scope = useStore(form.store, (s) => s.values.scope)
  const total = Math.max(1, pageCount)
  const ranged = scope === "range"
  const startPage = parseInt(useStore(form.store, (s) => s.values.startPage))
  const endPage = parseInt(useStore(form.store, (s) => s.values.endPage))
  const start = ranged ? Math.min(total, Math.max(1, startPage || 1)) : 1
  const end = ranged ? Math.min(total, Math.max(start, endPage || total)) : total
  const split = scope === "split"
  const set = (a: number, b: number) => {
    const lo = Math.max(1, Math.min(a, b, total))
    const hi = Math.min(total, Math.max(a, b, 1))
    form.setFieldValue("startPage", String(lo))
    form.setFieldValue("endPage", String(hi))
    form.setFieldValue("scope", lo === 1 && hi === total ? "whole" : "range")
  }
  /** As PagesScreen's setEnd: one end only, never the other (an end left before the other reads as it). */
  const setEnd = (key: "startPage" | "endPage", n: number) => {
    const v = Math.min(total, Math.max(1, n))
    const lo = key === "startPage" ? v : start
    const hi = key === "endPage" ? v : end
    form.setFieldValue(key, String(v))
    form.setFieldValue("scope", lo === 1 && hi === total ? "whole" : "range")
  }
  /** Start here / End here: that end moves to the page, the other follows only if it would be crossed. */
  const startAt = (p: number) => set(p, Math.max(p, end))
  const endAt = (p: number) => set(Math.min(p, start), p)
  const setScope = (next: "whole" | "split") => {
    form.setFieldValue("scope", next)
    form.setFieldValue("startPage", "1")
    form.setFieldValue("endPage", String(total))
  }
  return { file, total, start, end, count: end - start + 1, split, whole: !split && start === 1 && end === total, set, setEnd, startAt, endAt, setScope }
}
export type Range = ReturnType<typeof useRange>

/** "A few pages to try first": from the first page that isn't the cover, 10 pages (3 in a short book). */
export function tryRange(rec: SetupRecommendation, total: number): [number, number] {
  const first = Math.min(total, Math.max(1, rec.pageRange?.start ?? (total > 1 ? 2 : 1)))
  const n = total <= 12 ? Math.min(3, total) : 10
  return [first, Math.min(total, first + n - 1)]
}

export type Preset = "all" | "try" | "custom"
export function presetOf(r: Range, rec: SetupRecommendation): Preset {
  if (r.whole) return "all"
  const [a, b] = tryRange(rec, r.total)
  return r.start === a && r.end === b ? "try" : "custom"
}

/** Picks the preset's range (Choose pages keeps what's there). */
export function applyPreset(p: Preset, r: Range, rec: SetupRecommendation) {
  if (p === "all") return r.setScope("whole")
  if (p === "try") {
    const [a, b] = tryRange(rec, r.total)
    return r.set(a, b)
  }
}

export const rangeWords = (r: Pick<Range, "split" | "whole" | "total" | "start" | "end">) => (r.split ? "Split into parts" : r.whole ? (r.total === 1 ? "The only page" : `All ${r.total} pages`) : r.start === r.end ? `Page ${r.start}` : `Pages ${r.start}–${r.end}`)

/** "Pages 2–11 · 10 of 300 pages", the choice in large type. */
export function Summary({ r, className, size = "lg" }: { r: Range; className?: string; size?: "lg" | "md" }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-0.5", className)}>
      <span className="text-[13.5px] text-muted-foreground">This PDF has {r.total} pages.</span>
      <span className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span aria-live="polite" className={cn("font-semibold leading-tight tracking-[-0.01em] tabular-nums", size === "lg" ? "text-[22px] lg:text-[24px]" : "text-[19px]")}>
          {rangeWords(r)}
        </span>
        {!r.split && !r.whole && <span className="text-[14px] font-medium tabular-nums text-muted-foreground">{r.count} of {r.total} pages</span>}
      </span>
    </div>
  )
}

/** Presets as one segmented control (a radio group: arrows move and pick). */
export function Presets({ value, onChange, r, rec, className }: { value: Preset; onChange: (p: Preset) => void; r: Range; rec: SetupRecommendation; className?: string }) {
  const [a, b] = tryRange(rec, r.total)
  const options: { v: Preset; label: string; sub: string }[] = [
    { v: "all", label: "All pages", sub: `${r.total}` },
    { v: "try", label: "A few to try first", sub: a === b ? `p. ${a}` : `pp. ${a}–${b}` },
    { v: "custom", label: "Choose pages…", sub: "" },
  ]
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  return (
    <div role="radiogroup" aria-label="Which pages" className={cn("inline-flex shrink-0 rounded-[14px] bg-[var(--lc-stage)] p-1", className)}>
      {options.map((o, i) => {
        const on = o.v === value
        return (
          <button
            key={o.v}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.v)}
            onKeyDown={(e) => {
              const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0
              if (!d) return
              e.preventDefault()
              const j = (i + d + options.length) % options.length
              onChange(options[j]!.v)
              refs.current[j]?.focus()
            }}
            className={cn("inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 text-[13.5px] font-medium transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500 motion-reduce:transition-none", on ? "bg-[var(--lc-bubble)] text-foreground shadow-[0_1px_3px_rgba(15,23,42,0.12)]" : "text-muted-foreground hover:text-foreground")}
          >
            {o.label}
            {o.sub && <span className={cn("text-[12px] tabular-nums", on ? "text-[var(--lc-accent-text)]" : "text-muted-foreground/80")}>{o.sub}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** From / To as typed steppers: each field changes only its own end (the production rule). */
export function FromTo({ r, className }: { r: Range; className?: string }) {
  return (
    <div className={cn("w-full sm:w-[300px]", className)}>
      <PageRangeField value={[r.start, r.end]} min={1} max={r.total} onChange={([a, b]) => (a !== r.start ? r.setEnd("startPage", a) : r.setEnd("endPage", b))} />
    </div>
  )
}

/** Split into parts: the link under the picker, or the explanation and the way back. */
export function SplitRow({ r, children }: { r: Range; children?: ReactNode }) {
  return (
    <>
      <Collapsible shown={r.split}>
        <div inert={!r.split} className="flex flex-col gap-2">
          <p className="flex gap-2 rounded-xl bg-muted/60 px-3 py-2 text-[13px] leading-relaxed text-muted-foreground">
            <Scissors aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-600" />
            <SplitExplained />
          </p>
          <button type="button" onClick={() => r.setScope("whole")} className={cn("self-start text-[13.5px]", SCOPE_LINK)}>
            Convert it here instead
          </button>
        </div>
      </Collapsible>
      {!r.split && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="text-[12.5px] text-muted-foreground">
            Several people converting this book together?{" "}
            <button type="button" onClick={() => r.setScope("split")} className={SCOPE_LINK}>
              Split it into parts
            </button>
          </p>
          {children}
        </div>
      )}
    </>
  )
}

/** One page as a picture, drawn when mounted (lists mount only what's in view). */
export function Thumb({ file, page, width, className }: { file: File | null; page: number; width: number; className?: string }) {
  const src = usePageThumb(file, page, width)
  return src ? <img src={src} alt="" draggable={false} className={cn("max-h-full max-w-full object-contain", className)} /> : <span className="aspect-[3/4] h-full max-h-full animate-pulse rounded-[3px] bg-white/60 motion-reduce:animate-none" />
}

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

/**
 * Nothing may sit under the fixed bottom bar: while mounted, the step's scroller keeps the bar's
 * height as scroll padding, so focus and scrollIntoView stop above it.
 */
export function useClearOfBar() {
  useLayoutEffect(() => {
    const sc = document.querySelector<HTMLElement>("[data-gd-scroller]")
    const bar = document.querySelector<HTMLElement>(".gd-bar")
    if (!sc) return
    const prev = sc.style.scrollPaddingBottom
    const fit = () => {
      sc.style.scrollPaddingBottom = `${(bar?.getBoundingClientRect().height ?? 88) + 16}px`
    }
    fit()
    const ro = new ResizeObserver(fit)
    if (bar) ro.observe(bar)
    return () => {
      ro.disconnect()
      sc.style.scrollPaddingBottom = prev
    }
  }, [])
}

/**
 * Scrolls `el` fully into view above the bottom bar (its top first when it's taller than the room).
 * `top`: brings its top to the top of the step instead (a panel sized to the window, opened on purpose).
 */
export function revealAboveBar(el: HTMLElement | null, top = false) {
  const sc = el?.closest<HTMLElement>("[data-gd-scroller]")
  if (!el || !sc) return
  const bar = document.querySelector<HTMLElement>(".gd-bar")
  const box = el.getBoundingClientRect()
  const view = sc.getBoundingClientRect()
  const bottom = (bar?.getBoundingClientRect().top ?? view.bottom) - 12
  const first = view.top + 12
  let d = top ? box.top - first : box.bottom > bottom ? box.bottom - bottom : 0
  if (box.top - d < first) d = box.top - first
  if (Math.abs(d) > 1) sc.scrollBy({ top: d, behavior: reducedMotion() ? "auto" : "smooth" })
}

/** Keeps a panel mounted through its closing animation (so it folds instead of vanishing). */
export function useMountedWhile(open: boolean, ms = 320) {
  const [mounted, setMounted] = useState(open)
  useLayoutEffect(() => {
    if (open) return setMounted(true)
    const t = window.setTimeout(() => setMounted(false), reducedMotion() ? 0 : ms)
    return () => window.clearTimeout(t)
  }, [open, ms, setMounted])
  return mounted || open
}
