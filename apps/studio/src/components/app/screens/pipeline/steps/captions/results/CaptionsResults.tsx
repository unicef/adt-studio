import { EyeOff } from "lucide-react"
import { useCallback, useMemo, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { getPageThumbnailUrl, type PageDetail } from "@/api/client"
import { usePage } from "@/hooks/use-pages"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { cn } from "@/lib/utils"
import { StepFilterTabs } from "../../shared/StepFilterTabs"
import type { StepProps } from "../../shared/types"
import type { StageSurface } from "../../shared/useStageSurface"
import { NoMatches } from "../../shared/list/NoMatches"
import { matchesQuery } from "../../shared/list/useListSearch"
import { ResultsScreen } from "../../shared/results/ResultsScreen"
import { PAGE_CARD, PageCard } from "../../shared/results/ItemCard"
import { PageInspector } from "../../shared/results/inspector/PageInspector"
import { PageText } from "../../shared/results/inspector/PageText"
import { useReportSave } from "../../shared/results/SaveTick"
import { useBatchedPageSearch } from "../../shared/results/useBatchedPageSearch"
import type { InspectorNav, StageResultsDef } from "../../shared/results/types"
import { PageProblemChip } from "../../shared/page-inspector/problem/PageProblemChip"
import { usePageProblem } from "../../shared/page-inspector/problem/usePageProblem"
import { useBoxSelection } from "../../shared/page-inspector/useBoxSelection"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { CaptionCompactItem } from "../page/CaptionCompactItem"
import { useCaptionsPageData } from "../page/useCaptionsPageData"
import { CaptionsVersionPicker } from "../CaptionsVersionPicker"
import { pageMatchesCaptionFilter, useCaptionStats, type CaptionFilter } from "../useCaptionStats"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const PICKER = "h-7 gap-1 rounded-md border bg-card px-1.5 text-[11.5px]! font-semibold! text-foreground hover:bg-muted"

const hitsOf = (detail: PageDetail, query: string) => (detail.imageCaptioning?.captions ?? []).filter((entry) => matchesQuery([entry.caption, entry.imageId], query)).length

/** The pictures of one page with their descriptions, saving on their own (the inspector's Pictures section). */
function PictureList({ label, data, locked, selection }: { label: string; data: ReturnType<typeof useCaptionsPageData>; locked: boolean; selection: ReturnType<typeof useBoxSelection> }) {
  const { edits } = data
  const server = data.page?.imageCaptioning?.captions ?? []
  const sourceOf = new Map(server.map((entry) => [entry.imageId, entry.source]))
  return (
    <div className="flex flex-col gap-2">
      {edits.items.map((entry) => (
        <CaptionCompactItem
          key={entry.imageId}
          label={label}
          entry={entry}
          number={data.numberOf.get(entry.imageId) ?? 0}
          source={sourceOf.get(entry.imageId)}
          edited={edits.editedKeys.has(entry.imageId)}
          locked={locked}
          stale={false}
          active={entry.imageId === selection.hoverId}
          selected={entry.imageId === selection.selectedId}
          onCaption={edits.setCaption}
          onDecorative={edits.setDecorative}
          onOpen={selection.select}
          onHover={selection.hover}
          onSelect={selection.select}
        />
      ))}
    </div>
  )
}

/** One page of Image descriptions in the inspector (A's pane, the page view). */
function CaptionsPageInspector({
  label,
  hex,
  pageId,
  size,
  nav,
  locked,
  surface,
  nextWithPictures,
}: {
  label: string
  hex: string
  pageId: string
  size: "peek" | "full"
  nav: InspectorNav
  locked: boolean
  surface: StageSurface
  nextWithPictures: (pageId: string) => string | null
}) {
  const { t } = useLingui()
  const data = useCaptionsPageData(label, pageId, null, null, locked, hex)
  const { page, summary, edits } = data
  const selection = useBoxSelection()
  useReportSave({ saving: edits.saving, saveError: edits.saveError, lastChange: edits.lastChange, retry: () => void edits.save() })
  const pageNumber = page?.pageNumber ?? summary?.pageNumber ?? 0
  const problem = usePageProblem({ label, problem: surface.problem, pageId, pageNumber, retry: surface.retry })
  const status = data.query.isError && !page ? "error" : !page ? "loading" : "ready"
  const count = edits.items.length
  const version = page?.versions.imageCaptioning ?? null
  const nextId = nextWithPictures(pageId)
  return (
    <PageInspector
      size={size}
      pageId={pageId}
      pageNumber={pageNumber}
      status={status}
      refreshFailed={!!page && data.query.isRefetchError}
      onRetry={() => void data.query.refetch()}
      errorDetails={data.query.error?.message ?? null}
      ratio={summary?.pageWidth && summary.pageHeight ? summary.pageWidth / summary.pageHeight : undefined}
      preview={{ src: data.pageSrc, lowSrc: data.lowSrc, size: data.pageSize, boxes: data.boxes, selection }}
      skeletonCount={summary?.captionCount ?? summary?.imageCount ?? 2}
      countChip={t`${plural(count, { one: "# picture", other: "# pictures" })}`}
      problemChip={problem ? <PageProblemChip problem={problem} hex={hex} stageName={getStageLabelI18n("captions")} onAllPages={() => {}} /> : undefined}
      versionPicker={
        page?.imageCaptioning ? (
          <CaptionsVersionPicker label={label} pageId={pageId} currentVersion={version} saving={edits.saving} dirty={edits.dirty} onRestored={edits.discard} triggerClassName={PICKER} />
        ) : undefined
      }
      onPrev={nav.onPrev}
      onNext={nav.onNext}
      onOpenPage={nav.onOpenPage}
      nothingHere={
        page && count === 0
          ? {
              title: <Trans>This page has no pictures</Trans>,
              body: <Trans>Extract kept no pictures on this page, so there is nothing to describe.</Trans>,
              next: nextId ? { label: <Trans>Next page with pictures</Trans>, onClick: () => nav.goTo(nextId) } : null,
            }
          : null
      }
      sections={
        page
          ? [
              { key: "pictures", title: <Trans>Pictures</Trans>, count, content: <PictureList label={label} data={data} locked={locked} selection={selection} /> },
              { key: "text", title: <Trans>Page text</Trans>, content: <PageText page={page} /> },
            ]
          : []
      }
    />
  )
}

/** B: one open card per page — the page and every picture's description, editable in place. */
function CaptionsOpenCard({ label, hex, page, locked, onOpenPage }: { label: string; hex: string; page: PipelinePage; locked: boolean; onOpenPage: (pageId: string) => void }) {
  const data = useCaptionsPageData(label, page.pageId, null, null, locked, hex)
  const selection = useBoxSelection()
  useReportSave({ saving: data.edits.saving, saveError: data.edits.saveError, lastChange: data.edits.lastChange, retry: () => void data.edits.save() })
  return (
    <div className="grid size-full grid-cols-[38%_minmax(0,1fr)] overflow-hidden rounded-xl border bg-card">
      <button type="button" onClick={() => onOpenPage(page.pageId)} className="relative min-h-0 overflow-hidden bg-muted" aria-label={`${page.pageNumber}`}>
        <img src={getPageThumbnailUrl(label, page.pageId, 400)} alt="" loading="lazy" className="absolute inset-0 size-full object-contain p-[6%]" />
        <span className="absolute bottom-2 left-2 rounded bg-zinc-900/65 px-1.5 py-0.5 font-mono text-[11px] text-white">
          <Trans>Page {page.pageNumber}</Trans>
        </span>
      </button>
      <div className="min-h-0 overflow-y-auto overscroll-contain p-2.5 [scrollbar-width:thin]">
        {data.page ? (
          <PictureList label={label} data={data} locked={locked} selection={selection} />
        ) : (
          <div aria-hidden className="flex flex-col gap-2">
            {Array.from({ length: Math.max(1, page.captionCount) }, (_, index) => (
              <div key={index} className="h-20 rounded-lg bg-muted motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Image descriptions in lab `resultsview` a / b: page cards (pane = the page's pictures) or open cards
 * (B), the one status row, auto-save with the header tick, and the page view.
 */
export function CaptionsResults({ stepProps, surface, loading }: { stepProps: StepProps; surface: StageSurface; loading: boolean }) {
  const { label, plugin, pages } = stepProps
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState<CaptionFilter>("all")
  const [search, setSearch] = useState("")
  const marks = surface.marks
  const stats = useCaptionStats(pages, marks.isFailed)
  const showFailed = marks.failedCount > 0
  const active: CaptionFilter = filter === "failed" && !showFailed ? "all" : filter
  const searchResult = useBatchedPageSearch(label, stats.navPages, search, hitsOf)
  const shown = useMemo(
    () => stats.navPages.filter((page) => pageMatchesCaptionFilter(page, active, marks.isFailed) && (!searchResult.active || searchResult.matchesOn(page.pageId) > 0)),
    [stats.navPages, active, marks, searchResult],
  )
  const firstCaption = useCallback(
    (pageId: string) =>
      queryClient
        .getQueryData<PageDetail>(["books", label, "pages", pageId])
        ?.imageCaptioning?.captions.find((entry) => entry.decorative !== true && entry.caption.trim() !== "")?.caption,
    [queryClient, label],
  )
  const nextWithPictures = useCallback(
    (pageId: string) => {
      const index = stats.navPages.findIndex((page) => page.pageId === pageId)
      const next = stats.navPages.slice(index + 1).find((page) => page.captionCount > 0) ?? stats.navPages.find((page) => page.captionCount > 0 && page.pageId !== pageId)
      return next?.pageId ?? null
    },
    [stats.navPages],
  )

  const tabs = [
    { value: "all" as const, label: t`All`, count: stats.navPages.length },
    { value: "describe" as const, label: t`To describe`, count: stats.toDescribe },
    { value: "captioned" as const, label: t`Described`, count: stats.described },
    { value: "decorative" as const, label: t`Decorative`, count: stats.decorative },
    ...(showFailed ? [{ value: "failed" as const, label: t`Failed`, count: marks.failedCount, tone: "attention" as const }] : []),
  ]
  const pagesWithPictures = stats.navPages.length
  const def: StageResultsDef<PipelinePage> = {
    slug: plugin.slug,
    hex: plugin.hex,
    layout: "cards",
    title: getStageLabelI18n("captions"),
    count: t`${plural(stats.total, { one: "# picture", other: "# pictures" })} · ${plural(pagesWithPictures, { one: "# page", other: "# pages" })}`,
    help: {
      title: t`How image descriptions work`,
      body: t`AI wrote a short description of every picture, so screen readers and translations can say what's in it. Edit any description, or mark a picture as decorative so screen readers skip it. Every change saves on its own as a new version.`,
    },
    search: {
      value: search,
      onChange: setSearch,
      placeholder: t`Search descriptions…`,
      matches: searchResult.active ? { shown: searchResult.shown, total: stats.total } : undefined,
    },
    status: {
      streams: true,
      finished: {
        fact: t`${plural(stats.described, { one: "# picture described", other: "# pictures described" })}`,
        hint: t`Check each one says what the picture shows.`,
        again: { label: <Trans>Describe again</Trans>, run: surface.retry.run, disabled: !surface.retry.canRun },
      },
      outcome: { pages, retry: surface.retry, onShowFailed: () => setFilter("failed"), onOpenPage: () => {} },
    },
    toolbarLeft: <StepFilterTabs options={tabs} value={active} onChange={setFilter} ariaLabel={t`Show pictures`} accent={plugin.hex} />,
    toolbarCount: searchResult.active && searchResult.searched < searchResult.total ? t`Searching ${searchResult.searched} of ${searchResult.total} pages…` : t`${plural(shown.length, { one: "# page", other: "# pages" })}`,
    goToPage: { pages: stats.navPages },
    items: loading ? null : shown,
    skeletonCount: Math.max(1, stats.navPages.length || 12),
    keyOf: (page) => page.pageId,
    pageOf: (page) => page.pageId,
    ariaLabel: t`Pages with pictures`,
    listGrid: { min: 190, max: 460, heightOf: PAGE_CARD.heightOf },
    cardGrid: { min: 520, max: 900, heightOf: (width) => Math.round(Math.min(560, Math.max(300, width * 0.5))) },
    renderItem: (page, { selected }) => (
      <PageCard
        src={getPageThumbnailUrl(label, page.pageId, 400)}
        pageNumber={page.pageNumber}
        stat={t`${plural(page.captionCount, { one: "# picture", other: "# pictures" })}`}
        dot={marks.isFailed(page.pageId) ? "attention" : page.uncaptionedCount > 0 ? "missing" : null}
        failed={marks.isFailed(page.pageId)}
        text={firstCaption(page.pageId) ?? (page.uncaptionedCount > 0 ? t`Not described yet` : "")}
        selected={selected}
      />
    ),
    renderSkeleton: () => <PageCard skeleton />,
    renderCard: (page, actions) => <CaptionsOpenCard label={label} hex={plugin.hex} page={page} locked={surface.locked} onOpenPage={actions.openPage} />,
    renderCardSkeleton: () => <div aria-hidden className={cn("size-full rounded-xl border bg-card motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]")} />,
    inspector: (pageId, size, nav) => (
      <CaptionsPageInspector label={label} hex={plugin.hex} pageId={pageId} size={size} nav={nav} locked={surface.locked} surface={surface} nextWithPictures={nextWithPictures} />
    ),
    extra: surface.dialogs,
    railPages: shown,
    railThumb: (pageId) => getPageThumbnailUrl(label, pageId, 120),
    railEntry: (railPage) => {
      const page = pages.find((candidate) => candidate.pageId === railPage.pageId)
      const caption = firstCaption(railPage.pageId)
      return {
        count: page?.captionCount,
        text: caption ?? (page && page.uncaptionedCount > 0 ? t`Not described yet` : undefined),
        state: marks.isFailed(railPage.pageId) ? "failed" : undefined,
        stateLabel: marks.isFailed(railPage.pageId) ? t`Not described` : undefined,
        flags: page && page.decorativeCount > 0 ? [{ icon: EyeOff, label: t`${plural(page.decorativeCount, { one: "# decorative picture", other: "# decorative pictures" })}` }] : undefined,
      }
    },
    noMatches: (
      <NoMatches
        query={search}
        noun={t`descriptions`}
        total={stats.total}
        filtered={active !== "all"}
        reason={active === "describe" ? t`Every picture has a description.` : active === "decorative" ? t`No picture is marked decorative.` : active === "failed" ? t`No failed pages left.` : undefined}
        onClear={() => {
          setSearch("")
          setFilter("all")
        }}
      />
    ),
  }
  return <ResultsScreen stepProps={stepProps} def={def} />
}
