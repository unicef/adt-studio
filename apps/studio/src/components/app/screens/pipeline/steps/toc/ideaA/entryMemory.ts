/**
 * How many entries the book's table of contents had the last time it was shown, so its placeholder draws that many
 * rows (a 1-entry contents no longer loads on 12 rows that collapse to one). UI memory per browser, not book data.
 */
const KEY = "adt.toc-entries."
const MAX_ROWS = 12
const FIRST_ROWS = 3

type Store = Pick<Storage, "getItem" | "setItem">

function defaultStore(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage
  } catch {
    return null
  }
}

export function rememberEntryCount(label: string, count: number, store: Store | null = defaultStore()): void {
  if (!store || !label || !Number.isInteger(count) || count < 0) return
  try {
    if (store.getItem(KEY + label) !== String(count)) store.setItem(KEY + label, String(count))
  } catch {
    return
  }
}

export function rememberedEntryCount(label: string, store: Store | null = defaultStore()): number | null {
  if (!store || !label) return null
  try {
    const value = Number(store.getItem(KEY + label))
    return store.getItem(KEY + label) !== null && Number.isInteger(value) && value >= 0 ? value : null
  } catch {
    return null
  }
}

/** Rows the outline placeholder draws: the remembered count (at least 1, at most 12), else a few. */
export function placeholderRows(remembered: number | null): number {
  if (remembered === null) return FIRST_ROWS
  return Math.min(MAX_ROWS, Math.max(1, remembered))
}

/** The book of the screen being opened, from the path (`/pipeline/<label>/…`), for placeholders drawn before any data. */
export function bookOfPath(pathname: string): string {
  const segment = pathname.split("/")[2] ?? ""
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}
