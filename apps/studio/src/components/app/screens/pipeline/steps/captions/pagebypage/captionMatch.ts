import type { CaptionEntry } from "@/components/pipeline/stages/captions/lib/types"
import { matchesQuery } from "../../shared/list/useListSearch"
import type { CaptionFilter } from "../useCaptionStats"

/** Whether one picture belongs in a tab; the same rules as the page summaries' counts. */
export function captionMatches(entry: CaptionEntry, filter: CaptionFilter): boolean {
  const decorative = entry.decorative === true
  const empty = entry.caption.trim() === ""
  if (filter === "describe") return !decorative && empty
  if (filter === "captioned") return !decorative && !empty
  if (filter === "decorative") return decorative
  if (filter === "edited") return entry.source === "manual"
  return true
}

/** The pictures of a page a tab and a search show, in page order. */
export function visibleCaptions(entries: readonly CaptionEntry[], filter: CaptionFilter, query: string): CaptionEntry[] {
  const q = query.trim()
  return entries.filter((entry) => captionMatches(entry, filter) && (!q || matchesQuery([entry.caption, entry.imageId], q)))
}
