import { z } from "zod"

/**
 * An imported quiz's kept design (SPEC-0030).
 *
 * Studio always renders its own quiz markup. A kept design only swaps Studio's
 * theme classes and CSS for the imported ones: per-element classes and inline
 * styles, plus CSS scoped to the quiz section. It never holds text, elements or
 * any attribute the reader runtime reads, so it can't bring back an old
 * question or answer key.
 */

/** `node_data` node name; item id = the quiz's `quizId`. Authored content:
 *  never add it to a clear list (docs/INVARIANTS.md row 12). */
export const QUIZ_PRESENTATION_NODE = "quiz-presentation"

/** The elements of Studio's quiz markup a design can style. */
export const QUIZ_SLOTS = [
  "section",
  "outer",
  "card",
  "header",
  "context",
  "question",
  "body",
  "group",
  "answer",
  "answerText",
  "feedback",
  "feedbackIcon",
  "feedbackText",
  "validationMark",
  "submitArea",
  "submitTarget",
] as const
export const QuizSlot = z.enum(QUIZ_SLOTS)
export type QuizSlot = z.infer<typeof QuizSlot>

/** Which of Studio's two quiz markups the design was made on. */
export const QuizMarkup = z.enum(["legacy", "book"])
export type QuizMarkup = z.infer<typeof QuizMarkup>

export const QuizSlotDesign = z.object({
  classes: z.array(z.string().max(200)).max(200),
  style: z.string().max(4000).optional(),
})
export type QuizSlotDesign = z.infer<typeof QuizSlotDesign>

export const QuizPresentation = z.object({
  mode: z.enum(["imported", "studio"]),
  markup: QuizMarkup,
  slots: z.record(QuizSlot, QuizSlotDesign),
  /** CSS scoped to the quiz section, in page order. */
  styles: z.array(z.string().max(200_000)).max(50),
  source: z.object({
    revisionId: z.string(),
    href: z.string(),
    sha256: z.string(),
    quizId: z.string(),
  }),
  /** Where the quiz sat when the design was kept, to spot a regenerated quiz. */
  anchor: z.object({ afterPageId: z.string() }),
})
export type QuizPresentation = z.infer<typeof QuizPresentation>

/** Why a quiz page's design can't be kept. Studio words each one. */
export const QuizPresentationRefusal = z.enum([
  "no-quiz-section",
  "markup-changed",
  "attribute-added",
  "text-outside-slots",
  "answers-differ",
  "css-unparsable",
  "css-outside-quiz",
  "css-selector-not-allowed",
  "css-at-rule-not-allowed",
  "css-value-not-allowed",
  "inline-style-not-allowed",
  "nothing-to-keep",
])
export type QuizPresentationRefusal = z.infer<typeof QuizPresentationRefusal>

/** The section attribute a bundle uses to ask for its quiz design to be kept. */
export const QUIZ_PRESENTATION_KEEP_ATTRIBUTE = "data-adt-presentation"
