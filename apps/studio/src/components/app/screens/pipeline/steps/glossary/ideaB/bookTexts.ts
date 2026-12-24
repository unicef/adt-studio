import type { BookText } from "./wordSentences"

/** `pg004_im002`: the text is that picture's description. */
const IMAGE_ID = /^[^_]+_im\d/

/**
 * The text catalog's pieces with their pages, in page order. A piece's page is the first part of its entry id
 * (`pg001_im001` → `pg001`); entries with no text, or whose id names no page (glossary and quiz entries), are left out,
 * and so is an element's own audio script: it is spoken, not printed, and the counts leave it out too.
 * On a page, the printed text comes before the descriptions of its pictures.
 */
export function bookTexts(
  entries: readonly { id: string; text?: string | null; locations?: readonly { role?: string }[] }[],
  pages: readonly { pageId: string; pageNumber: number }[],
): BookText[] {
  const numberOf = new Map(pages.map((page) => [page.pageId, page.pageNumber]))
  const out: BookText[] = []
  for (const entry of entries) {
    if (!entry.text || entry.locations?.some((location) => location.role === "element-audio")) continue
    const pageId = entry.id.split("_", 1)[0]
    const pageNumber = numberOf.get(pageId)
    if (pageNumber != null) out.push({ id: entry.id, pageId, pageNumber, text: entry.text, inPicture: IMAGE_ID.test(entry.id) })
  }
  return out.sort((a, b) => a.pageNumber - b.pageNumber || Number(a.inPicture) - Number(b.inPicture))
}
