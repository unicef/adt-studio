import { useCallback, useSyncExternalStore } from "react"
import type { RailFilterKey } from "./railModel"

/**
 * Query and filter of a rail, per book + stage, for the session (left-rail design §2.3): not in the URL, shared by
 * the rail and the Review desk header (embedded form), so there is only ever one search per screen.
 */
export interface RailStateValue {
  query: string
  filter: RailFilterKey
}

const EMPTY: RailStateValue = { query: "", filter: "all" }
const states = new Map<string, RailStateValue>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function update(key: string, patch: Partial<RailStateValue>) {
  const current = states.get(key) ?? EMPTY
  const next = { ...current, ...patch }
  if (next.query === current.query && next.filter === current.filter) return
  states.set(key, next)
  for (const listener of listeners) listener()
}

export interface RailState extends RailStateValue {
  setQuery: (query: string) => void
  setFilter: (filter: RailFilterKey) => void
}

export function useRailState(label: string, slug: string): RailState {
  const key = `${label}/${slug}`
  const value = useSyncExternalStore(
    subscribe,
    () => states.get(key) ?? EMPTY,
    () => EMPTY,
  )
  const setQuery = useCallback((query: string) => update(key, { query }), [key])
  const setFilter = useCallback((filter: RailFilterKey) => update(key, { filter }), [key])
  return { ...value, setQuery, setFilter }
}

/** Set a rail's filter from outside the rail (the outcome's "Show the 5", the out-of-date notice). */
export function setRailFilter(label: string, slug: string, filter: RailFilterKey) {
  update(`${label}/${slug}`, { filter })
}
