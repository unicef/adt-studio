/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useEffect, useRef, useState } from "react"
import { HelpCircle, Lightbulb } from "lucide-react"
import { useLab, type TipsProps } from "../LabContext"
import { Checklist } from "./Checklist"
import { useRect } from "./anchor"
import { Highlight, Layer, TipPop } from "./TipPop"
import { claimSlot, forget, markSeen, setActive, setCurrentStep, STEP_TIPS, TIP_KEYS, TIPS, useActive, useSeen, useSlotOwner, type TipKey } from "./tips"

export const TOUR_VARIANTS = [
  { value: "now", label: "Now" },
  { value: "coach", label: "A · Coach" },
  { value: "reply", label: "B · In reply" },
  { value: "hotspots", label: "C · Hotspots" },
  { value: "checklist", label: "D · Checklist" },
] as const

/** How long a step settles (its morph, the first screen sliding in) before its tip shows. */
const SETTLE_MS = 750

/** The tips that could show where the flow is now, in order. */
function candidates({ step, hasFile, checkAt, run }: TipsProps): TipKey[] {
  if (step === "upload" && !hasFile) return ["upload"]
  if (step === "check" && checkAt) return ["check", "other"]
  if (step === "create" && run?.status === "done") return ["setup"]
  return []
}

/** The first tip not seen yet whose item is on the page, once the step has settled. */
function useStepTip(props: TipsProps): TipKey | null {
  const seen = useSeen()
  const other = useRect("[data-tour='other-options']", props.step === "check")
  const key = candidates(props).find((k) => !seen.has(k) && (k !== "other" || !!other)) ?? null
  const [settled, setSettled] = useState<TipKey | null>(null)
  useEffect(() => {
    setSettled(null)
    if (!key) return
    const t = window.setTimeout(() => setSettled(key), SETTLE_MS)
    return () => window.clearTimeout(t)
  }, [key, props.step, props.checkAt])
  return settled
}

/** A · Coach: a small card beside the item, 1–2 stops per step, the item ringed; nothing dims. */
function Coach({ tip }: { tip: TipKey }) {
  const stops = TIPS[tip]
  const [i, setI] = useState(0)
  useEffect(() => setI(0), [tip])
  const stop = stops[Math.min(i, stops.length - 1)]!
  const box = useRect(stop.target)
  const near = useRect(stop.anchor ?? stop.target)
  useEffect(() => {
    setActive({ key: tip, stop: i })
    return () => setActive(null)
  }, [tip, i])
  const last = i >= stops.length - 1
  if (!box || !near) return null
  return (
    <Layer>
      <Highlight box={box} />
      <TipPop target={near} stop={stop} count={stops.length} index={i} primary={last ? "Got it" : "Next"} onPrimary={() => (last ? markSeen(tip) : setI(i + 1))} onClose={() => markSeen(tip)} onSkipAll={() => markSeen(...TIP_KEYS)} />
    </Layer>
  )
}

/**
 * B · In the reply: the layer only rings the item (a slow glow); the words are a "first time"
 * line inside the assistant's own bubble (ReplyTip, through the bubble's lab slot). Where no
 * bubble is on the page (an ending without one) it falls back to the coach card.
 */
function ReplyLayer({ tip }: { tip: TipKey }) {
  const stops = TIPS[tip]
  const active = useActive()
  const owner = useSlotOwner()
  useEffect(() => {
    setActive({ key: tip, stop: 0 })
    return () => setActive(null)
  }, [tip])
  const stop = stops[active?.key === tip ? Math.min(active.stop, stops.length - 1) : 0]!
  const box = useRect(stop.target)
  const [lonely, setLonely] = useState(false)
  useEffect(() => {
    if (owner !== null) return setLonely(false)
    const t = window.setTimeout(() => setLonely(true), 400)
    return () => window.clearTimeout(t)
  }, [owner])
  if (lonely) return <Coach tip={tip} />
  return (
    <Layer>
      <Highlight box={box} pulse />
    </Layer>
  )
}

/** The tip line in the bubble (variant B): eyebrow, the tip, Next / Got it. Only the first bubble on the page speaks. */
export function ReplyTip() {
  const [me, setMe] = useState<number | null>(null)
  useEffect(() => {
    const slot = claimSlot()
    setMe(slot.id)
    return slot.release
  }, [])
  const owner = useSlotOwner()
  const active = useActive()
  const lab = useLab()
  const line = useRef<HTMLDivElement>(null)
  const on = lab?.values.tour === "reply" && !!active && owner === me
  const stops = active ? TIPS[active.key] : []
  const i = active?.stop ?? 0
  const last = i >= stops.length - 1
  const close = () => {
    if (!active) return
    // Back to what the tip was about, so focus isn't dropped on the page.
    const into = line.current?.contains(document.activeElement)
    markSeen(active.key)
    if (into) document.querySelector<HTMLElement>(`${stops[i]?.target} button, ${stops[i]?.target} input, ${stops[i]?.target}`)?.focus({ preventScroll: true })
  }
  if (!on || !active) return null
  const stop = stops[i]!
  return (
    <div ref={line} data-lab-reply-tip="" className="lab-line-in relative mt-3 flex gap-3 rounded-[14px] bg-[var(--lc-accent-soft)] px-3.5 py-3 text-[14.5px] leading-[1.5] ring-1 ring-brand-200/70" onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), close())}>
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-[var(--lc-bubble)] text-[var(--lc-accent-text)] shadow-sm">
        <Lightbulb className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p>
          <span className="mr-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--lc-accent-text)]">First time{stops.length > 1 ? ` · ${i + 1}/${stops.length}` : ""}</span>
          <strong className="font-semibold">{stop.title}</strong> <span className="text-foreground/75">{stop.text}</span>
        </p>
        <div className="mt-2 flex items-center gap-3">
          <button
            type="button"
            onClick={() => (last ? close() : setActive({ key: active.key, stop: i + 1 }))}
            className="inline-flex h-8 items-center rounded-full bg-[var(--lc-accent)] px-3.5 text-[13px] font-semibold text-[var(--lc-accent-ink)] transition-colors hover:bg-[var(--lc-accent-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
          >
            {last ? "Got it" : "Next tip"}
          </button>
          <button type="button" onClick={() => markSeen(...TIP_KEYS)} className="text-[13px] text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-500">
            Don&apos;t show tips
          </button>
        </div>
      </div>
    </div>
  )
}

/** One pulsing dot on an item; opens its tip. */
function Hotspot({ tip, index, open, onOpen, onClose }: { tip: TipKey; index: number; open: boolean; onOpen: () => void; onClose: (read: boolean) => void }) {
  const stop = TIPS[tip][index]!
  const box = useRect(stop.target)
  const near = useRect(stop.anchor ?? stop.target)
  const dot = useRef<HTMLButtonElement>(null)
  if (!box) return null
  const left = Math.min(window.innerWidth - 30, box.left + box.width - 14)
  const top = Math.max(8, box.top - 12)
  const close = (read: boolean) => {
    onClose(read)
    if (!read) requestAnimationFrame(() => dot.current?.focus({ preventScroll: true }))
  }
  return (
    <>
      <button
        ref={dot}
        type="button"
        onClick={() => (open ? close(false) : onOpen())}
        aria-expanded={open}
        aria-label={`Tip: ${stop.title}`}
        className="lab-hotspot fixed z-[45] grid size-7 place-items-center rounded-full bg-[var(--lc-accent)] text-[13px] font-bold text-white shadow-[0_6px_16px_-4px_rgba(43,127,255,0.6)] ring-[3px] ring-white transition-transform duration-150 hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
        style={{ left, top }}
      >
        <span aria-hidden>?</span>
      </button>
      {open && (
        <>
          <Highlight box={box} />
          <TipPop target={near ?? box} stop={stop} count={1} index={0} eyebrow="Tip" primary="Got it" onPrimary={() => close(true)} onClose={() => close(false)} />
        </>
      )}
    </>
  )
}

/** C · Hotspots: a pulsing dot on each item; nothing opens by itself, the user opens what they want. */
function Hotspots({ tip }: { tip: TipKey }) {
  const stops = TIPS[tip]
  const [read, setRead] = useState<number[]>([])
  const [open, setOpen] = useState<number | null>(null)
  useEffect(() => {
    setRead([])
    setOpen(null)
  }, [tip])
  useEffect(() => {
    setActive({ key: tip, stop: open ?? 0 })
    return () => setActive(null)
  }, [tip, open])
  return (
    <Layer>
      {stops.map((_, i) =>
        read.includes(i) ? null : (
          <Hotspot
            key={`${tip}-${i}`}
            tip={tip}
            index={i}
            open={open === i}
            onOpen={() => setOpen(i)}
            onClose={(done) => {
              setOpen(null)
              if (!done) return
              const next = [...read, i]
              setRead(next)
              if (next.length >= stops.length) markSeen(tip)
            }}
          />
        ),
      )}
    </Layer>
  )
}

/** Brings the tips of this step back (A–C); bottom left, clear of the bar's buttons. */
function Replay({ step }: { step: TipsProps["step"] }) {
  const keys = STEP_TIPS[step]
  if (!keys.length) return null
  return (
    <Layer>
      <button
        type="button"
        onClick={() => forget(...keys)}
        aria-label="Show the tips for this step again"
        className="fixed bottom-5 left-5 z-[30] inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--lc-bubble)] px-3 text-[13px] font-medium text-foreground/80 shadow-[0_6px_18px_-8px_rgba(15,23,42,0.4)] ring-1 ring-border transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      >
        <HelpCircle className="size-4 text-[var(--lc-accent-text)]" />
        Tips
      </button>
    </Layer>
  )
}

/**
 * The per-step tips (lab): which tip applies where the flow is, drawn the way the `tour` control
 * says. Mounted once by Guided through the lab seam; production keeps its first-run Upload tour.
 */
export function TipsLayer(props: TipsProps) {
  const variant = useLab()?.values.tour ?? "now"
  const tip = useStepTip(props)
  useEffect(() => setCurrentStep(props.step), [props.step])
  if (variant === "checklist") return <Checklist {...props} />
  return (
    <>
      {tip && variant === "coach" && <Coach key={tip} tip={tip} />}
      {tip && variant === "reply" && <ReplyLayer key={tip} tip={tip} />}
      {tip && variant === "hotspots" && <Hotspots key={tip} tip={tip} />}
      {!tip && <Replay step={props.step} />}
    </>
  )
}
