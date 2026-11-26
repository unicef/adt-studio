import { msg, plural } from "@lingui/core/macro"
import type { I18n, MessageDescriptor } from "@lingui/core"

/**
 * What a step's `done / total` counts. Not in `PIPELINE` yet (the count unit is not part of the run data,
 * gap 3 of the running-states spec), so it lives here; a step without an entry shows the bare `6 of 11`.
 */
export type ProgressUnit = "page" | "quiz" | "clip" | "piece" | "batch" | "language" | "picture" | "part"

export const STEP_UNIT: Partial<Record<string, ProgressUnit>> = {
  extract: "page",
  "image-filtering": "page",
  "image-meaningfulness": "page",
  "image-segmentation": "page",
  "image-cropping": "page",
  "page-sectioning": "page",
  translation: "page",
  "web-rendering": "page",
  "image-captioning": "page",
  "quiz-generation": "quiz",
  glossary: "part",
  "easy-read": "piece",
  "catalog-translation": "batch",
  "core-tts-catalog": "language",
  "image-translation": "picture",
  tts: "clip",
  "word-timestamps": "clip",
  "accessibility-assessment": "page",
}

/** The running step in plain words (meter line 1). Not the stage name. */
export const STEP_METER_LABEL: Partial<Record<string, MessageDescriptor>> = {
  extract: msg`Reading the PDF`,
  metadata: msg`Reading the title and author`,
  "book-summary": msg`Writing a summary of the book`,
  "book-outline": msg`Reading the book's outline`,
  "image-filtering": msg`Sorting the pictures`,
  "image-meaningfulness": msg`Checking what each picture shows`,
  "image-segmentation": msg`Finding pictures inside pictures`,
  "image-cropping": msg`Trimming the pictures`,
  "page-sectioning": msg`Splitting pages into parts`,
  translation: msg`Translating page text`,
  "web-rendering": msg`Building pages`,
  "image-captioning": msg`Describing pictures`,
  "quiz-generation": msg`Writing quizzes`,
  glossary: msg`Picking hard words`,
  "toc-generation": msg`Reading the book's structure`,
  "text-catalog": msg`Collecting the text`,
  "easy-read": msg`Writing simpler text`,
  "catalog-translation": msg`Translating`,
  "core-tts-catalog": msg`Preparing text for audio`,
  "image-translation": msg`Translating pictures`,
  tts: msg`Recording`,
  "word-timestamps": msg`Timing the words`,
  "package-web": msg`Building the book`,
  "accessibility-assessment": msg`Checking pages`,
}

/** `6 of 11 pages` (the bare `6 of 11` when the unit is unknown). */
export function countText(i18n: I18n, done: number, total: number, unit: ProgressUnit | undefined): string {
  switch (unit) {
    case "page":
      return i18n._(msg`${done} of ${plural(total, { one: "# page", other: "# pages" })}`)
    case "quiz":
      return i18n._(msg`${done} of ${plural(total, { one: "# quiz", other: "# quizzes" })}`)
    case "clip":
      return i18n._(msg`${done} of ${plural(total, { one: "# clip", other: "# clips" })}`)
    case "piece":
      return i18n._(msg`${done} of ${plural(total, { one: "# piece of text", other: "# pieces of text" })}`)
    case "batch":
      return i18n._(msg`${done} of ${plural(total, { one: "# batch", other: "# batches" })}`)
    case "language":
      return i18n._(msg`${done} of ${plural(total, { one: "# language", other: "# languages" })}`)
    case "picture":
      return i18n._(msg`${done} of ${plural(total, { one: "# picture", other: "# pictures" })}`)
    case "part":
      return i18n._(msg`${done} of ${plural(total, { one: "# part", other: "# parts" })}`)
    default:
      return i18n._(msg`${done} of ${total}`)
  }
}

/** Running headline for a step without a count ("Reading the book's structure…"). */
export const STEP_NO_COUNT_HEADLINE: Partial<Record<string, MessageDescriptor>> = {
  metadata: msg`Reading the title and author…`,
  "book-summary": msg`Writing a summary of the book…`,
  "book-outline": msg`Reading the book's outline…`,
  "toc-generation": msg`Reading the book's structure…`,
  "text-catalog": msg`Collecting the text…`,
  "package-web": msg`Building the book…`,
}

/** The finished-state primary button of the Spotlight run slot (opens the results screen). */
export const REVIEW_LABEL: Partial<Record<string, MessageDescriptor>> = {
  extract: msg`Review pages`,
  sectioning: msg`Review pages`,
  storyboard: msg`Open storyboard`,
  captions: msg`Review descriptions`,
  quizzes: msg`Review quizzes`,
  glossary: msg`Review words`,
  toc: msg`Review contents`,
  "easy-read": msg`Review Easy Read`,
  translate: msg`Review translations`,
  speech: msg`Listen and review`,
  validation: msg`See what to fix`,
}

/** "Not described yet": the label of an item still waiting (Fill-in). */
export const WAITING_LABEL: Partial<Record<string, MessageDescriptor>> = {
  extract: msg`Not read yet`,
  sectioning: msg`Not split yet`,
  storyboard: msg`Not built yet`,
  captions: msg`Not described yet`,
  quizzes: msg`Not written yet`,
  glossary: msg`Being read for hard words`,
  toc: msg`Title not written yet`,
  "easy-read": msg`Simpler version not written yet`,
  translate: msg`Not translated yet`,
  speech: msg`Not recorded yet`,
  validation: msg`Not checked yet`,
}
