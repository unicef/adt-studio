import { useVariant } from "@/components/app/lab/variants"
import { STAGES } from "@/components/pipeline/stage-config"
import { OutcomeNotice } from "./OutcomeNotice"
import { useStageOutcome, type StageOutcomeOptions } from "./useStageOutcome"

/** Lab `failview` a/b is on: the outcome row replaces a screen's own notices. */
export function useOutcomeView(): boolean {
  return useVariant("failview") !== "current"
}

/**
 * The outcome in the 52 px status row of a results screen that has no `useStageSurface` (Extract,
 * Sectioning, Read aloud, Accessibility check): nothing while the stage runs (the meter owns the row),
 * nothing under lab `failview` "current".
 */
export function StageOutcomeRow(props: StageOutcomeOptions & { hex?: string }) {
  return useOutcomeRow(props).node
}

/** The row and whether there is an outcome (so a screen can drop its "finished" card under it). */
export function useOutcomeRow({ hex, ...options }: StageOutcomeOptions & { hex?: string }) {
  const view = useVariant("failview")
  const { outcome, others } = useStageOutcome({ ...options, enabled: (options.enabled ?? true) && view !== "current" })
  const color = hex ?? STAGES.find((stage) => stage.slug === options.slug)?.hex ?? "#64748b"
  return { outcome, node: outcome ? <OutcomeNotice outcome={outcome} shape="row" slim={view === "b"} hex={color} others={others} /> : null }
}
