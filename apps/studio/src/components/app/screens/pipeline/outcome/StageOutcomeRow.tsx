import { STAGES } from "@/components/pipeline/stage-config"
import { OutcomeNotice } from "./OutcomeNotice"
import { useStageOutcome, type StageOutcomeOptions } from "./useStageOutcome"

/** The outcome row replaces a screen's own notices (always, since the failed / empty design was picked). */
export function useOutcomeView(): boolean {
  return true
}

/**
 * The outcome in the 52 px status row of a results screen that has no `useStageSurface` (Extract,
 * Sectioning, Read aloud, Accessibility check): nothing while the stage runs (the meter owns the row),
 * one row with the stage's outcome otherwise.
 */
export function StageOutcomeRow(props: StageOutcomeOptions & { hex?: string }) {
  return useOutcomeRow(props).node
}

/** The row and whether there is an outcome (so a screen can drop its "finished" card under it). */
export function useOutcomeRow({ hex, ...options }: StageOutcomeOptions & { hex?: string }) {
  const { outcome, others } = useStageOutcome({ ...options, enabled: options.enabled ?? true })
  const color = hex ?? STAGES.find((stage) => stage.slug === options.slug)?.hex ?? "#64748b"
  return { outcome, node: outcome ? <OutcomeNotice outcome={outcome} shape="row" slim={false} hex={color} others={others} /> : null }
}
