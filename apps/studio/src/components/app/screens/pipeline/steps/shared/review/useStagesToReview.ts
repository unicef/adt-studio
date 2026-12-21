import type { StageName } from "@adt/types"
import { useOutputSummary } from "@/hooks/use-outputs"

/** The steps whose results screen has output review. */
const REVIEWED: readonly StageName[] = ["captions", "easy-read", "translate", "speech"]

/** The steps with something saved that may need attention (the dock's dots): develop's sidebar rule. */
export function useStagesToReview(label: string): StageName[] {
  const { data } = useOutputSummary(label)
  return REVIEWED.filter((stage) => {
    const summary = data?.missingStages.includes(stage) ? data.stages[stage] : data?.stagesWithoutMissing[stage]
    return !!summary && (summary.updates > 0 || (summary.reviews ?? 0) > 0 || summary.warnings > 0 || summary.missing > 0)
  })
}
