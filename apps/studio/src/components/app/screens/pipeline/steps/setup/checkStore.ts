import { useCallback } from "react"
import { createPersistentStore } from "@/hooks/create-persistent-store"

/**
 * What a person decided on Extract and Sectioning checks (extract-sectioning design §2.2, §8.5), per book.
 * Remembered **per browser** (localStorage): the design's default while the user decides between this and a
 * field on the book (design §10.3). The `?` help says so ("checks are remembered on this computer").
 */
export interface BookChecks {
  /** Spread leads the person kept as two pages. */
  spreadsKept: number[]
  /** Spread leads the person joined here (so a joined pair stays a done check, not a vanished one). */
  spreadsJoined: number[]
  /** Pages read from their picture whose text the person confirmed (or edited). */
  textOk: string[]
  /** Left-out picture keys (`pageId/imageId`) the person chose to keep out. */
  picturesKeptOut: string[]
  /** Pages the person chose to leave out of the book on purpose (Sectioning). */
  pagesLeftOut: string[]
}

const EMPTY: BookChecks = { spreadsKept: [], spreadsJoined: [], textOk: [], picturesKeptOut: [], pagesLeftOut: [] }

function isRecord(value: unknown): value is Record<string, BookChecks> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

const store = createPersistentStore<Record<string, BookChecks>>("adt.setup.checks", {}, isRecord)

export type CheckListKey = keyof BookChecks

/** The store's lists by name (so callers never spell them). */
/* eslint-disable lingui/no-unlocalized-strings -- storage keys, not UI text */
export const LISTS = {
  spreadsKept: "spreadsKept",
  spreadsJoined: "spreadsJoined",
  textOk: "textOk",
  picturesKeptOut: "picturesKeptOut",
  pagesLeftOut: "pagesLeftOut",
} as const satisfies Record<CheckListKey, CheckListKey>
/* eslint-enable lingui/no-unlocalized-strings */

export interface CheckStore {
  checks: BookChecks
  has: <K extends CheckListKey>(key: K, value: BookChecks[K][number]) => boolean
  add: <K extends CheckListKey>(key: K, value: BookChecks[K][number]) => void
  remove: <K extends CheckListKey>(key: K, value: BookChecks[K][number]) => void
}

export function useCheckStore(label: string): CheckStore {
  const [all, setAll] = store.use()
  const checks = { ...EMPTY, ...(all[label] ?? {}) }
  const update = useCallback(
    (change: (previous: BookChecks) => BookChecks) => setAll((previous) => ({ ...previous, [label]: change({ ...EMPTY, ...(previous[label] ?? {}) }) })),
    [label, setAll],
  )
  const add = useCallback(
    <K extends CheckListKey>(key: K, value: BookChecks[K][number]) =>
      update((previous) => ((previous[key] as unknown[]).includes(value) ? previous : { ...previous, [key]: [...previous[key], value] })),
    [update],
  )
  const remove = useCallback(
    <K extends CheckListKey>(key: K, value: BookChecks[K][number]) => update((previous) => ({ ...previous, [key]: (previous[key] as unknown[]).filter((entry) => entry !== value) })),
    [update],
  )
  const has = <K extends CheckListKey>(key: K, value: BookChecks[K][number]) => (checks[key] as unknown[]).includes(value)
  return { checks, has, add, remove }
}
