import { useLingui } from "@lingui/react/macro"
import { useBookRun } from "@/hooks/use-book-run"
import { useRunActivity, useStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { StepShell, useStepEmptyView, useStepLoading, useStepLoadingView, useStepRunningView, useRunViewPick } from "./shared/StepShell"
import { TranslateResults } from "./translate/TranslateResults"
import { useTranslateData } from "./translate/useTranslateData"
import type { StepProps } from "./shared/types"
import { useResultsView } from "./shared/results/useResultsView"
import { LanguagesResults } from "./translate/results/LanguagesResults"
import { plural } from "@lingui/core/macro"
import { LanguagesPageByPage } from "./translate/pagebypage/LanguagesPageByPage"
import { PageByPageNothing } from "./shared/pagebypage/PageByPageNothing"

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

  const loading = useStepLoading(props, { isLoading: data.isLoading, hasOutput: entryCount > 0 })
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
  // Lab `resultsview` a/b: the one results screen (its own skeleton while the catalog loads).
  if (resultsView !== "current" && !((activity.isActive && !data.hasTranslations) || runPick.held) && (loading || hasOutput))
    return resultsView === "page" ? (
      <LanguagesPageByPage stepProps={props} data={data} done={done} loading={loading} />
    ) : (
      <LanguagesResults stepProps={props} data={data} done={done} loading={loading} />
    )
  const phaseView =
    (activity.isActive && !data.hasTranslations) || runPick.held ? runPick.pick(runningView, emptyView) : loading ? loadingView : !hasOutput ? emptyView : null
  if (resultsView === "page" && done && entryCount === 0 && !loading && !activity.isActive && !runPick.held)
    return <PageByPageNothing stepProps={props} count={t`${plural(0, { one: "# text", other: "# texts" })}`} fallback={<StepShell {...props} {...emptyView} />} />
  if (phaseView) return <StepShell {...props} {...phaseView} />

  return <TranslateResults {...props} data={data} done={done} />
}
