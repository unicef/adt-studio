import { useMemo, useRef } from "react"

/**
 * Stable membership (results design §2.2): an item that stops matching the active filter because you just
 * changed it stays where it is, showing its new state, until the filter itself changes.
 */
export function useStableMembership<T>(all: readonly T[], matching: readonly T[], filterKey: string, keyOf: (item: T) => string): T[] {
  const memory = useRef<{ key: string; shown: Set<string> }>({ key: filterKey, shown: new Set() })
  if (memory.current.key !== filterKey) memory.current = { key: filterKey, shown: new Set() }
  return useMemo(() => {
    const shown = memory.current.shown
    const now = new Set(matching.map(keyOf))
    const out = all.filter((item) => {
      const key = keyOf(item)
      return now.has(key) || shown.has(key)
    })
    for (const item of out) shown.add(keyOf(item))
    return out
  }, [all, matching, keyOf, filterKey])
}
