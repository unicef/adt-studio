import type { MessageDescriptor } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import type { QuestionId } from "./decide"

/**
 * The Look chat's set questions in words, one table: what the assistant asks and each answer's
 * label, as the screen shows them (`says`, `labels[value].ui`), and the same in plain English for
 * the AI box (`en`), so the AI hears the question and answer the person saw. The answer values are
 * decide.ts's `QUESTIONS`.
 */
export const QUESTION_WORDS: Record<QuestionId, { says: (askPage: number) => MessageDescriptor; en: (page: number) => string; labels: Record<string, { ui: MessageDescriptor; en: string }> }> = {
  /* eslint-disable lingui/no-unlocalized-strings -- the `en` words go to the AI box's prompt, never shown */
  page: {
    says: (askPage) => msg`First, look at page ${askPage} of your book. Are its words part of the picture?`,
    en: (page) => `Are the words on page ${page} part of the picture?`,
    labels: {
      "in-art": { ui: msg`Yes, drawn into it`, en: "Yes, drawn into it" },
      beside: { ui: msg`No, they sit beside it`, en: "No, they sit beside it" },
      text: { ui: msg`It's mostly words`, en: "It's mostly words" },
      unsure: { ui: msg`Not sure`, en: "Not sure" },
    },
  },
  phone: {
    says: () => msg`Will most people read it on a phone?`,
    en: () => "Will most people read it on a phone?",
    labels: {
      phone: { ui: msg`Yes, mostly phones`, en: "Yes, mostly phones" },
      big: { ui: msg`No, bigger screens`, en: "No, bigger screens" },
      both: { ui: msg`Both`, en: "Both" },
    },
  },
  design: {
    says: () => msg`How much does the printed design matter?`,
    en: () => "How much does the printed design matter?",
    labels: {
      same: { ui: msg`It must look the same`, en: "It must look the same" },
      reading: { ui: msg`Easy reading matters more`, en: "Easy reading matters more" },
    },
  },
  cost: {
    says: () => msg`Is it fine if the AI takes longer and the AI service may charge for it?`,
    en: () => "Is it fine if the AI takes longer and the AI service may charge for it?",
    labels: {
      ok: { ui: msg`Yes, that's fine`, en: "Yes, that's fine" },
      free: { ui: msg`I'd rather keep it quick and free`, en: "I'd rather keep it quick and free" },
    },
  },
  /* eslint-enable lingui/no-unlocalized-strings */
}
