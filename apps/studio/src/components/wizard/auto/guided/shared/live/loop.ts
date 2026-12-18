import { prefersReducedMotion } from "@/lib/utils"
import type { Face } from "./face"

/* One animation frame loop for every face on screen. A face stays in it while it moves, so the loop
   stops on its own when nothing does. */
const moving = new Set<Face>()
let raf = 0
let last = 0

function frame(now: number) {
  const dt = Math.max(0, Math.min(64, now - last))
  last = now
  for (const face of moving) if (!face.tick(dt, now)) moving.delete(face)
  raf = moving.size ? requestAnimationFrame(frame) : 0
}

/** Plays a face's change (an eased expression, a blink) until it settles. */
export function animate(face: Face) {
  moving.add(face)
  if (raf) return
  last = performance.now()
  raf = requestAnimationFrame(frame)
}

/** Takes a face out of the loop (it's leaving the screen). */
export function stopAnimating(face: Face) {
  moving.delete(face)
}

interface Blinker {
  face: Face
  /** Whether it may blink right now. */
  when: () => boolean
}
interface BlinkGroup {
  members: Blinker[]
  timer: ReturnType<typeof setTimeout> | undefined
}
const groups = new Map<string | symbol, BlinkGroup>()

function schedule(group: BlinkGroup) {
  group.timer = setTimeout(
    () => {
      const newest = group.members.at(-1)
      if (newest && !document.hidden && !prefersReducedMotion() && newest.when()) {
        newest.face.blink(performance.now())
        animate(newest.face)
      }
      if (group.members.length) schedule(group)
    },
    2600 + Math.random() * 3300,
  )
}

/**
 * Blinks a face every few seconds (never under reduced motion or in a hidden window) while `when()`
 * allows. Faces in the same `group` share one timer and only the newest of them blinks: the chat's
 * avatars, where only the latest message's moves. Returns the stop function.
 */
export function startBlinking(face: Face, when: () => boolean = () => true, group: string | symbol = Symbol()): () => void {
  let g = groups.get(group)
  if (!g) {
    g = { members: [], timer: undefined }
    groups.set(group, g)
  }
  const member = { face, when }
  g.members.push(member)
  if (g.members.length === 1) schedule(g)
  const own = g
  return () => {
    own.members = own.members.filter((m) => m !== member)
    if (own.members.length) return
    clearTimeout(own.timer)
    groups.delete(group)
  }
}
