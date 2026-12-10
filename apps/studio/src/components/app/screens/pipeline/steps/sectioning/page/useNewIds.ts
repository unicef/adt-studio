import { useState } from "react"

/**
 * Whether an id came after the first render: a part made by a split mounts with an enter animation, the parts that
 * were there when the page opened never animate. (The animation plays once, when the element mounts.)
 */
export function useIsNew(ids: readonly string[]): (id: string) => boolean {
  const [initial] = useState(() => new Set(ids))
  return (id) => !initial.has(id)
}
