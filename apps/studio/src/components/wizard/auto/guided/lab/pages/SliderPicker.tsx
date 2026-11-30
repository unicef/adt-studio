/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useEffect, useId, useRef, useState } from "react"
import { ChevronDown, Images, X } from "lucide-react"
import { Collapsible } from "@/components/ui/collapsible"
import { RangeSlider } from "@/components/ui/range-slider"
import { cn } from "@/lib/utils"
import type { PagesProps } from "../LabContext"
import { LookHint, lookKeys, Stage, Strip } from "./Looker"
import { applyPreset, rangeWords, Presets, presetOf, reducedMotion, revealAboveBar, SplitRow, Summary, useClearOfBar, useMountedWhile, useRange, type Preset } from "./model"

/**
 * D · Presets + the step-by-step wizard's slider: the choice in words (All pages / A few to try
 * first / Choose pages…); Choose pages opens the slider with a From and a To field under it. "Show the pages" opens a panel under it: the page on view
 * large with Start here / End here, and every page in a strip with the range's two blue ends.
 * Hide the pages (or Esc) folds it away and puts focus back on the button.
 */
export function SliderPicker({ rec, pageCount }: PagesProps) {
  const r = useRange(pageCount)
  useClearOfBar()
  const preset = presetOf(r, rec)
  const [custom, setCustom] = useState(preset === "custom")
  const value: Preset = custom || preset === "custom" ? "custom" : preset
  const [open, setOpen] = useState(false)
  const mounted = useMountedWhile(open)
  const [page, setPage] = useState(r.start)
  const go = (n: number) => setPage(Math.max(1, Math.min(r.total, n)))
  const toggle = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  const close = () => {
    setOpen(false)
    toggle.current?.focus({ preventScroll: true })
  }
  // Opened on purpose, the pages take the window: the button comes to the top of the step and the
  // panel is sized to fill the room down to the bottom bar (the choice stays in the button's row).
  const head = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const t = window.setTimeout(() => revealAboveBar(head.current, true), reducedMotion() ? 0 : 330)
    return () => window.clearTimeout(t)
  }, [open])

  return (
    <div className="lc-surface flex flex-col gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <Summary r={r} />
        {!r.split && (
          <Presets
            value={value}
            r={r}
            rec={rec}
            onChange={(p) => {
              setCustom(p === "custom")
              applyPreset(p, r, rec)
              if (p === "try") go(r.start)
            }}
          />
        )}
      </div>
      <Collapsible shown={!r.split && value === "custom"}>
        {/* As the step-by-step wizard: a slider with the two ends, and a field under each (applied when left). */}
        <div inert={r.split || value !== "custom"} className="px-0.5 pb-1 pt-2">
          <RangeSlider label="Pages to convert" hideLabel min={1} max={r.total} value={[r.start, r.end]} onChange={([a, b]) => r.set(a, b)} startLabel="From page" endLabel="To page" />
        </div>
      </Collapsible>

      {!r.split && (
        <div ref={head} className="flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <button
            ref={toggle}
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => (open ? close() : (go(r.start), setOpen(true)))}
            onKeyDown={(e) => {
              if (e.key === "Escape" && open) {
                e.preventDefault()
                e.stopPropagation()
                close()
              }
            }}
            className={cn(
              "group flex h-11 items-center gap-2.5 self-start rounded-full pl-3 pr-4 text-[13.5px] font-semibold ring-1 transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none",
              open ? "bg-[var(--lc-accent-soft)] text-[var(--lc-accent-text)] ring-brand-300" : "bg-[var(--lc-bubble)] ring-foreground/15 hover:bg-brand-50 hover:text-brand-800 hover:ring-brand-400",
            )}
          >
            <Images aria-hidden className="size-4" />
            {open ? "Hide the pages" : "Show the pages"}
            <ChevronDown aria-hidden className={cn("size-4 transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")} />
          </button>
          {/* Scrolled up to the pages, the choice stays in sight beside the button. */}
          {open && <span className="text-[13.5px] font-semibold tabular-nums text-muted-foreground">Converting: <span className="text-foreground">{rangeWords(r)}</span></span>}
          </div>
          <Collapsible shown={open}>
            <div
              ref={panel}
              id={id}
              role="region"
              aria-label="The pages"
              inert={!open}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault()
                  e.stopPropagation()
                  return close()
                }
                lookKeys(e, r, page, go)
              }}
              className="flex flex-col gap-2.5 pt-3"
            >
              {mounted && (
                <>
                  <div className="relative">
                    <Stage r={r} page={page} go={go} className="h-[clamp(220px,calc(var(--gd-vh,1vh)*100-370px),480px)]" />
                    <button type="button" onClick={close} aria-label="Hide the pages" className="absolute right-3 top-3 z-10 grid size-8 place-items-center rounded-full bg-[var(--lc-bubble)]/90 text-muted-foreground ring-1 ring-border backdrop-blur transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                      <X className="size-4" />
                    </button>
                  </div>
                  <Strip r={r} page={page} go={go} />
                  <LookHint />
                </>
              )}
            </div>
          </Collapsible>
        </div>
      )}
      <SplitRow r={r} />
    </div>
  )
}
