import { STAGE_ORDER, type StageName } from "@adt/types"

/** The stages whose saved manual work a run may replace (develop's `useStageRunConfirmation`). */
export const PROTECTED_STAGES = ["sectioning", "toc"] as const satisfies readonly StageName[]
export type ProtectedStage = (typeof PROTECTED_STAGES)[number]

/**
 * The protected stages a `fromStage → toStage` run goes through, in pipeline order. A run of an
 * unknown range is treated as covering every protected stage, so it is never started unasked.
 */
export function protectedStagesFor(fromStage: string, toStage: string): ProtectedStage[] {
  const from = STAGE_ORDER.indexOf(fromStage as StageName)
  const to = STAGE_ORDER.indexOf(toStage as StageName)
  if (from < 0 || to < 0) return [...PROTECTED_STAGES]
  return PROTECTED_STAGES.filter((stage) => {
    const at = STAGE_ORDER.indexOf(stage)
    return at >= from && at <= to
  })
}
