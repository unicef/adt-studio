import type { ReactNode } from "react"
import { ArrowRight, ShieldCheck } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { LandingPageWarning } from "@/components/pipeline/components/LandingPageWarning"
import { useAccessibilityAssessment } from "@/hooks/use-debug"
import { useBookTasks } from "@/hooks/use-book-tasks"
import { usePackageAdt } from "@/hooks/use-books"
import { useStageStatus } from "@/hooks/use-stage-status"
import { StepLandingShell } from "./StepLandingShell"
import { ValidationNrCanvas } from "./nr-canvas/stages/Validation"
import { STAGES } from "@/components/pipeline/stage-config"
import { useValidationRun } from "../validation/useValidationRun"

const VALIDATION = STAGES.find((stage) => stage.slug === "validation")

export function ValidationLanding({
  bookLabel,
  beforeRun,
}: {
  bookLabel: string
  beforeRun?: ReactNode
}) {
  const assessment = useAccessibilityAssessment(bookLabel)
  const packageAdt = usePackageAdt()
  const { t } = useLingui()
  const { isTaskRunning } = useBookTasks(bookLabel)
  const storyboard = useStageStatus("storyboard")
  const validationRun = useValidationRun(bookLabel, { hex: VALIDATION?.hex ?? "#059669", icon: VALIDATION?.icon ?? ShieldCheck })

  const isRunning = packageAdt.isPending || isTaskRunning("package-adt")
  const isCompleted = Boolean(assessment.data?.assessment)
  const storyboardReady = storyboard.isCompleted || storyboard.isRunning

  return (
    <StepLandingShell
      title={<Trans>Accessibility check</Trans>}
      description={<Trans>Checks the finished book before you export it.</Trans>}
      beforeRun={beforeRun}
      bookLabel={bookLabel}
      stageSlug="validation"
      isRunning={isRunning}
      runActivity={validationRun.activity}
      isCompleted={isCompleted}
      hasError={packageAdt.isError}
      canRun={storyboardReady}
      disabledReason={
        !storyboardReady ? (
          <Trans>Finish Storyboard first. The check needs the built book.</Trans>
        ) : undefined
      }
      runLabel={<Trans>Check the book</Trans>}
      runIcon={ArrowRight}
      costNote={t`Storyboard done · under a minute`}
      rerunLabel={<Trans>Check again</Trans>}
      onRun={() => packageAdt.mutate(bookLabel)}
      canvas={<ValidationNrCanvas bookLabel={bookLabel} concept="a" runActivity={validationRun.activity} />}
    >
      <section data-settings-card="" className="flex flex-col gap-2.5">
        <h3 className="text-sm font-semibold text-foreground">
          <Trans>What is checked</Trans>
        </h3>
        <p className="text-[12.5px] leading-[19px] text-muted-foreground">
          <Trans>Picture descriptions, contrast, reading order, heading levels and the language of each page.</Trans>
        </p>
      </section>

      {!storyboardReady && (
        <LandingPageWarning
          stageSlug="validation"
          variant="prereq"
          title={<Trans>Storyboard hasn't run yet</Trans>}
          description={
            <Trans>
              There are no pages to build yet, so there is nothing to check. Run
              Storyboard first.
            </Trans>
          }
        />
      )}
    </StepLandingShell>
  )
}
