import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"

export interface PictureCardFacts {
  /** File in `public/step-art/`. */
  art: string
  /** The card's fill: the stage's -50 tint (a literal class, so Tailwind keeps the token). */
  tint: string
  headline: MessageDescriptor
  line: MessageDescriptor
}

/** The not-run picture side of each step (Figma "Not-run · build spec", 10 Dec). */
export const PICTURE_CARDS: Partial<Record<string, PictureCardFacts>> = {
  extract: {
    art: "extract",
    tint: "bg-stage-extract-50",
    headline: msg`Your PDF becomes text and pictures you can work with.`,
    line: msg`Headings, paragraphs, lists and pictures are pulled out in reading order. No AI is used for the text.`,
  },
  sectioning: {
    art: "sectioning",
    tint: "bg-stage-sectioning-50",
    headline: msg`Each page is split into parts that belong together.`,
    line: msg`Text and pictures that go together stay in one part. Page numbers and headers are left out.`,
  },
  storyboard: {
    art: "storyboard",
    tint: "bg-stage-storyboard-50",
    headline: msg`Each part becomes a page that fits any screen.`,
    line: msg`The layout follows the original book. You can change any page after the run.`,
  },
  captions: {
    art: "captions",
    tint: "bg-stage-captions-50",
    headline: msg`Every picture gets a description readers can hear.`,
    line: msg`Screen readers read it aloud to people who can't see the picture. You can edit each one after the run.`,
  },
  toc: {
    art: "toc",
    tint: "bg-stage-toc-50",
    headline: msg`Readers can jump to any chapter.`,
    line: msg`A table of contents is built from the book's headings. You can rename and reorder entries after the run.`,
  },
  "easy-read": {
    art: "easy-read",
    tint: "bg-stage-easy-read-50",
    headline: msg`Readers can switch any page to simpler words.`,
    line: msg`Shorter sentences and everyday words. You check each simpler paragraph next to the original before it goes out.`,
  },
  "sign-language": {
    art: "sign",
    tint: "bg-stage-sign-50",
    headline: msg`Deaf readers can watch each part signed.`,
    line: msg`You add one video per part. It plays in a corner of the page while they read.`,
  },
  quizzes: {
    art: "quizzes",
    tint: "bg-stage-quizzes-50",
    headline: msg`Readers answer a few questions after each part.`,
    line: msg`Multiple-choice questions check what readers understood. You can edit every question after the run.`,
  },
  glossary: {
    art: "glossary",
    tint: "bg-stage-glossary-50",
    headline: msg`Readers tap a hard word to see what it means.`,
    line: msg`The AI picks the words a young reader may not know and writes a short meaning for each. You can edit them after the run.`,
  },
  translate: {
    art: "translate",
    tint: "bg-stage-translate-50",
    headline: msg`Readers can read the book in another language.`,
    line: msg`Each language is added next to the original, and Read aloud can speak it. You check each translation after the run.`,
  },
  speech: {
    art: "speech",
    tint: "bg-stage-speech-50",
    headline: msg`Readers can listen to every page.`,
    line: msg`Each page is read aloud, and the words light up as they are spoken.`,
  },
  validation: {
    art: "validation",
    tint: "bg-stage-validation-50",
    headline: msg`Find what could stop a reader before you publish.`,
    line: msg`The finished book is checked for missing descriptions, low contrast and reading order. You fix each finding at its step.`,
  },
}

/** Picture box (3:2) at full size, the card's padding, and the gaps of the column. */
/** The picture card's art file for a stage (a static file), or null when the stage has no picture card. */
export function pictureArtSrc(slug: string): string | null {
  const facts = PICTURE_CARDS[slug]
  return facts ? `/step-art/${facts.art}.webp` : null
}

export const ART = { w: 600, h: 400, padX: 40, padY: 32, gap: 28, maxW: 680, top: 24 } as const

/**
 * The picture's size in a canvas: as large as the spec allows (600 × 400), smaller when the canvas is
 * narrow or short, so the picture card, the words under it and the dock zone always fit without scrolling.
 */
export function pictureSize(canvasW: number, canvasH: number, wordsH: number, dockZone: number) {
  const byWidth = Math.min(ART.w, Math.min(ART.maxW, canvasW - 48) - ART.padX * 2)
  const byHeight = ((canvasH - dockZone - ART.top - ART.gap - wordsH - ART.padY * 2) * ART.w) / ART.h
  const w = Math.max(0, Math.min(byWidth, byHeight))
  return { w, h: (w * ART.h) / ART.w }
}
