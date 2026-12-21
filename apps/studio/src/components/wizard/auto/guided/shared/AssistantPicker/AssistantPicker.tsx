import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Dices, Pause, Play } from "lucide-react"
import { cn, prefersReducedMotion } from "@/lib/utils"
import { ASSISTANT_IDS, useAssistantPrefs, type AssistantId } from "@/hooks/use-assistant-prefs"
import { CHARACTERS } from "../assistants"
import { IDLE_MOTION_MS } from "../live/loop"
import { StillBuddy } from "../live/StillBuddy"
import { LiveBuddy, useGreeting } from "../live/LiveBuddy"
import { SpotBubble } from "./SpotBubble"
import { useJustPicked } from "./useJustPicked"
import { usePreloadPoses } from "./usePreloadPoses"
import "./picker.css"

/** How long after the last pick the live region speaks. */
const ANNOUNCE_MS = 600
/** "Surprise me": tiles visited, first step (ms), and how much each step slows. */
const ROLL_STEPS = 10
const ROLL_FIRST_MS = 40
const ROLL_SLOW = 1.2
/** How long the picked-before character stays while it poofs away. */
const POOF_MS = 280
/** How long a pick's one-off effects (wipe, poof, sparkles) play. */
const FX_MS = 1000
/** Selection cursor geometry (px): outset from the tile, stroke, corner radius, clipped corner. */
const PAD = 4
const STROKE = 3
const RADIUS = 13
const CUT = 18

type Box = { x: number; y: number; w: number; h: number }

/** A rounded rectangle with its top-right corner cut off, inset by half the stroke. */
function cursorPath(w: number, h: number) {
  const s = STROKE / 2
  const r = RADIUS
  const c = CUT
  // eslint-disable-next-line lingui/no-unlocalized-strings -- SVG path data
  return `M${s},${s + r} A${r},${r} 0 0 1 ${s + r},${s} L${w - s - c},${s} L${w - s},${s + c} L${w - s},${h - s - r} A${r},${r} 0 0 1 ${w - s - r},${h - s} L${s + r},${h - s} A${r},${r} 0 0 1 ${s},${h - s - r} Z`
}

/**
 * Pick ADT's personality: a live card for the current pick and a 3×3 roster of native radios (arrow
 * keys move and pick). Used by the onboarding's "Meet ADT" step and Settings → Appearance.
 *
 * The polite live region speaks only for Surprise me's pick (a radio picked by hand already reads out
 * as checked), ANNOUNCE_MS after it lands. Looping motion stops after IDLE_MOTION_MS; Pause stops it at once.
 */
export function AssistantPicker({
  heading,
  labelId,
  footer,
  className,
}: {
  /** Replaces the roster's heading ("Pick ADT's personality"). */ heading?: ReactNode
  /** The id of a title outside the picker that names the roster; the heading then describes it. Else the heading names it. */ labelId?: string
  /** Under the roster. */ footer?: ReactNode
  className?: string
}) {
  const { t, i18n } = useLingui()
  const group = useId()
  const [prefs] = useAssistantPrefs()
  const { pick, made, choose } = useJustPicked()
  usePreloadPoses()
  const current = prefs.assistant
  const [paused, setPaused] = useState(false)
  // Keyed on the picks made here alone: a change made elsewhere (another window) swaps the character quietly.
  const greet = useGreeting(current, made, paused)
  const name = (id: AssistantId) => i18n._(CHARACTERS[id].label)
  const accent = CHARACTERS[current].accent

  // The pick Surprise me made, so only it is announced.
  const [surprised, setSurprised] = useState(0)
  const picked = pick && pick.n === surprised ? name(pick.id) : null
  const [said, setSaid] = useState("")
  useEffect(() => {
    // Emptied first, so the same name landing twice in a row is still read out, and a hand pick drops the old line.
    setSaid("")
    if (!picked) return
    const timer = setTimeout(() => setSaid(t`ADT's personality is now ${picked}.`), ANNOUNCE_MS)
    return () => clearTimeout(timer)
  }, [picked, surprised, t])

  const [motionUntil, setMotionUntil] = useState(0)
  useLayoutEffect(() => {
    setMotionUntil(performance.now() + IDLE_MOTION_MS)
    const timer = setTimeout(() => setMotionUntil(0), IDLE_MOTION_MS)
    return () => clearTimeout(timer)
  }, [current, pick?.n, greet.n])

  // The previous colour stays under the new one while it wipes in.
  const [tint, setTint] = useState({ now: accent, under: accent })
  if (tint.now !== accent) setTint({ now: accent, under: tint.now })

  // Surprise me: a slowing roulette over the tiles. Straight to the pick with reduced motion or when paused.
  const [rolling, setRolling] = useState<AssistantId | null>(null)
  const [burst, setBurst] = useState(0)
  const rollTimers = useRef<ReturnType<typeof setTimeout>[]>([])
  // Its own timer: a roll's last step empties rollTimers, and a new roll must not have its sparkles cut by the last one's.
  const burstTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(
    () => () => {
      rollTimers.current.forEach(clearTimeout)
      clearTimeout(burstTimer.current)
    },
    [],
  )
  const surprise = () => {
    if (rollTimers.current.length) return
    clearTimeout(burstTimer.current)
    setBurst(0)
    const others = ASSISTANT_IDS.filter((id) => id !== current)
    const target = others[Math.floor(Math.random() * others.length)]
    if (prefersReducedMotion() || paused) {
      setSurprised(choose(target))
      return
    }
    // Walk back from the target, so the last tile visited is the one picked. Never a full lap, so
    // the target is not lit on the way and doesn't give the pick away.
    const count = ASSISTANT_IDS.length
    const end = ASSISTANT_IDS.indexOf(target)
    const steps = Math.min(ROLL_STEPS, count - 1)
    let at = 0
    let step = ROLL_FIRST_MS
    for (let k = 0; k < steps; k++) {
      const id = ASSISTANT_IDS[(((end - (steps - 1 - k)) % count) + count) % count]
      rollTimers.current.push(setTimeout(() => setRolling(id), at))
      at += step
      step *= ROLL_SLOW
    }
    rollTimers.current.push(
      setTimeout(() => {
        rollTimers.current = []
        setRolling(null)
        setBurst((b) => b + 1)
        setSurprised(choose(target))
        // Clear the sparkles once played, so Pause → Play never replays them.
        burstTimer.current = setTimeout(() => setBurst(0), FX_MS)
      }, at),
    )
  }
  const cancelRoll = () => {
    rollTimers.current.forEach(clearTimeout)
    rollTimers.current = []
    setRolling(null)
  }

  // A tile picked by hand mid-spin wins over the spin.
  const pickTile = (id: AssistantId) => {
    if (rollTimers.current.length) cancelRoll()
    if (id !== current) choose(id)
  }

  // Measured from the tile (not computed from the grid), and re-measured on resize.
  const cursorOn = rolling ?? current
  const gridRef = useRef<HTMLDivElement>(null)
  const tiles = useRef(new Map<AssistantId, HTMLLabelElement>())
  const [box, setBox] = useState<Box | null>(null)
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const measure = () => {
      const el = tiles.current.get(cursorOn)
      if (!el) return
      const next = { x: el.offsetLeft - PAD, y: el.offsetTop - PAD, w: el.offsetWidth + PAD * 2, h: el.offsetHeight + PAD * 2 }
      setBox((b) => (b && b.x === next.x && b.y === next.y && b.w === next.w && b.h === next.h ? b : next))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(grid)
    return () => ro.disconnect()
  }, [cursorOn])

  // A pick's one-off effects run for FX_MS, then settle, so Pause → Play never replays them.
  const [settled, setSettled] = useState(0)
  const pickN = pick?.n ?? 0
  useEffect(() => {
    if (!pickN || pickN === settled || paused) return
    const timer = setTimeout(() => setSettled(pickN), FX_MS)
    return () => clearTimeout(timer)
  }, [paused, pickN, settled])
  const fx = pickN && pickN !== settled && !paused ? pickN : 0
  // The previous character poofs away while the new one comes in. Set during render (like the tint),
  // so no frame shows the stage empty.
  const [shownId, setShownId] = useState(current)
  const [leaving, setLeaving] = useState<{ id: AssistantId; n: number } | null>(null)
  if (shownId !== current) {
    setShownId(current)
    if (fx && !prefersReducedMotion()) setLeaving({ id: shownId, n: fx })
  }
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setLeaving(null), POOF_MS + 40)
    return () => clearTimeout(timer)
  }, [leaving])

  const togglePause = () => {
    // Settle the current pick on either transition, including picks made while paused.
    setSettled(pickN)
    if (!paused) {
      cancelRoll()
      clearTimeout(burstTimer.current)
      setBurst(0)
      setLeaving(null)
    }
    setPaused((p) => !p)
  }
  return (
    <div
      data-paused={paused || undefined}
      data-still={!motionUntil || undefined}
      data-rolling={rolling ? true : undefined}
      style={{ "--ap-accent": accent, "--ap-under": fx > 0 ? tint.under : accent } as CSSProperties}
      className={cn("ap-root flex items-stretch gap-6", className)}
    >
      {/* The picked one */}
      <section aria-label={t`ADT's personality`} className="ap-card relative flex w-[45%] min-w-0 flex-col items-center overflow-hidden rounded-2xl px-5 pb-4 pt-4">
        {fx > 0 && <span key={`wipe-${fx}`} aria-hidden className="ap-wipe" />}
        <div className="relative flex min-h-0 w-full flex-1 flex-col items-center justify-center">
          <SpotBubble key={greet.n} words={greet.words} shown={greet.shown} className={cn("mb-2 max-w-[290px]", greet.phase !== "idle" && "sb-enter")} />
          <div className="ap-stage relative">
            {burst > 0 && !paused && (
              <span key={`burst-${burst}`} aria-hidden className="ap-burst">
                {Array.from({ length: 10 }, (_, i) => (
                  <i key={i} style={{ "--a": `${i * 36 + 8}deg`, "--r": `${i % 2 ? 78 : 104}px` } as CSSProperties} />
                ))}
              </span>
            )}
            {leaving && (
              <div key={`out-${leaving.n}`} aria-hidden className="ap-poof-out absolute inset-0 grid place-items-center">
                <StillBuddy id={leaving.id} blink={false} className="size-[170px]" />
              </div>
            )}
            <button
              type="button"
              aria-label={t`Make ADT giggle`}
              onClick={greet.poke}
              className="relative z-[1] block cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ap-focus)]"
            >
              <span key={`in-${made}`} className={cn("block size-[170px]", fx > 0 && "ap-poof-in")}>
                {paused ? (
                  <StillBuddy id={current} blink={false} className="size-full" />
                ) : (
                  <LiveBuddy id={current} size={170} phase={greet.phase} beat={greet.shown} motionUntil={motionUntil} />
                )}
              </span>
            </button>
          </div>
        </div>
        <div className="relative mt-2 flex flex-col items-center text-center">
          <div aria-hidden className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--ap-card-muted)]">
            <Trans comment="Above the personality's name plate: this is your ADT, in the picked personality">Your ADT</Trans>
          </div>
          <div key={`plate-${fx}`} className={cn("ap-plate mt-1", fx > 0 && "ap-stamp")}>
            {name(current)}
          </div>
          <div className="mt-2 text-[13px] text-[var(--ap-card-muted)]">{i18n._(CHARACTERS[current].vibe)}</div>
        </div>
        <button
          type="button"
          aria-pressed={paused}
          onClick={togglePause}
          className="ap-btn relative mt-2 inline-flex items-center gap-1.5 self-end rounded-lg px-2.5 py-1 text-[12px] font-medium"
        >
          {paused ? <Play className="h-3.5 w-3.5" strokeWidth={2.4} /> : <Pause className="h-3.5 w-3.5" strokeWidth={2.4} />}
          <Trans>Pause</Trans>
        </button>
      </section>

      {/* The roster */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mb-3.5 flex items-center justify-between gap-3">
          <div id={`${group}-label`} className="min-w-0">
            {heading ?? (
              <h2 className="text-[20px] font-semibold tracking-[-0.01em]">
                <Trans>Pick ADT's personality</Trans>
              </h2>
            )}
          </div>
          <button
            type="button"
            onClick={surprise}
            // Not `disabled`: that would drop keyboard focus to the page mid-roll. `surprise` ignores clicks while rolling.
            aria-disabled={rolling !== null || undefined}
            className="ap-btn inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium aria-disabled:opacity-70"
          >
            <Dices className="ap-dice h-4 w-4" strokeWidth={2.2} />
            <Trans>Surprise me</Trans>
          </button>
        </div>
        <div ref={gridRef} role="radiogroup" aria-labelledby={labelId ?? `${group}-label`} aria-describedby={labelId ? `${group}-label` : undefined} className="relative grid min-h-0 flex-1 grid-cols-3 grid-rows-3 gap-3">
          {ASSISTANT_IDS.map((id) => {
            const on = current === id
            return (
              <label
                key={id}
                ref={(el) => {
                  if (el) tiles.current.set(id, el)
                  else tiles.current.delete(id)
                }}
                data-checked={on || undefined}
                data-lit={rolling === id || undefined}
                style={{ "--tile-accent": CHARACTERS[id].accent } as CSSProperties}
                className="ap-tile relative flex min-h-0 cursor-pointer flex-col items-center justify-end px-1.5 pb-1.5 pt-2"
              >
                <input
                  type="radio"
                  name={group}
                  value={id}
                  checked={on}
                  onClick={() => {
                    // Activating a checked radio does not fire onChange.
                    if (on) pickTile(id)
                  }}
                  onChange={() => pickTile(id)}
                  aria-label={name(id)}
                  aria-describedby={`${group}-${id}-look`}
                  className="sr-only"
                />
                <span id={`${group}-${id}-look`} className="sr-only">
                  {i18n._(CHARACTERS[id].look)}
                </span>
                <span aria-hidden className="ap-tile-edge" />
                <span aria-hidden className="ap-tile-fill" />
                <span aria-hidden className="relative grid min-h-0 w-full flex-1 place-items-center">
                  <StillBuddy id={id} blink={false} className="pointer-events-none aspect-square h-full max-h-[78px] self-end" />
                </span>
                <span aria-hidden className="ap-tile-name relative mt-1 line-clamp-2 w-full text-center text-[12px] leading-tight text-[var(--ap-fg)] [overflow-wrap:anywhere]">
                  {name(id)}
                </span>
              </label>
            )
          })}
          {box && (
            <div
              aria-hidden
              className="ap-cursor"
              style={
                {
                  "--ap-accent": CHARACTERS[cursorOn].accent,
                  width: box.w,
                  height: box.h,
                  transform: `translate(${box.x}px, ${box.y}px)`,
                } as CSSProperties
              }
            >
              <svg width={box.w} height={box.h} className="absolute inset-0 overflow-visible">
                <path d={cursorPath(box.w, box.h)} fill="none" strokeWidth={STROKE} className="ap-cursor-line" />
              </svg>
            </div>
          )}
        </div>
        {footer}
      </div>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
      <p role="status" aria-live="polite" className="sr-only">
        {greet.reaction}
      </p>
    </div>
  )
}
