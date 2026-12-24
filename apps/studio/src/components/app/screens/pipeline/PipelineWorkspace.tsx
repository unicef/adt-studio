import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { useBook } from "@/hooks/use-books"
import { useQuizzes } from "@/hooks/use-quizzes"
import { PipelineTopBar } from "./chrome/PipelineTopBar"
import { CanvasEmptyPanel } from "./canvas/CanvasEmptyPanel"
import { CanvasViewportControls } from "./canvas/CanvasViewportControls"
import { CompareCanvas } from "./canvas/compare/CompareCanvas"
import { CompareToggle } from "./canvas/compare/CompareToggle"
import { StoryboardSettingsButton } from "./canvas/StoryboardSettingsButton"
import { StoryboardTools } from "./canvas/tools/StoryboardTools"
import { RightPanel } from "./plugins/RightPanel"
import { usePanelFit } from "./shared/panelFit"
import { PageCanvas } from "./canvas/PageCanvas"
import { UnbuiltPage } from "./canvas/UnbuiltPage"
import { QuizCanvas } from "./canvas/QuizCanvas"
import { StoryboardLanding } from "./steps/landing/StoryboardLanding"
import { useRunHeld } from "./runs/view/useRunHold"
import { RailShell } from "./rail/RailShell"
import { StoryboardRail } from "./rail/StoryboardRail"
import { useChromeRoot } from "@/components/app/lab/chrome"
import type { StoryboardPhase } from "./canvas/StoryboardEmptyState"
import { useCanvasNavigation } from "./canvas/useCanvasNavigation"
import type { RunActivity, RunStageActivity } from "./runs/useRunActivity"
import type { SectioningRun } from "./runs/useSectioningRun"
import type { StoryboardRun } from "./runs/useStoryboardRun"
import { useStoryboardRerun } from "./runs/useStoryboardRerun"
import { useStoryboardStaleness } from "./runs/useStoryboardStaleness"
import { StoryboardOutcomeFloat } from "./outcome/StoryboardOutcomeFloat"
import { useStaleNotice } from "./canvas/stale/useStaleNotice"
import { usePageRebuild } from "./runs/usePageRebuild"
import { unbuiltPages, usePageRetry } from "./runs/usePageRetry"
import { StoryboardVersionPicker } from "./canvas/StoryboardVersionPicker"
import type { PipelineState } from "./shared/usePipelineState"
import {
  useCanvasViewport,
  useCanvasZoom,
} from "./shared/workspacePrefs"
import { STORYBOARD_HEX } from "./shared/plugins"
import { cn } from "@/lib/utils"
import { CanvasEditingProvider } from "./canvas/editing/CanvasEditing"
import { LayersTree } from "./canvas/editing/layers/LayersTree"
import { useCanvasLock } from "./canvas/editing/useCanvasLock"
import { StoryboardLeaveGuard } from "./canvas/editing/StoryboardLeaveGuard"
import { CanvasSaveBar } from "./canvas/editing/CanvasSaveBar"
import { ImportedPagesNote } from "./canvas/ImportedPagesNote"
import { PageCommentsProvider } from "./canvas/comments/PageComments"
import { ActivitySessionProvider } from "./canvas/activity/ActivitySession"
import { StoryboardToolsProvider } from "./canvas/tools/StoryboardToolsContext"
import { HtmlSourcePanel } from "./canvas/tools/HtmlSourcePanel"
import { GenerateActivityStatus } from "./canvas/tools/GenerateActivityStatus"
import type { RailTab } from "./rail/PagesRail"
import { rememberStageOutput } from "@/components/app/screens/pipeline/shared/stageMemory"
import { usePageWords } from "@/components/app/screens/pipeline/steps/shared/list/pageWords"

const NO_PAGES: ReadonlySet<string> = new Set()

export interface PipelineWorkspaceProps {
  label: string
  state: PipelineState
  run: RunActivity
  extractActivity: RunStageActivity
  sectioningActivity: RunStageActivity
  storyboardActivity: RunStageActivity
  sectioningRun: SectioningRun
  storyboardRun: StoryboardRun
  navigationEnabled: boolean
  pageId: string | null
  onSelectPage: (pageId: string) => void
  onOpenStep: (slug: string) => void
  onOpenSettings: (slug: string) => void
}

const CANVAS_VERSION_TRIGGER = cn(
  "h-8! gap-1! rounded-lg! border bg-card/85 px-2.5! text-[12px]! font-medium! text-foreground/75 shadow-sm backdrop-blur-sm hover:bg-muted hover:text-foreground",
)

export function PipelineWorkspace({
  label,
  state,
  run,
  extractActivity,
  sectioningActivity,
  storyboardActivity,
  sectioningRun,
  storyboardRun,
  navigationEnabled,
  pageId,
  onSelectPage,
  onOpenStep,
  onOpenSettings,
}: PipelineWorkspaceProps) {
  const { t } = useLingui()
  const pageWords = usePageWords()
  const [viewport, setViewport] = useCanvasViewport()
  const [zoom, setZoom] = useCanvasZoom()
  const chrome = useChromeRoot(STORYBOARD_HEX)
  const [railTab, setRailTab] = useState<RailTab>("pages")
  const storyboardRerun = useStoryboardRerun(label)
  const staleness = useStoryboardStaleness(label, state.pages)
  const pageRebuild = usePageRebuild(label)
  const [chromeHidden, setChromeHidden] = useState(false)
  const [compareOn, setCompareOn] = useState(false)
  // An imported ADT comes without its PDF. Until the book is known, the button is as in every other book.
  const hasPdf = useBook(label).data?.hasSourcePdf ?? true
  const closeCompare = useCallback(() => setCompareOn(false), [])
  const rowRef = useRef<HTMLDivElement>(null)
  usePanelFit(rowRef)
  const [selectedQuizIndex, setSelectedQuizIndex] = useState<number | null>(null)
  const quizzesQuery = useQuizzes(label)
  const quizzes = useMemo(
    () => quizzesQuery.data?.quizzes?.quizzes ?? [],
    [quizzesQuery.data],
  )

  const activePage = useMemo(() => {
    if (state.pages.length === 0) return null
    return state.pages.find((p) => p.pageId === pageId) ?? state.pages[0]
  }, [state.pages, pageId])

  const activeQuiz = useMemo(
    () =>
      selectedQuizIndex == null
        ? null
        : quizzes.find((quiz) => quiz.quizIndex === selectedQuizIndex) ?? null,
    [quizzes, selectedQuizIndex],
  )
  useEffect(() => {
    if (activeQuiz && railTab === "layers") setRailTab("pages")
  }, [activeQuiz, railTab])

  const selectPage = (nextPageId: string) => {
    setSelectedQuizIndex(null)
    onSelectPage(nextPageId)
  }

  const staleNotice = useStaleNotice({
    pages: state.pages,
    page: activeQuiz ? null : activePage,
    staleness,
    rerun: storyboardRerun,
    rebuild: pageRebuild,
    onSelectPage: selectPage,
  })

  useCanvasNavigation({
    pages: state.pages,
    quizzes,
    activePageId: activePage?.pageId ?? null,
    activeQuizIndex: activeQuiz?.quizIndex ?? null,
    enabled: navigationEnabled,
    onSelectPage: selectPage,
    onSelectQuiz: setSelectedQuizIndex,
  })

  const empty = !state.hasSections || !state.hasRendering
  // For the next time the book opens, and for Settings: built pages stay while the run state says "not run".
  useEffect(() => {
    if (!state.isLoading && !state.error) rememberStageOutput(label, "storyboard", empty ? "empty" : "results")
  }, [state.isLoading, state.error, label, empty])
  const buildingFirstPages =
    state.hasSections && !state.hasRendering && storyboardActivity.isActive && state.pages.length > 0
  const showEmptyPanel = empty && !buildingFirstPages
  const phase: StoryboardPhase = state.hasSections ? "render" : "sections"
  const emptyRun = phase === "render" ? storyboardRun : sectioningRun
  const foundationRunning = extractActivity.isActive
    ? extractActivity
    : sectioningActivity.isActive
      ? sectioningActivity
      : storyboardActivity.isActive
        ? storyboardActivity
        : null
  // The landing stays through the run (it turns live).
  // A run view holds the screen after the run ends until the user presses a button. Once the run has built its
  // first page, the hold lets go and the pages fill in as the run goes.
  const runHeld = useRunHeld("storyboard") !== null && !(storyboardActivity.isActive && state.hasRendering)
  const runViewOn = ((showEmptyPanel && storyboardActivity.isActive) || runHeld)
  const showLanding = (showEmptyPanel && !foundationRunning) || runViewOn

  const editingPageId = empty || activeQuiz ? null : activePage?.pageId ?? null
  const editingEnabled = !!editingPageId

  const pageRetry = usePageRetry(activePage, pageRebuild, storyboardActivity.isActive)
  const pageRebuilding = !!activePage && pageRebuild.rebuilding.has(activePage.pageId)
  const lockReason = useCanvasLock({ label, pageId: editingPageId, storyboardRunning: storyboardActivity.isActive, rebuilding: pageRebuilding })
  // Nothing built and nothing on its way: the page says so, with Resume or Retry.
  const unbuilt =
    !!activePage &&
    !activePage.hasRendering &&
    !activePage.isDiscarded &&
    !pageRebuilding &&
    (pageRetry.skipped || (activePage.sections.length > 0 && !storyboardActivity.isActive))

  // The choice stays while a quiz is open (a quiz has no PDF page) or the page isn't built, and applies again on
  // the next built page.
  const comparing = compareOn && hasPdf && !empty && !activeQuiz && !!activePage?.hasRendering

  const versionPicker =
    !empty && !activeQuiz && activePage ? (
      <StoryboardVersionPicker
        label={label}
        page={activePage}
        viewport={viewport}
        triggerClassName={CANVAS_VERSION_TRIGGER}
      />
    ) : undefined
  const quizVersion = empty || !activeQuiz ? null : quizzesQuery.data?.version ?? null
  const topChrome = (
    <PipelineTopBar
      pageLabel={
        showEmptyPanel
          ? undefined
          : activeQuiz
            ? t`Quiz ${activeQuiz.quizIndex + 1}`
            : activePage
              ? pageWords.page(activePage)
              : undefined
      }
      version={quizVersion}
      onOpenSettings={() => onOpenSettings("storyboard")}
      hasSections={state.hasSections}
    />
  )

  const aiProps = {
    label,
    pageId: activeQuiz ? null : activePage?.pageId ?? null,
    pageLabel: activeQuiz
      ? t`quiz ${activeQuiz.quizIndex + 1}`
      : activePage
        ? pageWords.pageInText(activePage)
        : undefined,
    sectionIndex: activePage?.sections[0]?.sectionIndex ?? 0,
    empty,
    context: "storyboard" as const,
    sections: activeQuiz ? undefined : activePage?.sections,
  }

  return (
    <CanvasEditingProvider label={label} pageId={editingPageId} enabled={editingEnabled} lockReason={lockReason} onOpenPage={selectPage}>
    <StoryboardLeaveGuard page={activePage} storyboardRunning={storyboardActivity.isActive} />
    <PageCommentsProvider label={label} page={activeQuiz ? null : activePage} pages={state.pages} onOpenPage={selectPage}>
    <ActivitySessionProvider label={label}>
    <StoryboardToolsProvider label={label} page={editingPageId ? activePage : null} pages={state.pages} storyboardRunning={storyboardActivity.isActive} rebuild={pageRebuild} onShowPanel={closeCompare}>
    <div {...chrome} className="flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
      {topChrome}

      {showLanding ? (
        <div data-chrome="row" className="relative flex min-h-0 flex-1">
          <main id="pipeline-canvas" tabIndex={-1} aria-label={t`Storyboard`} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
            <div data-chrome="center" className="relative flex min-h-0 flex-1 overflow-hidden">
              <StoryboardLanding bookLabel={label} />
            </div>
          </main>
        </div>
      ) : (
      <div ref={rowRef} data-chrome="row" className="relative flex min-h-0 flex-1">
        {/* The one rail (left-rail design). Nothing to list yet = no rail (no fold, no width jump). */}
        {!showEmptyPanel && (
            <RailShell hex={STORYBOARD_HEX}>
              <StoryboardRail
                label={label}
                pages={state.pages}
                quizzes={quizzes}
                activePageId={activePage?.pageId ?? null}
                activeQuizIndex={activeQuiz?.quizIndex ?? null}
                onSelect={selectPage}
                onSelectQuiz={setSelectedQuizIndex}
                storyboardRunning={storyboardActivity.isActive}
                outdatedPageIds={staleness.outdatedPageIds}
                rebuild={pageRebuild}
                tab={activeQuiz ? "pages" : railTab}
                onTabChange={setRailTab}
                layersDisabled={!!activeQuiz}
                comparing={comparing}
                hasPdf={hasPdf}
                layers={<LayersTree label={label} pageId={editingPageId} title={activePage ? pageWords.page(activePage) : undefined} sections={activePage?.sections ?? []} />}
              />
            </RailShell>
          )}

        <main id="pipeline-canvas" tabIndex={-1} aria-label={t`Page canvas`} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
        <div
          data-chrome="center"
          className={cn(
            "relative flex min-h-0 min-w-0 flex-1 flex-col items-center overflow-hidden transition-[background-color] duration-300",
            "bg-accent",
            storyboardRun.imported && "[--canvas-float-top:104px] [--canvas-top:11px]",
          )}
        >
          {storyboardRun.imported && <ImportedPagesNote />}
          {/* FE01: the outcome floats over the canvas from the moment it is known, whatever the page is doing. */}
          {!showEmptyPanel && (
            <StoryboardOutcomeFloat label={label} pages={state.pages} page={activeQuiz ? null : activePage} rerun={storyboardRerun} stale={staleNotice} retry={pageRetry} />
          )}
          {showEmptyPanel ? (
            <CanvasEmptyPanel
              run={run}
              foundationRunning={foundationRunning}
              phase={phase}
              pageCount={state.pages.length}
              sectionCount={state.sectionCount}
              emptyRun={emptyRun}
              onOpenSettings={() => onOpenSettings("storyboard")}
              label={label}
              pages={state.pages}
            />
          ) : (
            (activeQuiz || activePage) && (
              <>
                {activeQuiz ? (
                  <QuizCanvas
                    label={label}
                    quiz={activeQuiz}
                    version={quizzesQuery.data?.version ?? null}
                    pages={state.pages}
                    viewport={viewport}
                    zoom={zoom}
                    onZoomChange={setZoom}
                  />
                ) : (
                  activePage && (
                    <CompareCanvas
                      label={label}
                      page={activePage}
                      viewport={viewport}
                      zoom={zoom}
                      onZoomChange={setZoom}
                      on={comparing}
                      onClose={closeCompare}
                    >
                    {unbuilt ? <UnbuiltPage label={label} page={activePage} retry={pageRetry} others={unbuiltPages(state.pages, NO_PAGES).length > 1} /> : <PageCanvas
                      compare={comparing}
                      label={label}
                      page={activePage}
                      viewport={viewport}
                      zoom={zoom}
                      onZoomChange={setZoom}
                      sectioning={sectioningRun}
                      storyboardRunning={storyboardActivity.isActive || pageRebuilding}
                      onOpenSectioning={() => onOpenStep("sectioning")}
                    />}
                    </CompareCanvas>
                  )
                )}
                {!activeQuiz && <HtmlSourcePanel />}
                {!activeQuiz && <GenerateActivityStatus />}
                <CanvasSaveBar panelHidden={comparing} onShowPanel={closeCompare} />
                <CanvasViewportControls
                  viewport={viewport}
                  onViewportChange={setViewport}
                  zoom={zoom}
                  onZoomChange={setZoom}
                  chromeHidden={chromeHidden}
                  onToggleChrome={() => setChromeHidden((hidden) => !hidden)}
                  rightPanelHidden={comparing}
                  onShowRightPanel={closeCompare}
                  tools={
                    activeQuiz ? undefined : (
                      <>
                        <StoryboardTools />
                        {versionPicker}
                        <CompareToggle on={comparing} built={!!activePage?.hasRendering} hasPdf={hasPdf} onChange={setCompareOn} />
                        <StoryboardSettingsButton onOpen={() => onOpenSettings("storyboard")} />
                      </>
                    )
                  }
                />
              </>
            )
          )}
        </div>
        </main>

        <RightPanel label={label} viewport={viewport} editingEnabled={editingEnabled} ai={aiProps} hidden={comparing} pageName={activeQuiz ? null : activePage ? pageWords.page(activePage) : null} />
      </div>
      )}
    </div>
    </StoryboardToolsProvider>
    </ActivitySessionProvider>
    </PageCommentsProvider>
    </CanvasEditingProvider>
  )
}
