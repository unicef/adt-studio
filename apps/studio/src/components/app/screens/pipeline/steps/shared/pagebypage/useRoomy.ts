import { useSyncExternalStore } from "react"

/** Below this window width the page list starts folded to its 72 px rail (the person can open it again). */
// eslint-disable-next-line lingui/no-unlocalized-strings -- a media query, not UI text
const ROOMY = "(min-width: 1366px)"

function subscribeRoomy(onChange: () => void) {
  const query = window.matchMedia(ROOMY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

/** Whether the window is wide enough for the open page list. */
export function useRoomy(): boolean {
  return useSyncExternalStore(subscribeRoomy, () => window.matchMedia(ROOMY).matches, () => true)
}

/** The page-by-page grid's columns: the page list (open 232 px, folded 72 px) and the page groups. */
export const LIST_COLUMNS = { open: "grid-cols-[232px_minmax(0,1fr)]", folded: "grid-cols-[72px_minmax(0,1fr)]" } as const
