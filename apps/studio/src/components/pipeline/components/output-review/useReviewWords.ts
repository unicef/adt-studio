import { useLingui } from "@lingui/react/macro"
import type { OutputStatus } from "@adt/types"
import { reviewStatus } from "./review-status"

/** The words for an output under review, the same wherever it is listed. */
export function useReviewWords() {
  const { t, i18n } = useLingui()
  return {
    category: (value: string) => value === "glossary" ? t`Glossary` : value === "quizzes" ? t`Quizzes` : value === "captions" ? t`Captions` : value === "easy-read" ? t`Easy Read` : value === "answers" ? t`Answers` : t`Page text`,
    language: (value: string) => {
      try { return new Intl.DisplayNames([i18n.locale || "en"], { type: "language" }).of(value) ?? value } catch { return value }
    },
    kind: (output: OutputStatus) => {
      const kind = output.identity.kind
      return kind === "translation" ? t`Translation` : kind === "preparation" ? t`Speech text` : kind === "audio" ? t`Audio` : kind === "caption" ? t`Caption` : kind === "easy-read" ? t`Easy Read` : kind === "timestamps" ? t`Timestamps` : t`Image translation`
    },
    status: (output: OutputStatus) => {
      const issue = reviewStatus(output)
      return issue === "missing" ? t`Missing` : issue === "update" ? t`Out of sync` : issue === "review" ? t`Needs review` : t`Warning`
    },
    reasons: (output: OutputStatus) => [...new Set(output.warnings.map((warning) => warning.reason === "legacy" ? t`Freshness is unknown. Existing content has been kept.`
      : warning.reason === "output-conflict" ? t`Multiple retained outputs share this ID. Save one reviewed value or explicitly replace it. Earlier versions remain in history.`
      : warning.reason === "source-conflict" ? t`Conflicting source text uses this ID. Resolve the source conflict before accepting dependent output.`
      : warning.reason === "source-changed" ? t`Source changed. Your edit has been kept.`
      : warning.reason === "preparation-failed" ? t`Text preparation failed. Speech text uses the original text.`
      : warning.reason === "preparation-outdated" ? t`Text preparation is outdated. Speech text uses the original text.`
      : warning.reason === "preparation-missing" ? t`Text preparation is missing. Speech text uses the original text.`
      : t`An input needs review.`))],
  }
}
