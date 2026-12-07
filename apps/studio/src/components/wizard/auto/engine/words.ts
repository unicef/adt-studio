/**
 * Plain words for auto mode (issue #333): no jargon names ("Starting template",
 * "Reading parts"), and "Our guess / Other possibility" for disagreeing
 * readings.
 */
import type { MessageDescriptor } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import type { SetupBookFactId, SetupRuleId, SetupSettingId } from "@adt/types"

export const FACT_SHORT: Record<SetupBookFactId, Record<string, MessageDescriptor>> = {
  genre: { story: msg`A story`, textbook: msg`A school book`, reference: msg`Information` },
  // Asked as Yes or No: "some" and "many" differ only in how sure the engine is, so both say Yes.
  exercises: { none: msg`No`, some: msg`Yes`, many: msg`Yes` },
  composition: {
    "text-in-art": msg`On the picture`,
    "text-beside-art": msg`Beside the picture`,
    "text-mostly": msg`Mostly words`,
  },
  diagrams: { none: msg`No`, some: msg`Yes, a few`, many: msg`Yes, many` },
}

export const FACT_LONG: Record<SetupBookFactId, Record<string, MessageDescriptor>> = {
  genre: {
    story: msg`Readers follow characters or events from start to end: a picture book, a tale or a novel. A few colouring pages don't change that.`,
    textbook: msg`It teaches a subject in lessons and gives the learner tasks to do.`,
    reference: msg`People read it to find information: a report, an article, a manual or a guide. No tasks for the reader.`,
  },
  exercises: {
    none: msg`The reader only reads, or colours and draws.`,
    some: msg`Questions to answer, blanks to fill, things to match, circle or tick, on a few pages or on most.`,
    many: msg`Questions to answer, blanks to fill, things to match, circle or tick, on a few pages or on most.`,
  },
  composition: {
    "text-in-art": msg`The words sit inside the picture, even on a calm part of it like the sky, the sea or a coloured band. The picture may continue onto the facing page.`,
    "text-beside-art": msg`The words have their own area outside the picture: above, below or next to it, or on the facing page.`,
    "text-mostly": msg`It is mostly words. Pictures are few or small.`,
  },
  diagrams: {
    none: msg`Only illustrations or photos. A caption under a photo doesn't count.`,
    some: msg`A few maps, charts, diagrams or labelled drawings.`,
    many: msg`Maps, charts, diagrams or labelled drawings on many pages.`,
  },
}

export const SETTING_NAME: Record<SetupSettingId, MessageDescriptor> = {
  preset: msg`Kind of book`,
  renderStrategy: msg`Page layout`,
  pageGrouping: msg`Pictures across two pages`,
  sectioningMode: msg`How each page is split`,
  activitiesGenerator: msg`Interactive activities`,
  figureExtraction: msg`Maps and labelled drawings`,
}

/**
 * A short tag shown beside a value's plain name: for facing pages, the publishing industry's own
 * word ("Two facing pages joined" · Spread); for a page layout, how it is made (from a template, or
 * by the AI page by page).
 */
export const SETTING_TERM: Partial<Record<SetupSettingId, Record<string, MessageDescriptor>>> = {
  renderStrategy: {
    llm: msg`Made with AI`,
    "llm-overlay": msg`Made with AI`,
    fixed_layout: msg`Template`,
    single_column: msg`Template`,
    two_column: msg`Template`,
    two_column_story: msg`Template`,
  },
  pageGrouping: {
    single: msg`Single page`,
    spread: msg`Spread`,
  },
}

/** What the picked value means for the finished book. */
export const SETTING_VALUE: Record<SetupSettingId, Record<string, { name: MessageDescriptor; means: MessageDescriptor }>> = {
  preset: {
    storybook: { name: msg`Story`, means: msg`Settings made for picture books and tales.` },
    textbook: { name: msg`School book`, means: msg`Settings made for lessons with exercises.` },
    reference: { name: msg`Information`, means: msg`Settings made for reports, articles and guides.` },
  },
  renderStrategy: {
    llm: { name: msg`Rebuilt to fit the screen`, means: msg`The AI rebuilds each page so it reads well on any screen size.` },
    "llm-overlay": {
      name: msg`Printed page, words rebuilt on top`,
      means: msg`The page picture stays, and the AI types its words again on top, so they work like normal text.`,
    },
    single_column: { name: msg`One column, like an article`, means: msg`The words flow in one clean column, with pictures in between.` },
    two_column_story: { name: msg`Picture beside the words`, means: msg`Each page shows the picture on one side and its words on the other.` },
    fixed_layout: { name: msg`Keep the printed page`, means: msg`Each page looks exactly like the printed book.` },
  },
  pageGrouping: {
    single: { name: msg`One PDF page per screen`, means: msg`Every page of the PDF becomes one screen.` },
    spread: { name: msg`Two facing pages joined`, means: msg`Each pair of facing pages becomes one wide screen, so pictures stay whole.` },
  },
  sectioningMode: {
    page: { name: msg`Each page kept whole`, means: msg`Each page stays one part.` },
    dynamic: { name: msg`Split into reading and tasks`, means: msg`Each page is split into parts, so reading and exercises can be handled on their own.` },
  },
  activitiesGenerator: {
    true: { name: msg`On`, means: msg`The book's exercises become activities the reader can answer on screen.` },
    false: { name: msg`Off`, means: msg`No interactive activities are made.` },
  },
  figureExtraction: {
    auto: { name: msg`Kept together with their labels`, means: msg`A map or diagram and its labels stay one figure, so the labels don't turn into loose text.` },
    off: { name: msg`Not needed`, means: msg`Pictures and words are handled separately.` },
  },
}

/** Why the rulebook picked it, for every rule the engine has (SETUP_RULE_IDS in @adt/types). Looked up by any rule string. */
export const RULE_WHY: Partial<Record<string, MessageDescriptor>> = {
  "genre-story": msg`Most of the pages we read tell a story.`,
  "genre-textbook": msg`Most of the pages we read teach lessons or set tasks.`,
  "genre-reference": msg`Most of the pages we read give information, with no tasks for the reader.`,
  "render-reference-column": msg`Information reads best as one clean column.`,
  "render-textbook-ai": msg`Lessons and exercises need their structure rebuilt.`,
  "render-keep-page": msg`The words sit on the pictures, so we keep your page as it is.`,
  "render-overlay-no-text-layer": msg`The words sit on the pictures, but your PDF is a scan (its words can't be selected), so the AI types them again over the page.`,
  "render-overlay-no-text-beside": msg`The words sit beside the pictures, but your PDF is a scan (its words can't be selected), so the AI types them again over the page.`,
  "render-side-by-side": msg`The words have their own space next to or below the pictures, so each screen shows the picture with its words beside it.`,
  "render-reflow": msg`The book is mostly words, so they can flow to fit the screen.`,
  "group-joined-spreads": msg`Pictures run across two facing pages.`,
  "group-facing-pages": msg`The book is laid out in two-page openings: a page of text faces a page of picture.`,
  "group-wide-pages": msg`Your PDF already has both pages side by side on one wide page.`,
  "group-single": msg`Pictures don't run across facing pages.`,
  "activities-on": msg`The book asks the reader to write or mark answers.`,
  "activities-few-cues": msg`I saw a few tasks, but few places to write answers, so I picked No. Choose Yes if readers answer in the book.`,
  "activities-not-in-preset": msg`There are tasks, but this kind of book doesn't turn them into activities.`,
  "activities-none": msg`The book has no tasks for the reader.`,
  "sections-split": msg`Pages mix reading and exercises.`,
  "sections-school-book": msg`School books are split into sections by the AI.`,
  "sections-page": msg`Each page reads as one piece.`,
  "figures-keep-together": msg`The book has labelled pictures like maps or diagrams.`,
  "figures-none": msg`The book has no labelled pictures.`,
  "figures-no-text-layer": msg`Your PDF is a scan (its words can't be selected), so there are no labels to keep together.`,
} satisfies Record<SetupRuleId, MessageDescriptor>

