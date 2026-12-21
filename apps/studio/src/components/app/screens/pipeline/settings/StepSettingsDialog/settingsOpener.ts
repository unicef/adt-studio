/** The element focus should return to when the dialog closes: the focused control, or the trigger of the popover it sits in. */
export function settingsOpener(active: Element | null): HTMLElement | null {
  if (!(active instanceof HTMLElement) || active === document.body) return null
  const popper = active.closest("[data-radix-popper-content-wrapper]")
  if (!popper) return active
  const contentId = popper.firstElementChild?.id
  const trigger = contentId ? document.querySelector(`[aria-controls="${CSS.escape(contentId)}"]`) : null
  return trigger instanceof HTMLElement ? trigger : null
}
