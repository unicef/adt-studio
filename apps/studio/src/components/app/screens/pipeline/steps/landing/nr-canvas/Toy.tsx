import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import type { NrStageModel, NrToyTrack } from "./model"
import { clamp, DOCK_ZONE } from "./geometry"

/** Height of the one-line caption under the toy. */
export const TOY_CAPTION = 44
/** Pointer travel (px) under which a press on the dot is a tap, not a drag. */
const TAP_SLOP = 4
/** How long a finished gesture holds before the page springs back. */
const HOLD_MS = 1600
const SPRING_MS = 300
const KEY_MS = 200

// eslint-disable-next-line lingui/no-unlocalized-strings -- a media query, not text
const REDUCED_QUERY = "(prefers-reduced-motion: reduce)"
function subscribeReduced(onChange: () => void) {
  const query = window.matchMedia(REDUCED_QUERY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}
/** The OS "reduce motion" setting, live. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReduced, () => window.matchMedia(REDUCED_QUERY).matches, () => false)
}

const easeOut = (t: number) => 1 - (1 - t) ** 3

/**
 * The toy's one number: 0 at rest, 1 when the gesture is done. Drags set it directly; taps, keys and the
 * spring back animate it (instantly under reduced motion, where the gesture is a two-state toggle).
 */
export function useToyAmount() {
  const reduced = useReducedMotion()
  const [amount, setAmount] = useState(0)
  const [reached, setReached] = useState(false)
  const amountRef = useRef(0)
  const frame = useRef(0)
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined)
  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current)
    clearTimeout(hold.current)
  }, [])
  const put = useCallback((value: number) => {
    amountRef.current = value
    setAmount(value)
    if (value >= 0.9) setReached(true)
  }, [])
  const animateTo = useCallback(
    (target: number, ms: number) => {
      stop()
      if (reduced || ms <= 0) return put(target)
      const from = amountRef.current
      const start = performance.now()
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / ms)
        put(from + (target - from) * easeOut(t))
        if (t < 1) frame.current = requestAnimationFrame(step)
      }
      frame.current = requestAnimationFrame(step)
    },
    [put, reduced, stop],
  )
  /** A finished gesture holds, then springs back; an unfinished one springs back now. */
  const release = useCallback(() => {
    if (reduced) return put(amountRef.current >= 0.5 ? 1 : 0)
    if (amountRef.current >= 0.9) {
      animateTo(1, 120)
      hold.current = setTimeout(() => animateTo(0, SPRING_MS), HOLD_MS)
    } else animateTo(0, SPRING_MS)
  }, [animateTo, put, reduced])
  const toggle = useCallback(() => animateTo(amountRef.current >= 0.5 ? 0 : 1, KEY_MS), [animateTo])
  useEffect(() => stop, [stop])
  return { amount, amountRef, reached, reduced, put, stop, animateTo, release, toggle }
}

export type ToyAmount = ReturnType<typeof useToyAmount>

/** The one affordance every toy shares: a round dot in the step colour, with its verb beside it. */
export function GrabDot({ verb, showVerb = true, pulse, side = "right", className }: { verb: ReactNode; showVerb?: boolean; pulse?: boolean; side?: "left" | "right"; className?: string }) {
  return (
    <span className={cn("pointer-events-none relative inline-flex items-center", className)}>
      <span
        aria-hidden
        className={cn(
          "block size-[22px] shrink-0 rounded-full bg-[color:var(--nr-hex)] shadow-[0_4px_12px_-4px_rgba(15,23,42,0.45)] ring-[5px] ring-white",
          pulse && "motion-safe:animate-[nr-breathe_1.6s_ease-in-out_2]",
        )}
      />
      {showVerb && (
        <span
          className={cn(
            "absolute top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-zinc-900 px-2.5 py-1 text-[12px] font-medium text-white shadow-sm",
            side === "right" ? "left-[calc(100%+10px)]" : "right-[calc(100%+10px)]",
          )}
        >
          {verb}
        </span>
      )}
    </span>
  )
}

/** The dot as a slider along the toy's track: drag it, press arrow keys, or tap it to play the whole gesture. */
function DragDot({ track, toy, verb, label, valueText, boxWidth }: { track: NrToyTrack; toy: ToyAmount; verb: ReactNode; label: string; valueText: string; boxWidth: number }) {
  const dx = track.x1 - track.x0
  const dy = track.y1 - track.y0
  const length = Math.hypot(dx, dy) || 1
  const drag = useRef<{ id: number; x: number; y: number; from: number; moved: boolean } | null>(null)
  const [dragging, setDragging] = useState(false)
  const x = track.x0 + dx * toy.amount
  const y = track.y0 + dy * toy.amount

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    toy.stop()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, from: toy.amountRef.current, moved: false }
  }
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || d.id !== event.pointerId) return
    const mx = event.clientX - d.x
    const my = event.clientY - d.y
    if (!d.moved && Math.hypot(mx, my) < TAP_SLOP) return
    if (!d.moved) setDragging(true)
    d.moved = true
    toy.put(clamp(0, d.from + (mx * dx + my * dy) / (length * length), 1))
  }
  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || d.id !== event.pointerId) return
    drag.current = null
    setDragging(false)
    if (d.moved) toy.release()
    else toy.toggle()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    // eslint-disable-next-line lingui/no-unlocalized-strings -- key names, not text
    const forward = dx >= Math.abs(dy) ? "ArrowRight" : dx <= -Math.abs(dy) ? "ArrowLeft" : dy < 0 ? "ArrowUp" : "ArrowDown"
    // eslint-disable-next-line lingui/no-unlocalized-strings -- key names, not text
    const back = { ArrowRight: "ArrowLeft", ArrowLeft: "ArrowRight", ArrowUp: "ArrowDown", ArrowDown: "ArrowUp" }[forward]
    const now = toy.amountRef.current
    let to: number | undefined
    if (event.key === forward || event.key === "PageUp") to = Math.min(1, Math.round(now * 4 + 1) / 4)
    else if (event.key === back || event.key === "PageDown") to = Math.max(0, Math.round(now * 4 - 1) / 4)
    else if (event.key === "Home") to = 0
    else if (event.key === "End") to = 1
    if (to === undefined) return
    event.preventDefault()
    toy.animateTo(to, KEY_MS)
  }
  return (
    <button
      type="button"
      role="slider"
      data-nr-toy=""
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(toy.amount * 100)}
      aria-valuetext={valueText}
      aria-orientation={Math.abs(dx) >= Math.abs(dy) ? "horizontal" : "vertical"}
      className="absolute z-20 -ml-[22px] -mt-[22px] grid size-[44px] cursor-grab touch-none place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--nr-hex)] active:cursor-grabbing"
      style={{ left: x, top: y }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
    >
      <GrabDot verb={verb} showVerb={!dragging && toy.amount < 0.05} pulse={!toy.reached} side={track.x0 > boxWidth - 110 ? "left" : "right"} />
    </button>
  )
}

/**
 * Lab `nrart` "hands" (picked 10 Dec): one real page the user can play with before running. Each step has
 * one gesture on the same round grab-dot; let go and the page springs back, so nothing reads as saved.
 * One caption line under the page says what the gesture shows, in words (it is the text equivalent).
 */
export function ToyStage<T extends { key: string }>({ model, width, height, dpr }: { model: NrStageModel<T>; width: number; height: number; dpr: number }) {
  const toyDef = model.toy
  const toy = useToyAmount()
  if (!toyDef) return null
  if (model.status === "empty") {
    return (
      <div className="absolute inset-0 grid place-items-center px-8 pb-[104px]">
        <div className="w-full max-w-sm">{model.empty}</div>
      </div>
    )
  }
  const pad = Math.round(clamp(16, width * 0.025, 40))
  const W = Math.max(0, width - pad * 2)
  const H = Math.max(0, height - pad - DOCK_ZONE - TOY_CAPTION)
  const loading = model.status === "loading" || !toyDef.ready
  const track = !loading && toyDef.track ? toyDef.track(W, H) : undefined
  return (
    <>
      <h2 className="sr-only">
        {model.headline}
        {model.sub && <> {model.sub}</>}
      </h2>
      <div className="absolute" style={{ left: pad, top: pad, width: W, height: H }}>
        {loading ? (
          <ToySkeleton width={W} height={H} ratio={toyDef.pageRatio ?? 0.75} />
        ) : (
          <>
            {toyDef.stage({ width: W, height: H, dpr, toy })}
            {track && <DragDot track={track} toy={toy} verb={toyDef.verb} label={toyDef.label} valueText={toy.amount >= 0.9 ? toyDef.doneText : toyDef.restText} boxWidth={W} />}
          </>
        )}
      </div>
      <p
        aria-live="polite"
        className="absolute flex items-center justify-center gap-2 px-4 text-center text-[15px] leading-snug text-foreground/80"
        style={{ left: pad, width: W, top: pad + H, height: TOY_CAPTION }}
      >
        {loading ? <span aria-hidden className="h-3 w-[min(420px,70%)] rounded-full bg-foreground/[0.07]" /> : toy.reached ? toyDef.result : toyDef.rest}
      </p>
    </>
  )
}

/** The page's place and shape while its data loads; matches the toy's resting page. */
export function ToySkeleton({ width, height, ratio }: { width: number; height: number; ratio: number }) {
  const h = Math.min(height, width / ratio)
  return (
    <div aria-hidden className="absolute inset-0 grid place-items-center motion-safe:animate-pulse">
      <div className="rounded-[10px] bg-foreground/[0.07]" style={{ width: h * ratio, height: h }} />
    </div>
  )
}
