import { useEffect, useRef, useState } from "react"
import { msg } from "@lingui/core/macro"
import { useLingui } from "@lingui/react"
import { cn, prefersReducedMotion } from "@/lib/utils"
import type { AssistantId } from "@/hooks/use-assistant-prefs"
import { CHARACTERS } from "../assistants"
import { EXPR, MOUTHS, PAINTING_PX } from "./face"
import { BuddyLayers, useFace } from "./BuddyLayers"
import { animate, blinkFits, startBlinking } from "./loop"
import "./live.css"

/** What it says when you poke it. */
const GIGGLES = [msg`Hehe, that tickles!`, msg`Hi again!`, msg`Boop!`]

export type GreetPhase = "arrive" | "talk" | "idle" | "poke"

/**
 * The greeting as it plays: `arrive` (a hop, wide eyes) for a moment, then `talk`, revealing the
 * words one at a time (`shown`), then `idle`. It plays on mount and for each new `replay` key (a pick).
 * A new `id` with the same key (changed in another window) swaps the words quietly: no hop, all words
 * shown, idle. Poking says a short giggle line; a new pick or character always says its own greeting
 * again. Paused or reduced motion: all the words at once, straight to idle.
 */
export function useGreeting(id: AssistantId, replay: unknown, paused = false) {
  const { i18n } = useLingui()
  const hello = i18n._(CHARACTERS[id].greeting)
  const [state, setState] = useState({ text: hello, shown: 0, phase: "arrive" as GreetPhase, n: 0 })
  const [poke, setPoke] = useState(0)
  // A new pick or character drops the poke (set during render, so the giggle never shows for the new one).
  const [seen, setSeen] = useState({ id, replay })
  if (seen.id !== id || !Object.is(seen.replay, replay)) {
    setSeen({ id, replay })
    if (poke) setPoke(0)
  }
  const reaction = poke ? i18n._(GIGGLES[(poke - 1) % GIGGLES.length]) : ""
  /** The replay key and poke the greeting last played for (null before the first). */
  const played = useRef<{ replay: unknown; poke: number } | null>(null)
  useEffect(() => {
    const text = reaction || hello
    const words = text.split(" ")
    const last = played.current
    // Record quiet greetings as played so resuming motion cannot replay them.
    if (paused || (last && Object.is(last.replay, replay) && (poke === last.poke || poke === 0))) {
      played.current = { replay, poke }
      setState((s) => {
        if (s.text !== text) return { text, shown: words.length, phase: "idle", n: s.n + 1 }
        if (s.phase === "idle" && s.shown === words.length) return s
        return { ...s, shown: words.length, phase: "idle" }
      })
      return
    }
    played.current = { replay, poke }
    if (prefersReducedMotion()) {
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
  }, [hello, replay, poke, reaction, paused])
  return { ...state, reaction, words: state.text.split(" "), poke: () => setPoke((p) => p + 1) }
}

/* The pointer, for the eyes to follow. Every live face on screen updates when it moves. */
const following = new Set<() => void>()
let pointer: { x: number; y: number } | null = null
if (typeof window !== "undefined") {
  window.addEventListener(
    "pointermove",
    (e) => {
      pointer = { x: e.clientX, y: e.clientY }
      for (const update of following) update()
    },
    { passive: true },
  )
}

/**
 * A character that feels alive: its hello painting with a live face on top. It eases between
 * expressions, blinks every few seconds, looks toward the pointer, and its mouth moves while
 * `phase` is "talk" (one shape per word, `beat`). `motionUntil` bounds idle blinking.
 * The picker owns the accessible button for the reaction.
 */
export function LiveBuddy({ id, size, phase = "idle", beat = 0, motionUntil, className }: { id: AssistantId; size: number; phase?: GreetPhase; beat?: number; motionUntil: number; className?: string }) {
  const svgRef = useRef<SVGSVGElement>(null)
  const boxRef = useRef<HTMLSpanElement>(null)
  const faceRef = useFace(svgRef, id)
  const updateRef = useRef<() => void>(() => {})
  const phaseRef = useRef({ phase, beat })
  phaseRef.current = { phase, beat }
  const deadline = useRef(motionUntil)
  deadline.current = motionUntil

  useEffect(() => {
    const face = faceRef.current
    if (!face) return
    const update = () => {
      const { phase: ph, beat: b } = phaseRef.current
      const t: Record<string, number> =
        ph === "arrive" ? { ...EXPR.surprised } : ph === "poke" ? { ...EXPR.giggle } : ph === "talk" ? { ...(b % 2 ? MOUTHS.open : MOUTHS.small), browY: -3 } : { ...EXPR.hello }
      const box = boxRef.current
      if (pointer && box && ph !== "poke" && !prefersReducedMotion()) {
        const r = box.getBoundingClientRect()
        const fx = r.left + (face.geo.x / PAINTING_PX) * r.width
        const fy = r.top + (face.geo.y / PAINTING_PX) * r.height
        t.lx = Math.max(-1, Math.min(1, (pointer.x - fx) / 320))
        t.ly = Math.max(-1, Math.min(1, (pointer.y - fy) / 260))
      }
      face.set(t, prefersReducedMotion())
      animate(face)
    }
    // A quiet swap (already idle) starts on its hello face; a greeting starts wide-eyed.
    face.set(phaseRef.current.phase === "idle" ? EXPR.hello : EXPR.surprised, true)
    updateRef.current = update
    following.add(update)
    update()
    const stopBlinking = startBlinking(face, () => phaseRef.current.phase === "idle" && blinkFits(deadline.current))
    return () => {
      stopBlinking()
      following.delete(update)
      updateRef.current = () => {}
    }
  }, [faceRef, id])

  const previousPhase = useRef(phase)
  useEffect(() => {
    updateRef.current()
    const face = faceRef.current
    const finishedTalking = previousPhase.current === "talk" && phase === "idle"
    previousPhase.current = phase
    if (finishedTalking && face && !prefersReducedMotion()) {
      const t = setTimeout(() => {
        // The character may have changed meanwhile (another window): leave the old, removed face alone.
        if (faceRef.current !== face || !blinkFits(deadline.current) || document.hidden || prefersReducedMotion()) return
        face.blink(performance.now())
        animate(face)
      }, 450)
      return () => clearTimeout(t)
    }
  }, [faceRef, phase, beat])

  return (
    <span
      ref={boxRef}
      aria-hidden
      data-phase={phase}
      className={cn("lb-buddy relative block shrink-0 select-none", className)}
      style={{ width: size, height: size }}
    >
      <span className="lb-body absolute inset-0">
        <BuddyLayers id={id} svgRef={svgRef} />
      </span>
    </span>
  )
}
