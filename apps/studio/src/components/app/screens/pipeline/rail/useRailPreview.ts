import { useCallback, useEffect, useRef, useState, type RefObject } from "react"

export interface RailPreviewTiming {
  /** Rest on a row before the card opens. */
  openMs: number
  /** Time off the row (and off the card) before it closes. */
  closeMs: number
  /** With a card open, the next row's card takes its place at once. */
  swap: boolean
  /** Keyboard focus on a row opens the card too, after the same rest. */
  onFocus: boolean
}

export interface RailPreviewState {
  key: string
  rect: DOMRect
  leaving: boolean
}

/** The rail's own card (left-rail design §2.7). */
export const RAIL_CARD_TIMING: RailPreviewTiming = { openMs: 350, closeMs: 140, swap: false, onFocus: false }
const FADE_MS = 140
const SCROLL_REST_MS = 250
/** Moving with the keys scrolls the list to the new row: its card follows the row instead of closing. */
const FOCUS_SCROLL_MS = 300

/**
 * When the card beside a rail row is open: rest on a row, leave it, keyboard focus, `Space`, scrolling. `off` keeps it
 * closed (Storyboard while the canvas compares with the PDF).
 */
export function useRailPreview({ openMs, closeMs, swap, onFocus }: RailPreviewTiming, off: boolean) {
  const [preview, setPreview] = useState<RailPreviewState | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrolledAt = useRef(-Infinity)
  const inCard = useRef(false)
  const focused = useRef<{ element: HTMLElement; at: number } | null>(null)
  const cardRef: RefObject<HTMLDivElement | null> = useRef(null)
  const openKey = preview && !preview.leaving ? preview.key : null
  const openRef = useRef(openKey)
  openRef.current = openKey

  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }, [])
  useEffect(() => stop, [stop])

  /** Closes now, with nothing left waiting to open. */
  const dismiss = useCallback(() => {
    stop()
    inCard.current = false
    setPreview(null)
  }, [stop])
  useEffect(() => {
    if (off) dismiss()
  }, [off, dismiss])

  // Escape closes the card first, wherever the focus is; whatever else Escape does waits for the next press.
  useEffect(() => {
    if (!openKey) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      dismiss()
    }
    document.addEventListener("keydown", onKey, true)
    return () => document.removeEventListener("keydown", onKey, true)
  }, [openKey, dismiss])

  const fadeOut = useCallback(() => {
    stop()
    setPreview((current) => (current ? { ...current, leaving: true } : null))
    timer.current = setTimeout(() => setPreview(null), FADE_MS)
  }, [stop])

  const rest = useCallback(
    (key: string, element: HTMLElement, byFocus = false) => {
      if (off) return
      stop()
      focused.current = byFocus ? { element, at: performance.now() } : null
      const open = () => {
        if (!element.isConnected) return
        // Rows passing under the pointer while the list scrolls open nothing. (The keys scroll the list themselves.)
        if (!byFocus && performance.now() - scrolledAt.current < SCROLL_REST_MS) return
        setPreview({ key, rect: element.getBoundingClientRect(), leaving: false })
      }
      if (swap && openRef.current) open()
      else timer.current = setTimeout(open, openMs)
    },
    [off, stop, swap, openMs],
  )
  const hover = useCallback(
    (key: string | null, element: HTMLElement | null) => {
      if (key && element) {
        rest(key, element)
        return
      }
      stop()
      timer.current = setTimeout(() => {
        if (!inCard.current) fadeOut()
      }, closeMs)
    },
    [rest, stop, closeMs, fadeOut],
  )
  const focus = useCallback(
    (key: string, element: HTMLElement) => {
      // A click focuses the row too: only focus the keyboard put there opens the card.
      // eslint-disable-next-line lingui/no-unlocalized-strings -- a CSS selector
      if (onFocus && element.matches(":focus-visible")) rest(key, element, true)
    },
    [onFocus, rest],
  )
  const toggle = useCallback(
    (key: string, element: HTMLElement) => {
      if (off) return
      stop()
      setPreview((current) => (current && current.key === key && !current.leaving ? null : { key, rect: element.getBoundingClientRect(), leaving: false }))
    },
    [off, stop],
  )
  const scrolled = useCallback(() => {
    scrolledAt.current = performance.now()
    if (!openRef.current) return
    const row = focused.current
    if (row && row.element.isConnected && performance.now() - row.at < FOCUS_SCROLL_MS) {
      const rect = row.element.getBoundingClientRect()
      setPreview((current) => (current ? { ...current, rect } : null))
    } else fadeOut()
  }, [fadeOut])
  const enterCard = useCallback(() => {
    inCard.current = true
    stop()
  }, [stop])
  const leaveCard = useCallback(() => {
    inCard.current = false
    hover(null, null)
  }, [hover])

  return { preview, cardRef, hover, focus, toggle, scrolled, dismiss, enterCard, leaveCard }
}
