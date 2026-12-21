import { useEffect, useRef } from "react"

export interface RunGridState {
  /** The stage is queued or running. */
  active: boolean
  /** The stage's last run finished well. */
  done: boolean
  /** The page list already has something this stage made. */
  hasOutput: boolean
  /** When the page list was last read, and whether that read failed. */
  readAt: number
  readFailed: boolean
}

/**
 * Whether Extract or Sectioning shows its grid for a run that has saved nothing yet (board card 6): from the press on,
 * and after a good end until the page list has been read again (the first pages can arrive after the "done"). A run
 * that fails or is cancelled before its first page goes back to the landing, which says so.
 */
export function useRunGrid({ active, done, hasOutput, readAt, readFailed }: RunGridState): boolean {
  const wasActive = useRef(active)
  const endedAt = useRef<number | null>(null)
  if (active) endedAt.current = null
  else if (wasActive.current) endedAt.current = Date.now()

  const settling = !active && done && !hasOutput && !readFailed && endedAt.current !== null && readAt <= endedAt.current
  const shown = active || settling

  // Back on the landing, the meter and its Cancel are gone: the focus it had goes to the landing's button.
  const wasShown = useRef(shown)
  useEffect(() => {
    const back = wasShown.current && !shown && !hasOutput
    wasShown.current = shown
    if (!back || (document.activeElement && document.activeElement !== document.body)) return
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-run-primary], [data-outcome-primary] button")?.focus({ preventScroll: true }))
  }, [shown, hasOutput])

  useEffect(() => {
    wasActive.current = active
  }, [active])
  return shown
}
