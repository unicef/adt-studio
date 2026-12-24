import { useEffect, useRef, type RefObject } from "react"
import { useAnnouncer } from "@/components/a11y/LiveRegionAnnouncer"

/**
 * When the page changes state, what had the focus is often gone (the button that chose the file, the import button).
 * The focus goes to the new state's heading, which is read with its description. Someone working elsewhere, such as in
 * the sidebar, keeps the focus and hears the same words.
 */
export function useStateFocus(root: RefObject<HTMLElement | null>, state: string) {
  const { announce } = useAnnouncer()
  const last = useRef(state)
  useEffect(() => {
    if (last.current === state) return
    last.current = state
    const heading = root.current?.querySelector<HTMLElement>("[data-import-focus]")
    if (!heading) return
    const active = document.activeElement
    if (!active || active === document.body || root.current?.contains(active)) {
      heading.focus()
      return
    }
    const note = document.getElementById(heading.getAttribute("aria-describedby") ?? "")
    announce([heading.textContent, note?.textContent].filter(Boolean).join(". "))
  }, [root, state, announce])
}
