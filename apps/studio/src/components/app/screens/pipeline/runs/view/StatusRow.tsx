import { useState, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useBookRun } from "@/hooks/use-book-run"
import { useVariant } from "@/components/app/lab/variants"
import { CollapsingRunStrip } from "../CollapsingRunStrip"
import type { RunStageActivity } from "../useRunActivity"
import { RunMeter } from "./RunMeter"
import { RunFinishedRow } from "./RunFinished"
import { useResultLine } from "./useRunHold"
import { useRunProgress } from "./useRunProgress"

/**
 * The fixed 52 px status row of a results screen during a re-run (lab `runview` a/b; replaces
 * `CollapsingRunStrip`): the meter while the stage runs, then the finished row for a run this screen
 * watched, until the user leaves. `null` when there is nothing to say, so the screen's own next-step
 * card or notices show as today.
 */
export function useStatusRow(label: string, slug: string, activity: RunStageActivity | null, hint?: ReactNode): { node: ReactNode; showing: "meter" | "finished" | null } {
  const { t } = useLingui()
  const { cancelRun, stageState } = useBookRun()
  const progress = useRunProgress(slug, activity)
  const active = !!progress && progress.phase !== "idle"
  const [watching, setWatching] = useState(active)
  const [finished, setFinished] = useState(false)
  if (active && !watching) {
    setWatching(true)
    setFinished(false)
  }
  if (!active && watching) {
    setWatching(false)
    if (stageState(slug) === "done") setFinished(true)
  }
  const resultLine = useResultLine(slug) ?? t`${getStageLabelI18n(slug)} finished`
  if (active && progress)
    return {
      showing: "meter",
      node: <RunMeter label={label} progress={progress} shape="row" onCancel={cancelRun} hint={hint ?? t`Editing opens when it finishes.`} />,
    }
  if (finished && activity) return { showing: "finished", node: <RunFinishedRow label={label} slug={slug} hex={activity.hex} result={resultLine} /> }
  return { showing: null, node: null }
}

/** `CollapsingRunStrip` under lab `runview` "current"; the fixed status row under a / b. */
export function RunStatusSlot({ label, slug, stage, outcome }: { label: string; slug: string; stage: RunStageActivity; outcome?: ReactNode }) {
  const runRowOn = useVariant("runview") !== "current"
  const row = useStatusRow(label, slug, stage, outcome)
  if (!runRowOn) return <CollapsingRunStrip stage={stage} outcome={outcome} />
  return <>{row.node}</>
}
