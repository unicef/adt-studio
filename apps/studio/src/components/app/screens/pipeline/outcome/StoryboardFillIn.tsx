import { useVariant } from "@/components/app/lab/variants"
import type { StageRerun } from "@/components/app/screens/pipeline/runs/useStageRerun"
import { FillInStage } from "@/components/app/screens/pipeline/steps/landing/nr-canvas/FillInStage"
import { NrOutcomeContext } from "@/components/app/screens/pipeline/steps/landing/nr-canvas/outcomeModel"
import { useStageOutcome } from "./useStageOutcome"

/**
 * Storyboard's Fill-in board (lab `runview` b) with its run's outcome (FE09): the same outcome hook as the other
 * stages' boards, so a live failure is announced once and the focus moves from Cancel to the outcome's action.
 */
export function StoryboardFillIn({ label, running, rerun }: { label: string; running: boolean; rerun: StageRerun }) {
  const failview = useVariant("failview")
  const { outcome } = useStageOutcome({
    label,
    slug: "storyboard",
    hasOutput: false,
    retry: { run: rerun.run, canRun: rerun.canRun, reason: rerun.disabledReason },
    enabled: failview !== "current",
  })
  return (
    <NrOutcomeContext.Provider value={{ outcome: running ? null : outcome, view: failview }}>
      <FillInStage label={label} slug="storyboard" />
    </NrOutcomeContext.Provider>
  )
}
