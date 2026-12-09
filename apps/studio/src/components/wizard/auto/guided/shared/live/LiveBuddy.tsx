import { useEffect, useRef, useState } from "react"
import { msg } from "@lingui/core/macro"
import { useLingui } from "@lingui/react"
import type { MessageDescriptor } from "@lingui/core"
import { cn } from "@/lib/utils"
import type { AssistantId } from "@/hooks/use-assistant-prefs"
import { EXPR, Face, LIVE, MOUTHS, livePictures } from "./face"
import "./live.css"

/** What each character says when it arrives. */
const GREETINGS: Record<AssistantId, MessageDescriptor> = {
  wizard: msg`Hi! I'm ADT. Drop a PDF and I'll read it with you.`,
  nerdy: msg`Oh, hello! ADT here. I love a good PDF. Shall we study one?`,
  emo: msg`Hey. I'm ADT. Got a PDF? I'm in.`,
  rocker: msg`Yeah! ADT in the house! Let's turn your PDF up to eleven.`,
  singer: msg`Hi, hi! It's ADT! Drop a PDF and let's make it a hit.`,
  skater: msg`Yo, ADT here. Roll in a PDF and let's ride.`,
  painter: msg`Hello! I'm ADT. Hand me a PDF and I'll bring it to life.`,
  pirate: msg`Ahoy! ADT at yer service. Got a PDF? Let's find the treasure.`,
  karateka: msg`Osu! ADT here. Show me your PDF and we'll take it one move at a time.`,
}
/** What it says when you poke it. */
const GIGGLES = [msg`Hehe, that tickles!`, msg`Hi again!`, msg`Boop!`]

// eslint-disable-next-line lingui/no-unlocalized-strings -- media query
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches

export type GreetPhase = "arrive" | "talk" | "idle" | "poke"

/**
 * The greeting as it plays: `arrive` (a hop, wide eyes) for a moment, then `talk`, revealing the
 * words one at a time (`shown`), then `idle`. It plays on mount and for each new `replay` key (a pick).
 * A new `id` with the same key (changed in another window) swaps the words quietly: no hop, all words
 * shown, idle. Poking says a short giggle line; a new pick or character always says its own greeting
 * again. Reduced motion: all the words at once, straight to idle.
 */
export function useGreeting(id: AssistantId, replay: unknown) {
  const { i18n } = useLingui()
  const hello = i18n._(GREETINGS[id])
  const [state, setState] = useState({ text: hello, shown: 0, phase: "arrive" as GreetPhase, n: 0 })
  const [poke, setPoke] = useState(0)
  // A new pick or character drops the poke (set during render, so the giggle never shows for the new one).
  const [seen, setSeen] = useState({ id, replay })
  if (seen.id !== id || !Object.is(seen.replay, replay)) {
    setSeen({ id, replay })
    if (poke) setPoke(0)
  }
  /** The replay key and poke the greeting last played for (null before the first). */
  const played = useRef<{ replay: unknown; poke: number } | null>(null)
  useEffect(() => {
    const text = poke ? i18n._(GIGGLES[(poke - 1) % GIGGLES.length]) : hello
    const words = text.split(" ")
    const last = played.current
    // Same pick, no new poke (a quiet swap, a language change, or a poke dropped): just the words.
    if (last && Object.is(last.replay, replay) && (poke === last.poke || poke === 0)) {
      played.current = { replay, poke }
      setState((s) => (s.text === text ? s : { text, shown: words.length, phase: "idle", n: s.n + 1 }))
      return
    }
    played.current = { replay, poke }
    if (reducedMotion()) {
      setState((s) => ({ text, shown: words.length, phase: "idle", n: s.n + 1 }))
      return
    }
    let alive = true
    let done = false
    const timers: ReturnType<typeof setTimeout>[] = []
    setState((s) => ({ text, shown: 0, phase: poke ? "poke" : "arrive", n: s.n + 1 }))
    let at = poke ? 250 : 420
    words.forEach((w, i) => {
      timers.push(setTimeout(() => alive && setState((s) => ({ ...s, shown: i + 1, phase: "talk" })), at))
      at += 70 + w.length * 22
    })
    timers.push(
      setTimeout(() => {
        done = true
        if (alive) setState((s) => ({ ...s, phase: "idle" }))
      }, at + 120),
    )
    return () => {
      alive = false
      timers.forEach(clearTimeout)
      // Cut off before the end (Strict Mode's second run, or a change mid-greeting): play it again next time.
      if (!done) played.current = null
    }
  }, [hello, replay, poke, i18n])
  return { ...state, words: state.text.split(" "), poke: () => setPoke((p) => p + 1) }
}

/* One animation frame loop for every face on screen; it stops when nothing moves. */
const faces = new Set<{ face: Face; update: () => void }>()
let raf = 0
let last = 0
function kick() {
  if (raf) return
  last = performance.now()
  raf = requestAnimationFrame(loop)
}
function loop(now: number) {
  const dt = Math.max(0, Math.min(64, now - last))
  last = now
  let moving = false
  for (const f of faces) if (f.face.tick(dt, now)) moving = true
  raf = moving ? requestAnimationFrame(loop) : 0
}
let pointer: { x: number; y: number } | null = null
if (typeof window !== "undefined") {
  window.addEventListener(
    "pointermove",
    (e) => {
      pointer = { x: e.clientX, y: e.clientY }
      for (const f of faces) f.update()
    },
    { passive: true },
  )
}

/**
 * A character that feels alive: its hello painting with a live face on top. It eases between
 * expressions, blinks every few seconds, looks toward the pointer, and its mouth moves while
 * `phase` is "talk" (one shape per word, `beat`). Decoration (aria-hidden); clicks go to `onPoke`.
 */
export function LiveBuddy({ id, size, phase = "idle", beat = 0, onPoke, className }: { id: AssistantId; size: number; phase?: GreetPhase; beat?: number; onPoke?: () => void; className?: string }) {
  const live = LIVE[id]
  const pictures = livePictures(id)
  const svgRef = useRef<SVGSVGElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const faceRef = useRef<{ face: Face; update: () => void } | null>(null)
  const phaseRef = useRef({ phase, beat })
  phaseRef.current = { phase, beat }

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    svg.replaceChildren()
    const face = new Face(svg, live)
    const entry = {
      face,
      update: () => {
        const { phase: ph, beat: b } = phaseRef.current
        const t: Record<string, number> =
          ph === "arrive" ? { ...EXPR.surprised } : ph === "poke" ? { ...EXPR.giggle } : ph === "talk" ? { ...(b % 2 ? MOUTHS.open : MOUTHS.small), browY: -3 } : { ...EXPR.hello }
        const box = boxRef.current
        if (pointer && box && ph !== "poke" && !reducedMotion()) {
          const r = box.getBoundingClientRect()
          const fx = r.left + (face.geo.x / face.geo.size) * r.width
          const fy = r.top + (face.geo.y / face.geo.size) * r.height
          const k = live.glasses ? 0.6 : 1
          t.lx = Math.max(-1, Math.min(1, (pointer.x - fx) / 320)) * k
          t.ly = Math.max(-1, Math.min(1, (pointer.y - fy) / 260)) * k
        }
        face.set(t, reducedMotion())
        kick()
      },
    }
    // A quiet swap (already idle) starts on its hello face; a greeting starts wide-eyed.
    face.set(phaseRef.current.phase === "idle" ? EXPR.hello : EXPR.surprised, true)
    faces.add(entry)
    faceRef.current = entry
    entry.update()
    let timer: ReturnType<typeof setTimeout>
    const blink = () => {
      timer = setTimeout(() => {
        if (!reducedMotion() && !document.hidden && phaseRef.current.phase === "idle") {
          face.blink(performance.now())
          kick()
        }
        blink()
      }, 2600 + Math.random() * 3200)
    }
    blink()
    return () => {
      clearTimeout(timer)
      faces.delete(entry)
      faceRef.current = null
    }
  }, [id, live])

  useEffect(() => {
    faceRef.current?.update()
    if (phase === "idle" && faceRef.current && !reducedMotion()) {
      const f = faceRef.current.face
      const t = setTimeout(() => {
        f.blink(performance.now())
        kick()
      }, 450)
      return () => clearTimeout(t)
    }
  }, [phase, beat])

  return (
    <div
      ref={boxRef}
      aria-hidden
      onClick={onPoke}
      data-phase={phase}
      className={cn("lb-buddy relative shrink-0 select-none", onPoke && "cursor-pointer", className)}
      style={{ width: size, height: size }}
    >
      <div className="lb-body absolute inset-0">
        <img src={pictures.face} alt="" draggable={false} className="absolute inset-0 size-full object-contain" />
        <svg ref={svgRef} className="absolute inset-0 size-full" />
        {pictures.front && <img src={pictures.front} alt="" draggable={false} className="absolute inset-0 size-full object-contain" />}
      </div>
    </div>
  )
}
