import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { PluginRailEmpty } from "@/components/app/screens/pipeline/plugins/PluginRailEmpty"
import { cn } from "@/lib/utils"
import { useVariant } from "@/components/app/lab/variants"
import { ResultsPageRail, useEmbeddedRailWidth } from "@/components/app/screens/pipeline/rail/ResultsPageRail"
import { StepShell } from "../StepShell"
import type { StepProps } from "../types"
import { usePageParam } from "../usePageParam"
import { usePageDetailKeys } from "../usePageDetailKeys"
import { usePrefetchAdjacentPages } from "../usePrefetchAdjacentPages"
import { ResultsFrame } from "./ResultsFrame"
import { ResultsHeader } from "./ResultsHeader"
import { ResultsStatusRow } from "./ResultsStatusRow"
import { GoToPage, ResultsToolbar, ToolbarCount } from "./ResultsToolbar"
import { ResultList } from "./ResultList"
import { SaveStatusProvider, useReportSave } from "./SaveTick"
import { useResultSelection } from "./useResultSelection"
import { useResultsView } from "./useResultsView"
import type { RailPage, StageResultsDef } from "./types"
import { deskColumns, openGrid } from "./layout"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const FULL_BODY = "px-0 [&>div]:h-full [&>div]:w-full"

/** The page rail of the page view: the list folded to pages (72 px thumbs under 1100 px). */
function PageRail({ pages, current, onOpen, thumb, ariaLabel }: { pages: readonly RailPage[]; current: string; onOpen: (pageId: string) => void; thumb?: (pageId: string) => string | null; ariaLabel: string }) {
  return (
    <ResultList
      items={pages}
      skeletonCount={0}
      keyOf={(page) => page.pageId}
      mode="rows"
      rowEm={4.2}
      selectedKey={current}
      selectOnMove
      onSelect={onOpen}
      ariaLabel={ariaLabel}
      bottomPad={14}
      renderSkeleton={() => null}
      renderItem={(page, { selected }) => (
        <div
          className={cn(
            "flex size-full items-center gap-2.5 rounded-[10px] border bg-card px-2 transition-colors hover:border-foreground/20",
            selected && "border-transparent outline-2 outline-[color-mix(in_oklab,var(--chrome-hex)_78%,black)] dark:outline-[color-mix(in_oklab,var(--chrome-hex)_62%,white)]",
          )}
        >
          <span className="grid h-[3.2em] w-[2.6em] shrink-0 place-items-center overflow-hidden rounded bg-muted">
            {thumb?.(page.pageId) && <img src={thumb(page.pageId) ?? undefined} alt="" loading="lazy" className="size-full object-contain" />}
          </span>
          <span className="truncate text-[0.9em] font-semibold text-foreground @max-[110px]/rail:hidden">
            <Trans>Page {page.pageNumber}</Trans>
          </span>
        </div>
      )}
    />
  )
}

function ReportSave({ def }: { def: StageResultsDef<unknown> }) {
  useReportSave(def.save ?? null)
  return null
}

/**
 * A stage's results screen in lab `resultsview` a (Review desk) or b (Open cards). Both use the same frame,
 * status row, toolbar, save tick and inspector; they differ in where editing happens and whether a page is
 * a place you go to (results design §3, §4).
 */
export function ResultsScreen<T>({ stepProps, def }: { stepProps: StepProps; def: StageResultsDef<T> }) {
  const { t } = useLingui()
  const view = useResultsView()
  const railview = useVariant("railview")
  const railWidth = useEmbeddedRailWidth()
  const { label, plugin, pages, frame } = stepProps
  const { pageParam, openPage, stepPage, closeDetail } = usePageParam(label, plugin.slug)
  const items = def.items
  const keys = useMemo(() => (items ?? []).map(def.keyOf), [items, def])
  const selection = useResultSelection(label, plugin.slug, keys)
  const selected = items?.find((item) => def.keyOf(item) === selection.selectedKey) ?? null

  // The page view: the rail lists the pages, ← → step, Esc goes back (focus returns to the card).
  const railPages = def.railPages ?? []
  const pageIndex = pageParam ? railPages.findIndex((page) => page.pageId === pageParam) : -1
  const prevId = pageIndex > 0 ? railPages[pageIndex - 1].pageId : null
  const nextId = pageIndex >= 0 && pageIndex < railPages.length - 1 ? railPages[pageIndex + 1].pageId : null
  const pageView = !!pageParam && !!def.inspector
  usePageDetailKeys({ enabled: pageView, prevPageId: prevId, nextPageId: nextId, onStep: stepPage, onClose: closeDetail })
  usePrefetchAdjacentPages(label, prevId, nextId)
  // RV03: leaving the page view (Esc, All pages, the breadcrumb) selects the item on the page that was open —
  // not the one the view was opened from — writes it to ?sel= and puts the focus on its card.
  const backTo = useRef<string | null>(null)
  const lastPage = useRef<string | null>(null)
  if (pageParam) lastPage.current = pageParam
  useEffect(() => {
    if (pageParam) {
      backTo.current = selection.selectedKey
      return
    }
    const openedFrom = backTo.current
    const page = lastPage.current
    if (!openedFrom && !page) return
    backTo.current = null
    lastPage.current = null
    const onPage = page && def.pageOf ? items?.find((item) => def.pageOf?.(item) === page) : undefined
    const key = onPage ? def.keyOf(onPage) : openedFrom
    if (!key) return
    if (key !== selection.selectedKey) selection.select(key)
    let tries = 0
    const focus = () => {
      const card = document.querySelector<HTMLElement>(`[data-result-key="${CSS.escape(key)}"]`)
      if (card) {
        card.scrollIntoView({ block: "nearest" })
        card.focus({ preventScroll: true })
      } else if (tries++ < 10) requestAnimationFrame(focus)
    }
    requestAnimationFrame(focus)
  }, [pageParam]) // on open / close only

  const selectedPage = selected && def.pageOf ? def.pageOf(selected) : null
  const openSelectedPage = useCallback(
    (key: string) => {
      const item = items?.find((candidate) => def.keyOf(candidate) === key)
      const pageId = item && def.pageOf ? def.pageOf(item) : null
      if (pageId && def.inspector) openPage(pageId)
    },
    [items, def, openPage],
  )
  // Show the item on a page: the page view steps to the page; the list selects (A) or scrolls to (B) it.
  const goTo = useCallback(
    (pageId: string) => {
      if (pageParam) {
        stepPage(pageId)
        return
      }
      const item = items?.find((candidate) => def.pageOf?.(candidate) === pageId)
      if (item) selection.select(def.keyOf(item))
    },
    [pageParam, stepPage, items, def, selection],
  )
  const actions = useMemo(() => ({ openPage, goTo }), [openPage, goTo])

  const focusPane = useCallback(() => {
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-results-pane] input, [data-results-pane] textarea, [data-results-pane] button")?.focus())
  }, [])

  const pageNumberOf = (pageId: string) => railPages.find((page) => page.pageId === pageId)?.pageNumber ?? pages.find((page) => page.pageId === pageId)?.pageNumber ?? 0
  const header = (
    <ResultsHeader
      slug={plugin.slug}
      title={pageView && pageParam ? <Trans>Page {pageNumberOf(pageParam)}</Trans> : def.title}
      count={pageView ? undefined : def.count}
      help={def.help}
      search={def.search}
      actions={def.actions}
      onAllPages={pageView ? closeDetail : undefined}
    />
  )
  const status = (
    <ResultsStatusRow
      label={label}
      slug={plugin.slug}
      hex={def.hex}
      activity={def.status.activity}
      finished={def.status.finished}
      notes={def.status.notes}
      oldVersion={def.status.oldVersion}
      outcome={def.status.outcome}
      line={def.status.line}
    />
  )
  const toolbar = pageView ? (
    <ResultsToolbar
      right={
        <ToolbarCount>
          {t`${pageIndex + 1} of ${railPages.length}`}
        </ToolbarCount>
      }
    />
  ) : (
    <ResultsToolbar
      left={def.toolbarLeft}
      right={
        <>
          {def.toolbarRight}
          {def.goToPage && <GoToPage pages={def.goToPage.pages} onJump={def.goToPage.onJump ?? ((page) => goTo(page.pageId))} scope={def.goToPage.scope} onClearScope={def.goToPage.onClearScope} />}
          {def.toolbarCount && <ToolbarCount>{def.toolbarCount}</ToolbarCount>}
        </>
      }
    />
  )

  const empty = items !== null && items.length === 0 && def.noMatches
  const rowMode = def.layout === "rows" || def.layout === "pairs"
  const list = (open: boolean) =>
    empty ? (
      <div className="absolute inset-0 overflow-y-auto pb-24">{def.noMatches}</div>
    ) : (
      <ResultList
        items={items}
        skeletonCount={def.skeletonCount}
        keyOf={def.keyOf}
        mode={rowMode ? "rows" : "grid"}
        grid={open ? openGrid(def.cardGrid ?? def.listGrid) : def.listGrid}
        rowEm={open ? (def.cardRowEm ?? def.rowEm) : def.rowEm}
        selectedKey={selection.selectedKey}
        selectOnMove={!open}
        onSelect={open ? () => {} : selection.select}
        onActivate={open ? undefined : focusPane}
        onOpen={def.inspector && def.pageOf ? openSelectedPage : undefined}
        onRemove={def.onRemove}
        renderItem={open && def.renderCard ? (item) => def.renderCard?.(item, actions) : (item, state) => def.renderItem(item, { selected: !open && state.selected })}
        renderSkeleton={open && def.renderCardSkeleton ? def.renderCardSkeleton : def.renderSkeleton}
        ariaLabel={def.ariaLabel}
        endLine={def.endLine}
      />
    )

  let content: ReactNode
  if (def.body && !pageView) {
    content = <div className="h-full min-h-0 pb-3.5">{def.body}</div>
  } else if (pageView && pageParam && def.inspector) {
    content =
      railview !== "current" ? (
      // Lab `railview` a/b: the one rail in its embedded form (left-rail design §1); the header's search drives it.
      <div className="grid h-full min-h-0 gap-3 pb-3.5" style={{ gridTemplateColumns: `${railWidth}px minmax(0,1fr)` }}>
        <div className="relative min-h-0">
          <ResultsPageRail
            label={label}
            slug={plugin.slug}
            title={def.ariaLabel}
            hex={def.hex}
            pages={railPages}
            current={pageParam}
            onOpen={stepPage}
            onBack={closeDetail}
            query={def.search?.value}
            onClearQuery={def.search ? () => def.search?.onChange("") : undefined}
            railEntry={def.railEntry}
          />
        </div>
        <div className="min-h-0 min-w-0">
          {def.inspector(pageParam, "full", { onPrev: prevId ? () => stepPage(prevId) : null, onNext: nextId ? () => stepPage(nextId) : null, goTo })}
        </div>
      </div>
      ) : (
      <div className="grid h-full min-h-0 grid-cols-[72px_minmax(0,1fr)] gap-3 pb-3.5 min-[1100px]:grid-cols-[256px_minmax(0,1fr)]">
        <div className="@container/rail relative min-h-0">
          <PageRail pages={railPages} current={pageParam} onOpen={stepPage} thumb={def.railThumb} ariaLabel={t`Pages`} />
        </div>
        <div className="min-h-0 min-w-0">
          {def.inspector(pageParam, "full", { onPrev: prevId ? () => stepPage(prevId) : null, onNext: nextId ? () => stepPage(nextId) : null, goTo })}
        </div>
      </div>
      )
  } else if (view === "b") {
    content = (
      <div className={cn("grid h-full min-h-0 gap-3", def.sideCard && "min-[1700px]:grid-cols-[minmax(0,1fr)_clamp(380px,22cqw,520px)]")}>
        <div className="relative min-h-0 min-w-0">{list(true)}</div>
        {def.sideCard && <aside className="hidden min-h-0 overflow-y-auto pb-24 min-[1700px]:block">{def.sideCard}</aside>}
      </div>
    )
  } else {
    // RV06: the columns never depend on the item count (the boot skeleton can't know it, so a count-based width
    // moved the list once the data arrived). Short lists fill a big screen through the pane (the page beside it).
    const columns = deskColumns(def.layout)
    const pane = selected
      ? def.renderPane
        ? def.renderPane(selected)
        : selectedPage && def.inspector
          ? def.inspector(selectedPage, "peek", {
              onPrev: null,
              onNext: null,
              onOpenPage: () => openPage(selectedPage),
              goTo,
            })
          : null
      : items === null
        ? <PaneSkeleton />
        : null
    content = (
      <div className="grid h-full min-h-0 gap-3" style={{ gridTemplateColumns: columns }}>
        <div className="relative min-h-0 min-w-0">{list(false)}</div>
        <div
          data-results-pane=""
          role="region"
          aria-label={t`Selected item`}
          className={cn("min-h-0 min-w-0 pb-24", (def.layout === "cards" || def.layout === "tiles") && "min-[1200px]:pb-3.5")}
        >
          {pane}
        </div>
      </div>
    )
  }

  return (
    <StepShell
      {...stepProps}
      chips={[]}
      railEmpty={!def.sideRail}
      bodyViewportClassName={FULL_BODY}
      rail={def.sideRail ?? <PluginRailEmpty hex={plugin.hex} title={getStageLabelI18n(plugin.slug)} pageCount={pages.length} sectionCount={frame.sectionCount} />}
    >
      <SaveStatusProvider>
        <ReportSave def={def as StageResultsDef<unknown>} />
        <ResultsFrame hex={def.hex} header={header} status={status} toolbar={toolbar}>
          {content}
        </ResultsFrame>
        {def.extra}
      </SaveStatusProvider>
    </StepShell>
  )
}

/** Pane placeholder for a row stage while nothing is selected or the list is loading. */
export function PaneSkeleton() {
  return (
    <div aria-hidden className="flex size-full flex-col gap-3 rounded-xl border bg-card p-4">
      <span className="h-3 w-28 rounded bg-muted-foreground/20 motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
      <span className="h-9 w-full rounded-lg bg-muted motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
      <span className="h-20 w-full rounded-lg bg-muted motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
    </div>
  )
}
