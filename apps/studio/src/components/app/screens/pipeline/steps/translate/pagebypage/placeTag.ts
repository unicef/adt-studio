import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import { entryPlace } from "../entryPlace"

/** The small tag naming where a text sits (replaces ids like `pg006_t037`). */
export function placeTag(id: string): MessageDescriptor | null {
  switch (entryPlace(id).kind) {
    case "page-text":
      return msg`Page text`
    case "image":
      return msg`Picture description`
    case "easy-read":
      return msg`Easy Read`
    case "answer":
      return msg`Activity answer`
    case "quiz-question":
    case "quiz-option":
    case "quiz-explanation":
      return msg`Quiz`
    case "glossary-term":
    case "glossary-definition":
      return msg`Glossary`
    default:
      return null
  }
}
