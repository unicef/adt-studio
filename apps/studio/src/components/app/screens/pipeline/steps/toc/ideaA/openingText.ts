import type { TocEntry } from "@/api/client"

export interface SectionText {
  id: string
  text: string
}

interface CatalogEntry {
  id: string
  text?: string | null
  locations?: readonly { sectionId?: string; role?: string }[]
}

/** The printed texts of each section, in the order they are read. */
export function textsBySection(entries: readonly CatalogEntry[]): Map<string, SectionText[]> {
  const out = new Map<string, SectionText[]>()
  for (const { id, text, locations } of entries) {
    if (!text) continue
    for (const { sectionId, role } of locations ?? []) {
      if (!sectionId || role === "element-audio") continue
      const texts = out.get(sectionId)
      if (!texts) out.set(sectionId, [{ id, text }])
      else if (texts.at(-1)?.id !== id) texts.push({ id, text })
    }
  }
  return out
}

const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLocaleLowerCase()

/**
 * The text on the page where an entry opens: the heading it was made from, or, once the entry was pointed at another
 * section, the text that says the same as its title, else the first text there.
 */
export function openingText(entry: Pick<TocEntry, "sectionId" | "chapterId" | "title">, texts: ReadonlyMap<string, readonly SectionText[]>): string | null {
  const here = texts.get(entry.sectionId)
  if (!here?.length) return null
  const title = plain(entry.title)
  return (here.find(({ id }) => id === entry.chapterId) ?? here.find(({ text }) => plain(text) === title) ?? here[0]).id
}
