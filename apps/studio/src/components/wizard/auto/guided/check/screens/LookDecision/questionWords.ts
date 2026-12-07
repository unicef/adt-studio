import type { MessageDescriptor } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import type { QuestionId } from "./decide"

export const QUESTION_WORDS: Record<QuestionId, { says: (askPage: number) => MessageDescriptor; labels: Record<string, { ui: MessageDescriptor }> }> = {
  page: {
    says: (askPage) => msg`First, look at page ${askPage} of your book. Are its words part of the picture?`,
    labels: {
      "in-art": { ui: msg`Yes, drawn into it` },
      beside: { ui: msg`No, they sit beside it` },
      text: { ui: msg`It's mostly words` },
      unsure: { ui: msg`Not sure` },
    },
  },
  phone: {
    says: () => msg`Will most people read it on a phone?`,
    labels: {
      phone: { ui: msg`Yes, mostly phones` },
      big: { ui: msg`No, bigger screens` },
      both: { ui: msg`Both` },
    },
  },
  design: {
    says: () => msg`How much does the printed design matter?`,
    labels: {
      same: { ui: msg`It must look the same` },
      reading: { ui: msg`Easy reading matters more` },
    },
  },
  cost: {
    says: () => msg`Is it fine if the AI takes longer and the AI service may charge for it?`,
    labels: {
      ok: { ui: msg`Yes, that's fine` },
      free: { ui: msg`I'd rather keep it quick and free` },
    },
  },
}
