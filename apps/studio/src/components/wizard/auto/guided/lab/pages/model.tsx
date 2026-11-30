/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { useStore } from "@tanstack/react-form"
import type { SetupRecommendation } from "@adt/types"
import { FlaskConical, Scissors } from "lucide-react"
import { Collapsible } from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"
import { SCOPE_LINK, SplitExplained } from "../../../../core/fields/scope"
import { usePageThumb } from "../../../../core/pdf/usePageThumb"
import { useWizardForm } from "../../../../core/wizardForm"

/**
 * The pages to convert, as the form keeps them: one continuous range (or all, or split). The same
 * rules as the shipped Pages screen: moving an end picks a range, the whole book is "whole".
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
  const setScope = (next: "whole" | "split") => {
    form.setFieldValue("scope", next)
    form.setFieldValue("startPage", "1")
    form.setFieldValue("endPage", String(total))
  }
  return { file, total, start, end, count: end - start + 1, split, whole: !split && start === 1 && end === total, set, setScope }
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

// ---- Pages left out (lab only: the book keeps one continuous range, so these aren't saved) ----

const skips = new WeakMap<File, Set<number>>()
const subs = new Set<() => void>()
let version = 0
const bump = () => {
  version++
  for (const f of subs) f()
}

/** The pages left out of the range, kept per PDF while the lab runs. */
export function useSkips(file: File | null, r: Pick<Range, "start" | "end" | "split">) {
  useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => version,
  )
  const set = (file && skips.get(file)) || new Set<number>()
  const inRange = r.split ? [] : [...set].filter((p) => p >= r.start && p <= r.end).sort((a, b) => a - b)
  const toggle = (page: number) => {
    if (!file) return
    const next = new Set(skips.get(file) ?? [])
    if (next.has(page)) next.delete(page)
    else next.add(page)
    skips.set(file, next)
    bump()
  }
  const clear = () => {
    if (!file) return
    skips.set(file, new Set())
    bump()
  }
  return { has: (p: number) => set.has(p) && p >= r.start && p <= r.end, list: inRange, toggle, clear }
}
export type Skips = ReturnType<typeof useSkips>

/** Where left-out pages would be saved: a lab marker until the backend takes more than one range. */
export function NeedsBackend({ className }: { className?: string }) {
  return (
    <span title="Lab only: left-out pages aren't saved yet. The book keeps one continuous range (start_page / end_page)." className={cn("inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-amber-400 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/10 dark:text-amber-300", className)}>
      <FlaskConical className="size-3" />
      lab · needs backend
    </span>
  )
}

/** "Pages 2–11 · 1 left out", the choice in large type. */
export function Summary({ r, skips, className }: { r: Range; skips: Skips; className?: string }) {
  const n = r.count - skips.list.length
  return (
    <div className={cn("flex min-w-0 flex-col gap-0.5", className)}>
      <span className="text-[13.5px] text-muted-foreground">This PDF has {r.total} pages.</span>
      <span className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="text-[22px] font-semibold leading-tight tracking-[-0.01em] lg:text-[24px]">{r.split ? "Split into parts" : r.whole ? `All ${r.total} pages` : r.start === r.end ? `Page ${r.start}` : `Pages ${r.start}–${r.end}`}</span>
        {!r.split && (skips.list.length > 0 || !r.whole) && <span className="text-[14px] font-medium tabular-nums text-muted-foreground">{n} to convert</span>}
      </span>
    </div>
  )
}

/** Presets as one segmented control. */
export function Presets({ value, onChange, r, rec, className }: { value: Preset; onChange: (p: Preset) => void; r: Range; rec: SetupRecommendation; className?: string }) {
  const [a, b] = tryRange(rec, r.total)
  const options: { v: Preset; label: string; sub: string }[] = [
    { v: "all", label: "All pages", sub: `${r.total}` },
    { v: "try", label: "A few to try first", sub: a === b ? `p. ${a}` : `pp. ${a}–${b}` },
    { v: "custom", label: "Custom…", sub: "" },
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
            className={cn("inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 text-[13.5px] font-medium transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500", on ? "bg-[var(--lc-bubble)] text-foreground shadow-[0_1px_3px_rgba(15,23,42,0.12)]" : "text-muted-foreground hover:text-foreground")}
          >
            {o.label}
            {o.sub && <span className={cn("text-[12px] tabular-nums", on ? "text-[var(--lc-accent-text)]" : "text-muted-foreground/80")}>{o.sub}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** Picks the preset's range (Custom keeps what's there, or starts a fresh pick). */
export function applyPreset(p: Preset, r: Range, rec: SetupRecommendation) {
  if (p === "all") return r.setScope("whole")
  if (p === "try") {
    const [a, b] = tryRange(rec, r.total)
    return r.set(a, b)
  }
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

/**
 * Click-first-then-last, Shift-click to extend, drag across: the picking every thumbnail view
 * shares. `anchor` is the first page of a pick in progress (null when none).
 */
export function usePick(r: Range) {
  const [anchor, setAnchor] = useState<number | null>(null)
  const drag = useRef<{ from: number; moved: boolean } | null>(null)
  const press = (page: number, shift = false) => {
    if (shift) {
      const fixed = anchor ?? (Math.abs(page - r.start) < Math.abs(page - r.end) ? r.end : r.start)
      r.set(fixed, page)
      setAnchor(null)
      return
    }
    if (anchor === null) {
      setAnchor(page)
      r.set(page, page)
    } else {
      r.set(anchor, page)
      setAnchor(null)
    }
  }
  const down = (page: number, shift: boolean) => {
    if (shift) return press(page, true)
    drag.current = { from: page, moved: false }
    if (anchor === null) {
      setAnchor(page)
      r.set(page, page)
    } else {
      r.set(anchor, page)
      setAnchor(null)
      drag.current = null
    }
  }
  const enter = (page: number) => {
    if (!drag.current) return
    if (page !== drag.current.from) drag.current.moved = true
    r.set(drag.current.from, page)
  }
  const up = () => {
    if (drag.current?.moved) setAnchor(null)
    drag.current = null
  }
  return { anchor, press, down, enter, up, cancel: () => setAnchor(null), dragging: () => !!drag.current }
}

/** One page as a picture, drawn when mounted (lists mount only what's in view). */
export function Thumb({ file, page, width, className }: { file: File | null; page: number; width: number; className?: string }) {
  const src = usePageThumb(file, page, width)
  return src ? <img src={src} alt="" draggable={false} className={cn("max-h-full max-w-full object-contain", className)} /> : <span className="size-full animate-pulse bg-white/60 motion-reduce:animate-none" />
}
