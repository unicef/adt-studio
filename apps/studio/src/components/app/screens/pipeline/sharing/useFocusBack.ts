import { useCallback, useLayoutEffect, useRef, type RefObject } from "react"

/**
 * The windows of Sharing are opened from several places, so none has a trigger to give the focus back to. It goes to
 * what had it when the first one opened, or, when that is gone (a menu item, a button of a link that was stopped), to
 * the last button of `actions`, which is always there.
 */
export function useFocusBack(open: boolean, actions: RefObject<HTMLElement | null>) {
  const opener = useRef<HTMLElement | null>(null)
  const isOpen = useRef(open)
  // Before the window takes the focus.
  useLayoutEffect(() => {
    if (open && !isOpen.current) opener.current = document.activeElement as HTMLElement | null
    isOpen.current = open
  }, [open])
  const focusBack = useCallback(
    (event: Event) => {
      event.preventDefault()
      // One window gave way to the other, which has the focus now.
      if (isOpen.current) return
      const from = opener.current
      if (from?.isConnected && from !== document.body && !from.closest("[role=menu]")) from.focus()
      else [...(actions.current?.querySelectorAll("button") ?? [])].at(-1)?.focus()
    },
    [actions],
  )
  /** The opener is about to go: stopping the link takes its buttons away. */
  const openerGoes = useCallback(() => {
    opener.current = null
  }, [])
  return { focusBack, openerGoes }
}
