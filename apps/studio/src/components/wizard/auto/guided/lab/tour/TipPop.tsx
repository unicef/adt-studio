/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { ArrowRight, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { Assistant } from "../../shared/Assistant"
import { place, type Box, type Placed } from "./anchor"
import type { Side, Stop } from "./tips"

/** Renders over the page, outside the flow's layout, with the flow's colour tokens. */
export function Layer({ children }: { children: ReactNode }) {
  return createPortal(
    <div className="lc-root" style={{ background: "transparent" }}>
      {children}
    </div>,
    document.body,
  )
}

/**
 * A soft outline around what a tip talks about. No dimming: the page stays as it is, the item
 * just gets a ring (and, with `pulse`, a slow glow that breathes, none with reduced motion).
 */
export function Highlight({ box, pulse = false, round = 20 }: { box: Box | null; pulse?: boolean; round?: number }) {
  if (!box) return null
  const pad = 6
  return (
    <div
      aria-hidden
      data-lab-highlight=""
      className={cn("pointer-events-none fixed z-[44] transition-[left,top,width,height] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none", pulse ? "lab-glow" : "lab-ring")}
      style={{ left: box.left - pad, top: box.top - pad, width: box.width + pad * 2, height: box.height + pad * 2, borderRadius: round }}
    />
  )
}

const ARROW: Record<Side, string> = {
  below: "-top-[7px] -translate-x-1/2",
  above: "-bottom-[7px] -translate-x-1/2",
  right: "-left-[7px] -translate-y-1/2",
  left: "-right-[7px] -translate-y-1/2",
}

/** Lets Escape close a tip, unless something else (a dialog) already took it. */
export function useEscape(on: boolean, close: () => void) {
  const ref = useRef(close)
  ref.current = close
  useEffect(() => {
    if (!on) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return
      if (document.querySelector("[role='dialog'][data-state='open'], [role='alertdialog']")) return
      e.preventDefault()
      ref.current()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [on])
}

/**
 * The tip itself: a small card beside its item, pointing at it, with the assistant's face, the
 * tip in two parts (a bold line, then why) and its buttons. It never covers the bottom bar.
 * `focus`: it takes focus when it opens and gives it back where it was when it closes.
 */
export function TipPop({
  target,
  stop,
  count,
  index,
  primary,
  onPrimary,
  onClose,
  onSkipAll,
  focus = true,
  eyebrow = "First time here",
}: {
  target: Box
  stop: Stop
  count: number
  index: number
  primary: ReactNode
  onPrimary: () => void
  onClose: () => void
  onSkipAll?: () => void
  focus?: boolean
  eyebrow?: string
}) {
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [h, setH] = useState(170)
  const [pos, setPos] = useState<Placed | null>(null)
  useLayoutEffect(() => {
    if (box.current) setH(box.current.offsetHeight)
  }, [stop])
  useLayoutEffect(() => {
    setPos(place(target, { w: 330, h }, stop.side))
  }, [target, h, stop.side])
  // Focus in when it opens (and on each stop), back to where it was when it closes.
  useEffect(() => {
    if (!focus) return
    const before = document.activeElement as HTMLElement | null
    return () => {
      if (before?.isConnected && box.current?.contains(document.activeElement)) before.focus({ preventScroll: true })
      else if (before?.isConnected && (document.activeElement === document.body || !document.activeElement)) before.focus({ preventScroll: true })
    }
  }, [focus])
  useEffect(() => {
    if (focus && pos) button.current?.focus({ preventScroll: true })
  }, [focus, index, !!pos])
  useEscape(true, onClose)
  const side = pos?.side ?? stop.side
  const vertical = side === "below" || side === "above"
  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="false"
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-d`}
      data-lab-tip=""
      className={cn("lab-tip-in fixed z-[46] w-[330px] rounded-[18px] bg-[var(--lc-bubble)] p-4 text-foreground shadow-[0_22px_60px_-18px_rgba(15,23,42,0.45),0_2px_6px_rgba(15,23,42,0.06)] ring-1 ring-black/5 transition-[left,top] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none", !pos && "invisible")}
      data-side={side}
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0 }}
    >
      <span aria-hidden className={cn("absolute size-[14px] rotate-45 rounded-[2px] bg-[var(--lc-bubble)]", ARROW[side])} style={vertical ? { left: pos?.arrow } : { top: pos?.arrow }} />
      <div className="relative flex items-center gap-2.5">
        <Assistant size={28} />
        <span className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--lc-accent-text)]">{eyebrow}</span>
        {count > 1 && <span className="text-[12px] tabular-nums text-muted-foreground">· {index + 1} of {count}</span>}
        <button type="button" onClick={onClose} aria-label="Close tip" className="-mr-1.5 ml-auto grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--lc-stage)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
          <X className="size-4" />
        </button>
      </div>
      <p id={`${id}-t`} className="relative mt-2 text-[15.5px] font-semibold leading-snug">
        {stop.title}
      </p>
      <p id={`${id}-d`} className="relative mt-1 text-[14.5px] leading-[1.5] text-foreground/75">
        {stop.text}
      </p>
      <div className="relative mt-3.5 flex items-center gap-2">
        {onSkipAll && (
          <button type="button" onClick={onSkipAll} className="inline-flex min-h-9 items-center rounded-full px-1.5 text-[13px] text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-500">
            Don&apos;t show tips
          </button>
        )}
        <button
          ref={button}
          type="button"
          onClick={onPrimary}
          className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--lc-accent)] px-4 text-[13.5px] font-semibold text-[var(--lc-accent-ink)] transition-[background-color,transform] duration-150 hover:bg-[var(--lc-accent-hover)] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
        >
          {primary}
          {index < count - 1 && <ArrowRight className="size-3.5" />}
        </button>
      </div>
    </div>
  )
}
