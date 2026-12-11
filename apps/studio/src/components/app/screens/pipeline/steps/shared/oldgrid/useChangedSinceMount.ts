import { useState } from "react"

/**
 * Whether `value` has changed since this component mounted. A count or icon that animates its changes uses it so it
 * does not also animate when it first appears (a stage change mounts the whole line again).
 */
export function useChangedSinceMount(value: unknown): boolean {
  const [seen, setSeen] = useState({ value, changed: false })
  const differs = !Object.is(seen.value, value)
  if (differs) setSeen({ value, changed: true })
  return seen.changed || differs
}
