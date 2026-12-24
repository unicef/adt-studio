import { OUTPUT_KIND_TO_STAGE, type StageName } from "@adt/types"
import { useOutputs, useOutputSummary } from "@/hooks/use-outputs"

/** The steps whose results screen has output review. */
const REVIEWED: readonly StageName[] = ["captions", "easy-read", "translate", "speech"]
/** The steps that work on texts other steps write. */
const FROM_TEXTS: readonly StageName[] = ["translate", "speech"]

/** The steps with something saved that may need attention (the dock's dots): develop's sidebar rule. */
export function useStagesToReview(label: string): StageName[] {
  const { data } = useOutputSummary(label)
  const summaryOf = (stage: StageName) => (data?.missingStages.includes(stage) ? data.stages[stage] : data?.stagesWithoutMissing[stage])
  const flagged = REVIEWED.filter((stage) => {
    const summary = summaryOf(stage)
    return !!summary && (summary.updates > 0 || (summary.reviews ?? 0) > 0 || summary.warnings > 0 || summary.missing > 0)
  })
  // Only missing items: one whose text isn't written yet (a picture without a description) is work for the step that
  // writes the text, and this step's screen doesn't list it.
  const onlyMissing = flagged.filter((stage) => {
    const summary = summaryOf(stage)
    return FROM_TEXTS.includes(stage) && !!summary && summary.updates + (summary.reviews ?? 0) + summary.warnings === 0
  })
  const { data: catalog } = useOutputs(onlyMissing.length > 0 ? label : "")
  if (!catalog) return flagged
  return flagged.filter(
    (stage) =>
      !onlyMissing.includes(stage) ||
      catalog.outputs.some((output) => output.missing && !output.excluded && OUTPUT_KIND_TO_STAGE[output.identity.kind] === stage && (output.identity.kind === "image-translation" || !!output.sourceText?.trim())),
  )
}
