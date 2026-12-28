import type { StoryboardSourceDifference } from "@adt/types"
import type { PageSummaryItem } from "@/api/client"
import { currentSectionLocations } from "./feedback/current-section-locations"

export type SourceOwnerEntry = StoryboardSourceDifference & {
  /** Current unique location of a reflowable owner. Absent for fixed,
   * missing, blank or duplicated identities: those have no section link. */
  location?: { pageId: string; pageNumber: number; sectionIndex: number }
  /** The identity is present more than once in the current pages. */
  duplicated?: true
}
export type SourceOwnerGroup = { pageId: string; pageNumber?: number; owners: SourceOwnerEntry[] }

/** Group the server's exact owners by their source page, resolving each by
 * stable identity only. Positions, ID suffixes and first matches are never
 * used, and a fixed positioned owner is never mapped onto a semantic row. */
export function sourceOwnerGroups(differences: readonly StoryboardSourceDifference[], pages: readonly PageSummaryItem[]): SourceOwnerGroup[] {
  const locations = currentSectionLocations(pages)
  const groups = new Map<string, SourceOwnerGroup>()
  const seen = new Set<string>()
  const present = new Set<string>()
  const duplicated = new Set<string>()
  for (const id of pages.flatMap(page => page.sections.map(section => section.sectionId))) {
    if (typeof id !== "string") continue
    if (present.has(id)) duplicated.add(id)
    present.add(id)
  }
  for (const difference of differences) {
    const key = JSON.stringify([difference.pageId, difference.sectionId])
    if (seen.has(key)) continue
    seen.add(key)
    let group = groups.get(difference.pageId)
    if (!group) {
      group = { pageId: difference.pageId, pageNumber: pages.find(page => page.pageId === difference.pageId)?.pageNumber, owners: [] }
      groups.set(difference.pageId, group)
    }
    const location = difference.layout === "reflowable" ? locations.get(difference.sectionId) : undefined
    group.owners.push({ ...difference, ...(location && { location }), ...(!location && duplicated.has(difference.sectionId) && { duplicated: true as const }) })
  }
  return [...groups.values()]
}
