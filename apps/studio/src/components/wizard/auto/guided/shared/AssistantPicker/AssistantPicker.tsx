import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Dices, Pause, Play } from "lucide-react"
import { cn } from "@/lib/utils"
import { ASSISTANT_IDS, useAssistantPrefs, type AssistantId } from "@/hooks/use-assistant-prefs"
import { assistantOption } from "../assistants"
import { StillBuddy } from "../live/StillBuddy"
import { LiveBuddy, useGreeting } from "../live/LiveBuddy"
import { LOOKS } from "./looks"
import { SpotBubble } from "./SpotBubble"
import { useJustPicked } from "./useJustPicked"
import { usePreloadPoses } from "./usePreloadPoses"
import "./picker.css"

/** How long after the last pick the live region speaks. */
const ANNOUNCE_MS = 600
/** The card's idle motion (the character breathing) stops this long after a pick. */
const STILL_MS = 5000
/** The "Surprise me" roulette: how many tiles the cursor visits, its first step, and how much each step slows. */
const ROLL_STEPS = 10
const ROLL_FIRST_MS = 40
const ROLL_SLOW = 1.2
/** How long the picked-before character stays while it poofs away. */
const POOF_MS = 280
/** How long a pick's one-off effects (wipe, poof, sparkles) play; after that, unpausing never replays them. */
const FX_MS = 1000
/** The selection cursor: how far it sits outside the tile, its stroke, corner radius and clipped corner. */
const PAD = 4
const STROKE = 3
const RADIUS = 13
const CUT = 18

// eslint-disable-next-line lingui/no-unlocalized-strings -- media query
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches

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
 * Pick ADT's personality: a card on the left with the picked one big and live (greeting, "Your ADT"
 * over its name on a slanted plate, its vibe, Pause), and a 3×3 roster of clipped-corner tiles on the
 * right, each a native radio, so the arrow keys move between them and pick. Saved on this machine;
 * every Add Book screen follows at once. A thick cursor slides to the pick; the card's colour wipes
 * in, the plate stamps in and the character poofs in. "Surprise me" spins the cursor across the
 * roster, slowing like a wheel, and the pick lands with a burst of sparkles. The one picker for the onboarding's "Meet ADT" step and Settings ->
 * Appearance.
 *
 * A polite live region says the new personality only after a pick, and only once the person stops
 * (ANNOUNCE_MS), so arrowing through the roster isn't read out tile by tile. Looping motion stops
 * after STILL_MS; Pause stops it at once.
 */
export function AssistantPicker({ heading, footer, className }: { /** Replaces the roster's heading ("Pick ADT's personality"). */ heading?: ReactNode; /** Under the roster. */ footer?: ReactNode; className?: string }) {
  const { t, i18n } = useLingui()
  const group = useId()
  const [prefs] = useAssistantPrefs()
  const { pick, choose } = useJustPicked()
  usePreloadPoses()
  const current = prefs.assistant
  const greet = useGreeting(current, `${current}-${pick?.n ?? 0}`)
  const all = ASSISTANT_IDS
  const name = (id: AssistantId) => i18n._(assistantOption(id).label)
  const accent = LOOKS[current].accent

  // The live region: who was picked, once the person stops picking.
  const picked = pick ? name(pick.id) : null
  const [said, setSaid] = useState("")
  useEffect(() => {
    if (!picked) return
    const timer = setTimeout(() => setSaid(t`ADT's personality is now ${picked}.`), ANNOUNCE_MS)
    return () => clearTimeout(timer)
  }, [picked, pick?.n, t])

  // Paused: the character is a still picture and nothing on the card moves.
  const [paused, setPaused] = useState(false)
  const [still, setStill] = useState(false)
  useEffect(() => {
    setStill(false)
    const timer = setTimeout(() => setStill(true), STILL_MS)
    return () => clearTimeout(timer)
  }, [current, pick?.n, greet.n])

  // The card's tint: the last colour stays under the new one while it wipes in.
  const [tint, setTint] = useState({ now: accent, under: accent })
  if (tint.now !== accent) setTint({ now: accent, under: tint.now })

  // Surprise me: the cursor spins across the tiles and slows down like a wheel, landing on the pick,
  // while the card's character hides in a shaking cloud; the pick then poofs in with a burst of
  // sparkles. Straight to the pick with reduced motion or when paused.
  const [rolling, setRolling] = useState<AssistantId | null>(null)
  const [burst, setBurst] = useState(0)
  const rollTimers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => rollTimers.current.forEach(clearTimeout), [])
  const surprise = () => {
    if (rolling) return
    const others = all.filter((id) => id !== current)
    const target = others[Math.floor(Math.random() * others.length)]
    if (reducedMotion() || paused) {
      choose(target)
      return
    }
    // Walk back from the target, so the last tile visited is the one picked. Never a full lap, so
    // the target is not lit on the way and doesn't give the pick away.
    const end = all.indexOf(target)
    const steps = Math.min(ROLL_STEPS, all.length - 1)
    let at = 0
    let step = ROLL_FIRST_MS
    for (let k = 0; k < steps; k++) {
      const id = all[(((end - (steps - 1 - k)) % all.length) + all.length) % all.length]
      rollTimers.current.push(setTimeout(() => setRolling(id), at))
      at += step
      step *= ROLL_SLOW
    }
    rollTimers.current.push(
      setTimeout(() => {
        rollTimers.current = []
        setRolling(null)
        setBurst((b) => b + 1)
        choose(target)
      }, at),
      // The sparkles go once they've played, so a later pick (or Pause → Play) never replays them.
      setTimeout(() => setBurst(0), at + FX_MS),
    )
  }
  // A tile picked by hand mid-spin wins over the spin.
  const pickTile = (id: AssistantId) => {
    if (rolling) {
      rollTimers.current.forEach(clearTimeout)
      rollTimers.current = []
      setRolling(null)
    }
    choose(id)
  }

  // The cursor follows the rolling tile, else the pick. It is measured from the tile, and re-measured on resize.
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
    if (!pickN) return
    const timer = setTimeout(() => setSettled(pickN), FX_MS)
    return () => clearTimeout(timer)
  }, [pickN])
  const fx = pickN && pickN !== settled && !paused ? pickN : 0

  // The card's character change: the one picked before stays a moment as a still picture and poofs
  // away (blurs, grows, fades) while the new one comes into focus. Off when paused or with reduced motion.
  // Worked out during render (like the tint), so no frame shows the stage empty.
  const [shownId, setShownId] = useState(current)
  const [leaving, setLeaving] = useState<{ id: AssistantId; n: number } | null>(null)
  if (shownId !== current) {
    setShownId(current)
    if (fx && !reducedMotion()) setLeaving({ id: shownId, n: fx })
  }
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setLeaving(null), POOF_MS + 40)
    return () => clearTimeout(timer)
  }, [leaving])
  return (
    <div
      data-paused={paused || undefined}
      data-still={still || undefined}
      data-rolling={rolling ? true : undefined}
      style={{ "--ap-accent": accent, "--ap-under": fx > 0 ? tint.under : accent } as CSSProperties}
      className={cn("ap-root flex items-stretch gap-6", className)}
    >
      {/* The picked one */}
      <section aria-label={t`ADT's personality`} className="ap-card relative flex w-[45%] min-w-0 flex-col items-center overflow-hidden rounded-2xl px-5 pb-4 pt-4">
        {fx > 0 && <span key={`wipe-${fx}`} aria-hidden className="ap-wipe" />}
        <div className="relative flex min-h-0 w-full flex-1 flex-col items-center justify-center">
          <SpotBubble key={greet.n} words={greet.words} shown={greet.shown} className="mb-2 max-w-[290px]" />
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
          <div key={`in-${pickN}`} className={cn("relative z-[1]", fx > 0 && "ap-poof-in")}>
            {paused ? (
              <div aria-hidden className="grid size-[170px] place-items-center">
                <StillBuddy id={current} className="size-full" />
              </div>
            ) : (
              <LiveBuddy key={`${current}-${pick?.n ?? 0}`} id={current} size={170} phase={greet.phase} beat={greet.shown} onPoke={greet.poke} />
            )}
          </div>
          </div>
        </div>
        <div className="relative mt-2 flex flex-col items-center text-center">
          <div aria-hidden className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--ap-muted)]">
            <Trans comment="Above the personality's name plate: this is your ADT, in the picked personality">Your ADT</Trans>
          </div>
          <div key={`plate-${fx}`} className={`ap-plate mt-1${fx > 0 ? " ap-stamp" : ""}`}>
            {name(current)}
          </div>
          <div className="mt-2 text-[13px] text-[var(--ap-muted)]">{i18n._(LOOKS[current].vibe)}</div>
        </div>
        <button
          type="button"
          aria-pressed={paused}
          onClick={() => setPaused((p) => !p)}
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
            disabled={rolling !== null}
            className="ap-btn inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium disabled:opacity-70"
          >
            <Dices className="ap-dice h-4 w-4" strokeWidth={2.2} />
            <Trans>Surprise me</Trans>
          </button>
        </div>
        <div ref={gridRef} role="radiogroup" aria-labelledby={`${group}-label`} className="relative grid min-h-0 flex-1 grid-cols-3 grid-rows-3 gap-3">
          {all.map((id) => {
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
                style={{ "--tile-accent": LOOKS[id].accent } as CSSProperties}
                className="ap-tile relative flex min-h-0 cursor-pointer flex-col items-center justify-end px-1.5 pb-1.5 pt-2"
              >
                <input type="radio" name={group} value={id} checked={on} onChange={() => pickTile(id)} aria-label={name(id)} className="sr-only" />
                <span aria-hidden className="ap-tile-edge" />
                <span aria-hidden className="ap-tile-fill" />
                <span aria-hidden className="relative grid min-h-0 w-full flex-1 place-items-center">
                  <StillBuddy id={id} blink={false} className="pointer-events-none aspect-square h-full max-h-[78px] self-end" />
                </span>
                <span aria-hidden className="ap-tile-name relative mt-1 line-clamp-2 w-full text-center text-[12px] leading-tight text-[var(--ap-fg)]">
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
                  "--cur-frame": `color-mix(in oklab, ${LOOKS[cursorOn].accent} 72%, var(--ap-fg))`,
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
    </div>
  )
}
