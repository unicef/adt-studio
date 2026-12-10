import { useEffect, useLayoutEffect, useRef } from "react"
import { overlayOpen } from "../../shared/usePageDetailKeys"
import { typing } from "../../extract/prune-review/step/useReviewSession"
import type { CheckNav } from "../../shared/page-view/checkNav"
import type { PartsPage } from "./usePartsPage"

export interface SectionKeysState {
  data: PartsPage
  nav: CheckNav
  focus: number | null
  setFocus: (index: number | null) => void
  setKindMenu: (index: number | null) => void
  seam: { part: number; before: number } | null
  setSeam: (seam: { part: number; before: number } | null) => void
  editPart: (index: number) => void
  split: (index: number, before: number) => void
}

/**
 * Keys of the Sectioning page view (design §3): ↑ ↓ parts (or the split seam once S has put it on a part), T kind
 * menu, L leave out / put back (Keep it out on an open decision), K the decision's first answer, S split (S again or
 * Enter splits, Esc cancels), J / ⇧J join with the next / previous part, E edit text and roles, Z undo, N next to
 * check. ← → and Esc (with no seam) stay with the page nav. Off while typing or with a dialog or menu open. Z also
 * takes back the last decision ("Keep it out"), and with changes waiting for Apply, the last of them.
 */
export function useSectionKeys(enabled: boolean, current: SectionKeysState) {
  const state = useRef(current)
  // Where the side column was scrolled when S put the split line on, so Esc puts it back (NF03).
  const scrollMemo = useRef<{ node: HTMLElement; top: number } | null>(null)
  useLayoutEffect(() => {
    state.current = current
  })
  useEffect(() => {
    if (!enabled) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || typing(event.target) || overlayOpen()) return
      const { data, nav, focus, setFocus, setKindMenu, seam, setSeam, editPart, split } = state.current
      const key = event.key.toLowerCase()
      const mod = event.metaKey || event.ctrlKey
      if (mod && key !== "z") return
      const count = data.parts.length
      const at = focus ?? 0
      const part = data.parts[at]
      const open = data.questions.find((question) => question.state === "open") ?? null
      const consume = () => {
        event.preventDefault()
        event.stopPropagation()
      }
      if (seam) {
        const blocks = data.parts[seam.part]?.blocks.length ?? 0
        if (key === "arrowdown" || key === "arrowup") {
          consume()
          const before = key === "arrowdown" ? Math.min(blocks - 1, seam.before + 1) : Math.max(1, seam.before - 1)
          setSeam({ ...seam, before })
          return
        }
        if (key === "enter" || key === "s") {
          consume()
          setSeam(null)
          split(seam.part, seam.before)
          return
        }
        if (key === "escape") {
          consume()
          setSeam(null)
          // The folded split line must not keep the focus (its "Split here" pill would sit over the rows, still armed):
          // back to the part's kind button, and the column back where it was (NF03). A split list in a menu gives the
          // focus back to its own trigger.
          const active = document.activeElement as HTMLElement | null
          if (active?.closest("[data-radix-popper-content-wrapper]")) return
          kindButton(seam.part)?.focus({ preventScroll: true })
          const memo = scrollMemo.current
          scrollMemo.current = null
          if (memo?.node.isConnected) memo.node.scrollTop = memo.top
          return
        }
      }
      if (key === "arrowdown" || key === "arrowup") {
        if (count === 0) return
        consume()
        setFocus(key === "arrowdown" ? Math.min(count - 1, focus == null ? 0 : focus + 1) : Math.max(0, focus == null ? 0 : focus - 1))
        return
      }
      if (mod) {
        consume()
        data.actions.undoLast()
        return
      }
      switch (key) {
        case "t":
          if (!part) return
          consume()
          setFocus(at)
          setKindMenu(at)
          return
        case "l":
          if (open && open.kind !== "failed") {
            consume()
            data.actions.keepAsIs(open.kind)
          } else if (part && !data.lock) {
            consume()
            data.actions.toggleOut(at)
          }
          return
        case "k":
          if (!open) return
          if (open.kind === "out" && !data.lock) {
            consume()
            // The decision's first answer: the one-step split when there is one, else the whole page.
            if (data.fix) data.actions.splitIntoBook()
            else data.actions.putAllIn()
          } else if (open.kind === "other") {
            consume()
            const other = data.parts.find((candidate) => candidate.section.sectionType === "other")?.index ?? 0
            setFocus(other)
            setKindMenu(other)
          }
          return
        case "s":
          if (!part || part.blocks.length < 2 || data.lock) return
          consume()
          {
            const node = scrollParent(kindButton(at))
            scrollMemo.current = node ? { node, top: node.scrollTop } : null
          }
          setFocus(at)
          setSeam({ part: at, before: part.seam ?? 1 })
          return
        case "j":
          if (!part || data.lock) return
          consume()
          data.actions.join(at, event.shiftKey ? "prev" : "next")
          return
        case "e":
          if (!part) return
          consume()
          editPart(at)
          return
        case "z":
          consume()
          data.actions.undoLast()
          return
        case "n":
          if (!nav.nextToCheck) return
          consume()
          nav.goTo(nav.nextToCheck.pageId)
          return
      }
    }
    // Capture: a key this view uses (Esc with the split line on, SF02) is handled before the page nav's own keys.
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [enabled])
}

const kindButton = (index: number) => document.querySelector<HTMLElement>(`[data-section-page] [data-kind-button="${index}"]`)

function scrollParent(node: HTMLElement | null): HTMLElement | null {
  for (let parent = node?.parentElement ?? null; parent; parent = parent.parentElement) {
    const overflow = getComputedStyle(parent).overflowY
    if ((overflow === "auto" || overflow === "scroll") && parent.scrollHeight > parent.clientHeight) return parent
  }
  return null
}
