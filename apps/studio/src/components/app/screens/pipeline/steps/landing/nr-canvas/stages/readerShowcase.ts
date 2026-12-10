/** Word lengths that make a glossary sample, longest first: the reader's hard words are usually the long ones. */
const SAMPLE_TERM_MINS = [9, 7] as const

/**
 * Up to `n` sample glossary words from a text, with no AI: its longest words (at least 9 letters, or 7 when
 * none is that long; never a capitalised word: names and sentence starts), each once, in the order they appear.
 * The run picks the real ones.
 */
export function sampleTerms(text: string, n = 2): string[] {
  const all = text.match(/\p{L}[\p{L}'’-]*\p{L}/gu) ?? []
  for (const min of SAMPLE_TERM_MINS) {
    const seen = new Set<string>()
    const words = all.filter((word) => {
      const key = word.toLocaleLowerCase()
      if (word.length < min || word[0] !== word[0].toLocaleLowerCase() || seen.has(key)) return false
      seen.add(key)
      return true
    })
    if (words.length === 0) continue
    const picked = new Set([...words].sort((a, b) => b.length - a.length).slice(0, n))
    return words.filter((word) => picked.has(word))
  }
  return []
}

/**
 * Headings once each (a running title repeats on chapter pages): a heading that equals an earlier one, or
 * starts with it (the same title with the author added), is left out. Case and spacing don't count.
 */
export function uniqueTitles<T extends { title: string }>(rows: readonly T[]): T[] {
  const kept: string[] = []
  return rows.filter((row) => {
    const key = row.title.trim().replace(/\s+/g, " ").toLocaleLowerCase()
    if (kept.some((earlier) => key === earlier || key.startsWith(`${earlier} `))) return false
    kept.push(key)
    return true
  })
}

/** Splits a text around whole-word matches of `terms` (case-insensitive): odd indexes are the matches. */
export function splitTerms(text: string, terms: readonly string[]): string[] {
  if (terms.length === 0) return [text]
  const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  // eslint-disable-next-line lingui/no-unlocalized-strings -- regex flags, not text
  return text.split(new RegExp(`(?<![\\p{L}])(${escaped.join("|")})(?![\\p{L}])`, "giu"))
}

/** One item per page, in page order: the first item seen for each page id. */
export function onePerPage<T extends { pageId: string; pageNumber: number }>(items: readonly T[]): T[] {
  const seen = new Set<string>()
  return [...items].sort((a, b) => a.pageNumber - b.pageNumber).filter((item) => (seen.has(item.pageId) ? false : (seen.add(item.pageId), true)))
}
