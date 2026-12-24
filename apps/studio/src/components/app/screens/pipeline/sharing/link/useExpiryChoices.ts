import { useLingui } from "@lingui/react/macro"
import { EXPIRY_OPTIONS, type ExpiryChoiceValue } from "@/components/pipeline/stages/publish/expiry-options"
import type { Choice } from "./parts"

/** The end dates a link can have; `none` renames the one without a date. */
export function useExpiryChoices(none?: string): Choice<ExpiryChoiceValue>[] {
  const { i18n } = useLingui()
  return EXPIRY_OPTIONS.map(({ value, label }) => ({ value, label: value === "never" && none ? none : i18n._(label) }))
}
