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

function blinkIfVisible(face: Face) {
  if (document.hidden || prefersReducedMotion()) return
  face.blink(performance.now())
  animate(face)
}

/** The picker controls its own motion window, including Pause and greeting changes. */
export function startBlinking(face: Face, when: () => boolean) {
  let timer: ReturnType<typeof setTimeout>
  function schedule() {
    timer = setTimeout(() => {
      if (when()) blinkIfVisible(face)
      schedule()
    }, 2600 + Math.random() * 3300)
  }
  schedule()
  return () => clearTimeout(timer)
}

interface BlinkGroup {
  members: Face[]
  timer?: ReturnType<typeof setTimeout>
}
const groups = new Map<symbol, BlinkGroup>()

export const IDLE_MOTION_MS = 5000

/** Allow a double blink (480 ms) and a frame to restore the open eyes. */
export function blinkFits(deadline: number) {
  return performance.now() + 500 <= deadline
}

/** One blink per interaction, including when the timer fires late. */
function scheduleIdleBlink(group: BlinkGroup) {
  clearTimeout(group.timer)
  const deadline = performance.now() + IDLE_MOTION_MS
  group.timer = setTimeout(() => {
    const face = group.members.at(-1)
    if (face && blinkFits(deadline)) blinkIfVisible(face)
  }, 2600 + Math.random() * 1400)
}

/** A native click also covers keyboard activation. Reading, typing and scrolling stay quiet. */
export function onWizardActivation({ target }: { target: EventTarget }) {
  if (target instanceof Element && target.closest('button, [role="button"], [role="radio"], input[type="radio"], input[type="checkbox"]')) {
    groups.forEach(scheduleIdleBlink)
  }
}

/** Add Book poses blink independently. Chat shares one timer across all its messages. */
export function registerIdleFace(face: Face, key = Symbol()) {
  const group: BlinkGroup = groups.get(key) ?? { members: [] }
  groups.set(key, group)
  group.members.push(face)
  scheduleIdleBlink(group)
  return () => {
    if (group.members.at(-1) === face) clearTimeout(group.timer)
    group.members = group.members.filter((member) => member !== face)
    if (group.members.length) return
    groups.delete(key)
  }
}

export function restartIdleBlink(face: Face) {
  for (const group of groups.values()) {
    if (group.members.at(-1) === face) scheduleIdleBlink(group)
  }
}
