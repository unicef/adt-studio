/**
 * The picked chrome (user, 11 Dec): white frame and top bar, the grey panel as today, and the step's content in
 * one white card. The card has the same numbers as the not-run card (`LANDING_CARD` adds its absolute 11 px
 * inset to the same surface): 11 px inside the panel, radius 28, white, a soft shadow, clipped.
 *
 * Every stage has it except Storyboard, whose results stay as today by the user's decision (11 Dec).
 * Light theme only: the dark look is not decided, so dark keeps today's flat panel.
 */
const PICKED_CHROME_SLUGS: ReadonlySet<string> = new Set([
  "extract",
  "sectioning",
  "captions",
  "glossary",
  "toc",
  "quizzes",
  "easy-read",
  "translate",
  "speech",
  "sign-language",
  "validation",
  // Not a stage: the book's Sharing screen.
  "sharing",
])

export function hasPickedChrome(slug: string): boolean {
  return PICKED_CHROME_SLUGS.has(slug)
}

/** The card's surface, shared by the not-run card and the step card. */
export const STEP_CARD_SURFACE = "overflow-hidden rounded-[28px] bg-background shadow-[0_12px_36px_rgb(15_23_41/0.07)]"

/** A not-run landing (or its loader) draws its own card: the step card stays flat around it. */
const FLAT_AROUND_LANDING =
  "has-[[data-landing-root],[data-landing-card]]:m-0 has-[[data-landing-root],[data-landing-card]]:rounded-none has-[[data-landing-root],[data-landing-card]]:bg-transparent has-[[data-landing-root],[data-landing-card]]:shadow-none"

// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS classes, not UI text
const FLAT_IN_DARK = "dark:m-0! dark:rounded-none! dark:bg-transparent! dark:shadow-none!"

/** Things pinned over the card's content (page-by-page page headers) take the card's colour, not the panel's. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS classes, not UI text
const CARD_SURFACE_VAR = "[--chrome-center-bg:var(--background)]"

/** The step's content area as the card (picked chrome). */
export const STEP_CARD = `m-[11px] ${STEP_CARD_SURFACE} ${CARD_SURFACE_VAR} ${FLAT_AROUND_LANDING} ${FLAT_IN_DARK}`

/**
 * The one white card of a not-run screen (layout 6.C): 11 px inside the grey body, radius 28. The settings column
 * and the picture side both sit in it, split by a 1 px divider.
 */
// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS classes, not UI text
export const LANDING_CARD = `absolute inset-[11px] ${STEP_CARD_SURFACE} dark:shadow-[0_12px_36px_rgb(0_0_0/0.35)]`
