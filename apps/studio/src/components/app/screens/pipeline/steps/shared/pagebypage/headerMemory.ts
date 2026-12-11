/**
 * What a page-by-page header showed the last time its step was open in this profile (UI memory, not book data): the
 * count's text and the filter chips that showed. While the step loads, the header keeps those chips and the count's
 * width, so nothing leaves or moves when the data arrives (a chip at 0 is hidden once loaded).
 */
export interface HeaderMemory {
  /** The count as it read ("108 texts"), for its placeholder's width. */
  count: string
  /** The values of the chips that showed. */
  chips: string[]
}

const KEY = "adt.pbp-header."

export function rememberHeader(book: string, slug: string, memory: HeaderMemory): void {
  try {
    const raw = localStorage.getItem(KEY + book)
    const seen: Record<string, HeaderMemory> = raw ? (JSON.parse(raw) as Record<string, HeaderMemory>) : {}
    const before = seen[slug]
    if (before && before.count === memory.count && before.chips.join("\n") === memory.chips.join("\n")) return
    seen[slug] = memory
    localStorage.setItem(KEY + book, JSON.stringify(seen))
  } catch {
    return
  }
}

export function rememberedHeader(book: string, slug: string): HeaderMemory | null {
  try {
    const raw = localStorage.getItem(KEY + book)
    const value = raw ? (JSON.parse(raw) as Record<string, unknown>)[slug] : null
    if (!value || typeof value !== "object") return null
    const { count, chips } = value as Partial<HeaderMemory>
    if (typeof count !== "string" || !Array.isArray(chips) || !chips.every((chip) => typeof chip === "string")) return null
    return { count, chips }
  } catch {
    return null
  }
}

/**
 * The chips to draw: a chip whose count is still loading shows only if it showed last time (when that is known); a
 * loaded chip follows the usual rule (`visibleChips`), and the active chip always shows.
 */
export function chipsWhileLoading<T extends { value: string; count: number | undefined }>(options: readonly T[], value: string | null, remembered: readonly string[] | null): T[] {
  if (!remembered) return [...options]
  return options.filter((option) => option.value === value || option.count !== undefined || remembered.includes(option.value))
}
