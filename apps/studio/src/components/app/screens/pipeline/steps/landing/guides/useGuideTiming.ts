import { useCallback, useEffect, useMemo, useRef, useState } from "react"

/** Rest on a setting before its guide opens, so passing over it on the way to the run button opens nothing. */
export const OPEN_MS = 300
/** Time off the setting (and off the guide) before it closes. */
export const CLOSE_MS = 280
/** Rest on another choice before the open guide shows it. */
export const SETTLE_MS = 150
/** The fade out. */
export const FADE_MS = 150

export interface GuideTarget {
  id: string
  /** The choice pointed at; null = the setting itself, which shows its current choice. */
  option: string | null
  /** The setting's element, which the guide stands beside. */
  anchor: HTMLElement
}

export interface OpenGuide extends GuideTarget {
  leaving: boolean
}

const same = (a: GuideTarget, b: GuideTarget) => a.id === b.id && a.option === b.option

/**
 * When the guide beside the settings is open, and for which choice. The mouse opens it after a rest and keyboard focus
 * at once; it closes when both are gone, or with Esc, and then that setting stays closed until the person has been
 * elsewhere. `off` keeps it closed (the settings are locked while the step runs).
 */
export function useGuideTiming(off: boolean) {
  const [open, setOpen] = useState<OpenGuide | null>(null)
  const openRef = useRef(open)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** The target that opens when the timer ends. */
  const pending = useRef<GuideTarget | null>(null)
  const dismissed = useRef<string | null>(null)
  const pointerInside = useRef(false)
  const movedRightAt = useRef(-Infinity)

  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    pending.current = null
  }, [])
  useEffect(() => stop, [stop])

  const set = useCallback((next: OpenGuide | null) => {
    openRef.current = next
    setOpen(next)
  }, [])
  const show = useCallback(
    (target: GuideTarget) => {
      stop()
      dismissed.current = null
      if (target.anchor.isConnected) set({ ...target, leaving: false })
    },
    [set, stop],
  )
  const close = useCallback(() => {
    stop()
    if (!openRef.current || openRef.current.leaving) return
    set({ ...openRef.current, leaving: true })
    timer.current = setTimeout(() => set(null), FADE_MS)
  }, [set, stop])
  const closeAfter = useCallback(
    (ms: number) => {
      stop()
      if (openRef.current && !openRef.current.leaving) timer.current = setTimeout(close, ms)
    },
    [close, stop],
  )

  useEffect(() => {
    if (!off) return
    stop()
    set(null)
  }, [off, set, stop])

  /** The mouse is over a setting, or over one of its choices. */
  const point = useCallback(
    (target: GuideTarget) => {
      pointerInside.current = true
      if (off || dismissed.current === target.id) return
      const now = openRef.current
      if (!now) {
        // Still resting on the same setting: keep the clock, take the latest choice.
        if (pending.current?.id === target.id) {
          pending.current = target
          return
        }
        stop()
        pending.current = target
        timer.current = setTimeout(() => pending.current && show(pending.current), OPEN_MS)
        return
      }
      if (same(now, target)) {
        if (now.leaving) show(target)
        else stop()
        return
      }
      const onItsWay = () => performance.now() - movedRightAt.current < SETTLE_MS
      if (now.id !== target.id && !onItsWay()) {
        show(target)
        return
      }
      if (pending.current && same(pending.current, target)) return
      // A pointer on its way to the guide crosses other choices: wait until it rests on one.
      stop()
      pending.current = target
      const settle = () => {
        timer.current = setTimeout(() => (onItsWay() ? settle() : show(target)), SETTLE_MS)
      }
      settle()
    },
    [off, show, stop],
  )

  /** Every move over the settings; only its direction matters here. */
  const moved = useCallback((dx: number, dy: number) => {
    if (dx > 0 && dx > Math.abs(dy)) movedRightAt.current = performance.now()
  }, [])

  /** The mouse left a setting or the guide. */
  const leave = useCallback(() => {
    pointerInside.current = false
    dismissed.current = null
    closeAfter(CLOSE_MS)
  }, [closeAfter])

  const enterGuide = useCallback(() => {
    pointerInside.current = true
    stop()
  }, [stop])

  /** `byKeyboard`: only the focus of the keyboard opens the guide; the focus of a click leaves it to the mouse. */
  const focus = useCallback(
    (target: GuideTarget, byKeyboard: boolean) => {
      if (off || dismissed.current === target.id) return
      if (byKeyboard) show(target)
      else if (openRef.current?.id === target.id && !openRef.current.leaving && !pending.current) stop()
    },
    [off, show, stop],
  )

  /** Focus left a setting. The next setting's focus comes right after and wins over this. */
  const blur = useCallback(() => {
    if (pointerInside.current) return
    dismissed.current = null
    closeAfter(0)
  }, [closeAfter])

  /** The setting is gone from the page. */
  const forget = useCallback(
    (id: string) => {
      if (pending.current?.id === id) stop()
      if (openRef.current?.id !== id) return
      stop()
      set(null)
    },
    [set, stop],
  )

  // Esc closes the guide wherever the focus is. An open menu or dialog takes its Esc first (it prevents the default).
  const isOpen = !!open && !open.leaving
  useEffect(() => {
    if (!isOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      event.preventDefault()
      dismissed.current = openRef.current?.id ?? null
      close()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [isOpen, close])

  return useMemo(
    () => ({ open, point, moved, leave, enterGuide, focus, blur, forget }),
    [open, point, moved, leave, enterGuide, focus, blur, forget],
  )
}

export type GuideTiming = ReturnType<typeof useGuideTiming>
