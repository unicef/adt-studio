import type { StageName } from "@adt/types"
import { useOutputSummary } from "@/hooks/use-outputs"

/** Whether something a stage saved may need attention (the dock's dot): develop's sidebar rule. */
export function useStageNeedsReview(label: string, stage: StageName): boolean {
  const { data } = useOutputSummary(label)
  const summary = data?.missingStages.includes(stage) ? data.stages[stage] : data?.stagesWithoutMissing[stage]
  return !!summary && (summary.updates > 0 || (summary.reviews ?? 0) > 0 || summary.warnings > 0 || summary.missing > 0)
}
