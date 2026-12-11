import { useLingui } from "@lingui/react/macro"

/** "How it works" of each page-by-page step (the header's ⋯ and the `?` key), shared with the found-nothing screen. */
export function usePageByPageHelp(slug: string): { title: string; body: string } {
  const { t } = useLingui()
  switch (slug) {
    case "captions":
      return { title: t`How image descriptions work`, body: t`AI wrote a short description of every picture, so screen readers and translations can say what's in it. Edit any description, or mark a picture as decorative so screen readers skip it. Every change saves on its own as a new version.` }
    case "easy-read":
      return { title: t`How Easy Read works`, body: t`Each text was rewritten by AI in Easy Read. Read it next to the original and edit it where it can be simpler or clearer. Leaving a box saves it as a new version.` }
    case "translate":
      return { title: t`How translations work`, body: t`AI translated every text of the book into each language you picked. Pick the language to check, then fix any translation; it saves when you leave the box, and Undo puts the old one back.` }
    case "speech":
      return { title: t`How read aloud works`, body: t`Every text of the book was turned into speech in each language. Play a clip to check it. When a word is said wrong, type how it should sound in “What the voice says”; the clip is made again. Don't read skips a clip; Replace audio uses your own recording.` }
    case "sign-language":
      return { title: t`How sign language works`, body: t`Each part of the book can have one sign language video. Upload your videos, then put each one on its page. Readers see it in a small player beside that passage. A video that isn't on a page never reaches the book.` }
    default:
      return { title: "", body: "" }
  }
}
