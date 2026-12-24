import type { I18n } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"

/** The server's names for what an imported book must make again, as steps. */
const IMPORTED_FEATURES: Record<string, string> = {
  Speech: "speech",
  Quizzes: "quizzes",
  "Easy Read": "easy-read",
  "Sign Language": "sign-language",
}

/** Why an export failed, in the person's language when the server's text is one we know. */
export function exportErrorText(message: string, i18n: I18n): string {
  const imported = message.match(/^Regenerate these imported features before exporting: (.+?)\. /)?.[1]
  if (!imported) return message
  const features = imported
    .split(", ")
    .map((name) => (IMPORTED_FEATURES[name] ? getStageLabelI18n(IMPORTED_FEATURES[name]) : name))
    .join(", ")
  return i18n._(msg`Regenerate these imported features before exporting: ${features}. Their exported runtime data cannot be edited safely as pipeline entities.`)
}
