import { useEffect, useRef, type CSSProperties } from "react"
import { cn, prefersReducedMotion } from "@/lib/utils"
import type { AssistantId } from "@/hooks/use-assistant-prefs"
import { EXPR, Face, LIVE, livePictures } from "./face"

/** What the character is doing: each mood is an expression on the same live face. */
export type BuddyMood = "hello" | "reading" | "thinking" | "celebrate"

const MOOD_EXPR: Record<BuddyMood, Record<string, number>> = { hello: EXPR.hello, reading: EXPR.focused, thinking: EXPR.thinking, celebrate: EXPR.joy }

/** How far `head` zooms in at most, where the face lands in the box (0 to 1, from the top; at most HEAD_FACE_LOW, for a tall hat), and the room kept above the hat tip. */
const HEAD_ZOOM = 1.75
const HEAD_FACE_Y = 0.62
const HEAD_FACE_LOW = 0.7
const HEAD_TOP = 0.04
/**
 * One zoom for the characters without their own (`hello.head`), so their faces come out the same size: the most that
 * still fits the tallest hat. The ones standing on legs have smaller faces for their size and wider hats, hands and
 * props, so each sets a zoom that keeps all of that in the circle.
 */
const HEAD_FIT = Math.min(HEAD_ZOOM, ...Object.values(LIVE).filter(({ hello: h }) => !h.head).map(({ hello: h }) => (HEAD_FACE_LOW - HEAD_TOP) / ((h.y - h.top) / h.size)))

/**
 * A character standing still: its faceless hello painting with the live face drawn on top, holding
 * one expression. It blinks now and then and eases into a new mood (no eye-follow); under reduced motion it holds still. Every place in Add Book that shows the character uses
 * this, so a fix to a face reaches all of them. `head` zooms in on the hat and face, for small avatars.
 * Fills its box; decoration only (aria-hidden).
 */
export function StillBuddy({ id, mood = "hello", head = false, talking, blink = true, className, style }: { id: Exclude<AssistantId, "orb">; mood?: BuddyMood; head?: boolean; /** Sets `data-talking`, for a talking bob in CSS. */ talking?: boolean; /** Blink now and then (off where many sit together, like the picker roster). */ blink?: boolean; className?: string; style?: CSSProperties }) {
  const svgRef = useRef<SVGSVGElement>(null)
  const live = LIVE[id]
  const { face, front } = livePictures(id)

  const faceRef = useRef<Face | null>(null)
  const runRef = useRef<() => void>(() => {})
  /** Whether the current face has drawn a mood yet (its first one is drawn at once). */
  const drawnRef = useRef(false)

  // One face per character. It blinks now and then and eases between moods; under reduced motion it holds still.
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    svg.replaceChildren()
    const f = new Face(svg, live)
    faceRef.current = f
    drawnRef.current = false
    const still = prefersReducedMotion()
    let raf = 0
    let last = 0
    const loop = (now: number) => {
      const dt = Math.max(0, Math.min(64, now - last))
      last = now
      raf = f.tick(dt, now) ? requestAnimationFrame(loop) : 0
    }
    runRef.current = () => {
      if (still || raf) return
      last = performance.now()
      raf = requestAnimationFrame(loop)
    }
    return () => {
      cancelAnimationFrame(raf)
      faceRef.current = null
    }
  }, [live])

  // Blink now and then (its own effect, so turning it on or off keeps the face as it is).
  useEffect(() => {
    if (!blink || prefersReducedMotion()) return
    let timer = 0
    const nextBlink = () => {
      timer = window.setTimeout(() => {
        const f = faceRef.current
        if (f && !document.hidden) {
          f.blink(performance.now())
          runRef.current()
        }
        nextBlink()
      }, 2600 + Math.random() * 3400)
    }
    nextBlink()
    return () => window.clearTimeout(timer)
  }, [live, blink])

  // The mood: the first one is drawn at once, later ones ease in (or snap, under reduced motion).
  useEffect(() => {
    const f = faceRef.current
    if (!f) return
    const t = { ...MOOD_EXPR[mood] }
    // Glasses: keep the eyes inside the lenses.
    if (live.glasses) {
      if (t.lx) t.lx *= 0.6
      if (t.ly) t.ly *= 0.6
    }
    const snap = !drawnRef.current || prefersReducedMotion()
    drawnRef.current = true
    f.set(t, snap)
    if (!snap) runRef.current()
  }, [live, mood])

  const { y, size, top } = live.hello
  // Zoom in on the face (one zoom, unless the character sets its own); a tall hat moves the face down so its tip stays in the box.
  const zoom = live.hello.head?.zoom ?? HEAD_FIT
  const x = live.hello.head?.x ?? live.hello.x
  const faceY = Math.max(HEAD_FACE_Y, HEAD_TOP + ((y - top) / size) * zoom)
  const layer: CSSProperties | undefined = head
    ? { width: `${zoom * 100}%`, height: `${zoom * 100}%`, left: `${(0.5 - (x / size) * zoom) * 100}%`, top: `${(faceY - (y / size) * zoom) * 100}%` }
    : undefined

  return (
    <span aria-hidden data-talking={talking || undefined} className={cn("relative block select-none", head && "gd-buddy-head overflow-hidden", className)} style={style}>
      <span className={cn("gd-buddy absolute", !head && "inset-0")} style={layer}>
        <img src={face} alt="" draggable={false} className="absolute inset-0 size-full object-contain" />
        <svg ref={svgRef} className="absolute inset-0 size-full" />
        {front && <img src={front} alt="" draggable={false} className="absolute inset-0 size-full object-contain" />}
      </span>
    </span>
  )
}
