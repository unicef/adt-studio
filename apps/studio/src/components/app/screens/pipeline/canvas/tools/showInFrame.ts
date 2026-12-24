import type { BookPreviewFrameHandle } from "@/components/pipeline/stages/storyboard/components/BookPreviewFrame"
import { scrollBehavior } from "@/lib/utils"

const TICK_MS = 120
const GIVE_UP_AFTER = 40

function scrollerOf(element: Element): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight) return parent
  }
  return null
}

/** Scrolls the canvas to an element that was just put on the page, once it is drawn at its size. Returns the way to stop. */
export function showInFrame(frame: () => BookPreviewFrameHandle | null, dataId: string): () => void {
  let tries = 0
  let last: number | null = null
  const timer = window.setInterval(() => {
    if (++tries > GIVE_UP_AFTER) return window.clearInterval(timer)
    const doc = frame()?.getDocument()
    const element = doc?.querySelector<HTMLElement>(`[data-id="${CSS.escape(dataId)}"]`)
    const box = doc?.defaultView?.frameElement
    if (!doc || !element || !box || (element.tagName === "IMG" && !(element as HTMLImageElement).complete)) return
    const scroller = scrollerOf(box)
    if (!scroller) return
    // The frame is drawn smaller than its page: its own measures are turned into the canvas's.
    const outer = box.getBoundingClientRect()
    const scale = outer.width / (box as HTMLElement).offsetWidth || 1
    const top = scroller.scrollTop + outer.top + element.getBoundingClientRect().top * scale - scroller.getBoundingClientRect().top
    // The page still grows while its pictures come in.
    if (last === null || Math.abs(top - last) > 2) {
      last = top
      return
    }
    window.clearInterval(timer)
    scroller.scrollTo({ top: Math.max(0, top - scroller.clientHeight / 4), behavior: scrollBehavior() })
  }, TICK_MS)
  return () => window.clearInterval(timer)
}
