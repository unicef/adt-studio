/* eslint-disable lingui/no-unlocalized-strings -- sent to the AI box's prompt in English, never shown */
import type { QuestionId } from "./decide"

/** What the AI box is told about the person's answers: the questions and answers they saw, in English. */
export const QUESTION_EN: Record<QuestionId, (page: number) => string> = {
  page: (page) => `Are the words on page ${page} part of the picture?`,
  phone: () => "Will most people read it on a phone?",
  design: () => "How much does the printed design matter?",
  cost: () => "Is it fine if the AI takes longer and the AI service may charge for it?",
}
export const ANSWER_EN: Record<string, string> = {
  "page:in-art": "Yes, drawn into it",
  "page:beside": "No, they sit beside it",
  "page:text": "It's mostly words",
  "page:unsure": "Not sure",
  "phone:phone": "Yes, mostly phones",
  "phone:big": "No, bigger screens",
  "phone:both": "Both",
  "design:same": "It must look the same",
  "design:reading": "Easy reading matters more",
  "cost:ok": "Yes, that's fine",
  "cost:free": "I'd rather keep it quick and free",
}
