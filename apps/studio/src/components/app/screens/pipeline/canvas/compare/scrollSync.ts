import { useEffect, type RefObject } from "react"

type Scroller = Pick<HTMLElement, "scrollTop" | "scrollLeft" | "scrollHeight" | "scrollWidth" | "clientHeight" | "clientWidth">

function matched(position: number, fromRange: number, toRange: number): number {
  if (fromRange <= 0 || toRange <= 0) return 0
  return Math.round((position / fromRange) * toRange)
}

/** Where `to` scrolls so that both are the same share of the way through: the two pages rarely have the same height. */
export function matchedScroll(from: Scroller, to: Scroller): { top: number; left: number } {
  return {
    top: matched(from.scrollTop, from.scrollHeight - from.clientHeight, to.scrollHeight - to.clientHeight),
    left: matched(from.scrollLeft, from.scrollWidth - from.clientWidth, to.scrollWidth - to.clientWidth),
  }
}

/** What scrolls in a card: the device's own screen (tablet, mobile) when the page is longer than it, else the canvas. */
function scrollerIn(card: HTMLElement): HTMLElement | null {
  const screen = card.querySelector<HTMLElement>("[data-device-screen]")
  if (screen && screen.scrollHeight > screen.clientHeight) return screen
  return card.querySelector<HTMLElement>("[data-radix-scroll-area-viewport]")
}

/** Keeps the two cards of the compare view at the same place. A wheel over a page that fits moves the other one. */
export function useScrollSync(first: RefObject<HTMLElement | null>, second: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const a = first.current
    const b = second.current
    if (!enabled || !a || !b) return
    // The scroll this hook causes fires its own event on the other side: that echo must not come back.
    const echo = new Map<HTMLElement, { top: number; left: number }>()

    const link = (card: HTMLElement, other: HTMLElement) => {
      const onScroll = (event: Event) => {
        const from = event.target as HTMLElement
        if (from !== scrollerIn(card)) return
        const expected = echo.get(from)
        echo.delete(from)
        if (expected && Math.abs(expected.top - from.scrollTop) <= 1 && Math.abs(expected.left - from.scrollLeft) <= 1) return
        const to = scrollerIn(other)
        if (!to) return
        const next = matchedScroll(from, to)
        if (Math.abs(next.top - to.scrollTop) <= 1 && Math.abs(next.left - to.scrollLeft) <= 1) return
        echo.set(to, next)
        to.scrollTop = next.top
        to.scrollLeft = next.left
      }
      const onWheel = (event: WheelEvent) => {
        if (event.ctrlKey || event.metaKey) return
        const own = scrollerIn(card)
        const to = scrollerIn(other)
        if (own && to && own.scrollHeight <= own.clientHeight) to.scrollTop += event.deltaY
      }
      // The page is drawn in frames, and a wheel over a frame is only heard inside it.
      const frames = new Set<Document>()
      const listen = (frame: HTMLIFrameElement) => {
        const inside = frame.contentDocument
        if (!inside || frames.has(inside)) return
        frames.add(inside)
        inside.addEventListener("wheel", onWheel, { passive: true })
      }
      const onLoad = (event: Event) => {
        if (event.target instanceof HTMLIFrameElement) listen(event.target)
      }
      card.querySelectorAll("iframe").forEach(listen)
      card.addEventListener("load", onLoad, true)
      card.addEventListener("scroll", onScroll, true)
      card.addEventListener("wheel", onWheel, { passive: true })
      return () => {
        for (const inside of frames) inside.removeEventListener("wheel", onWheel)
        card.removeEventListener("load", onLoad, true)
        card.removeEventListener("scroll", onScroll, true)
        card.removeEventListener("wheel", onWheel)
      }
    }

    const unlinkA = link(a, b)
    const unlinkB = link(b, a)
    return () => {
      unlinkA()
      unlinkB()
    }
  }, [first, second, enabled])
}
