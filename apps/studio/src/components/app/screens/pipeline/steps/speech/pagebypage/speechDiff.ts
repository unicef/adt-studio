/** One place where the voice says something other than the text ("II" read as "dois"). */
export interface SpeechChange {
  from: string
  to: string
}

const WORD = /\S+/g
/** Longer texts skip the word diff (it is quadratic); the card then says only that the text was changed. */
const MAX_WORDS = 400

const words = (text: string) => text.match(WORD) ?? []
/** A word without the punctuation around it (a word that is only punctuation stays as it is). */
const keyOf = (word: string) => word.replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, "") || word

/**
 * The words the voice reads differently from the text, in order: a word-level longest-common-subsequence diff
 * of the display text and the speech text, with each run of changed words joined into one pair. Punctuation
 * around a word is ignored, so "trabalho”." and "trabalho”" count as the same word.
 */
export function speechChanges(display: string, speech: string): SpeechChange[] | null {
  const a = words(display)
  const b = words(speech)
  if (a.length > MAX_WORDS || b.length > MAX_WORDS) return null
  const keysA = a.map(keyOf)
  const keysB = b.map(keyOf)
  const same = (i: number, j: number) => keysA[i] === keysB[j]
  const width = b.length + 1
  const lcs = new Uint16Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i * width + j] = same(i, j) ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1])

  const changes: SpeechChange[] = []
  let from: string[] = []
  let to: string[] = []
  const flush = () => {
    if (from.length > 0 || to.length > 0) changes.push({ from: from.join(" "), to: to.join(" ") })
    from = []
    to = []
  }
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(i, j)) {
      flush()
      i++
      j++
    } else if (j < b.length && (i === a.length || lcs[i * width + j + 1] >= lcs[(i + 1) * width + j])) {
      to.push(b[j++])
    } else {
      from.push(a[i++])
    }
  }
  flush()
  return changes
}
