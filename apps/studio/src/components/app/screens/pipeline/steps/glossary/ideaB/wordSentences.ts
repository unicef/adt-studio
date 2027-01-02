import type { GlossaryRow } from "../glossaryRows"

/** One piece of the book's text, already resolved to its page. */
export interface BookText {
  /** Its catalog id: the place it has on the built page. */
  id: string
  pageId: string
  pageNumber: number
  text: string
  /** A picture's description, not text printed on the page. */
  inPicture?: boolean
}

/** One sentence where a word (or one of its other forms) appears, with the matches to underline. */
export interface WordSentence {
  pageId: string
  pageNumber: number
  sentence: string
  /** [start, end) of each match inside `sentence`. */
  matches: Array<[number, number]>
  /** Where its first match is in `WordFound.places`. */
  firstPlace: number
}

/** One time the word is in the book: the nth match (from 0) of its text piece. */
export interface WordOccurrence {
  textId: string
  pageId: string
  pageNumber: number
  index: number
  sentence: number
  inPicture: boolean
}

export interface WordFound {
  sentences: WordSentence[]
  /** Every match, in book order: what the arrows over the page go through. */
  places: WordOccurrence[]
  count: number
  pages: number
}

/** "Added by you" (Add word), "Edited by you" (an AI word someone changed), the AI's own word, or one from before the book noted who wrote it: kept as an edited one is (develop's "Legacy · protected"). */
export type WordOrigin = "added" | "edited" | "older" | "ai"

// Add word gives every word it makes this id. A saved edit also marks an AI word `source: "manual"`, and AI
// words may have no id at all, so the id is the only sign of an added word.
const MANUAL_ID = /^gl_manual_/

export function wordOrigin(row: Pick<GlossaryRow, "id" | "source">): WordOrigin {
  if (row.id && MANUAL_ID.test(row.id)) return "added"
  return row.source === "manual" ? "edited" : row.source === undefined ? "older" : "ai"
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
export function findWordSentences(texts: readonly BookText[], forms: readonly string[], locale?: string): WordFound {
  const pattern = formsPattern(forms)
  if (!pattern) return { sentences: [], places: [], count: 0, pages: 0 }
  const sentences: WordSentence[] = []
  const places: WordOccurrence[] = []
  const pages = new Set<string>()
  const splitSentences = sentenceSplitter(locale)
  for (const piece of texts) {
    let index = 0
    for (const raw of splitSentences(piece.text)) {
      const sentence = raw.replace(/\s+/gu, " ").trim()
      if (!sentence) continue
      const matches: Array<[number, number]> = []
      for (const match of sentence.matchAll(pattern)) matches.push([match.index, match.index + match[0].length])
      if (matches.length === 0) continue
      pages.add(piece.pageId)
      const firstPlace = places.length
      for (let at = 0; at < matches.length; at += 1) {
        places.push({ textId: piece.id, pageId: piece.pageId, pageNumber: piece.pageNumber, index, sentence: sentences.length, inPicture: piece.inPicture === true })
        index += 1
      }
      sentences.push({ pageId: piece.pageId, pageNumber: piece.pageNumber, sentence, matches, firstPlace })
    }
  }
  return { sentences, places, count: places.length, pages: pages.size }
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
