import { useEffect, useLayoutEffect, useRef } from "react"
import { overlayOpen } from "../../shared/usePageDetailKeys"
import { typing } from "../prune-review/step/useReviewSession"
import type { CheckNav } from "../../shared/page-view/checkNav"
import type { PageCheck } from "./usePageCheck"

/** The pictures in key order (design §2.5): to check first, then kept, then looks right. */
export function focusOrder(check: PageCheck): string[] {
  return [...check.toCheck.map((entry) => entry.item.imageId), ...check.kept.map((entry) => entry.imageId), ...check.others.map((other) => other.entry.imageId)]
}

/**
 * Keys of the page view (design §2.5): ↑ ↓ move between pictures, K keeps, L leaves out, Z / ⌘Z undoes, N goes
 * to the next page to check, A asks the AI. ← → and Esc stay with the page nav. Off while typing or with a dialog.
 */
export function useCheckKeys({ enabled, check, nav, focusId, setFocusId }: { enabled: boolean; check: PageCheck; nav: CheckNav; focusId: string | null; setFocusId: (id: string | null) => void }) {
  const state = useRef({ check, nav, focusId, setFocusId })
  useLayoutEffect(() => {
    state.current = { check, nav, focusId, setFocusId }
  })
  useEffect(() => {
    if (!enabled) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || typing(event.target) || overlayOpen()) return
      const { check, nav, focusId, setFocusId } = state.current
      const key = event.key.toLowerCase()
      const mod = event.metaKey || event.ctrlKey
      if (mod && key !== "z") return
      const order = focusOrder(check)
      const at = focusId ? order.indexOf(focusId) : -1
      const toCheck = check.toCheck.find((entry) => entry.item.imageId === focusId) ?? check.toCheck.find((entry) => entry.decision === null) ?? null
      const kept = check.kept.find((entry) => entry.imageId === focusId) ?? null
      const consume = () => {
        event.preventDefault()
        event.stopPropagation()
      }
      if (key === "arrowdown" || key === "arrowup") {
        if (order.length === 0) return
        consume()
        const next = key === "arrowdown" ? Math.min(order.length - 1, at + 1) : Math.max(0, at < 0 ? 0 : at - 1)
        setFocusId(order[next])
        return
      }
      if (key === "k" && !mod) {
        if (toCheck && toCheck.decision === null && !check.blocked) {
          consume()
          check.keep(toCheck.item)
        }
        return
      }
      if (key === "l" && !mod) {
        if (kept && focusId === kept.imageId) {
          consume()
          check.leaveOutKept(kept)
        } else if (toCheck && toCheck.decision === null) {
          consume()
          check.leaveOut(toCheck.item)
        }
        return
      }
      if (key === "z") {
        consume()
        check.undoLast()
        return
      }
      if (key === "n" && !mod && nav.nextToCheck) {
        consume()
        nav.goTo(nav.nextToCheck.pageId)
        return
      }
      if (key === "a" && !mod && check.ai.canAsk) {
        consume()
        check.ai.ask()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [enabled])
}
