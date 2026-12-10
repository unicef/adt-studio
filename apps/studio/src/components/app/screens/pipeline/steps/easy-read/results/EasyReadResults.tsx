import { useMemo, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { getPageThumbnailUrl } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { StepFilterTabs } from "../../shared/StepFilterTabs"
import type { StepProps } from "../../shared/types"
import type { StageSurface } from "../../shared/useStageSurface"
import { NoMatches } from "../../shared/list/NoMatches"
import { ResultsScreen } from "../../shared/results/ResultsScreen"
import { PAGE_CARD, PageCard } from "../../shared/results/ItemCard"
import { PageInspector } from "../../shared/results/inspector/PageInspector"
import { PageText } from "../../shared/results/inspector/PageText"
import type { InspectorNav, StageResultsDef } from "../../shared/results/types"
import { useBoxSelection } from "../../shared/page-inspector/useBoxSelection"
import { PageProblemChip } from "../../shared/page-inspector/problem/PageProblemChip"
import { usePageProblem } from "../../shared/page-inspector/problem/usePageProblem"
import { entryCount, firstLine } from "../easyReadPages"
import { EasyReadSections } from "../EasyReadSections"
import type { EasyReadEdits } from "../useEasyReadEdits"
import { useEasyReadPages } from "../useEasyReadPages"
import { useEasyRead } from "../../shared/queries"
import { useEasyReadPageData } from "./useEasyReadPageData"

type EasyReadFilter = "all" | "edited"

/** One page of Easy Read in the inspector: preview · Text blocks (original next to Easy Read) · Page text. */
function EasyReadPageInspector({
  label,
  hex,
  pageId,
  size,
  nav,
  edits,
  locked,
  surface,
  blocksOn,
  nextWithBlocks,
}: {
  label: string
  hex: string
  pageId: string
  size: "peek" | "full"
  nav: InspectorNav
  edits: EasyReadEdits
  locked: boolean
  surface: StageSurface
  blocksOn: (pageId: string) => EasyReadEdits["blocks"]
  nextWithBlocks: (pageId: string) => string | null
}) {
  const { t } = useLingui()
  const data = useEasyReadPageData(label, pageId, blocksOn(pageId))
  const selection = useBoxSelection()
  const pageNumber = data.page?.pageNumber ?? data.summary?.pageNumber ?? 0
  const problem = usePageProblem({ label, problem: surface.problem, pageId, pageNumber, retry: surface.retry })
  const count = entryCount(data.blocks)
  const nextId = nextWithBlocks(pageId)
  return (
    <PageInspector
      size={size}
      wideBody
      pageId={pageId}
      pageNumber={pageNumber}
      status={data.status}
      refreshFailed={data.refreshFailed}
      onRetry={() => void data.query.refetch()}
      errorDetails={data.query.error?.message ?? null}
      ratio={data.pageSize ? data.pageSize.w / data.pageSize.h : undefined}
      preview={{ src: data.pageSrc, lowSrc: data.lowSrc, size: data.pageSize, boxes: [], selection }}
      skeletonCount={Math.max(1, count)}
      countChip={t`${plural(count, { one: "# block", other: "# blocks" })}`}
      problemChip={problem ? <PageProblemChip problem={problem} hex={hex} stageName={getStageLabelI18n("easy-read")} onAllPages={() => {}} /> : undefined}
      onPrev={nav.onPrev}
      onNext={nav.onNext}
      onOpenPage={nav.onOpenPage}
      nothingHere={
        data.page && count === 0
          ? {
              title: <Trans>This page has no Easy Read text</Trans>,
              body: <Trans>Storyboard placed no text on this page, so there is nothing to simplify.</Trans>,
              next: nextId ? { label: <Trans>Next page with Easy Read text</Trans>, onClick: () => nav.goTo(nextId) } : null,
            }
          : null
      }
      sections={
        data.page
          ? [
              {
                key: "blocks",
                title: <Trans>Text blocks</Trans>,
                count,
                content: (
                  <EasyReadSections
                    blocks={data.blocks}
                    layout={size === "full" ? "columns" : "stacked"}
                    locked={locked}
                    isEdited={edits.isEntryEdited}
                    onUpdate={edits.updateEntry}
                  />
                ),
              },
              { key: "text", title: <Trans>Page text</Trans>, content: <PageText page={data.page} /> },
            ]
          : []
      }
    />
  )
}

/** B: one open card per page — the page, then each text block's original next to its Easy Read text. */
function EasyReadOpenCard({ label, page, blocks, edits, locked, onOpenPage }: { label: string; page: PipelinePage; blocks: EasyReadEdits["blocks"]; edits: EasyReadEdits; locked: boolean; onOpenPage: (pageId: string) => void }) {
  return (
    <div className="grid size-full grid-cols-[28%_minmax(0,1fr)] overflow-hidden rounded-xl border bg-card">
      <button type="button" onClick={() => onOpenPage(page.pageId)} className="relative min-h-0 overflow-hidden bg-muted">
        <img src={getPageThumbnailUrl(label, page.pageId, 360)} alt="" loading="lazy" className="absolute inset-0 size-full object-contain p-[6%]" />
        <span className="absolute bottom-2 left-2 rounded bg-zinc-900/65 px-1.5 py-0.5 font-mono text-[11px] text-white">
          <Trans>Page {page.pageNumber}</Trans>
        </span>
      </button>
      <div className="min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:thin]">
        <EasyReadSections blocks={blocks} layout="columns" locked={locked} isEdited={edits.isEntryEdited} onUpdate={edits.updateEntry} />
      </div>
    </div>
  )
}

/**
 * Easy Read in lab `resultsview` a / b: page cards (A: the pane is the page with its blocks; B: open cards
 * with every block editable), one status row, auto-save into the header tick, and the page view (wide body).
 */
export function EasyReadResults({
  stepProps,
  loading,
  edits: bookEdits,
  surface,
  versionPicker,
}: {
  stepProps: StepProps
  loading: boolean
  edits: EasyReadEdits
  surface: StageSurface
  versionPicker: ReactNode
}) {
  const { label, plugin, pages } = stepProps
  // A first run's sections so far (not saved yet): the status line says more arrive as they finish.
  const live = useEasyRead(label).data?.live === true
  const { t } = useLingui()
  const [filter, setFilter] = useState<EasyReadFilter>("all")
  const [search, setSearch] = useState("")
  // The Easy Read document has no "edited by you" marker per entry: the filter knows this session's edits.
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set())
  const edits = useMemo<EasyReadEdits>(
    () => ({
      ...bookEdits,
      updateEntry: (blockKey, easyReadId, text) => {
        setTouched((current) => (current.has(blockKey.pageId) ? current : new Set(current).add(blockKey.pageId)))
        bookEdits.updateEntry(blockKey, easyReadId, text)
      },
    }),
    [bookEdits],
  )
  const data = useEasyReadPages(pages, edits.blocks, search)
  const matchedIds = useMemo(() => new Set(data.feedPages.map((page) => page.pageId)), [data.feedPages])
  const editedPages = useMemo(() => data.navPages.filter((page) => touched.has(page.pageId)), [data.navPages, touched])
  const shown = useMemo(
    () => data.navPages.filter((page) => (!data.searching || matchedIds.has(page.pageId)) && (filter === "all" || editedPages.includes(page))),
    [data.navPages, data.searching, matchedIds, filter, editedPages],
  )
  const nextWithBlocks = (pageId: string) => {
    const index = data.navPages.findIndex((page) => page.pageId === pageId)
    return data.navPages[index + 1]?.pageId ?? null
  }
  const tabs = [
    { value: "all" as const, label: t`All`, count: data.navPages.length },
    { value: "edited" as const, label: t`Edited by you`, count: editedPages.length },
  ]
  const card = (page: PipelinePage, selected: boolean) => {
    const blocks = data.blocksOn(page.pageId)
    return (
      <PageCard
        src={getPageThumbnailUrl(label, page.pageId, 400)}
        pageNumber={page.pageNumber}
        stat={t`${plural(entryCount(blocks), { one: "# block", other: "# blocks" })}`}
        dot={surface.marks.isFailed(page.pageId) ? "attention" : editedPages.includes(page) ? "edited" : null}
        failed={surface.marks.isFailed(page.pageId)}
        text={firstLine(blocks)}
        selected={selected}
      />
    )
  }

  const def: StageResultsDef<PipelinePage> = {
    slug: plugin.slug,
    hex: plugin.hex,
    layout: "cards",
    title: getStageLabelI18n("easy-read"),
    count: data.searching
      ? t`${shown.length} of ${plural(data.navPages.length, { one: "# page", other: "# pages" })}`
      : t`${plural(data.navPages.length, { one: "# page", other: "# pages" })}`,
    help: {
      title: t`How Easy Read works`,
      body: t`Each text block was rewritten by AI in Easy Read. Read it next to the original and edit it where it can be simpler or clearer. Every change saves on its own as a new version.`,
    },
    search: {
      value: search,
      onChange: setSearch,
      placeholder: t`Search original or Easy Read…`,
      matches: data.searching ? { shown: data.shown, total: data.total } : undefined,
    },
    actions: versionPicker,
    save: { saving: edits.saving, saveError: edits.saveError, lastChange: edits.lastChange, retry: () => void edits.save() },
    status: {
      streams: live,
      finished: {
        fact: t`${plural(data.navPages.length, { one: "# page in Easy Read", other: "# pages in Easy Read" })}`,
        hint: t`Read each text next to the original.`,
        again: { label: <Trans>Write again</Trans>, run: surface.retry.run, disabled: !surface.retry.canRun },
      },
      outcome: { pages, retry: surface.retry },
    },
    toolbarLeft: <StepFilterTabs options={tabs} value={filter} onChange={setFilter} ariaLabel={t`Show pages`} accent={plugin.hex} />,
    toolbarCount: t`${plural(shown.length, { one: "# page", other: "# pages" })}`,
    goToPage: { pages: data.navPages },
    items: loading ? null : shown,
    skeletonCount: Math.max(1, data.navPages.length || 12),
    keyOf: (page) => page.pageId,
    pageOf: (page) => page.pageId,
    ariaLabel: t`Pages with Easy Read text`,
    listGrid: { min: 190, max: 460, heightOf: PAGE_CARD.heightOf },
    cardGrid: { min: 520, max: 1100, heightOf: (width) => Math.round(Math.min(560, Math.max(300, width * 0.5))) },
    renderItem: (page, { selected }) => card(page, selected),
    renderSkeleton: () => <PageCard skeleton />,
    renderCard: (page, actions) => (
      <EasyReadOpenCard label={label} page={page} blocks={data.blocksOn(page.pageId)} edits={edits} locked={surface.locked} onOpenPage={actions.openPage} />
    ),
    renderCardSkeleton: () => <div aria-hidden className="size-full rounded-xl border bg-card motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />,
    inspector: (pageId, size, nav) => (
      <EasyReadPageInspector
        label={label}
        hex={plugin.hex}
        pageId={pageId}
        size={size}
        nav={nav}
        edits={edits}
        locked={surface.locked}
        surface={surface}
        blocksOn={data.blocksOn}
        nextWithBlocks={nextWithBlocks}
      />
    ),
    railPages: shown,
    railThumb: (pageId) => getPageThumbnailUrl(label, pageId, 120),
    noMatches: (
      <NoMatches
        query={search}
        noun={t`blocks`}
        total={data.total}
        filtered={filter !== "all"}
        reason={filter === "edited" ? t`You haven't edited any Easy Read text yet.` : undefined}
        onClear={() => {
          setSearch("")
          setFilter("all")
        }}
      />
    ),
  }
  return <ResultsScreen stepProps={stepProps} def={def} />
}
