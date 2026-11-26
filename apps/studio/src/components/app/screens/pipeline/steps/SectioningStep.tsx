import { useMemo } from "react"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { usePages } from "@/hooks/use-pages"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { NextStepCardView } from "@/components/app/screens/pipeline/chrome/NextStepCard"
import { useStageProblem } from "./shared/problems/useStageProblem"
import { RunErrorNotice } from "./shared/RunErrorNotice"
import { RunStatusSlot } from "@/components/app/screens/pipeline/runs/view/StatusRow"
import { progressCounts } from "@/components/app/screens/pipeline/runs/LiveRunPanel"
import { nextStepFolds, useNextStep } from "@/components/app/screens/pipeline/shared/useNextStep"
import { FoldedProblem } from "./shared/problems/FoldedProblem"
import { usePageAspect } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { useStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { useSectioningRun } from "@/components/app/screens/pipeline/runs/useSectioningRun"
import { useStageRerun } from "@/components/app/screens/pipeline/runs/useStageRerun"
import { useRerunConfirm } from "@/components/app/screens/pipeline/runs/useRerunConfirm"
import { StepShell, useStepEmptyView, useStepLoading, useStepLoadingView, useRunViewPick } from "./shared/StepShell"
import { StepBody, StepRail } from "./shared/ui"
import { usePageNav } from "./shared/usePageNav"
import { SectioningPageDetail } from "./sectioning/SectioningPageDetail"
import { SectioningPageGrid } from "./sectioning/SectioningPageGrid"
import { useVariant } from "@/components/app/lab/variants"
import type { StepProps } from "./shared/types"
import { NotesStrip } from "./shared/notes/NotesStrip"
import { ExtractHeaderActions } from "./extract/ExtractHeaderActions"
import { SectioningRunBanner } from "./sectioning/SectioningRunBanner"
import { StageOutcomeRow, useOutcomeView } from "@/components/app/screens/pipeline/outcome/StageOutcomeRow"
import { SectioningWaitStrip } from "./sectioning/SectioningWaitStrip"
import { useSectioningNotes } from "./sectioning/useSectioningNotes"
import { SectioningResults } from "./sectioning/results/SectioningResults"
import { SectioningSetup } from "./setup/sectioning/SectioningSetup"
import { SetupGuide } from "./setup/guide/SetupGuide"
import { useResultsView } from "./shared/results/useResultsView"

export function SectioningStep(props: StepProps) {
  const { label, plugin, pages } = props
  const { t } = useLingui()
  const sectioning = useStageActivity("sectioning")
  const extract = useStageActivity("extract")
  const sectioningRun = useSectioningRun(label)
  const retry = useRerunConfirm("sectioning", useStageRerun(label, "sectioning"))
  const pagesQuery = usePages(label)
  const {
    selected: selectedPage,
    prevId: prevPageId,
    nextId: nextPageId,
    open: openPage,
    step: stepPage,
    close: closeDetail,
  } = usePageNav({ label, slug: plugin.slug, pages })
  const stageProblem = useStageProblem({
    stage: "sectioning",
    pages,
    retry: retry.request,
    onOpenPage: openPage,
    partialBody: (first) =>
      first
        ? t`The storyboard will still be built. Page ${first.pageNumber} may have missing sections until you fix it.`
        : t`The storyboard will still be built. Some pages may have missing sections until you fix them.`,
  })

  const next = useNextStep(label, plugin.slug, { partial: stageProblem.partial })
  // Lab `failview` a/b: the outcome is in the status row; today's notices step aside.
  const outcomeView = useOutcomeView()
  const foldProblem = !outcomeView && nextStepFolds(next) && stageProblem.partial

  const sectionedCount = useMemo(
    () => pages.reduce((sum, page) => sum + (page.sectionCount > 0 ? 1 : 0), 0),
    [pages],
  )
  const total = useMemo(() => pages.reduce((sum, page) => sum + page.sectionCount, 0), [pages])
  const pruned = useMemo(
    () => pages.reduce((sum, page) => sum + page.prunedSections.length, 0),
    [pages],
  )

  const pageAspect = usePageAspect(label, pages)

  const loading = useStepLoading(props, {
    isLoading: pagesQuery.isPending,
    hasOutput: sectionedCount > 0,
  })

  const busy = sectioning.isActive || extract.isActive
  const loadingView = useStepLoadingView(props)
  const emptyView = useStepEmptyView({
    ...props,
    onRun: sectioningRun.run,
    canRun: sectioningRun.canRun,
    runDisabledReason: sectioningRun.hasProvider ? undefined : <Trans>Set up AI access in Book settings to run sectioning.</Trans>,
    prerequisites: [
      {
        key: "pages",
        met: pages.length > 0,
        label: t`Pages extracted — ${plural(pages.length, { one: "# page", other: "# pages" })}`,
      },
      {
        key: "api-key",
        met: sectioningRun.hasProvider,
        label: t`AI access set up for this book`,
      },
    ],
  })
  const notes = useSectioningNotes({ pages, sectioning, busy, onOpenPage: openPage })
  const pendingCount = extract.isActive ? Math.max(0, (progressCounts(extract)?.total ?? 0) - pages.length) : 0
  // Lab `runview` a / b: a first run stays on the live landing (a) or the Fill-in board (b) until the user presses Review.
  const spotlight = useVariant("runview") !== "current"
  const runPick = useRunViewPick("sectioning")
  const resultsView = useResultsView()
  const setupux = useVariant("setupux")
  const phaseView =
    spotlight && ((sectioning.isActive && sectionedCount === 0) || runPick.held)
      ? emptyView
      : busy
        ? null
        : loading
          ? loadingView
          : sectionedCount === 0
            ? emptyView
            : null
  // Lab `setupux` a/b (extract-sectioning design): lenses (a), or the Setup guide (b), which also takes the place of
  // the not-run Spotlight (its step 5, How to split).
  const setupBusy = spotlight && ((sectioning.isActive && sectionedCount === 0) || runPick.held)
  if (setupux !== "current" && !setupBusy && (setupux === "b" || loading || sectionedCount > 0)) {
    const setupProps = {
      stepProps: props,
      loading,
      notes,
      retry: { run: retry.request, canRun: retry.canRun, reason: retry.disabledReason },
      resume: { run: sectioningRun.run, canRun: sectioningRun.canRun },
      dialogs: retry.dialogs,
      headerActions: <ExtractHeaderActions label={label} />,
    }
    return setupux === "a" ? <SectioningSetup {...setupProps} /> : <SetupGuide stage="sectioning" sectioned={sectionedCount > 0} {...setupProps} />
  }
  // Lab `resultsview` a/b: the one results screen (its own skeleton while the pages load).
  if (resultsView !== "current" && !(spotlight && ((sectioning.isActive && sectionedCount === 0) || runPick.held)) && (loading || sectionedCount > 0))
    return (
      <SectioningResults
        stepProps={props}
        loading={loading}
        notes={notes}
        retry={{ run: retry.request, canRun: retry.canRun, reason: retry.disabledReason }}
        resume={{ run: sectioningRun.run, canRun: sectioningRun.canRun }}
        dialogs={retry.dialogs}
        headerActions={<ExtractHeaderActions label={label} />}
      />
    )
  if (phaseView) return <StepShell {...props} {...phaseView} />

  return (
    <StepShell
      {...props}
      railEmpty={!selectedPage}
      chips={busy && sectionedCount === 0 ? [] : [t`${plural(total, { one: "# section", other: "# sections" })}`, pruned > 0 ? t`${pruned} dropped` : t`All kept`]}
      rail={
        <StepRail
          heading={<Trans>Sections by page</Trans>}
          hex={plugin.hex}
          entries={[
            { key: "", title: t`All pages`, count: total },
            ...pages.map((page) => ({
              key: page.pageId,
              title: t`Page ${page.pageNumber}`,
              count: page.sectionCount,
              subtitle: page.textPreview?.replace(/\n/g, " ") || undefined,
              thumb: (
                <PageThumb
                  label={label}
                  pageId={page.pageId}
                  sectionIndex={null}
                  className={pageAspect.railThumbClassOf(page)}
                />
              ),
            })),
          ]}
          activeKey={selectedPage?.pageId ?? ""}
          onSelect={(key) => (key ? openPage(key) : closeDetail())}
          footer={<Trans>Dropped sections stay in the book but never reach the reader.</Trans>}
        />
      }
    >
      {selectedPage ? (
        <SectioningPageDetail
          label={label}
          pageId={selectedPage.pageId}
          pageNumber={selectedPage.pageNumber}
          accent={plugin.hex}
          prevPageId={prevPageId}
          nextPageId={nextPageId}
          onStep={stepPage}
          onClose={closeDetail}
        />
      ) : (
        <StepBody
          title={getStageLabelI18n("sectioning")}
          meta={t`${plural(total, { one: "# section", other: "# sections" })}`}
          actions={<ExtractHeaderActions label={label} />}
        >
          {extract.isActive && !sectioning.isActive ? (
            <SectioningWaitStrip extract={extract} hex={plugin.hex} />
          ) : (
            <RunStatusSlot label={label} slug="sectioning" stage={sectioning} />
          )}
          <StageOutcomeRow
            label={label}
            slug="sectioning"
            hex={plugin.hex}
            pages={pages}
            hasOutput={sectionedCount > 0}
            retry={{ run: retry.request, canRun: retry.canRun, reason: retry.disabledReason }}
            resume={{ run: sectioningRun.run, canRun: sectioningRun.canRun }}
            onOpenPage={openPage}
            enabled={!extract.isActive}
          />
          {!outcomeView && stageProblem.failed && !foldProblem && (
            <RunErrorNotice
              label={label}
              stage="sectioning"
              hex={plugin.hex}
              pages={pages}
              onOpenPage={openPage}
              onRetry={retry.request}
              canRetry={retry.canRun}
              retryReason={retry.disabledReason}
            />
          )}
          {!outcomeView && <SectioningRunBanner run={sectioningRun} />}
          {retry.dialogs}
          <NextStepCardView
            next={next}
            slug={plugin.slug}
            confirm={stageProblem.partialConfirm}
            aside={
              foldProblem ? (
                <FoldedProblem
                  label={label}
                  problem={stageProblem.problem}
                  retry={{ run: retry.request, canRun: retry.canRun, reason: retry.disabledReason }}
                  onOpenPage={openPage}
                />
              ) : null
            }
          />
          <NotesStrip notes={notes} hex={plugin.hex} />
          <SectioningPageGrid
            label={label}
            pages={pages}
            onOpen={openPage}
            aspect={pageAspect}
            hex={plugin.hex}
            pending={busy}
            pendingCount={pendingCount}
          />
        </StepBody>
      )}
    </StepShell>
  )
}
