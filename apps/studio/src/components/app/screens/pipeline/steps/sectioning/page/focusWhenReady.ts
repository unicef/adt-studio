/** Focus inside a dialog or a menu is not a place the page view's own focus moves compete with. */
export const OVERLAY = "[role='dialog'],[role='alertdialog'],[data-radix-popper-content-wrapper]" // eslint-disable-line lingui/no-unlocalized-strings -- CSS selector

/** The focus is nowhere useful: on the page body, on a removed element, or still in a closed overlay. */
export function focusLost(): boolean {
  const active = document.activeElement
  return !active || active === document.body || !active.isConnected || !!active.closest(OVERLAY)
}

/**
 * Give the focus to `pick()` once it can take it (NF02): a save keeps buttons disabled for a moment, and a disabled
 * button silently refuses focus. Tries each frame for up to `ms`, and stops as soon as the focus is somewhere useful
 * (the user or another part of the view moved it). Returns a cancel function.
 */
export function focusWhenReady(pick: () => HTMLElement | null, ms = 4000): () => void {
  const until = performance.now() + ms
  let frame = 0
  const tick = () => {
    if (!focusLost()) return
    const target = pick()
    if (target && !(target as HTMLButtonElement).disabled) {
      target.focus()
      return
    }
    if (performance.now() < until) frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(frame)
}
