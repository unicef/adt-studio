import { useEffect, useRef, type CSSProperties } from "react"
import { cn, prefersReducedMotion } from "@/lib/utils"
import type { AssistantId } from "@/hooks/use-assistant-prefs"
import { EXPR, LIVE, PAINTING_PX } from "./face"
import { BuddyLayers, useFace } from "./BuddyLayers"
import { animate, registerIdleFace, restartIdleBlink } from "./loop"

/** What the character is doing: each mood is an expression on the same live face. */
export type BuddyMood = "hello" | "reading" | "thinking" | "celebrate"

const MOOD_EXPR: Record<BuddyMood, Record<string, number>> = { hello: EXPR.hello, reading: EXPR.focused, thinking: EXPR.thinking, celebrate: EXPR.joy }

/** `head` crop: max zoom, face height in the box (0 to 1 from the top; up to HEAD_FACE_LOW for a tall hat), room above the hat tip. */
const HEAD_ZOOM = 1.75
const HEAD_FACE_Y = 0.62
const HEAD_FACE_LOW = 0.7
const HEAD_TOP = 0.04
/** One zoom for every character, so their faces come out the same size: the most that still fits the tallest hat. */
const HEAD_FIT = Math.min(HEAD_ZOOM, ...Object.values(LIVE).map(({ hello: h }) => (HEAD_FACE_LOW - HEAD_TOP) / ((h.y - h.top) / PAINTING_PX)))

/** The blink group the small head avatars share. */
const AVATARS = Symbol("avatars")

/**
 * A character holding one mood: its faceless hello painting with the live face on top. Blinks and eases
 * between moods (no eye-follow); holds still under reduced motion. `head` crops to the hat and face for
 * small avatars. Fills its box; decoration only.
 */
export function StillBuddy({ id, mood = "hello", head = false, talking, replyReady, blink = true, className, style }: { id: AssistantId; mood?: BuddyMood; head?: boolean; replyReady?: boolean; /** Sets `data-talking`, for a talking bob in CSS. */ talking?: boolean; /** Blink now and then (off where many sit together, like the picker roster). */ blink?: boolean; className?: string; style?: CSSProperties }) {
  const svgRef = useRef<SVGSVGElement>(null)
  const faceRef = useFace(svgRef, id)
  /** The face the last mood was drawn on: a new face draws its first mood at once. */
  const drawnOn = useRef<unknown>(null)

  // Its own effect, so toggling `blink` keeps the face as it is. The small head avatars share one
  // blink, on the newest (the chat's latest message), so a long chat doesn't blink every avatar.
  useEffect(() => {
    const face = faceRef.current
    if (!blink || !face) return
    return registerIdleFace(face, head ? AVATARS : undefined)
  }, [faceRef, id, blink, head])

  // Guided speech and delayed Look replies reuse an already mounted avatar.
  useEffect(() => {
    if ((talking || replyReady) && faceRef.current) restartIdleBlink(faceRef.current)
  }, [faceRef, talking, replyReady])

  // The first mood is drawn at once; later ones ease in (or snap, under reduced motion).
  useEffect(() => {
    const face = faceRef.current
    if (!face) return
    const snap = drawnOn.current !== face || prefersReducedMotion()
    drawnOn.current = face
    face.set(MOOD_EXPR[mood], snap)
    if (!snap) {
      animate(face)
      restartIdleBlink(face)
    }
  }, [faceRef, id, mood])

  const { x, y, top } = LIVE[id].hello
  const size = PAINTING_PX
  // A tall hat moves the face down so its tip stays in the box.
  const zoom = HEAD_FIT
  const faceY = Math.max(HEAD_FACE_Y, HEAD_TOP + ((y - top) / size) * zoom)
  const layer: CSSProperties | undefined = head
    ? { width: `${zoom * 100}%`, height: `${zoom * 100}%`, left: `${(0.5 - (x / size) * zoom) * 100}%`, top: `${(faceY - (y / size) * zoom) * 100}%` }
    : undefined

  return (
    <span aria-hidden data-talking={talking || undefined} className={cn("relative block select-none", head && "gd-buddy-head overflow-hidden", className)} style={style}>
      <span className={cn("gd-buddy absolute", !head && "inset-0")} style={layer}>
        <BuddyLayers id={id} svgRef={svgRef} />
      </span>
    </span>
  )
}
