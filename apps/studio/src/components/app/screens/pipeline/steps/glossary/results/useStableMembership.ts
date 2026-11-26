import { useMemo, useRef } from "react"

/**
 * Stable membership (results design §2.2): an item you change so that it no longer matches the active filter
 * or search stays where it is until the filter changes, showing its new state; nothing jumps away under the
 * pointer. Items that start matching are added. `filterKey` names the filter, search and scope in force.
 */
export function useStableMembership<T>(items: readonly T[], keyOf: (item: T) => string, matches: (item: T) => boolean, filterKey: string): T[] {
  const members = useRef<{ key: string; keys: Set<string> }>({ key: "", keys: new Set() })
  return useMemo(() => {
    if (members.current.key !== filterKey) members.current = { key: filterKey, keys: new Set() }
    const keys = members.current.keys
    const shown: T[] = []
    for (const item of items) {
      const key = keyOf(item)
      if (matches(item)) keys.add(key)
      if (keys.has(key)) shown.push(item)
    }
    return shown
  }, [items, keyOf, matches, filterKey])
}
