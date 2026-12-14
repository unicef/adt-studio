import { useLingui } from "@lingui/react/macro"
import { useBookRun } from "@/hooks/use-book-run"
import { useRunActivity, useStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { StepShell, useStepEmptyView, useStepLoading, useStepLoadingView, useStepRunningView, useRunViewPick, useStageShape } from "./shared/StepShell"
import { historyRecoveryView } from "./shared/historyRecoveryView"
import { TranslateResults } from "./translate/TranslateResults"
import { useTranslateData } from "./translate/useTranslateData"
import type { StepProps } from "./shared/types"
import { useResultsView } from "./shared/results/useResultsView"
import { LanguagesPageByPage } from "./translate/pagebypage/LanguagesPageByPage"
import { pageByPageRoute } from "./shared/pagebypage/resultsRoute"

export function TranslateStep(props: StepProps) {
  const { label } = props
  const { t } = useLingui()
  const run = useRunActivity()
  const activity = useStageActivity("translate")
  const { stageState } = useBookRun()
  const data = useTranslateData(label, activity.isActive)
  const done = stageState("translate") === "done"
  const entryCount = data.catalog?.entries.length ?? 0
  const hasOutput = entryCount > 0 && (done || data.hasTranslations)

  const loading = useStepLoading(props, { isLoading: data.isLoading, hasOutput: entryCount > 0, error: data.error })
  const shape = useStageShape(props)
  const runningView = useStepRunningView({
    ...props,
    stage: activity,
    isCancelling: run.isCancelling,
    onCancel: run.cancelRun,
    outcome: t`Translations show up here as each batch finishes.`,
  })
  const loadingView = useStepLoadingView(props, { shape: "list" })
  const emptyView = useStepEmptyView(props)

  const runPick = useRunViewPick(props.plugin.slug, activity.isActive && data.hasTranslations)
  const resultsView = useResultsView()
  const recovery = historyRecoveryView(props, data.error, data.refetch)
  if (recovery) return <StepShell {...props} {...recovery} />
  // Lab `resultsview` "page" (the default): the page-by-page screen (its own skeleton while the catalog loads).
  if (resultsView !== "current" && pageByPageRoute({ busy: activity.isActive && !data.hasTranslations, held: runPick.held, loading, hasOutput, shape }) === "pages")
    return (
      <LanguagesPageByPage stepProps={props} data={data} done={done} loading={loading} />
    )
  const phaseView =
    (activity.isActive && !data.hasTranslations && !loading) || runPick.held ? runPick.pick(runningView, emptyView) : loading ? loadingView : !hasOutput ? emptyView : null
  if (phaseView) return <StepShell {...props} {...phaseView} />

  return <TranslateResults {...props} data={data} done={done} />
}
