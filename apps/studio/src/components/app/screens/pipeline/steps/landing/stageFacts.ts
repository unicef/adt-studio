import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"

/** What the run button says when it names the outcome. */
export const RUN_OUTCOME_LABELS: Partial<Record<string, MessageDescriptor>> = {
  extract: msg`Read the PDF`,
  sectioning: msg`Split into parts`,
  storyboard: msg`Lay out pages`,
  captions: msg`Describe pictures`,
  quizzes: msg`Create quizzes`,
  glossary: msg`Build glossary`,
  toc: msg`Build table of contents`,
  "easy-read": msg`Write Easy Read text`,
  translate: msg`Translate book`,
  speech: msg`Create audio`,
  validation: msg`Check accessibility`,
}

/** Stages that never call the AI. Every other stage with a landing does. */
const NO_AI_STAGES = new Set(["sign-language", "validation", "extract"])

/** Stages whose landing shows the cost line (the not-run screens after Sectioning). */
const COST_STAGES = new Set([
  "extract",
  "sectioning",
  "storyboard",
  "captions",
  "quizzes",
  "glossary",
  "toc",
  "easy-read",
  "translate",
  "speech",
  "sign-language",
  "validation",
])

export function showsCostLine(slug: string): boolean {
  return COST_STAGES.has(slug)
}

export function usesAi(slug: string): boolean {
  return !NO_AI_STAGES.has(slug)
}

/** Stages that run on the book's text provider (Extract's picture check and book details too). Read aloud has its own. */
export function runsOnTextProvider(slug: string): boolean {
  return slug === "extract" || (usesAi(slug) && slug !== "speech")
}

/** F18: the "What happens next" footer of each not-run screen — what the stage makes and where to review it. */
export const WHAT_HAPPENS_NEXT: Partial<Record<string, MessageDescriptor>> = {
  extract: msg`Creates the book's pages, with their text and pictures. You review them here, page by page, after the run.`,
  sectioning: msg`Splits each page into the parts readers see one at a time. You review and fix the parts here after the run.`,
  storyboard: msg`Builds a web page for every part of the book. You review and edit them on the storyboard.`,
  captions: msg`Writes a description for every picture. You review and edit them here after the run.`,
  quizzes: msg`Adds the quizzes to the book. You review and edit every question here after the run.`,
  glossary: msg`Adds a glossary to the book. You review the words and their definitions here after the run.`,
  toc: msg`Adds a contents list to the book. You review the titles here after the run.`,
  "easy-read": msg`Adds a simpler version of the text. You compare and edit it here after the run.`,
  translate: msg`Adds each translation next to the original text. You review them here after the run.`,
  speech: msg`Records audio for the book's text. You listen to it and replace clips here after the run.`,
  "sign-language": msg`Puts your videos next to their pages. Readers open them while they read.`,
  validation: msg`Lists what to fix and where. Fix each problem in the stage it comes from, then check again.`,
}
