import type { BookText } from "./wordSentences"

/**
 * The text catalog's pieces with their pages, in page order. A piece's page is the first part of its entry id
 * (`pg001_im001` → `pg001`); entries with no text, or whose id names no page (glossary and quiz entries), are left out.
 */
export function bookTexts(
  entries: readonly { id: string; text?: string | null }[],
  pages: readonly { pageId: string; pageNumber: number }[],
): BookText[] {
  const numberOf = new Map(pages.map((page) => [page.pageId, page.pageNumber]))
  const out: BookText[] = []
  for (const entry of entries) {
    if (!entry.text) continue
    const pageId = entry.id.split("_", 1)[0]
    const pageNumber = numberOf.get(pageId)
    if (pageNumber != null) out.push({ pageId, pageNumber, text: entry.text })
  }
  return out.sort((a, b) => a.pageNumber - b.pageNumber)
}
