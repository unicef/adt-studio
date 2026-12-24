import { useEffect, useRef } from "react"

/**
 * As develop: opening the screen checks the book as it is now, once, so a fixed problem isn't still listed. An unchanged
 * book answers at once from its last build. The first check stays with the start page's button.
 */
export function useCheckOnOpen(ready: boolean, check: () => void): void {
  const checked = useRef(false)
  useEffect(() => {
    if (!ready || checked.current) return
    checked.current = true
    check()
  }, [ready, check])
}
