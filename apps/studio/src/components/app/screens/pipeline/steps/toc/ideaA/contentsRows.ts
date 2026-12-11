import type { TocEntry, TocSection } from "@/api/client"

export type ContentsChip = "edited" | "nopage"

/** The entries the outline shows: a chip keeps only edited entries or entries with no page; the search looks in titles. */
export function visibleEntries(
  entries: readonly TocEntry[],
  { chip, search, isEdited, hasPage }: { chip: ContentsChip | null; search: string; isEdited: (entry: TocEntry) => boolean; hasPage: (entry: TocEntry) => boolean },
): TocEntry[] {
  const needle = search.trim().toLocaleLowerCase()
  return entries.filter((entry) => {
    if (chip === "edited" && !isEdited(entry)) return false
    if (chip === "nopage" && hasPage(entry)) return false
    return !needle || entry.title.toLocaleLowerCase().includes(needle)
  })
}

/**
 * Where an entry opens: the page of its section. Undefined while the sections load; null when it has no section,
 * or its section is no longer in the book ("No page yet").
 */
export function entryPageNumber(entry: TocEntry, sectionPages: ReadonlyMap<string, number> | null): number | null | undefined {
  if (!entry.sectionId) return null
  if (!sectionPages) return undefined
  return sectionPages.get(entry.sectionId) ?? null
}

/** "Change page": the section an entry opens at when it is pointed at a page (the page's first section). */
export function firstSectionOn(pageNumber: number, sections: readonly TocSection[]): TocSection | null {
  return sections.find((section) => section.pageNumber === pageNumber) ?? null
}

/** The entries that open on each page (the bookmark tabs of the pages view), by page number. */
export function entriesByPage(entries: readonly TocEntry[], sectionPages: ReadonlyMap<string, number>): Map<number, TocEntry[]> {
  const out = new Map<number, TocEntry[]>()
  for (const entry of entries) {
    const page = entry.sectionId ? sectionPages.get(entry.sectionId) : undefined
    if (page == null) continue
    out.set(page, [...(out.get(page) ?? []), entry])
  }
  return out
}
