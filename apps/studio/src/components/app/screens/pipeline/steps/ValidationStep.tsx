import { useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { RunStatusSlot } from "@/components/app/screens/pipeline/runs/view/StatusRow"
import { useOutcomeRow, useOutcomeView } from "@/components/app/screens/pipeline/outcome/StageOutcomeRow"
import { ReviewerValidationSummaryTab } from "@/components/validation/ReviewerValidationSummaryTab"
import { useAccessibilityAssessment } from "@/hooks/use-debug"
import { useAllPagesPruned } from "@/hooks/use-all-pages-pruned"
import { useReviewerValidationCatalog, useReviewerValidationSessions } from "@/hooks/use-reviewer-validation"
import { cn } from "@/lib/utils"
import { isResultsShape } from "@/components/app/screens/pipeline/shared/stageShape"
import { StepShell, useStepEmptyView, useStepLoading, useStepLoadingView, useStepRunningView, useRunViewPick, useStageShape } from "./shared/StepShell"
import { StepBody } from "./shared/ui"
import { historyRecoveryView } from "./shared/historyRecoveryView"
import { useStageSurface } from "./shared/useStageSurface"
import type { StepProps } from "./shared/types"
import { useResultsView } from "./shared/results/useResultsView"
import { AccessibilityResults } from "./validation/results/AccessibilityResults"
import { AllPrunedProblem, UnreadableReportProblem } from "./validation/results/CheckProblem"
import { useKeptSections } from "./landing/book-canvas/useKeptSections"
import { AccessibilityReport } from "./validation/AccessibilityReport"
import { RecheckButton } from "./validation/RecheckButton"
import { ValidationRail } from "./validation/ValidationRail"
import { AllPrunedNotice, PackagingFailedNotice, ReportUnreadableNotice, usePackagingWarningNote } from "./validation/ValidationNotices"
import { useCheckOnOpen } from "./validation/useCheckOnOpen"
import { useValidationRun } from "./validation/useValidationRun"
import { useValidationTab } from "./validation/useValidationTab"

export function ValidationStep(props: StepProps) {
  const { label, plugin, frame, pages } = props
  const { t } = useLingui()
  const kept = useKeptSections(label)
  const assessment = useAccessibilityAssessment(label)
  const catalog = useReviewerValidationCatalog(label)
  const sessions = useReviewerValidationSessions(label)
  const pruned = useAllPagesPruned(label)
  const run = useValidationRun(label, plugin)
  const reviewerEnabled = catalog.data?.enabled ?? false
  const [tab, setTab] = useValidationTab(label, reviewerEnabled)
  const report = assessment.data?.assessment ?? null
  const hasOutput = report !== null
  const warningNote = usePackagingWarningNote(run.warning)
  const outcome = t`The results update when the check finishes.`

  const surface = useStageSurface({
    label,
    slug: "validation",
    hex: plugin.hex,
    outcome,
    hint: {
      title: t`How the accessibility check works`,
      body: t`We package the book and run automatic accessibility checks on every page. Problems are things to fix. Items to check are ones the checker couldn't decide on, so look at those yourself. Fix problems in the stage they come from, then check again.`,
    },
    notes: warningNote ? [warningNote] : [],
    onOpenPage: () => frame.onOpenPreview(null),
    hasOutput,
  })

  // Reading a broken report again (each screen that opens does) keeps the message: a placeholder in its place would open
  // the screen anew, which reads it again, without end.
  const [lastReadError, setLastReadError] = useState<string | null>(null)
  const errorNow = assessment.error ? assessment.error.message || t`The report couldn't be read.` : null
  if (errorNow && errorNow !== lastReadError) setLastReadError(errorNow)
  const readError = report || assessment.isSuccess ? null : lastReadError
  const loading = useStepLoading(props, { isLoading: (assessment.isLoading && !readError) || pruned.isLoading, hasOutput, error: assessment.error ?? pruned.error })
  const shape = useStageShape(props)
  const loadingView = useStepLoadingView(props, { shape: "report" })
  const runningView = useStepRunningView({ ...props, stage: run.activity, outcome })
  const emptyView = useStepEmptyView({
    ...props,
    onRun: run.run,
    canRun: !pruned.allPruned,
    prerequisites: [
      {
        key: "storyboard",
        met: frame.hasSections,
        label: t`Book split into parts — ${plural(kept.sectionCount, { one: "# part", other: "# parts" })}`,
      },
    ],
  })

  const runPick = useRunViewPick("validation", run.active && report !== null)
  const blocked = pruned.allPruned
  const canCheck = !run.active && !blocked
  useCheckOnOpen(hasOutput && canCheck && !pruned.isLoading && pages.some((page) => page.hasRendering), run.run)
  const openStoryboard = frame.onBack
  const stageName = getStageLabelI18n("validation")
  const outcomeView = useOutcomeView()
  const resultsView = useResultsView()
  const outcomeRow = useOutcomeRow({
    label,
    slug: "validation",
    hex: plugin.hex,
    hasOutput,
    activity: run.activity,
    error: run.error ?? undefined,
    failed: run.error ? true : undefined,
    retry: { run: run.run, canRun: canCheck },
    enabled: !blocked,
  })

  const recovery = historyRecoveryView(props, assessment.error ?? pruned.error, () => {
    void assessment.refetch()
    void pruned.refetch()
  })
  if (recovery) return <StepShell {...props} {...recovery} />
  // The live landing stays until the user moves on.
  if ((run.active && !report && !loading) || runPick.held) {
    return <StepShell {...props} {...emptyView} />
  }
  // Lab `resultsview` "page": the one results screen (its own skeleton while the report loads).
  const problem = loading ? undefined : blocked ? (
    <AllPrunedProblem onOpenStoryboard={openStoryboard} />
  ) : readError && !run.active ? (
    <UnreadableReportProblem error={readError} onCheck={run.run} disabled={!canCheck} />
  ) : undefined
  if (resultsView !== "current" && ((loading && isResultsShape(shape)) || report || problem))
    return (
      <AccessibilityResults
        stepProps={props}
        assessment={report}
        loading={loading}
        activity={run.activity}
        error={blocked ? null : run.error}
        problem={problem}
        notes={warningNote ? [warningNote] : []}
        canCheck={canCheck}
        onCheck={run.run}
        reviewerEnabled={reviewerEnabled}
        sessionCount={sessions.data?.sessions.length ?? 0}
      />
    )
  if (loading) return <StepShell {...props} {...loadingView} />

  if (!report) {
    if (run.active) return <StepShell {...props} {...runningView} />
    // A first check that failed is the landing with the outcome in its run slot.
    if (!blocked && !readError && (outcomeView || !run.error)) return <StepShell {...props} {...emptyView} />
    return (
      <StepShell {...props} chips={[]} rail={emptyView.rail} railEmpty>
        <StepBody title={stageName} width="reading">
          {blocked ? (
            <AllPrunedNotice hex={plugin.hex} onOpenStoryboard={openStoryboard} />
          ) : run.error ? (
            <PackagingFailedNotice error={run.error} hex={plugin.hex} hasResults={false} onRetry={run.run} disabled={!canCheck} />
          ) : (
            readError && <ReportUnreadableNotice error={readError} hex={plugin.hex} onRetry={run.run} disabled={!canCheck} />
          )}
        </StepBody>
      </StepShell>
    )
  }

  const { summary } = report
  const sessionCount = sessions.data?.sessions.length ?? 0
  const reviewer = tab === "reviewer"
  const meta = reviewer
    ? t`${plural(sessionCount, { one: "# review", other: "# reviews" })}`
    : t`${plural(summary.violationCount, { one: "# problem", other: "# problems" })} · ${plural(summary.incompleteCount, { one: "# to check", other: "# to check" })} · ${plural(summary.pageCount, { one: "# page", other: "# pages" })}`

  return (
    <StepShell
      {...props}
      chips={[]}
      rail={
        <ValidationRail
          hex={plugin.hex}
          tab={tab}
          onTab={setTab}
          issueCount={summary.violationCount}
          reviewCount={summary.incompleteCount}
          reviewerEnabled={reviewerEnabled}
          sessionCount={sessionCount}
        />
      }
    >
      <StepBody
        title={reviewer ? t`Reviews` : stageName}
        meta={meta}
        titleExtra={surface.help}
        width="reading"
        actions={<RecheckButton onClick={run.run} disabled={!canCheck} />}
      >
        <RunStatusSlot label={label} slug="validation" stage={run.activity} outcome={<Trans>The results below are from the last check. They update when this one finishes.</Trans>} />
        {blocked && <AllPrunedNotice hex={plugin.hex} onOpenStoryboard={openStoryboard} />}
        {outcomeView && outcomeRow.node}
        {!outcomeView && run.error && !blocked && (
          <PackagingFailedNotice error={run.error} hex={plugin.hex} hasResults onRetry={run.run} disabled={!canCheck} />
        )}
        {!run.active && !run.error && !blocked && !outcomeRow.outcome && surface.top}
        <div
          aria-busy={run.active}
          className={cn(
            "flex flex-col gap-4 transition-opacity duration-300 ease-out motion-reduce:transition-none",
            run.active && "pointer-events-none opacity-55",
          )}
        >
          {reviewer ? (
            <div className="-m-6">
              <ReviewerValidationSummaryTab
                label={label}
                onOpenPreview={() => frame.onOpenPreview(null)}
                onOpenPreviewToPage={frame.onOpenPreviewHref}
              />
            </div>
          ) : (
            <AccessibilityReport assessment={report} hex={plugin.hex} bookPages={pages} onOpenPage={frame.onOpenPreviewHref} />
          )}
        </div>
      </StepBody>
    </StepShell>
  )
}
