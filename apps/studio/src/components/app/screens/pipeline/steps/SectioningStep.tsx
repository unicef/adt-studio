import { useCallback, useEffect, useMemo, useState } from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { useBookRun } from "@/hooks/use-book-run"
import { usePages } from "@/hooks/use-pages"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { useStageProblem } from "./shared/problems/useStageProblem"
import { useRunGrid } from "@/components/app/screens/pipeline/runs/view/useRunGrid"
import { useStatusRow } from "@/components/app/screens/pipeline/runs/view/StatusRow"
import { usePageAspect } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { useStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { useSectioningRun } from "@/components/app/screens/pipeline/runs/useSectioningRun"
import { useStageRerun } from "@/components/app/screens/pipeline/runs/useStageRerun"
import { useRerunConfirm } from "@/components/app/screens/pipeline/runs/useRerunConfirm"
import { StepShell, useStepEmptyView, useStepLoading, useStepLoadingView } from "./shared/StepShell"
import { StepRail } from "./shared/ui"
import { historyRecoveryView } from "./shared/historyRecoveryView"
import { usePageNav } from "./shared/usePageNav"
import { usePageParam } from "./shared/usePageParam"
import { pageQueryMatcher } from "./shared/list/pageJump"
import { SectioningPageDetail } from "./sectioning/SectioningPageDetail"
import { SectioningPageView } from "./sectioning/page/SectioningPageView"
import { usePartChecks } from "./sectioning/page/usePartChecks"
import { usePartWords } from "./sectioning/page/partWords"
import { kindLine } from "./sectioning/SectioningPageCard"
import { useVariant } from "@/components/app/lab/variants"
import { useCheckScope } from "./shared/page-view/useCheckScope"
import type { CheckNav } from "./shared/page-view/checkNav"
import { scopeRailEntries } from "./shared/page-view/scopeRail"
import { largeRailThumbClass } from "./shared/rail/railThumb"
import { STEP_FILL_VIEWPORT_CLASSNAME, type RailEntry } from "./shared/ui"
import { SectioningPageGrid } from "./sectioning/SectioningPageGrid"
import type { StepProps } from "./shared/types"
import { ExtractHeaderActions } from "./extract/ExtractHeaderActions"
import { StageOutcomeRow } from "@/components/app/screens/pipeline/outcome/StageOutcomeRow"
import { SectioningWaitStrip } from "./sectioning/SectioningWaitStrip"
import { useSectioningNotes } from "./sectioning/useSectioningNotes"
import { usePlannedPages } from "./shared/oldgrid/usePlannedPages"
import { cardSizeStore } from "./shared/oldgrid/cardSize"
import { OLDGRID_VIEWPORT } from "./shared/oldgrid/layout"
import { jumpToCard } from "./shared/oldgrid/jumpToCard"
import { useNoteShownPage } from "./shared/oldgrid/pageOpen"
import { NoPagesMatch, OldGridHeading, OldGridScreen } from "./shared/oldgrid/OldGridScreen"
import { OldGridStatusLine } from "./shared/oldgrid/OldGridStatusLine"
import { OldGridToolbar } from "./shared/oldgrid/OldGridToolbar"
import { useStatusLineMemory } from "./shared/oldgrid/useStatusLineMemory"

type SectioningFilter = "all" | "look" | "left-out" | "activities" | "scanned"
const FILTERS: readonly SectioningFilter[] = ["all", "look", "left-out", "activities", "scanned"]

/** The run replaces this page and has not saved its new parts yet. A page it skipped keeps the old ones. */
const isStillToRedo = (page: StepProps["pages"][number], before: ReadonlyMap<string, number>, skipped: ReadonlySet<string>) =>
  page.sectioningVersion != null && before.get(page.pageId) === page.sectioningVersion && !skipped.has(page.pageId)

export function SectioningStep(props: StepProps) {
  const { label, plugin, pages: savedPages } = props
  const { t } = useLingui()
  const sectioning = useStageActivity("sectioning")
  const extract = useStageActivity("extract")
  const sectioningRun = useSectioningRun(label)
  const retry = useRerunConfirm("sectioning", useStageRerun(label, "sectioning"))
  const pagesQuery = usePages(label)
  // A page click opens the full page view (user, 3 Dec); Back returns to the grid where you left it.
  const { pageParam, openPage, closeDetail } = usePageParam(label, plugin.slug, { viewTransition: true })
  const openPageId = pageParam && savedPages.some((page) => page.pageId === pageParam) ? pageParam : null
  // A run that replaces pages hides the old parts of each one until it is redone (card 6). Nothing is deleted, a page is
  // hidden only when the version it started with is known, and a page already open keeps showing what is saved.
  const { sectioningBeforeRun, skippedPageIds } = useBookRun()
  const toRedo = useMemo(
    () => new Set(openPageId ? [] : savedPages.filter((page) => isStillToRedo(page, sectioningBeforeRun, skippedPageIds)).map((page) => page.pageId)),
    [openPageId, savedPages, sectioningBeforeRun, skippedPageIds],
  )
  const pages = useMemo(() => (toRedo.size === 0 ? savedPages : savedPages.map((page) => (toRedo.has(page.pageId) ? { ...page, sectionCount: 0, sections: [], prunedSections: [] } : page))), [savedPages, toRedo])
  const pageView = useVariant("sectionpage")
  const words = usePartWords()
  // The filter lives in the URL (`?filter=look`, design G7): a reload or a link keeps "to check".
  const navigate = useNavigate()
  const searchParams = useSearch({ strict: false }) as { filter?: string }
  const filter: SectioningFilter = FILTERS.includes(searchParams.filter as SectioningFilter) ? (searchParams.filter as SectioningFilter) : "all"
  const setFilter = useCallback(
    (next: SectioningFilter) =>
      void navigate({ to: "/pipeline/$label/$step", params: { label, step: plugin.slug }, search: (prev) => ({ ...prev, filter: next === "all" ? undefined : next }), replace: true }),
    [navigate, label, plugin.slug],
  )
  const [search, setSearch] = useState("")
  const [cardSize] = cardSizeStore.use()
  const stageProblem = useStageProblem({ stage: "sectioning", pages })

  const runRow = useStatusRow(label, plugin.slug, sectioning)

  const sectionedCount = useMemo(
    () => pages.reduce((sum, page) => sum + (page.sectionCount > 0 ? 1 : 0), 0),
    [pages],
  )
  const total = useMemo(() => pages.reduce((sum, page) => sum + page.sectionCount, 0), [pages])
  const pruned = useMemo(
    () => pages.reduce((sum, page) => sum + page.prunedSections.length, 0),
    [pages],
  )

  const { planned, ratio: plannedRatio } = usePlannedPages(label, pages, extract.isActive)
  const pageAspect = usePageAspect(label, pages, { expected: plannedRatio })

  const loading = useStepLoading(props, {
    isLoading: pagesQuery.isPending,
    hasOutput: sectionedCount > 0,
    error: pagesQuery.error,
  })

  const busy = sectioning.isActive || extract.isActive || toRedo.size > 0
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
  // A run shows the grid from the press on, every page with its spinner (card 6).
  const runGrid = useRunGrid({
    active: sectioning.isActive,
    done: sectioning.state === "done",
    hasOutput: sectionedCount > 0,
    readAt: pagesQuery.dataUpdatedAt,
    readFailed: pagesQuery.isError,
  })
  const phaseView = busy || runGrid ? null : loading ? loadingView : sectionedCount === 0 ? emptyView : null

  // Old grid+: "Needs a look" = every part left out of the book, no parts found, or a page the last run couldn't finish.
  const failedPageIds = useMemo(
    () => new Set(stageProblem.problem?.level === "partial" ? stageProblem.problem.pages.map((page) => page.pageId) : []),
    [stageProblem.problem],
  )
  // "Needs a look" (design §1.3): a page with a question nobody answered yet — not in the book, no parts, did not
  // finish, or a part of kind "Not sure". "Keep it out" answers it (kept per browser, like Extract's review).
  const checks = usePartChecks({ label, pages, busy, failedPageIds })
  const needsLook = checks.needsLook
  // Sectioning's counts come from the page list, so they are known with it; remembered for the next visit as Extract's.
  useStatusLineMemory(label, "sectioning", {
    toCheck: pagesQuery.isPending ? null : needsLook.size,
    notes: pagesQuery.isPending ? null : notes.length,
  })
  const withLeftOut = useMemo(() => pages.filter((page) => page.prunedSections.length > 0), [pages])
  const activities = useMemo(() => pages.filter((page) => page.sections.some((section) => section.isActivity)), [pages])
  const scanned = useMemo(() => pages.filter((page) => !!page.extractionWarning), [pages])
  const query = search.trim()
  const shown = useMemo(() => {
    const found = pageQueryMatcher(pages, query, (page) => page.textPreview ?? "")
    return pages.filter(
        (page) =>
          (filter === "all" ||
            (filter === "look"
              ? needsLook.has(page.pageId)
              : filter === "left-out"
                ? page.prunedSections.length > 0
                : filter === "activities"
                  ? page.sections.some((section) => section.isActivity)
                  : !!page.extractionWarning)) &&
          found(page),
    )
  }, [pages, filter, needsLook, query])
  const clearFilters = () => {
    setFilter("all")
    setSearch("")
  }
  // The page view's "To check" scope (URL `?scope=look`, frozen list), as Extract's. Back from the last check, the
  // grid shows every page: "Needs a look" would be an empty dead end (SF07).
  const backToCheckGrid = useCallback(() => setFilter(needsLook.size > 0 ? "look" : "all"), [setFilter, needsLook])
  const lookEmpty = filter === "look" && !openPageId && !pagesQuery.isPending && needsLook.size === 0
  useEffect(() => {
    if (lookEmpty) setFilter("all")
  }, [lookEmpty, setFilter])
  const scope = useCheckScope({ label, slug: plugin.slug, pages, needsLook, ready: !pagesQuery.isPending, pageId: openPageId, onBackToGrid: backToCheckGrid })
  // ← / → and the header's arrows: today's view walks the pages the grid shows; the new views walk the scope.
  const {
    selected: selectedPage,
    prevId: prevPageId,
    nextId: nextPageId,
    step: stepShownPage,
    close: closeShownPage,
  } = usePageNav({ label, slug: plugin.slug, pages: pageView === "today" ? shown : scope.list, allPages: pages, viewTransition: true })
  useNoteShownPage(`${label}/sectioning`, selectedPage?.pageId ?? null)
  const retryAction = { run: retry.request, canRun: retry.canRun, reason: retry.disabledReason }

  const recovery = historyRecoveryView(props, pagesQuery.error, () => void pagesQuery.refetch())
  if (recovery) return <StepShell {...props} {...recovery} />
  if (phaseView) return <StepShell {...props} {...phaseView} />

  // Today's page view (lab `sectionpage` = today): the sections rail and the role tree.
  if (selectedPage && pageView === "today")
    return (
      <StepShell
        {...props}
        chips={[t`${plural(total, { one: "# part", other: "# parts" })}`, pruned > 0 ? t`${pruned} left out` : t`All kept`]}
        rail={
          <StepRail
            heading={<Trans>Parts by page</Trans>}
            hex={plugin.hex}
            entries={[
              { key: "", title: t`All pages`, count: total },
              ...pages.map((page) => ({
                key: page.pageId,
                title: t`Page ${page.pageNumber}`,
                count: page.sectionCount,
                subtitle: page.textPreview?.replace(/\n/g, " ") || undefined,
                thumb: <PageThumb label={label} pageId={page.pageId} sectionIndex={null} className={pageAspect.railThumbClassOf(page)} />,
              })),
            ]}
            activeKey={selectedPage.pageId}
            onSelect={(key) => (key ? openPage(key) : closeDetail())}
          />
        }
      >
        <SectioningPageDetail
          label={label}
          pageId={selectedPage.pageId}
          pageNumber={selectedPage.pageNumber}
          accent={plugin.hex}
          prevPageId={prevPageId}
          nextPageId={nextPageId}
          onStep={stepShownPage}
          onClose={closeShownPage}
        />
        {retry.dialogs}
      </StepShell>
    )

  // The page view (lab `sectionpage` a / b / c): the page, its parts and the question on it, saved as you go.
  if (selectedPage) {
    const inScope = scope.scope === "look"
    const order = inScope ? scope.list : pages
    const candidates = order.filter((page) => needsLook.has(page.pageId) && page.pageId !== selectedPage.pageId)
    const nextToCheck = candidates.find((page) => page.pageNumber > selectedPage.pageNumber) ?? candidates[0] ?? null
    const markOf = (pageId: string) => (needsLook.has(pageId) ? ("look" as const) : checks.checkedPages.has(pageId) ? ("done" as const) : undefined)
    const railPage = (page: (typeof pages)[number], dim: boolean): RailEntry => ({
      key: page.pageId,
      title: words.page(page),
      count: page.sectionCount,
      hideCount: true,
      leftOut: false,
      // The kind, "3 parts" or "Not in the book" (design §3): what the page became, not its first words.
      subtitle: page.sectionCount > 0 && page.prunedSections.length >= page.sectionCount ? words.notInBook : kindLine(page, words),
      searchText: page.textPreview ?? undefined,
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
      lookTotal: inScope ? scope.total : new Set([...needsLook, ...checks.checkedPages]).size,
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
        chips={[t`${plural(total, { one: "# part", other: "# parts" })}`, pruned > 0 ? t`${pruned} left out` : t`All kept`]}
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
        <SectioningPageView
          key={selectedPage.pageId}
          variant={pageView}
          label={label}
          page={selectedPage}
          pages={pages}
          hex={plugin.hex}
          nav={nav}
          checks={checks}
          busy={busy}
          expectCheck={!pagesQuery.isPending ? needsLook.has(selectedPage.pageId) : null}
          problem={stageProblem.problem}
          retry={retryAction}
        />
        {retry.dialogs}
      </StepShell>
    )
  }

  const filters = [
    { value: "all" as const, label: t`All`, count: pages.length },
    { value: "look" as const, label: t`Needs a look`, count: needsLook.size, eye: true, tone: needsLook.size > 0 ? ("attention" as const) : undefined, disabled: needsLook.size === 0 },
    { value: "left-out" as const, label: t`With parts left out`, count: withLeftOut.length, disabled: withLeftOut.length === 0 },
    { value: "activities" as const, label: t`Activities`, count: activities.length, disabled: activities.length === 0 },
    { value: "scanned" as const, label: t`Scanned`, count: scanned.length, disabled: scanned.length === 0 },
  ]
  // The result in outcome words (design G1): what is in the book and what is not; parts only when they differ from pages.
  const pagesInBook = pages.filter((page) => page.sectionCount > page.prunedSections.length).length
  const pagesOut = pages.filter((page) => page.sectionCount > 0 && page.prunedSections.length >= page.sectionCount).length
  const pagesWord = t`${plural(pages.length, { one: "# page", other: "# pages" })}`
  const result =
    total === sectionedCount && pruned === pagesOut
      ? pagesOut > 0
        ? t`${pagesWord} · ${pagesInBook} in the book, ${pagesOut} left out`
        : t`${pagesWord} · all in the book`
      : pruned > 0
        ? t`${pagesWord} cut into ${plural(total, { one: "# part", other: "# parts" })} · ${total - pruned} in the book, ${pruned} left out`
        : t`${pagesWord} cut into ${plural(total, { one: "# part", other: "# parts" })} · all in the book`

  return (
    <StepShell
      {...props}
      railEmpty
      rail={null}
      bodyViewportClassName={OLDGRID_VIEWPORT}
      chips={busy && sectionedCount === 0 ? [] : [t`${plural(total, { one: "# part", other: "# parts" })}`, pruned > 0 ? t`${pruned} left out` : t`All kept`]}
    >
      <OldGridScreen
        heading={<OldGridHeading title={getStageLabelI18n("sectioning")} meta={t`${plural(total, { one: "# part", other: "# parts" })}`} actions={<ExtractHeaderActions label={label} again={sectioning.state === "done" ? { label: t`Section again`, ...retryAction } : null} />} />}
        top={
          <StageOutcomeRow
            label={label}
            slug="sectioning"
            hex={plugin.hex}
            pages={pages}
            hasOutput={sectionedCount > 0}
            retry={retryAction}
            resume={{ run: sectioningRun.run, canRun: sectioningRun.canRun }}
            onOpenPage={openPage}
            enabled={!extract.isActive}
          />
        }
        status={
          extract.isActive && !sectioning.isActive ? (
            <SectioningWaitStrip extract={extract} hex={plugin.hex} />
          ) : (
            runRow.node ?? (
              <OldGridStatusLine
                result={result}
                help={{ label: t`What is a part?`, body: words.about }}
                hex={plugin.hex}
                toCheck={{ count: needsLook.size, active: filter === "look", onToggle: () => setFilter(filter === "look" ? "all" : "look") }}
                notes={notes}
              />
            )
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
        memoryKey={`${label}/sectioning`}
        ready={pageAspect.known && pages.length > 0}
      >
        {(cameFrom) =>
          shown.length === 0 && pages.length > 0 ? (
            <NoPagesMatch onClear={clearFilters} />
          ) : (
            <SectioningPageGrid
              label={label}
              pages={shown}
              onOpen={(pageId) => (filter === "look" && pageView !== "today" ? scope.openFromGrid(pageId, true) : openPage(pageId))}
              aspect={pageAspect}
              size={cardSize}
              pending={busy || runGrid}
              working={sectioning.state === "running" || ((runGrid || toRedo.size > 0) && !sectioning.isActive)}
              planned={filter === "all" && !query ? planned : undefined}
              selectedId={cameFrom}
              needsLook={needsLook}
              reasonOf={checks.reasonOf}
            />
          )
        }
      </OldGridScreen>
      {retry.dialogs}
    </StepShell>
  )
}
