/**
 * What the old grid's status line last showed for a stage of a book ("2 to check", "Notes (1)"), so a reload or the
 * next visit draws the same line from its first frame while the live values load, instead of "all fine" first and
 * "2 to check" after. UI memory only (per browser, like `adt.stage-state.*`), never book data.
 */
const KEY = "adt.status-line."

export interface StatusLineMemory {
  toCheck?: number
  notes?: number
}

/** A value the line may not know yet: null until it is loaded (never shown as 0). */
export interface StatusLineValues {
  toCheck: number | null
  notes: number | null
}

type Store = Pick<Storage, "getItem" | "setItem">

function defaultStore(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage
  } catch {
    return null
  }
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined
}

function readBook(label: string, store: Store): Record<string, StatusLineMemory> {
  try {
    const raw = store.getItem(KEY + label)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === "object" ? (parsed as Record<string, StatusLineMemory>) : {}
  } catch {
    return {}
  }
}

export function rememberedStatusLine(label: string, slug: string, store: Store | null = defaultStore()): StatusLineMemory {
  if (!store) return {}
  const entry = readBook(label, store)[slug]
  if (!entry || typeof entry !== "object") return {}
  return { toCheck: count(entry.toCheck), notes: count(entry.notes) }
}

/** Saves the values that are known (null ones keep what was remembered). */
export function rememberStatusLine(label: string, slug: string, values: StatusLineValues, store: Store | null = defaultStore()): void {
  if (!store) return
  const book = readBook(label, store)
  const previous = rememberedStatusLine(label, slug, store)
  const next: StatusLineMemory = {
    toCheck: values.toCheck ?? previous.toCheck,
    notes: values.notes ?? previous.notes,
  }
  if (next.toCheck === previous.toCheck && next.notes === previous.notes) return
  try {
    store.setItem(KEY + label, JSON.stringify({ ...book, [slug]: next }))
  } catch {
    return
  }
}

/** What the line shows: the live value once known, else the remembered one, else unknown (null). */
export function shownStatusLine(live: StatusLineValues, remembered: StatusLineMemory): StatusLineValues {
  return {
    toCheck: live.toCheck ?? remembered.toCheck ?? null,
    notes: live.notes ?? remembered.notes ?? null,
  }
}

const LOOK_KEY = "adt.look-pages."

/**
 * The pages whose cards carried the "Needs a look" tag the last time the grid was open, so a stage change or a reload
 * draws the tags in the cards' first frame while the live check loads (it replaces them once known).
 */
export function rememberLookPages(label: string, slug: string, pageIds: readonly string[], store: Store | null = defaultStore()): void {
  if (!store) return
  try {
    const raw = store.getItem(LOOK_KEY + label)
    const book: Record<string, string[]> = raw ? (JSON.parse(raw) as Record<string, string[]>) : {}
    const next = [...pageIds].sort()
    if ((book[slug] ?? []).join("\n") === next.join("\n") && slug in book) return
    store.setItem(LOOK_KEY + label, JSON.stringify({ ...book, [slug]: next }))
  } catch {
    return
  }
}

export function rememberedLookPages(label: string, slug: string, store: Store | null = defaultStore()): string[] {
  if (!store) return []
  try {
    const raw = store.getItem(LOOK_KEY + label)
    const value: unknown = raw ? (JSON.parse(raw) as Record<string, unknown>)[slug] : null
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []
  } catch {
    return []
  }
}
