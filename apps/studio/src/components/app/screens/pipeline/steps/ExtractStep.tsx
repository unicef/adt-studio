import { useCallback, useEffect, useMemo, useState } from "react"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { BookOpen, FileSearch, RotateCcw, ScanText, SkipForward, Sparkles, TriangleAlert } from "lucide-react"
import { pageQueryMatcher } from "./shared/list/pageJump"
import { Button } from "@/components/ui/button"
import { usePages } from "@/hooks/use-pages"
import { useBookRun } from "@/hooks/use-book-run"
import { useSourcePdfInfo } from "@/hooks/use-source-pdf-info"
import { useBookConfig } from "@/hooks/use-book-config"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { expectedRunRatio, usePageAspect } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { countGroups } from "@/components/app/screens/pipeline/shared/groupPages"
import { useStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { useExtractRun } from "@/components/app/screens/pipeline/runs/useExtractRun"
import { useStageRerun } from "@/components/app/screens/pipeline/runs/useStageRerun"
import { useRerunConfirm } from "@/components/app/screens/pipeline/runs/useRerunConfirm"
import { StepShell, useStepEmptyView, useStepLoading, useStepLoadingView, useRunViewPick } from "./shared/StepShell"
import { StepRail, STEP_FILL_VIEWPORT_CLASSNAME } from "./shared/ui"
import { historyRecoveryView } from "./shared/historyRecoveryView"
import { usePageNav } from "./shared/usePageNav"
import { usePageParam } from "./shared/usePageParam"
import { ExtractPageGrid } from "./extract/ExtractPageGrid"
import { progressCounts } from "@/components/app/screens/pipeline/runs/LiveRunPanel"
import { useStatusRow } from "@/components/app/screens/pipeline/runs/view/StatusRow"
import { StageOutcomeRow } from "@/components/app/screens/pipeline/outcome/StageOutcomeRow"
import { ExtractHeaderActions } from "./extract/ExtractHeaderActions"
import { useSpreadReview } from "./extract/useSpreadReview"
import { pruneTotals, useFilteredImages } from "./extract/prune-review/useFilteredImages"
import { useLeftOutReview, useLeftOutVariants } from "./extract/prune-review/useLeftOutReview"
import type { StepProps } from "./shared/types"
import type { StepNote } from "./shared/notes/NoteRow"
import { useStageProblem } from "./shared/problems/useStageProblem"
import type { ProblemRetry } from "./shared/problems/FoldedProblem"
import { largeRailThumbClass } from "./shared/rail/railThumb"
import { ProblemNotice } from "./shared/problems/ProblemNotice"
import { cardSizeStore } from "./shared/oldgrid/cardSize"
import { OLDGRID_VIEWPORT } from "./shared/oldgrid/layout"
import { jumpToCard } from "./shared/oldgrid/jumpToCard"
import { useNoteShownPage } from "./shared/oldgrid/pageOpen"
import { NoPagesMatch, OldGridHeading, OldGridScreen } from "./shared/oldgrid/OldGridScreen"
import { OldGridStatusLine } from "./shared/oldgrid/OldGridStatusLine"
import { OldGridToolbar } from "./shared/oldgrid/OldGridToolbar"
import { useStatusLineMemory } from "./shared/oldgrid/useStatusLineMemory"
import { rememberLookPages, rememberedLookPages } from "./shared/oldgrid/statusMemory"
import { ExtractPageView } from "./extract/page-view/ExtractPageView"
import { useCheckScope } from "./shared/page-view/useCheckScope"
import type { CheckNav } from "./shared/page-view/checkNav"
import { scopeRailEntries } from "./shared/page-view/scopeRail"
import type { RailEntry } from "./shared/ui"

type ExtractFilter = "all" | "look" | "left-out" | "scanned"


export function ExtractStep(props: StepProps) {
  const { label, plugin, pages } = props
  const { t } = useLingui()
  const pdf = useSourcePdfInfo(label)
  const { data: bookConfigData } = useBookConfig(label)
  const extract = useStageActivity("extract")
  const bookRun = useBookRun()
  const extractRun = useExtractRun(label)
  const retry = useRerunConfirm("extract", useStageRerun(label, "extract"))
  const pagesQuery = usePages(label)
  // A page click opens the full page view (user, 3 Dec); Back returns to the grid where you left it.
  const { pageParam, openPage, stepPage, closeDetail } = usePageParam(label, plugin.slug, { viewTransition: true })
  const openPageId = pageParam && pages.some((page) => page.pageId === pageParam) ? pageParam : null
  const [filter, setFilter] = useState<ExtractFilter>("all")
  const [search, setSearch] = useState("")
  const [cardSize] = cardSizeStore.use()

  const hasPages = pages.length > 0
  const warnCount = useMemo(
    () => pages.filter((page) => page.extractionWarning).length,
    [pages],
  )
  const spreads = useSpreadReview(label, pages)
  const metadataRunning = bookRun.stepState("metadata") === "running"
  const spreadsBusyReason = spreads.extractRunning ? t`Extract is still running. You can review spreads once it finishes.` : undefined
  const metadataNote: StepNote | null =
    metadataRunning
      ? {
          id: "metadata",
          icon: FileSearch,
          title: t`Processing metadata…`,
          body: t`The title, authors and summary are being read from the book. They show in Book info when this finishes.`,
          busy: true,
        }
      : null
  const spreadsPending = spreads.eligible && (spreads.confirmCount > 0 || spreads.applying)
  const pairs = spreads.toConfirm.map((suggestion) => `${suggestion.lead}–${suggestion.lead + 1}`).join(", ")
  const reviewSpreads = () => spreads.openPicker("spreads", spreads.pendingLeads)
  const scannedNote: StepNote | null =
    warnCount > 0
      ? {
          id: "scanned",
          icon: ScanText,
          title: t`${plural(warnCount, { one: "# page was read from images", other: "# pages were read from images" })}`,
          body: t`These pages have no text layer, so their text was read from the page pictures. That works, but a digital PDF (one you can select text in) gives better summaries and translations.`,
        }
      : null
  const spreadsNote: StepNote | null = !spreads.eligible
    ? null
    : spreadsPending
      ? {
          id: "spreads",
          icon: Sparkles,
          title: spreads.applying
            ? t`Merging spreads…`
            : t`${plural(spreads.confirmCount, { one: "# possible spread to review", other: "# possible spreads to review" })}`,
          body: t`We compared the page edges and think pages ${pairs} are two-page spreads. Merge them so each illustration stays together; nothing changes until you do.`,
          attention: true,
          busy: spreads.applying,
          actions: spreads.applying
            ? []
            : [
                { label: t`Review spreads`, onClick: reviewSpreads, primary: true, disabled: spreads.extractRunning, disabledReason: spreadsBusyReason },
                { label: t`Not spreads`, onClick: spreads.dismissAll, quiet: true },
              ],
        }
      : {
          id: "spreads",
          icon: BookOpen,
          title: spreads.mergedCount > 0 ? t`${plural(spreads.mergedCount, { one: "# spread merged", other: "# spreads merged" })}` : t`Two-page spreads`,
          body:
            spreads.mergedCount > 0
              ? t`These facing pages were merged into one, so their illustration stays together.`
              : t`If an illustration runs across two facing pages, merge the pair so it stays together. We didn't spot any, but you can mark them yourself.`,
          actions: [
            {
              label: spreads.mergedCount > 0 ? t`Edit spreads` : t`Mark spreads`,
              onClick: () => spreads.openPicker("all"),
              disabled: spreads.extractRunning,
              disabledReason: spreadsBusyReason,
            },
          ],
        }
  const skippedSteps = extract.steps
    .map((step) => ({ label: step.label, count: Number(/(\d+) page\(s\) skipped/.exec(bookRun.stepMessage?.(step.name) ?? "")?.[1] ?? 0) }))
    .filter((step) => step.count > 0)
  const skippedCount = skippedSteps.reduce((total, step) => total + step.count, 0)
  const skippedNames = skippedSteps.map((step) => step.label).join(", ")
  const skippedNote: StepNote | null =
    skippedCount > 0
      ? {
          id: "skipped",
          icon: SkipForward,
          title: t`${plural(skippedCount, { one: "# page was skipped", other: "# pages were skipped" })}`,
          body: t`${skippedNames} couldn't process them, so the run went on without them. Re-run Extract to try them again.`,
        }
      : null
  const sectioningState = bookRun.stageState("sectioning")
  const leftOutVariants = useLeftOutVariants()
  const leftOutData = useFilteredImages(label, pages, {
    enabled: !extract.isActive,
    blocked: extract.isActive || sectioningState === "running" || sectioningState === "queued",
    focusPageId: openPageId,
  })
  const leftOut = useLeftOutReview({
    label,
    hex: plugin.hex,
    pages,
    totals: pruneTotals(pages),
    data: leftOutData,
    variants: leftOutVariants,
    pageId: openPageId,
    openPage,
    stepPage,
    closeDetail,
  })
  const notes = [metadataNote, spreadsNote, skippedNote, scannedNote].filter((note): note is StepNote => note !== null)
  const { problem } = useStageProblem({ stage: "extract", pages })
  const failedPageIds = useMemo(() => new Set(problem?.level === "partial" ? problem.pages.map((page) => page.pageId) : []), [problem])
  const retryAction: ProblemRetry = { run: retry.request, canRun: retry.canRun, reason: retry.disabledReason }
  const runRow = useStatusRow(label, plugin.slug, extract)

  // Old grid+: "Needs a look" = left-out pictures still open for review, or a page the last run couldn't finish.
  const needsLook = useMemo(() => new Set([...leftOut.needsLook, ...failedPageIds]), [leftOut.needsLook, failedPageIds])
  // Until the left-out pictures are read, "to check" is unknown, not 0: the line shows what it showed last time (or
  // nothing yet) instead of "all fine" then "2 to check"; the cards' tags wait for it too. Same for the notes count.
  const lookKnown = leftOut.check.ready
  const statusCounts = useStatusLineMemory(label, "extract", {
    toCheck: lookKnown ? needsLook.size : null,
    notes: spreads.settled ? notes.length : null,
  })
  const lookCount = statusCounts.toCheck ?? 0
  // The cards' tags while the check loads: the pages tagged last time (UI memory), replaced by the live set once known.
  const [rememberedLook] = useState<ReadonlySet<string>>(() => new Set(rememberedLookPages(label, "extract")))
  const lookPageKey = lookKnown ? [...needsLook].sort().join("\n") : null
  useEffect(() => {
    if (lookPageKey !== null) rememberLookPages(label, "extract", lookPageKey ? lookPageKey.split("\n") : [])
  }, [label, lookPageKey])
  const withLeftOut = useMemo(() => pages.filter((page) => (page.filteredImageCount ?? 0) > 0), [pages])
  const scanned = useMemo(() => pages.filter((page) => !!page.extractionWarning), [pages])
  const keptPictures = useMemo(() => pages.reduce((sum, page) => sum + (page.keptImageCount ?? page.imageCount), 0), [pages])
  const leftOutPictures = useMemo(() => pages.reduce((sum, page) => sum + (page.filteredImageCount ?? 0), 0), [pages])
  const query = search.trim()
  const shown = useMemo(() => {
    const found = pageQueryMatcher(pages, query, (page) => page.textPreview ?? "")
    return pages.filter(
        (page) =>
          (filter === "all" ||
            (filter === "look" ? needsLook.has(page.pageId) : filter === "left-out" ? (page.filteredImageCount ?? 0) > 0 : !!page.extractionWarning)) &&
          found(page),
    )
  }, [pages, filter, needsLook, query])
  // The page view's "To check" scope (URL `?scope=look`, frozen list).
  const backToCheckGrid = useCallback(() => setFilter("look"), [])
  const scope = useCheckScope({
    label,
    slug: plugin.slug,
    pages,
    needsLook,
    ready: leftOut.check.ready,
    pageId: openPageId,
    onBackToGrid: backToCheckGrid,
  })
  const clearFilters = () => {
    setFilter("all")
    setSearch("")
  }
  // ← / → and the header's arrows walk the scope: the frozen "To check" list, or every page.
  const {
    selected: selectedPage,
    prevId: prevPageId,
    nextId: nextPageId,
    close: closeShownPage,
  } = usePageNav({ label, slug: plugin.slug, pages: scope.list, allPages: pages, viewTransition: true })
  useNoteShownPage(`${label}/extract`, selectedPage?.pageId ?? null)
  const config = bookConfigData?.config
  const spread = config?.spread_mode === true
  const pdfPageCount = pdf.data?.pageCount ?? 0
  const rangeStart = config?.start_page != null ? Number(config.start_page) : 1
  const rangeEnd = Math.min(pdfPageCount, config?.end_page != null ? Number(config.end_page) : pdfPageCount)
  const expectedPages = pdfPageCount > 0 ? countGroups(rangeStart, rangeEnd, spread) : 0
  const pageAspect = usePageAspect(label, pages, { expected: extract.isActive ? expectedRunRatio(label, spread) : null })

  const loading = useStepLoading(props, {
    isLoading: pagesQuery.isPending,
    hasOutput: hasPages,
    error: pagesQuery.error,
  })

  const loadingView = useStepLoadingView(props)
  const emptyView = useStepEmptyView({
    ...props,
    prerequisites: [
      {
        key: "pdf",
        met: pdfPageCount > 0,
        label: t`Source PDF uploaded — ${plural(pdfPageCount, { one: "# page", other: "# pages" })}`,
      },
    ],
  })
  // A run shows the live landing until its first page is saved, then the grid fills in page by page.
  const runPick = useRunViewPick("extract", extract.isActive && hasPages)
  const phaseView =
    ((extract.isActive && !hasPages) || runPick.held)
      ? emptyView
      : loading && !extract.isActive
        ? loadingView
        : !hasPages && !extract.isActive
          ? emptyView
          : null
  const recovery = historyRecoveryView(props, pagesQuery.error, () => void pagesQuery.refetch())
  if (recovery) return <StepShell {...props} {...recovery} />
  if (phaseView) return <StepShell {...props} {...phaseView} />

  const pageDialogs = (
    <>
      {retry.dialogs}
      {spreads.picker}
      {leftOut.aiLayer}
    </>
  )

  // The page view: the pictures to check in view, the rail marks and the scope.
  if (selectedPage) {
    const inScope = scope.scope === "look"
    const order = inScope ? scope.list : pages
    const candidates = order.filter((page) => needsLook.has(page.pageId) && page.pageId !== selectedPage.pageId)
    const nextToCheck = candidates.find((page) => page.pageNumber > selectedPage.pageNumber) ?? candidates[0] ?? null
    const markOf = (pageId: string) => (needsLook.has(pageId) ? ("look" as const) : leftOut.check.checkedPages.has(pageId) ? ("done" as const) : undefined)
    const railPage = (page: (typeof pages)[number], dim: boolean): RailEntry => ({
      key: page.pageId,
      title: t`Page ${page.pageNumber}`,
      count: page.keptImageCount ?? page.imageCount,
      subtitle: page.textPreview?.replace(/\n/g, " ") || undefined,
      pageNumber: page.pageNumber,
      failed: failedPageIds.has(page.pageId),
      check: markOf(page.pageId),
      dim,
      thumb: <PageThumb label={label} pageId={page.pageId} sectionIndex={null} className={largeRailThumbClass(pageAspect.ratioOf(page))} />,
    })
    const railEntries = scopeRailEntries({ inScope, list: scope.list, pages, entryOf: railPage, toCheckTitle: t`To check`, othersTitle: t`Other pages` })
    const nav: CheckNav = {
      scope: scope.scope,
      position: inScope ? scope.position : pages.findIndex((page) => page.pageId === selectedPage.pageId) + 1,
      total: inScope ? scope.total : pages.length,
      lookCount: needsLook.size,
      lookTotal: inScope ? scope.total : new Set([...needsLook, ...leftOut.check.checkedPages]).size,
      remaining: candidates.length,
      nextToCheck: nextToCheck ? { pageId: nextToCheck.pageId, pageNumber: nextToCheck.pageNumber } : null,
      prevId: prevPageId,
      nextId: nextPageId,
      goTo: scope.openFromRail,
      enterScope: () => scope.enter(selectedPage),
      leaveScope: scope.leave,
      onClose: closeShownPage,
      failed: failedPageIds.has(selectedPage.pageId) ? { run: retry.request, canRun: retry.canRun } : null,
    }
    return (
      <StepShell
        {...props}
        bodyViewportClassName={STEP_FILL_VIEWPORT_CLASSNAME}
        chips={[
          t`${plural(pages.length, { one: "# page", other: "# pages" })}`,
          warnCount > 0
            ? t`${plural(warnCount, { one: "# page recovered from images", other: "# pages recovered from images" })}`
            : t`Text layer on every page`,
        ]}
        rail={
          <StepRail
            heading={<Trans>Pages</Trans>}
            hex={plugin.hex}
            entries={railEntries}
            activeKey={selectedPage.pageId}
            onSelect={(key) => (key && !key.startsWith("caption:") ? scope.openFromRail(key) : closeShownPage())}
          />
        }
      >
        <ExtractPageView
          key={selectedPage.pageId}
          label={label}
          pageId={selectedPage.pageId}
          pageNumber={selectedPage.pageNumber}
          hex={plugin.hex}
          source={leftOut.check}
          nav={nav}
          expectCheck={leftOut.check.ready ? needsLook.has(selectedPage.pageId) : null}
          problem={problem}
          retry={retryAction}
        />
        {pageDialogs}
      </StepShell>
    )
  }

  const filters = [
    { value: "all" as const, label: t`All`, count: pages.length },
    { value: "look" as const, label: t`Needs a look`, count: statusCounts.toCheck, eye: true, tone: lookCount > 0 ? ("attention" as const) : undefined, disabled: lookCount === 0 },
    { value: "left-out" as const, label: t`With pictures left out`, count: withLeftOut.length, disabled: withLeftOut.length === 0 },
    { value: "scanned" as const, label: t`Scanned`, count: scanned.length, disabled: scanned.length === 0 },
  ]
  const result =
    leftOutPictures > 0
      ? t`${plural(pages.length, { one: "# page read", other: "# pages read" })} · ${plural(keptPictures, { one: "# picture kept", other: "# pictures kept" })}, ${leftOutPictures} left out`
      : t`${plural(pages.length, { one: "# page read", other: "# pages read" })} · ${plural(keptPictures, { one: "# picture", other: "# pictures" })}`

  return (
    <StepShell
      {...props}
      railEmpty
      rail={null}
      bodyViewportClassName={OLDGRID_VIEWPORT}
      chips={
        extract.isActive && !hasPages
          ? []
          : [
              t`${plural(pages.length, { one: "# page", other: "# pages" })}`,
              warnCount > 0
                ? t`${plural(warnCount, { one: "# page recovered from images", other: "# pages recovered from images" })}`
                : t`Text layer on every page`,
            ]
      }
    >
      <OldGridScreen
        heading={<OldGridHeading title={getStageLabelI18n("extract")} meta={t`${plural(pages.length, { one: "# page", other: "# pages" })}`} actions={<ExtractHeaderActions label={label} />} />}
        top={
          <>
            <StageOutcomeRow
              label={label}
              slug="extract"
              hex={plugin.hex}
              pages={pages}
              hasOutput={hasPages}
              retry={retryAction}
              resume={{ run: extractRun.run, canRun: extractRun.canRun }}
              onOpenPage={openPage}
            />
            {spreads.applyFailed && !spreads.applying && (
              <ProblemNotice
                level="temporary"
                hex={plugin.hex}
                icon={TriangleAlert}
                title={t`Couldn't apply the spreads`}
                body={t`The pages weren't merged. Try again.`}
                action={{ label: <Trans>Try again</Trans>, icon: RotateCcw, onClick: spreads.retryApply }}
              />
            )}
          </>
        }
        status={
          runRow.node ?? (
            <OldGridStatusLine
              result={result}
              hex={plugin.hex}
              toCheck={{ count: statusCounts.toCheck, active: filter === "look", onToggle: () => setFilter(filter === "look" ? "all" : "look") }}
              extra={
                filter === "look" && leftOut.askAi ? (
                  <Button variant="quiet" size="xs" onClick={leftOut.askAi} className="shrink-0 rounded-full px-2.5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-left-1 motion-safe:duration-200">
                    <Sparkles aria-hidden style={{ color: plugin.hex }} />
                    <Trans>Ask AI for a second look</Trans>
                  </Button>
                ) : null
              }
              notes={notes}
              notesCount={statusCounts.notes}
            />
          )
        }
        toolbar={
          <OldGridToolbar
            search={search}
            onSearch={setSearch}
            matches={query ? { shown: shown.length, total: pages.length } : undefined}
            filters={filters}
            filter={filter}
            onFilter={setFilter}
            pages={pages}
            hex={plugin.hex}
            onJump={(pageId) => {
              if (!shown.some((page) => page.pageId === pageId)) clearFilters()
              jumpToCard(pageId)
            }}
          />
        }
        memoryKey={`${label}/extract`}
        ready={pageAspect.known && hasPages}
      >
        {(cameFrom) =>
          shown.length === 0 && hasPages ? (
            <NoPagesMatch onClear={clearFilters} />
          ) : (
            <ExtractPageGrid
              label={label}
              pages={shown}
              onOpen={(pageId) => (filter === "look" ? scope.openFromGrid(pageId, true) : openPage(pageId))}
              aspect={pageAspect}
              size={cardSize}
              hex={plugin.hex}
              selectedId={cameFrom}
              needsLook={lookKnown ? needsLook : rememberedLook}
              pendingCount={
                extract.isActive && filter === "all" && !query
                  ? Math.max(0, (progressCounts(extract)?.total || expectedPages || pages.length) - pages.length)
                  : 0
              }
            />
          )
        }
      </OldGridScreen>
      {pageDialogs}
    </StepShell>
  )
}
