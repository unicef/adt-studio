/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useEffect, useId, useRef, useState } from "react"
import { Check, ChevronLeft, ChevronRight, Eye, X } from "lucide-react"
import { Collapsible } from "@/components/ui/collapsible"
import { StepperField } from "@/components/ui/stepper-input"
import { cn } from "@/lib/utils"
import type { PagesProps } from "../LabContext"
import { Kbd } from "./Looker"
import { applyPreset, presetOf, reducedMotion, revealAboveBar, SplitRow, Summary, Thumb, tryRange, useClearOfBar, useMountedWhile, useRange, type Preset, type Range } from "./model"

type End = 0 | 1

/**
 * C · Two ends, looked at one at a time: the plain choices as a short list (All pages / A few to
 * try first / Choose pages…). Choose pages gives two end cards, Starts at and Ends at, each a typed
 * field with a Look button. Look opens the pages around that end (the one before, the candidate
 * large, the one after); flipping only looks, "Start at page N" sets that end alone. Esc or Close
 * puts focus back on the card's Look button.
 */
export function EndsPicker({ rec, pageCount }: PagesProps) {
  const r = useRange(pageCount)
  useClearOfBar()
  const preset = presetOf(r, rec)
  const [custom, setCustom] = useState(preset === "custom")
  const value: Preset = custom || preset === "custom" ? "custom" : preset
  const [a, b] = tryRange(rec, r.total)
  const [peek, setPeek] = useState<{ end: End; at: number } | null>(null)
  const looks = [useRef<HTMLButtonElement>(null), useRef<HTMLButtonElement>(null)] as const
  const close = (end: End) => {
    setPeek(null)
    looks[end].current?.focus({ preventScroll: true })
  }
  const choices: { v: Preset; title: string; sub: string }[] = [
    { v: "all", title: `All ${r.total} pages`, sub: "The whole book." },
    { v: "try", title: "A few to try first", sub: `${a === b ? `Page ${a}` : `Pages ${a}–${b}`}: a quick, cheap first look.` },
    { v: "custom", title: "Choose pages…", sub: "Where to start and where to end." },
  ]
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const cards = useRef<HTMLDivElement>(null)
  const choose = (p: Preset) => {
    setCustom(p === "custom")
    if (p !== "custom") setPeek(null)
    applyPreset(p, r, rec)
  }
  return (
    <div className="lc-surface flex flex-col gap-3 p-4 sm:p-5">
      <Summary r={r} />
      {!r.split && (
        <div role="radiogroup" aria-label="Which pages" className="grid grid-cols-3 gap-2">
          {choices.map((c, i) => {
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
                onKeyDown={(e) => {
                  const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0
                  if (!d) return
                  e.preventDefault()
                  const j = (i + d + choices.length) % choices.length
                  choose(choices[j]!.v)
                  refs.current[j]?.focus()
                }}
                className={cn(
                  "flex items-start gap-2.5 rounded-[14px] p-3 text-left ring-1 transition-[background-color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none",
                  on ? "bg-[var(--lc-accent-soft)] ring-2 ring-brand-500" : "bg-[var(--lc-bubble)] ring-border hover:ring-brand-300",
                )}
              >
                <span className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ring-[1.5px] transition-colors", on ? "bg-[var(--lc-accent)] text-white ring-[var(--lc-accent)]" : "ring-border")}>{on && <Check className="size-3 stroke-[3]" />}</span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-[14.5px] font-semibold leading-tight">{c.title}</span>
                  <span className="text-[12.5px] leading-snug text-muted-foreground">{c.sub}</span>
                </span>
              </button>
            )
          })}
        </div>
      )}
      <Collapsible shown={!r.split && value === "custom"}>
        <div inert={r.split || value !== "custom"} className="flex flex-col gap-3 pt-1">
          <div ref={cards} className="grid grid-cols-2 gap-3">
            {([0, 1] as const).map((end) => (
              <EndCard key={end} r={r} end={end} lookRef={looks[end]} looking={peek?.end === end} onLook={() => (peek?.end === end ? close(end) : setPeek({ end, at: end === 0 ? r.start : r.end }))} />
            ))}
          </div>
          <Peek r={r} anchor={cards} peek={peek} setAt={(at) => peek && setPeek({ ...peek, at: Math.max(1, Math.min(r.total, at)) })} onClose={() => peek && close(peek.end)} />
        </div>
      </Collapsible>
      <SplitRow r={r} />
    </div>
  )
}

/** One end of the range: its typed field (that end only) and Look. */
function EndCard({ r, end, lookRef, looking, onLook }: { r: Range; end: End; lookRef: React.RefObject<HTMLButtonElement | null>; looking: boolean; onLook: () => void }) {
  const n = end === 0 ? r.start : r.end
  return (
    <div className={cn("flex items-end gap-3 rounded-2xl p-3 ring-1 transition-[box-shadow,background-color] duration-150 motion-reduce:transition-none", looking ? "bg-[var(--lc-accent-soft)] ring-brand-300" : "bg-muted/40 ring-transparent")}>
      <div className="w-[150px]">
        <StepperField label={end === 0 ? "Starts at page" : "Ends at page"} value={n} min={1} max={r.total} widthClass="w-full" onValueChange={(v) => v != null && r.setEnd(end === 0 ? "startPage" : "endPage", v)} />
      </div>
      <button
        ref={lookRef}
        type="button"
        aria-expanded={looking}
        onClick={onLook}
        className={cn(
          "mb-0.5 inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold ring-1 transition-[background-color,color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none",
          looking ? "bg-[var(--lc-bubble)] text-[var(--lc-accent-text)] ring-brand-300" : "bg-[var(--lc-bubble)] ring-foreground/15 hover:bg-brand-50 hover:ring-brand-400",
        )}
      >
        <Eye aria-hidden className="size-4" />
        {looking ? "Looking" : `Look at page ${n}`}
      </button>
    </div>
  )
}

const SIDE = "grid h-full place-items-center overflow-hidden rounded-[3px] bg-white ring-1 ring-black/10"

/** The pages around the end being chosen: before, the candidate (large), after. */
function Peek({ r, anchor, peek, setAt, onClose }: { r: Range; anchor: React.RefObject<HTMLDivElement | null>; peek: { end: End; at: number } | null; setAt: (n: number) => void; onClose: () => void }) {
  const open = !!peek
  const mounted = useMountedWhile(open)
  const box = useRef<HTMLDivElement>(null)
  const id = useId()
  // The last peek stays drawn while it folds away.
  const last = useRef(peek)
  if (peek) last.current = peek
  const p = peek ?? last.current
  useEffect(() => {
    if (!open) return
    // Focus moves in, so the arrows flip at once. Opened on purpose, the pages take the window: the
    // two end cards come to the top of the step and the peek fills the room down to the bottom bar.
    box.current?.focus({ preventScroll: true })
    const t = window.setTimeout(() => revealAboveBar(anchor.current, true), reducedMotion() ? 0 : 330)
    return () => window.clearTimeout(t)
  }, [open, anchor])
  if (!p) return <Collapsible shown={false}>{null}</Collapsible>
  const { end, at } = p
  const now = end === 0 ? r.start : r.end
  const label = end === 0 ? `Start at page ${at}` : `End at page ${at}`
  const side = (n: number) =>
    n >= 1 && n <= r.total ? (
      <button type="button" tabIndex={-1} aria-hidden onClick={() => setAt(n)} className="group flex h-[55%] min-w-0 flex-col items-center gap-1 opacity-70 transition-opacity hover:opacity-100">
        <span className={cn(SIDE, "aspect-[3/4] group-hover:ring-brand-300")}>
          <Thumb file={r.file} page={n} width={160} />
        </span>
        <span className="text-[11.5px] font-semibold tabular-nums text-muted-foreground">p. {n}</span>
      </button>
    ) : (
      <span className="h-[55%] aspect-[3/4]" />
    )
  return (
    <Collapsible shown={open}>
      <div
        ref={box}
        id={id}
        role="region"
        aria-label={end === 0 ? "Where to start" : "Where to end"}
        inert={!open}
        tabIndex={-1}
        onKeyDown={(e) => {
          if ((e.target as HTMLElement).closest("input")) return
          if (e.key === "Escape") {
            e.preventDefault()
            e.stopPropagation()
            return onClose()
          }
          const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "PageDown" ? 10 : e.key === "PageUp" ? -10 : 0
          if (d) {
            e.preventDefault()
            setAt(at + d)
          }
        }}
        className="flex flex-col gap-2 rounded-2xl bg-[var(--lc-stage)] p-3 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
      >
        {mounted && (
          <>
            <div className="flex items-center justify-between gap-3">
              <p className="text-[13px] font-semibold">
                {end === 0 ? "Where should it start?" : "Where should it end?"} <span className="font-normal text-muted-foreground">Now {end === 0 ? "starts" : "ends"} at page {now}.</span>
              </p>
              <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-full bg-[var(--lc-bubble)] text-muted-foreground ring-1 ring-border transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                <X className="size-4" />
              </button>
            </div>
            <div className="relative flex h-[clamp(200px,calc(var(--gd-vh,1vh)*100-390px),420px)] items-center justify-center gap-5">
              <button type="button" onClick={() => setAt(at - 1)} aria-disabled={at <= 1} aria-label="Previous page" className={ARROW}>
                <ChevronLeft className="size-5" />
              </button>
              {side(at - 1)}
              <span className="flex h-full flex-col items-center gap-1">
                <span className={cn(SIDE, "aspect-[3/4] h-[calc(100%-24px)] shadow-[0_18px_40px_-20px_rgba(15,23,42,0.55)]", at === now ? "ring-[2.5px] ring-brand-500" : "")}>
                  <Thumb key={at} file={r.file} page={at} width={420} className="animate-in fade-in duration-150 motion-reduce:animate-none" />
                </span>
                <span aria-live="polite" className="text-[12.5px] font-semibold tabular-nums">
                  Page {at} of {r.total}
                </span>
              </span>
              {side(at + 1)}
              <button type="button" onClick={() => setAt(at + 1)} aria-disabled={at >= r.total} aria-label="Next page" className={ARROW}>
                <ChevronRight className="size-5" />
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12.5px] text-muted-foreground">
                Flipping only looks. <Kbd>←</Kbd> <Kbd>→</Kbd> to flip, <Kbd>Esc</Kbd> to close.
              </p>
              <button
                type="button"
                aria-disabled={at === now}
                onClick={() => {
                  if (at === now) return
                  if (end === 0) r.startAt(at)
                  else r.endAt(at)
                  onClose()
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-brand-600 px-4 text-[13.5px] font-semibold text-white transition-[background-color,transform] hover:bg-brand-700 active:scale-[0.97] aria-disabled:cursor-default aria-disabled:bg-brand-600/45 aria-disabled:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none"
              >
                {at === now ? (end === 0 ? `Starts at page ${at}` : `Ends at page ${at}`) : label}
              </button>
            </div>
          </>
        )}
      </div>
    </Collapsible>
  )
}

const ARROW =
  "grid size-10 shrink-0 place-items-center rounded-full bg-[var(--lc-bubble)] text-foreground shadow-[0_6px_18px_-8px_rgba(15,23,42,0.5)] ring-1 ring-border transition-[background-color,transform,opacity] hover:bg-brand-50 active:scale-[0.95] aria-disabled:cursor-default aria-disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none"
