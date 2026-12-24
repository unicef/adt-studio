import { useCallback, useState } from "react"

/**
 * Most windows open without a Radix trigger, so Radix has nothing to give the focus back to and it falls to the page
 * body. This remembers what had the focus when the window opened (for an item of a menu, gone by then, the menu's own
 * button) and returns the content's `onCloseAutoFocus`. A window's own handler wins when it calls `preventDefault`.
 */
export function useFocusOpener(own?: (event: Event) => void) {
  // Read while the content renders for the first time: before it takes the focus.
  const [opener] = useState(() => {
    if (typeof document === "undefined") return null
    const active = document.activeElement as HTMLElement | null
    const menuButton = active?.closest("[role=menu]")?.getAttribute("aria-labelledby")
    const from = (menuButton ? document.getElementById(menuButton) : null) ?? active
    return from === document.body ? null : from
  })
  return useCallback(
    (event: Event) => {
      own?.(event)
      if (event.defaultPrevented || !opener?.isConnected) return
      event.preventDefault()
      opener.focus({ preventScroll: true })
    },
    [own, opener],
  )
}
