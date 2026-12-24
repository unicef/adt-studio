import { useEffect, useRef, type RefObject } from "react"

interface Focused {
  element: HTMLElement
  /** The text it belongs to. */
  row: string | null
  /** Undo and Try again: the person is still on that text, whatever it needs. */
  stays: boolean
  inList: boolean
}

const gone = (element: HTMLElement) => !element.isConnected || element.closest("[hidden]") !== null
const lost = () => !document.activeElement || document.activeElement === document.body

/**
 * Keep, Update and Undo take their own button away. The keyboard then goes to the text it was in or, when that one is
 * settled, to the next text of the page that needs the person, else to the title of the list under the page: never
 * back to the top of the window. `rows` are the page's texts in order, `needs` the ones that need the person.
 */
export function useKeepFocus(root: RefObject<HTMLElement | null>, rows: readonly string[], needs: ReadonlySet<string>) {
  const now = useRef({ rows, needs })
  now.current = { rows, needs }
  useEffect(() => {
    const box = root.current
    if (!box) return
    let last: Focused | null = null
    /** Where the keyboard waits while its button is off: a button that is off loses the focus. */
    let waiting: HTMLElement | null = null
    const textAt = (key: string) => box.querySelector<HTMLElement>(`[data-text-row="${CSS.escape(key)}"]`)
    const nextPlace = ({ row, stays, inList }: Focused) => {
      const { rows, needs } = now.current
      if (inList) return box.querySelector<HTMLElement>('[data-need] button[tabindex="0"]')
      if (row === null) return null
      if (stays || needs.has(row)) return textAt(row)
      const at = rows.indexOf(row)
      const next = [...rows.slice(at + 1), ...rows.slice(0, Math.max(0, at))].find((key) => needs.has(key))
      return next ? textAt(next) : null
    }
    const check = () => {
      if (!last || !(lost() || (waiting && document.activeElement === waiting))) return
      const { element } = last
      if (gone(element)) {
        const place = nextPlace(last) ?? box.querySelector<HTMLElement>("[data-need-title]") ?? (last.row === null ? null : textAt(last.row))
        last = null
        waiting = null
        place?.focus()
      } else if (element instanceof HTMLButtonElement) {
        if (!element.disabled) {
          if (waiting) element.focus()
        } else if (!waiting) {
          waiting = (last.row === null ? null : textAt(last.row)) ?? box.querySelector<HTMLElement>("[data-need-title]")
          waiting?.focus()
        }
      }
    }
    const onFocus = ({ target }: FocusEvent) => {
      const element = target as HTMLElement
      if (!box.contains(element) || element === waiting) return
      waiting = null
      last = {
        element,
        row: element.closest<HTMLElement>("[data-text-row]")?.dataset.textRow ?? null,
        stays: element.closest("[data-stays]") !== null,
        inList: element.closest("[data-need]") !== null,
      }
    }
    // A dialog that closes gives the focus back to its button, which may be gone.
    const onBlur = () => window.setTimeout(check)
    const onPointer = ({ target }: PointerEvent) => {
      if (last && !last.element.contains(target as Node)) last = null
    }
    const observer = new MutationObserver(check)
    observer.observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden"] })
    document.addEventListener("focusin", onFocus)
    document.addEventListener("focusout", onBlur)
    document.addEventListener("pointerdown", onPointer, true)
    return () => {
      observer.disconnect()
      document.removeEventListener("focusin", onFocus)
      document.removeEventListener("focusout", onBlur)
      document.removeEventListener("pointerdown", onPointer, true)
    }
  }, [root])
}
