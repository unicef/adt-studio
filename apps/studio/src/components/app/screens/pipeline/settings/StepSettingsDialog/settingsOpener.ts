/** The element focus should return to when the dialog closes: the focused control, or the trigger of the popover it sits in. */
export function settingsOpener(active: Element | null): HTMLElement | null {
  if (!(active instanceof HTMLElement) || active === document.body) return null
  const popper = active.closest("[data-radix-popper-content-wrapper]")
  if (!popper) return active
  const contentId = popper.firstElementChild?.id
  const trigger = contentId ? document.querySelector(`[aria-controls="${CSS.escape(contentId)}"]`) : null
  return trigger instanceof HTMLElement ? trigger : null
}

const REDRAW_MS = 2000

/** The canvas's Settings button. */
export const STORYBOARD_SETTINGS_BUTTON_ID = "storyboard-settings-button"

/**
 * Focus goes back to the control that opened the dialog. The Storyboard is drawn again when its settings open and when
 * they close, so its button is a new one with the same id, a moment later: it gets the focus unless the person moved it
 * meanwhile.
 */
export function focusOpener(opener: HTMLElement | null, id: string): void {
  if (opener?.isConnected) return opener.focus()
  const started = performance.now()
  const look = () => {
    if (document.activeElement && document.activeElement !== document.body) return
    const again = document.getElementById(id)
    if (again) again.focus()
    else if (performance.now() - started < REDRAW_MS) requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
}
