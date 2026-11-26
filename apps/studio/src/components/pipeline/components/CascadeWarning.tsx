import { Trans, useLingui } from "@lingui/react/macro"
import { LandingPageWarning } from "./LandingPageWarning"
import {
  STAGE_LABEL_MESSAGES,
  getStageLabelI18n,
} from "../pipeline-i18n"
import { useDownstreamWithOutput } from "@/hooks/use-downstream-with-output"
import { useContext } from "react"
import { NrOutcomeContext } from "@/components/app/screens/pipeline/steps/landing/nr-canvas/outcomeModel"

/**
 * Cascade warning shown on a stage's landing page when re-running the stage
 * would reset downstream stages with existing output. Lists only the stages
 * that actually have output to lose, formatted per locale via Intl.ListFormat.
 */
export function CascadeWarning({ stageSlug }: { stageSlug: string }) {
  const { i18n } = useLingui()
  const affected = useDownstreamWithOutput(stageSlug)
  // Lab `failview` a/b on a stage landing: re-run consequences are not a problem box; they are in the lock
  // line and the re-run confirm dialog (failed-empty design §2.4).
  const inOutcomeLanding = useContext(NrOutcomeContext).view !== "current"
  if (affected.length === 0 || inOutcomeLanding) return null

  const names = affected
    .filter((slug) => slug in STAGE_LABEL_MESSAGES)
    .map((slug) => getStageLabelI18n(slug))

  if (names.length === 0) return null

  let formatted: string
  try {
    const lf = new Intl.ListFormat(i18n.locale, {
      style: "long",
      type: "conjunction",
    })
    formatted = lf.format(names)
  } catch {
    formatted = names.join(", ")
  }

  return (
    <LandingPageWarning
      stageSlug={stageSlug}
      show
      variant="cascade"
      title={<Trans>Re-running clears later stages</Trans>}
      description={
        <Trans>
          {formatted} will be reset and need to run again before final outputs
          are available.
        </Trans>
      }
    />
  )
}
