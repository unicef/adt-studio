import { useCallback, useEffect, useRef, useState, type RefObject } from "react"
import { prefersReducedMotion } from "@/lib/utils"

/**
 * How far under the top a group's header may still be and count as "in view": the empty space after the group before
 * it (24 px) and the last sliver of its cards. With less, the list marked a page of which only that gap was left.
 */
const TOP_SLACK = 48

function anchorsIn(scroller: HTMLElement): HTMLElement[] {
  return [...scroller.querySelectorAll<HTMLElement>("[data-page-anchor]")]
}

/**
 * Which page group is in view: the last one whose header has passed the top of the scroller (the first one
 * before any has). Measured on scroll (one frame at a time) and when the content resizes. `go(key)`
 * smooth-scrolls to a page's header (instant under reduced motion) and marks it right away; the mark doesn't
 * travel through the pages in between.
 */
/** How long a `flash` target keeps its highlight (Quizzes B2, board card 11). */
export const FLASH_MS = 1200

/** Marks the anchor for `FLASH_MS` once the scroll has arrived (`[data-flash]` in globals.css draws it). */
function flashOnArrival(el: HTMLElement, anchor: HTMLElement, instant: boolean) {
  const start = () => {
    anchor.removeAttribute("data-flash")
    // A fresh attribute restarts the animation when the same row is clicked again.
    void anchor.offsetWidth
    anchor.setAttribute("data-flash", "")
    window.setTimeout(() => anchor.removeAttribute("data-flash"), FLASH_MS)
  }
  if (instant) return start()
  let done = false
  const finish = () => {
    if (done) return
    done = true
    el.removeEventListener("scrollend", finish)
    start()
  }
  el.addEventListener("scrollend", finish)
  // Browsers without scrollend, or a scroll that ends up not moving.
  window.setTimeout(finish, 700)
}

export function useScrollSpy(scroller: RefObject<HTMLElement | null>, keys: readonly string[], { flash = false }: { flash?: boolean } = {}) {
  const [active, setActive] = useState<string | null>(keys[0] ?? null)
  const target = useRef<string | null>(null)
  const signature = keys.join("|")

  const measure = useCallback(() => {
    const el = scroller.current
    if (!el || target.current) return
    const top = el.getBoundingClientRect().top + TOP_SLACK
    let current: string | null = null
    for (const anchor of anchorsIn(el)) {
      if (current === null || anchor.getBoundingClientRect().top <= top) current = anchor.dataset.pageAnchor ?? null
      else break
    }
    setActive(current)
  }, [scroller])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    let frame = 0
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0
        measure()
      })
    }
    const release = () => {
      target.current = null
      schedule()
    }
    schedule()
    el.addEventListener("scroll", schedule, { passive: true })
    // A smooth scroll started by `go` ends here; until then the mark stays on the target.
    el.addEventListener("scrollend", release)
    el.addEventListener("wheel", release, { passive: true })
    el.addEventListener("touchstart", release, { passive: true })
    const observer = new ResizeObserver(schedule)
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener("scroll", schedule)
      el.removeEventListener("scrollend", release)
      el.removeEventListener("wheel", release)
      el.removeEventListener("touchstart", release)
      observer.disconnect()
    }
  }, [scroller, measure, signature])

  const go = useCallback(
    (key: string, options: { instant?: boolean } = {}) => {
      const el = scroller.current
      const anchor = el?.querySelector<HTMLElement>(`[data-page-anchor="${CSS.escape(key)}"]`)
      if (!el || !anchor) return
      const top = anchor.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
      const instant = options.instant || prefersReducedMotion() || Math.abs(el.scrollTop - top) < 2
      target.current = instant ? null : key
      setActive(key)
      el.scrollTo({ top, behavior: instant ? "auto" : "smooth" })
      if (flash && !options.instant) flashOnArrival(el, anchor, instant)
    },
    [scroller, flash],
  )

  return { active, go }
}
