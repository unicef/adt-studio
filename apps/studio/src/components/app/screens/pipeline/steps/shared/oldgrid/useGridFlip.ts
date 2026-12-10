import { useEffect, useLayoutEffect, useRef, type DependencyList } from "react"

interface Box {
  left: number
  top: number
  width: number
  height: number
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- an easing curve, not UI text
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)"
const DURATION = 240
/** Leaving cards go a little faster than the others arrive, so the two never read as a swap. */
const EXIT = 150
/** New cards start once the leaving ones are mostly gone. */
const ENTER_DELAY = 60

function boxOf(element: HTMLElement): Box {
  return { left: element.offsetLeft, top: element.offsetTop, width: element.offsetWidth, height: element.offsetHeight }
}

function reduced() {
  // eslint-disable-next-line lingui/no-unlocalized-strings -- a media query, not UI text
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

/**
 * Old grid+ motion (FLIP): when the filter, the search or the S / M / L size changes, every card that stays glides from
 * where it was to its new place and size (one scale, so nothing stretches), across rows too; cards that come in fade
 * up; cards that leave fade out where they were (a short-lived copy of the removed node, so the grid never jumps to
 * the new layout under them). Only cards near the screen animate (a 200-page book does not start 200 animations);
 * transform and opacity only, `pointer-events: none` on the leaving copies, so nothing blocks a click. Off under
 * prefers-reduced-motion. The grid element must be the cards' offset parent (`position: relative`) and its own stacking context (`isolate`, so leaving copies sit under the cards), and each card
 * cell carries `data-flip-key`.
 */
export function useGridFlip<T extends HTMLElement>(deps: DependencyList) {
  const ref = useRef<T>(null)
  const boxes = useRef<Map<string, Box>>(new Map())
  const nodes = useRef<Map<string, HTMLElement>>(new Map())

  const measure = () => {
    const grid = ref.current
    const next = new Map<string, Box>()
    const elements = new Map<string, HTMLElement>()
    if (!grid) return { next, elements }
    for (const cell of grid.querySelectorAll<HTMLElement>(":scope > [data-flip-key]")) {
      const key = cell.dataset.flipKey ?? ""
      next.set(key, boxOf(cell))
      elements.set(key, cell)
    }
    return { next, elements }
  }

  // Keep the last layout current when the window or a panel resizes, so the next change starts from the truth.
  useEffect(() => {
    const grid = ref.current
    if (!grid) return
    const observer = new ResizeObserver(() => {
      const { next, elements } = measure()
      boxes.current = next
      nodes.current = elements
    })
    observer.observe(grid)
    return () => observer.disconnect()
    // Re-attached when the grid may have (re)mounted.
  }, deps)

  useLayoutEffect(() => {
    const grid = ref.current
    if (!grid) return
    const before = boxes.current
    const beforeNodes = nodes.current
    const { next: after, elements } = measure()
    boxes.current = after
    nodes.current = elements
    if (before.size === 0 || reduced()) return
    const gridRect = grid.getBoundingClientRect()
    const viewTop = -120
    const viewBottom = window.innerHeight + 120
    const onScreen = (top: number, height: number) => top + height > viewTop && top < viewBottom

    // Leaving: put the removed node back as an inert copy at its old place and fade it out.
    for (const [key, from] of before) {
      if (after.has(key)) continue
      const node = beforeNodes.get(key)
      if (!node || node.isConnected || !onScreen(gridRect.top + from.top, from.height)) continue
      const ghost = node
      delete ghost.dataset.flipKey
      ghost.setAttribute("aria-hidden", "true")
      ghost.inert = true
      Object.assign(ghost.style, {
        position: "absolute",
        left: `${from.left}px`,
        top: `${from.top}px`,
        width: `${from.width}px`,
        height: `${from.height}px`,
        margin: "0",
        pointerEvents: "none",
        zIndex: "-1",
      })
      grid.appendChild(ghost)
      const out = ghost.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(0.96)" }], { duration: EXIT, easing: EASE_OUT, fill: "forwards" })
      out.onfinish = out.oncancel = () => ghost.remove()
    }

    for (const cell of grid.querySelectorAll<HTMLElement>(":scope > [data-flip-key]")) {
      const key = cell.dataset.flipKey ?? ""
      const to = after.get(key)
      if (!to || !onScreen(gridRect.top + to.top, to.height)) continue
      const from = before.get(key)
      if (!from) {
        cell.animate([{ opacity: 0, transform: "translateY(6px) scale(0.98)" }, { opacity: 1, transform: "none" }], { duration: DURATION, easing: EASE_OUT, delay: ENTER_DELAY, fill: "backwards" })
        continue
      }
      const dx = from.left - to.left
      const dy = from.top - to.top
      // One scale for both axes (the cards keep their shape, so the text is never squashed).
      const scale = from.width / to.width
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(scale - 1) < 0.01) continue
      // Coming from far off screen it would fly across the whole grid: fade in at the new place instead.
      if (!onScreen(gridRect.top + from.top, from.height)) {
        cell.animate([{ opacity: 0, transform: "scale(0.98)" }, { opacity: 1, transform: "none" }], { duration: DURATION, easing: EASE_OUT, delay: ENTER_DELAY, fill: "backwards" })
        continue
      }
      cell.animate(
        [
          { transformOrigin: "top left", transform: `translate(${dx}px, ${dy}px) scale(${scale})` },
          { transformOrigin: "top left", transform: "none" },
        ],
        { duration: DURATION, easing: EASE_OUT },
      )
    }
    // The caller names what moves the cards.
  }, deps)

  return ref
}
