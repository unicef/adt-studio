import { useEffect, useState } from "react"
import { rememberStatusLine, rememberedStatusLine, shownStatusLine, type StatusLineValues } from "./statusMemory"

/**
 * The status line's counts as they should be drawn: the live ones once known, else what this stage showed last time
 * (`statusMemory`), else unknown. Known values are remembered for the next visit or reload.
 */
export function useStatusLineMemory(label: string, slug: string, live: StatusLineValues): StatusLineValues {
  const [remembered] = useState(() => rememberedStatusLine(label, slug))
  const { toCheck, notes } = live
  useEffect(() => {
    rememberStatusLine(label, slug, { toCheck, notes })
  }, [label, slug, toCheck, notes])
  return shownStatusLine(live, remembered)
}
