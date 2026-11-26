import type { ReactNode } from "react"
import { ShieldCheck } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { LandingPageWarning } from "@/components/pipeline/components/LandingPageWarning"
import { useAccessibilityAssessment } from "@/hooks/use-debug"
import { useBookTasks } from "@/hooks/use-book-tasks"
import { usePackageAdt } from "@/hooks/use-books"
import { useStageStatus } from "@/hooks/use-stage-status"
import { StepLandingShell } from "./StepLandingShell"
import { ValidationCanvas } from "./book-canvas/ValidationCanvas"
import { ValidationNrCanvas } from "./nr-canvas/stages/Validation"
import { useVariant } from "@/components/app/lab/variants"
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
  const { isTaskRunning } = useBookTasks(bookLabel)
  const storyboard = useStageStatus("storyboard")
  const nrcanvas = useVariant("nrcanvas")
  const validationRun = useValidationRun(bookLabel, { hex: VALIDATION?.hex ?? "#059669", icon: VALIDATION?.icon ?? ShieldCheck })

  const isRunning = packageAdt.isPending || isTaskRunning("package-adt")
  const isCompleted = Boolean(assessment.data?.assessment)
  const storyboardReady = storyboard.isCompleted || storyboard.isRunning

  return (
    <StepLandingShell
      title={<Trans>Accessibility check</Trans>}
      description={<Trans>Builds the book and checks the whole thing for accessibility, so the results match exactly what readers get. Notes you leave in Preview show up here too.</Trans>}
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
      rerunLabel={<Trans>Check again</Trans>}
      onRun={() => packageAdt.mutate(bookLabel)}
      canvas={nrcanvas === "current" ? <ValidationCanvas bookLabel={bookLabel} /> : <ValidationNrCanvas bookLabel={bookLabel} concept={nrcanvas} runActivity={validationRun.activity} />}
    >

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
