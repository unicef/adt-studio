// A sentence ends at . ! ? … followed by space or the end — not inside "Storybook.org" or "3.5".
const SENTENCE = /.+?(?:[.!?…]+["”’')\]]*(?=\s|$)|$)/g

/** Sentences of a text preview, trimmed; a trailing fragment without an end mark counts as one. */
export function splitSentences(text: string): string[] {
  const clean = text
    .replace(/\s+/g, " ")
    .trim()
    // A printed page number at the end ("…all the time. 1") is not part of the text.
    .replace(/(?<=[.!?…"”’')\]])\s+\d{1,3}$/, "")
  return (clean.match(SENTENCE) ?? []).map((sentence) => sentence.trim()).filter((sentence) => /\p{L}/u.test(sentence))
}

/** Rough sentence count of a section's text preview (at least 1). */
export function countSentences(text: string): number {
  return Math.max(1, splitSentences(text).length)
}

/** Section types read aloud as part of the story (covers and credits make a poor sample). */
export const NON_STORY_TYPES = new Set(["front_cover", "inside_cover", "back_cover", "credits", "table_of_contents", "separator"])
