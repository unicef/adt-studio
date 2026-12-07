import { useEffect, useLayoutEffect, useRef, type RefObject } from "react"

/**
 * Keeps the Look chat like a chat: the thread fills the room down to the bottom bar, and new turns
 * scroll into view while the person is at the bottom (not after they scrolled up to read).
 * `follow()` marks that the next turn should be followed, e.g. after the person answers. `changes`
 * are the things that add turns.
 */
export function useThreadScroll(thread: RefObject<HTMLElement | null>, started: boolean, changes: unknown[]) {
  const followLatest = useRef(true)

  useLayoutEffect(() => {
    const panel = thread.current
    const scroller = panel?.closest<HTMLElement>("[data-gd-scroller]")
    const footer = panel?.closest("section")?.querySelector<HTMLElement>(".gd-bar")
    if (!panel || !scroller || !footer) return
    const fit = () => {
      const bounds = panel.getBoundingClientRect()
      const zoom = bounds.width / panel.offsetWidth || 1
      const height = (footer.getBoundingClientRect().top - bounds.top) / zoom - scroller.scrollTop
      panel.style.minHeight = `${Math.max(0, height)}px`
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(scroller)
    observer.observe(footer)
    return () => observer.disconnect()
  }, [thread])

  useEffect(() => {
    const scroller = thread.current?.closest<HTMLElement>("[data-gd-scroller]")
    if (!scroller) return
    const remember = () => {
      followLatest.current = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 64
    }
    scroller.addEventListener("scroll", remember, { passive: true })
    return () => scroller.removeEventListener("scroll", remember)
  }, [thread])

  useLayoutEffect(() => {
    // Before the first answer the screen stays at its top (the assistant's opening first).
    if (!followLatest.current || !started) return
    const scroller = thread.current?.closest<HTMLElement>("[data-gd-scroller]")
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  }, changes)

  return { follow: () => void (followLatest.current = true) }
}
