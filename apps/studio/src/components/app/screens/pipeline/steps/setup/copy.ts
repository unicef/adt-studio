import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import type { ReasonKind } from "../extract/page-detail/humanReason"

/**
 * The words of Extract and Sectioning under lab `setupux` a/b (extract-sectioning design §2.1, §2.4, §2.6 and the
 * vocabulary table of audit.md): part, left out · bring back, picture, page · PDF page, two-page spread · join,
 * read from the picture of the page, AI, run again. Never: section, pruned, image, merge, OCR, LLM, re-run.
 */

/** One line under the stage name (Spotlight panel, `?` popover, dock sheet). */
export const STAGE_LINE = {
  extract: msg`Reads the pages, text and pictures from your PDF.`,
  sectioning: msg`Splits the book into parts. Each part becomes one page in the Storyboard.`,
} as const

/** Why a picture was left out, as a headline; never "needs", never a bare pixel size (design §2.4). */
export const LEFT_OUT_HEADLINE: Record<ReasonKind, MessageDescriptor> = {
  "page-elements": msg`It will be rebuilt as text on the page`,
  "not-meaningful": msg`The AI thought it was decoration`,
  duplicate: msg`It is a copy of a picture that is kept`,
  "too-small": msg`It is very small`,
  "too-large": msg`It is very large`,
  blank: msg`It is one plain colour`,
  segmented: msg`It was cut into the pictures inside it`,
  cropped: msg`A trimmed copy is used instead`,
  manual: msg`You left it out`,
  "full-page": msg`It is a picture of the whole page`,
  "guard-kept": msg`It was kept to be safe`,
  other: msg`It was left out when the PDF was read`,
}

/** The "what it changes" line of each decision (design §2.4, §2.6). */
export const CHANGES = {
  picture: msg`Brought back, it shows on its page in the Storyboard and gets a description. You can change this later.`,
  spread: msg`Joined, the two pages are split into parts as one page, so the picture stays whole. Nothing changes until you choose.`,
  text: msg`Every later step uses this text: descriptions, quizzes, translations, read aloud.`,
  part: msg`Left out, this page is not in the Storyboard. You can bring it back here at any time.`,
} as const

/** The hand-off lines of the status row (design §2.3, §2.6). */
export const HINTS = {
  extractChecks: msg`Sectioning only uses what is kept here, so check before you go on.`,
  extractFine: msg`Everything is checked. Next, the book is split into parts.`,
  storyboardBuilt: msg`The Storyboard was built from this.`,
  loadingPictures: msg`Looking at the left-out pictures…`,
  rememberedHere: msg`Your checks are remembered on this computer.`,
} as const

/** The state of a decided item (design §2.4: a decision can always be undone). */
export const DECIDED = {
  broughtBack: msg`Brought back by you`,
  keptOut: msg`Kept out by you`,
  joined: msg`Joined by you`,
  keptApart: msg`Kept as two pages by you`,
  textOk: msg`Checked by you`,
  pageLeftOut: msg`Left out by you`,
} as const

/** One plain sentence under the headline: why pictures like this are left out (vocabulary: picture, left out). */
export const LEFT_OUT_EXPLAIN: Partial<Record<ReasonKind, MessageDescriptor>> = {
  "page-elements": msg`Its words and lines are rebuilt as text, a table or a heading on the page instead of a picture.`,
  "not-meaningful": msg`The AI looked at it on its page and found nothing a reader needs.`,
  duplicate: msg`The same drawing is already in the book as part of a bigger picture.`,
  "too-small": msg`Pictures this small are usually lines and dots.`,
  "too-large": msg`Pictures this large are usually backgrounds or the whole page.`,
  blank: msg`It has almost no detail, like a background or an empty box.`,
  segmented: msg`The pictures cut out of it are kept instead.`,
  cropped: msg`A trimmed copy is in the book instead.`,
  manual: msg`You left it out.`,
  "full-page": msg`The pictures and text on the page are used instead.`,
}
