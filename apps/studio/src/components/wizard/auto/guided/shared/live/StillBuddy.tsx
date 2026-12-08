import { useEffect, useRef, type CSSProperties } from "react"
import { cn } from "@/lib/utils"
import type { AssistantId } from "@/hooks/use-assistant-prefs"
import { EXPR, Face, LIVE, livePictures } from "./face"

/** What the character is doing: each mood is an expression on the same live face. */
export type BuddyMood = "hello" | "reading" | "thinking" | "celebrate"

const MOOD_EXPR: Record<BuddyMood, Record<string, number>> = { hello: EXPR.hello, reading: EXPR.focused, thinking: EXPR.thinking, celebrate: EXPR.joy }

/** How far `head` zooms in, and where the face lands in the box (0 to 1, from the top). */
const HEAD_ZOOM = 1.75
const HEAD_FACE_Y = 0.6

/**
 * A character standing still: its faceless hello painting with the live face drawn on top, holding
 * one expression (no blinking, no eye-follow). Every place in Add Book that shows the character uses
 * this, so a fix to a face reaches all of them. `head` zooms in on the hat and face, for small avatars.
 * Fills its box; decoration only (aria-hidden).
 */
export function StillBuddy({ id, mood = "hello", head = false, talking, className, style }: { id: Exclude<AssistantId, "orb">; mood?: BuddyMood; head?: boolean; /** Sets `data-talking`, for a talking bob in CSS. */ talking?: boolean; className?: string; style?: CSSProperties }) {
  const svgRef = useRef<SVGSVGElement>(null)
  const live = LIVE[id]
  const { face, front } = livePictures(id)

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    svg.replaceChildren()
    const f = new Face(svg, live)
    const t = { ...MOOD_EXPR[mood] }
    // Glasses: keep the eyes inside the lenses.
    if (live.glasses) {
      if (t.lx) t.lx *= 0.6
      if (t.ly) t.ly *= 0.6
    }
    f.set(t, true)
  }, [live, mood])

  const { x, y, size } = live.hello
  const layer: CSSProperties | undefined = head
    ? { width: `${HEAD_ZOOM * 100}%`, height: `${HEAD_ZOOM * 100}%`, left: `${(0.5 - (x / size) * HEAD_ZOOM) * 100}%`, top: `${(HEAD_FACE_Y - (y / size) * HEAD_ZOOM) * 100}%` }
    : undefined

  return (
    <span aria-hidden data-talking={talking || undefined} className={cn("relative block select-none", head && "overflow-hidden", className)} style={style}>
      <span className={cn("absolute", !head && "inset-0")} style={layer}>
        <img src={face} alt="" draggable={false} className="absolute inset-0 size-full object-contain" />
        <svg ref={svgRef} className="absolute inset-0 size-full" />
        {front && <img src={front} alt="" draggable={false} className="absolute inset-0 size-full object-contain" />}
      </span>
    </span>
  )
}
