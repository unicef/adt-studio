import type { GlossaryRow } from "../glossaryRows"

/** One piece of the book's text, already resolved to its page. */
export interface BookText {
  pageId: string
  pageNumber: number
  text: string
}

/** One sentence where a word (or one of its other forms) appears, with the matches to underline. */
export interface WordSentence {
  pageId: string
  pageNumber: number
  sentence: string
  /** [start, end) of each match inside `sentence`. */
  matches: Array<[number, number]>
}

/** "Added by you" (Add word), "Edited by you" (an AI word someone changed) or the AI's own word. */
export type WordOrigin = "added" | "edited" | "ai"

// Add word gives every word it makes this id. A saved edit also marks an AI word `source: "manual"`, and AI
// words may have no id at all, so the id is the only sign of an added word.
const MANUAL_ID = /^gl_manual_/

export function wordOrigin(row: Pick<GlossaryRow, "id" | "source">, editedNow = false): WordOrigin {
  if (row.id && MANUAL_ID.test(row.id)) return "added"
  return row.source === "manual" || editedNow ? "edited" : "ai"
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** The word and its other forms, longest first, as one case-insensitive whole-word pattern. */
export function formsPattern(forms: readonly string[]): RegExp | null {
  const unique = [...new Set(forms.map((form) => form.trim()).filter(Boolean))].sort((a, b) => b.length - a.length)
  if (unique.length === 0) return null
  try {
    // eslint-disable-next-line lingui/no-unlocalized-strings -- a regex source, not UI text
    return new RegExp(`(?<![\\p{L}\\p{M}])(?:${unique.map(escapeRegExp).join("|")})(?![\\p{L}\\p{M}])`, "giu")
  } catch {
    return null
  }
}

function sentenceSplitter(locale?: string): (text: string) => string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter(locale, { granularity: "sentence" })
    return (text) => Array.from(segmenter.segment(text), (part) => part.segment)
  }
  return (text) => text.split(/(?<=[.!?…])\s+/u)
}

/**
 * The sentences of the book where a word appears (results figma, Glossary B "Where it appears"), in book order.
 * Cut from the same text the counts come from (the text catalog), so the counts and the sentences agree: every
 * match is counted once, a sentence with two matches shows once.
 */
export function findWordSentences(texts: readonly BookText[], forms: readonly string[], locale?: string): { sentences: WordSentence[]; count: number; pages: number } {
  const pattern = formsPattern(forms)
  if (!pattern) return { sentences: [], count: 0, pages: 0 }
  const sentences: WordSentence[] = []
  const pages = new Set<string>()
  const splitSentences = sentenceSplitter(locale)
  let count = 0
  for (const piece of texts) {
    for (const raw of splitSentences(piece.text)) {
      const sentence = raw.replace(/\s+/gu, " ").trim()
      if (!sentence) continue
      const matches: Array<[number, number]> = []
      for (const match of sentence.matchAll(pattern)) matches.push([match.index, match.index + match[0].length])
      if (matches.length === 0) continue
      count += matches.length
      pages.add(piece.pageId)
      sentences.push({ pageId: piece.pageId, pageNumber: piece.pageNumber, sentence, matches })
    }
  }
  return { sentences, count, pages: pages.size }
}

/** A sentence split into plain and matched parts, for underlining. */
export function sentenceParts(sentence: WordSentence): Array<{ text: string; match: boolean }> {
  const parts: Array<{ text: string; match: boolean }> = []
  let at = 0
  for (const [start, end] of sentence.matches) {
    if (start > at) parts.push({ text: sentence.sentence.slice(at, start), match: false })
    parts.push({ text: sentence.sentence.slice(start, end), match: true })
    at = end
  }
  if (at < sentence.sentence.length) parts.push({ text: sentence.sentence.slice(at), match: false })
  return parts
}
