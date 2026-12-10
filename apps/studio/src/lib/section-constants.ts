import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import { i18n } from "@lingui/core"

/** Section type values only — use {@link getSectionTypeLabel} for display text. */
export const SECTION_TYPES = [
  { value: "text_only" },
  { value: "text_and_single_image" },
  { value: "text_and_images" },
  { value: "images_only" },
  { value: "boxed_text" },
  { value: "activity_matching" },
  { value: "activity_fill_in_a_table" },
  { value: "activity_multiple_choice" },
  { value: "activity_multi_select" },
  { value: "activity_underline_text" },
  { value: "activity_true_false" },
  { value: "activity_open_ended_answer" },
  { value: "activity_fill_in_the_blank" },
  { value: "activity_sorting" },
  { value: "activity_ordering" },
  { value: "activity_other" },
  { value: "front_cover" },
  { value: "inside_cover" },
  { value: "back_cover" },
  { value: "separator" },
  { value: "credits" },
  { value: "foreword" },
  { value: "table_of_contents" },
  { value: "other" },
] as const

const SECTION_GROUP_LABEL_MESSAGES: Record<string, MessageDescriptor> = {
  content: msg`Content`,
  activities: msg`Activities`,
  structure: msg`Structure`,
  other: msg`Other`,
}

/** Grouped section types — use {@link getSectionTypeGroupLabel} for the group heading. */
export const SECTION_TYPE_GROUPS = [
  {
    id: "content" as const,
    types: SECTION_TYPES.filter(
      (t) =>
        ["text_only", "text_and_single_image", "text_and_images", "images_only", "boxed_text"].includes(t.value)
    ),
  },
  {
    id: "activities" as const,
    types: SECTION_TYPES.filter((t) => t.value.startsWith("activity_")),
  },
  {
    id: "structure" as const,
    types: SECTION_TYPES.filter((t) =>
      ["front_cover", "inside_cover", "back_cover", "separator", "credits", "foreword", "table_of_contents"].includes(
        t.value
      )
    ),
  },
  {
    id: "other" as const,
    types: SECTION_TYPES.filter((t) => t.value === "other"),
  },
] as const

const SECTION_TYPE_LABEL_MESSAGES: Record<string, MessageDescriptor> = {
  text_only: msg`Text Only`,
  text_and_single_image: msg`Text & Single Image`,
  text_and_images: msg`Text & Images`,
  images_only: msg`Images Only`,
  boxed_text: msg`Boxed Text`,
  activity_matching: msg`Activity: Matching`,
  activity_fill_in_a_table: msg`Activity: Fill in a Table`,
  activity_multiple_choice: msg`Activity: Multiple Choice`,
  activity_multi_select: msg`Activity: Multi-Select`,
  activity_underline_text: msg`Activity: Underline Text`,
  activity_true_false: msg`Activity: True / False`,
  activity_open_ended_answer: msg`Activity: Open-Ended Answer`,
  activity_fill_in_the_blank: msg`Activity: Fill in the Blank`,
  activity_sorting: msg`Activity: Sorting`,
  activity_ordering: msg`Activity: Ordering`,
  activity_other: msg`Activity: Other`,
  front_cover: msg`Front Cover`,
  inside_cover: msg`Inside Cover`,
  back_cover: msg`Back Cover`,
  separator: msg`Separator`,
  credits: msg`Credits`,
  foreword: msg`Foreword`,
  table_of_contents: msg`Table of Contents`,
  other: msg`Other`,
}

const SECTION_TYPE_DESC_MESSAGES: Record<string, MessageDescriptor> = {
  text_only: msg`A section containing only text content.`,
  text_and_single_image: msg`A section with text and a single image.`,
  text_and_images: msg`A section with text and multiple images.`,
  images_only: msg`A section containing only images.`,
  boxed_text: msg`A section with text in a highlighted box.`,
  activity_matching: msg`A matching activity where students connect related items.`,
  activity_fill_in_a_table: msg`A table-filling activity.`,
  activity_multiple_choice: msg`A multiple choice activity.`,
  activity_multi_select: msg`A select-all-that-apply activity where the learner can choose more than one option per question.`,
  activity_underline_text: msg`An activity where the learner underlines one or more words, phrases, or sentences directly in the text.`,
  activity_true_false: msg`A true or false activity.`,
  activity_open_ended_answer: msg`An open-ended answer activity.`,
  activity_fill_in_the_blank: msg`A fill-in-the-blank activity.`,
  activity_sorting: msg`A sorting activity.`,
  activity_ordering: msg`An activity where learners arrange items into the correct order.`,
  activity_other: msg`An activity that does not fit the standard categories.`,
  front_cover: msg`The front cover of the book.`,
  inside_cover: msg`The inside cover of the book.`,
  back_cover: msg`The back cover of the book.`,
  separator: msg`A separator page between sections.`,
  credits: msg`The credits page.`,
  foreword: msg`The foreword or introduction.`,
  table_of_contents: msg`The table of contents.`,
  other: msg`Any other section type.`,
}

export function getSectionTypeGroupLabel(groupId: string): string {
  const descriptor = SECTION_GROUP_LABEL_MESSAGES[groupId]
  return descriptor ? i18n._(descriptor) : groupId
}

export function getSectionTypeLabel(value: string): string {
  const descriptor = SECTION_TYPE_LABEL_MESSAGES[value]
  if (descriptor) return i18n._(descriptor)
  return value.replace(/_/g, " ")
}

export function getSectionTypeDescription(value: string): string | undefined {
  const descriptor = SECTION_TYPE_DESC_MESSAGES[value]
  return descriptor ? i18n._(descriptor) : undefined
}

export function getSectionTypeLabelMsg(value: string): MessageDescriptor | undefined {
  return SECTION_TYPE_LABEL_MESSAGES[value]
}

export function getSectionTypeDescMsg(value: string): MessageDescriptor | undefined {
  return SECTION_TYPE_DESC_MESSAGES[value]
}

// ── Friendly part kinds (Sectioning, design §1.2) ───────────────────────────────
// What the user reads everywhere in the Sectioning stage (card, rail, kind menu, grid). The technical labels above
// stay for Book settings; the key itself is shown in the kind menu's tooltip.

const SECTION_TYPE_FRIENDLY: Record<string, MessageDescriptor> = {
  text_only: msg`Text`,
  text_and_single_image: msg`Text with one picture`,
  text_and_images: msg`Text with pictures`,
  images_only: msg`Pictures only`,
  boxed_text: msg`Text in a box`,
  front_cover: msg`Front cover`,
  separator: msg`Chapter opener`,
  table_of_contents: msg`Contents list`,
  foreword: msg`Introduction`,
  inside_cover: msg`Publisher details`,
  credits: msg`Credits and thanks`,
  back_cover: msg`Back cover`,
  activity_multiple_choice: msg`Activity · Pick one answer`,
  activity_multi_select: msg`Activity · Pick all that apply`,
  activity_true_false: msg`Activity · True or false`,
  activity_matching: msg`Activity · Match the pairs`,
  activity_sorting: msg`Activity · Sort into groups`,
  activity_ordering: msg`Activity · Put in order`,
  activity_fill_in_the_blank: msg`Activity · Fill in the blanks`,
  activity_fill_in_a_table: msg`Activity · Fill in a table`,
  activity_underline_text: msg`Activity · Underline in the text`,
  activity_open_ended_answer: msg`Activity · Write an answer`,
  activity_other: msg`Activity · Another kind`,
  other: msg`Not sure`,
}

const SECTION_TYPE_LINE: Record<string, MessageDescriptor> = {
  text_only: msg`Reading text, no pictures.`,
  text_and_single_image: msg`Text beside or under one picture.`,
  text_and_images: msg`Text with two or more pictures.`,
  images_only: msg`One or more pictures, no text to read.`,
  boxed_text: msg`A tip, fact or note set apart in a box.`,
  front_cover: msg`The book's cover.`,
  separator: msg`A title page that starts a chapter or part.`,
  table_of_contents: msg`The list of chapters and page numbers.`,
  foreword: msg`A preface or note before the story.`,
  inside_cover: msg`Copyright, ISBN, edition.`,
  credits: msg`Who made the book, thanks, photo credits.`,
  back_cover: msg`The last page of the book.`,
  other: msg`The AI could not tell. Pick a kind.`,
}

/** The kind menu's three groups (design §1.2), in menu order; `other` closes the reading group. */
export const PART_KIND_GROUPS = [
  { id: "reading" as const, label: msg`Reading pages`, kinds: ["text_only", "text_and_single_image", "text_and_images", "images_only", "boxed_text", "other"] },
  { id: "book" as const, label: msg`Book pages`, kinds: ["front_cover", "separator", "table_of_contents", "foreword", "inside_cover", "credits", "back_cover"] },
  {
    id: "activities" as const,
    label: msg`Activities`,
    kinds: [
      "activity_multiple_choice",
      "activity_multi_select",
      "activity_true_false",
      "activity_matching",
      "activity_sorting",
      "activity_ordering",
      "activity_fill_in_the_blank",
      "activity_fill_in_a_table",
      "activity_underline_text",
      "activity_open_ended_answer",
      "activity_other",
    ],
  },
] as const

/** The friendly name of a part kind ("Chapter opener"); an unknown key falls back to its words. */
export function getPartKindLabel(value: string): string {
  const descriptor = SECTION_TYPE_FRIENDLY[value]
  return descriptor ? i18n._(descriptor) : value.replace(/_/g, " ")
}

/** The kind menu's one line under a kind ("Copyright, ISBN, edition."); activities have none. */
export function getPartKindLine(value: string): string | undefined {
  const descriptor = SECTION_TYPE_LINE[value]
  return descriptor ? i18n._(descriptor) : undefined
}
