import type { ReactNode } from "react"
import { ArrowRight, Check, ShieldCheck } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { LandingPageWarning } from "@/components/pipeline/components/LandingPageWarning"
import { useAccessibilityAssessment } from "@/hooks/use-debug"
import { useBookTasks } from "@/hooks/use-book-tasks"
import { usePackageAdt } from "@/hooks/use-books"
import { useStageStatus } from "@/hooks/use-stage-status"
import { StepLandingShell } from "./StepLandingShell"
import { SettingsCard } from "./ui/SettingsCard"
import { guideTextId } from "./guides/guide"
import { SettingGuide } from "./guides/SettingGuide"
import { CHECKS, checksGuide } from "./guides/content/validation"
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
      <SettingsCard>
        <SettingGuide guide={checksGuide}>
          <h3 data-guide-label="" className="mb-1 text-sm leading-5 font-semibold text-foreground">
            <Trans>What is checked</Trans>
          </h3>
          {/* Buttons, so the keyboard reaches each check's guide; they look like the list they are. */}
          <ul className="-mx-1.5 flex flex-col">
            {CHECKS.map((check) => (
              <li key={check}>
                <button
                  type="button"
                  data-option={check}
                  aria-describedby={guideTextId(checksGuide, check)}
                  className="flex w-full cursor-default items-center gap-2.5 rounded-md px-1.5 py-1 text-left text-[13.5px] leading-[19px] text-foreground transition-colors duration-150 outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-[color:var(--ring)]"
                >
                  <Check aria-hidden className="size-3.5 shrink-0 text-(--tint)" strokeWidth={2.4} />
                  {checksGuide.options[check].title}
                </button>
              </li>
            ))}
          </ul>
        </SettingGuide>
      </SettingsCard>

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
