import { useEffect, useState } from "react"
import type { Side } from "./tips"

export type Box = { left: number; top: number; width: number; height: number }

const same = (a: Box | null, b: Box | null) => a === b || (!!a && !!b && Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5)

/**
 * Where an element is on screen, followed every frame while `on` (the flow morphs, slides and
 * scrolls, so events alone miss moves). Null while it isn't on the page or has no size.
 */
export function useRect(selector: string | null, on = true): Box | null {
  const [box, setBox] = useState<Box | null>(null)
  useEffect(() => {
    if (!selector || !on) return setBox(null)
    let raf = 0
    let last: Box | null = null
    const tick = () => {
      const el = document.querySelector(selector)
      const r = el?.getBoundingClientRect()
      const next = r && r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null
      if (!same(last, next)) {
        last = next
        setBox(next)
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [selector, on])
  return box
}

const MARGIN = 12
const GAP = 14

const hits = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height

/** What a tip must never sit on: the fixed bottom bar (it holds the primary button) and anything marked to avoid. */
function avoided(target: Box): Box[] {
  const out: Box[] = []
  for (const el of document.querySelectorAll<HTMLElement>(".gd-bar, [data-tour-avoid]")) {
    const r = el.getBoundingClientRect()
    const b = { left: r.left, top: r.top, width: r.width, height: r.height }
    // The bar itself can be the subject; then the tip sits above it, never over it.
    if (r.width > 0 && !(b.left === target.left && b.top === target.top)) out.push(b)
  }
  return out
}

export type Placed = { left: number; top: number; side: Side; arrow: number }

/**
 * A spot for a box of `size` next to `target`: the preferred side if it fits in the window and
 * clears the bottom bar, else the first side that does, else above the bar. `arrow` is where the
 * pointer sits along the box's edge, aimed at the target's middle.
 */
export function place(target: Box, size: { w: number; h: number }, prefer: Side): Placed {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const avoid = avoided(target)
  const floor = Math.min(vh, ...Array.from(document.querySelectorAll<HTMLElement>(".gd-bar"), (el) => el.getBoundingClientRect().top))
  const at = (side: Side): Box => {
    const cx = target.left + target.width / 2 - size.w / 2
    const cy = target.top + target.height / 2 - size.h / 2
    const x = Math.max(MARGIN, Math.min(vw - size.w - MARGIN, cx))
    const y = Math.max(MARGIN, Math.min(floor - size.h - MARGIN, cy))
    if (side === "below") return { left: x, top: target.top + target.height + GAP, width: size.w, height: size.h }
    if (side === "above") return { left: x, top: target.top - GAP - size.h, width: size.w, height: size.h }
    if (side === "right") return { left: target.left + target.width + GAP, top: y, width: size.w, height: size.h }
    return { left: target.left - GAP - size.w, top: y, width: size.w, height: size.h }
  }
  const fits = (b: Box) => b.left >= MARGIN && b.top >= MARGIN && b.left + b.width <= vw - MARGIN && b.top + b.height <= vh - MARGIN && !avoid.some((a) => hits(a, b))
  const order: Side[] = [prefer, "below", "above", "right", "left"]
  let side = order.find((s) => fits(at(s)))
  let box: Box
  if (side) box = at(side)
  else {
    side = "above"
    box = at("above")
    box.top = Math.max(MARGIN, Math.min(box.top, floor - size.h - MARGIN))
  }
  const vertical = side === "below" || side === "above"
  const arrow = vertical ? Math.max(20, Math.min(size.w - 20, target.left + target.width / 2 - box.left)) : Math.max(20, Math.min(size.h - 20, target.top + target.height / 2 - box.top))
  return { left: box.left, top: box.top, side, arrow }
}
