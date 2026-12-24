import type { GlossaryRow } from "../glossaryRows"
import { wordOrigin } from "./wordSentences"

export type WordChip = "edited" | "added" | "hidden"

/**
 * The words the list shows: a chip keeps only edited, added or hidden words; the search looks in the word, its
 * meaning and its other forms. Hidden words stay in place (faded) unless a chip leaves them out.
 */
export function visibleWords(rows: readonly GlossaryRow[], { chip, search }: { chip: WordChip | null; search: string }): GlossaryRow[] {
  const query = search.trim().toLocaleLowerCase()
  return rows.filter((row) => {
    if (chip === "hidden" && !row.pruned) return false
    if (chip === "edited" && wordOrigin(row) !== "edited") return false
    if (chip === "added" && wordOrigin(row) !== "added") return false
    if (!query) return true
    return [row.word, row.definition, ...row.variations].join(" ").toLocaleLowerCase().includes(query)
  })
}

export function chipCounts(rows: readonly GlossaryRow[]): Record<WordChip, number> {
  const counts = { edited: 0, added: 0, hidden: 0 }
  for (const row of rows) {
    if (row.pruned) counts.hidden += 1
    const origin = wordOrigin(row)
    if (origin === "edited") counts.edited += 1
    else if (origin === "added") counts.added += 1
  }
  return counts
}
