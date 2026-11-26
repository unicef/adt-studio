import { useMemo, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { getPageThumbnailUrl } from "@/api/client"
import { usePages } from "@/hooks/use-pages"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { ImageCropDialog, pageBoundsToCropRect } from "@/components/pipeline/stages/storyboard/components/ImageCropDialog"
import { SegmentPreviewDialog } from "@/components/pipeline/stages/storyboard/components/SegmentPreviewDialog"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import type { OutcomeRetry } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import { StepFilterTabs } from "../../shared/StepFilterTabs"
import type { StepProps } from "../../shared/types"
import type { StepNote } from "../../shared/notes/NoteRow"
import { NoMatches } from "../../shared/list/NoMatches"
import { matchesQuery } from "../../shared/list/useListSearch"
import { ResultsScreen } from "../../shared/results/ResultsScreen"
import { PAGE_CARD, PageCard } from "../../shared/results/ItemCard"
import { PageInspector } from "../../shared/results/inspector/PageInspector"
import { PageText } from "../../shared/results/inspector/PageText"
import { useReportSave } from "../../shared/results/SaveTick"
import type { InspectorNav, StageResultsDef } from "../../shared/results/types"
import { useBoxSelection, type BoxSelection } from "../../shared/page-inspector/useBoxSelection"
import { PageProblemChip } from "../../shared/page-inspector/problem/PageProblemChip"
import { usePageProblem } from "../../shared/page-inspector/problem/usePageProblem"
import type { DescribedProblem } from "../../shared/problems/useDescribeProblem"
import { usePageDetailData, type PageDetailData, type PageImageEntry } from "../page-detail/usePageDetailData"
import { ImageCompactRow } from "../page-detail/ImageCompactRow"
import { ImagesSegmentError } from "../page-detail/ImageGroups"
import { ImagesVersionPicker } from "../page-detail/ImagesVersionPicker"
import { SelectedImage } from "../page-detail/SelectedImage"
import { hasFontInfo, PageFontList } from "../page-detail/PageFontList"

type ExtractFilter = "all" | "left-out" | "scanned"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const PICKER = "h-7 gap-1 rounded-md border bg-card px-1.5 text-[11.5px]! font-semibold! text-foreground hover:bg-muted"

/** Pictures: the selected one (recrop, segment, keep / leave out), then kept and left out, each saving at once. */
function PictureLists({ label, data, selection }: { label: string; data: PageDetailData; selection: BoxSelection }) {
  const kept = data.entries.filter((entry) => !entry.isPruned)
  const leftOut = data.entries.filter((entry) => entry.isPruned)
  const rows = (items: PageImageEntry[]) =>
    items.map((entry) => (
      <ImageCompactRow
        key={entry.imageId}
        label={label}
        entry={entry}
        cacheKey={data.images.cacheKey}
        active={entry.imageId === selection.hoverId}
        selected={entry.imageId === selection.selectedId}
        onHover={selection.hover}
        onSelect={selection.select}
        onTogglePrune={data.images.togglePrune}
      />
    ))
  return (
    <div className="flex flex-col gap-3">
      <ImagesSegmentError data={data} />
      <SelectedImage label={label} data={data} selection={selection} hint />
      <div className="flex flex-col gap-1">
        <p className="text-[0.85em] font-medium text-muted-foreground">
          <Trans>Kept ({kept.length})</Trans>
        </p>
        {kept.length > 0 ? (
          rows(kept)
        ) : (
          <p className="text-[0.9em] text-muted-foreground">
            <Trans>Nothing from this page is used as a picture.</Trans>
          </p>
        )}
      </div>
      {leftOut.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-[0.85em] font-medium text-muted-foreground">
            <Trans>Left out ({leftOut.length})</Trans>
          </p>
          {rows(leftOut)}
        </div>
      )}
    </div>
  )
}

/** One page of Extract in the inspector: preview with picture boxes · Pictures · Page text · Fonts. */
export function ExtractPageInspector({
  label,
  hex,
  pageId,
  size,
  nav,
  problem,
  retry,
}: {
  label: string
  hex: string
  pageId: string
  size: "peek" | "full"
  nav: InspectorNav
  problem: DescribedProblem | null
  retry: OutcomeRetry
}) {
  const { t } = useLingui()
  const data = usePageDetailData(label, pageId, null, null, { autoSave: true })
  const { page, images, query } = data
  const summary = usePages(label, { enabled: false }).data?.find((candidate) => candidate.pageId === pageId)
  const selection = useBoxSelection()
  useReportSave({
    saving: images.save.isPending || images.recrop.isPending || images.applySegmentation.isPending,
    saveError: (images.save.error as Error | null) ?? (images.recrop.error as Error | null) ?? null,
    lastChange: images.lastChange,
    retry: () => {
      images.save.reset()
      images.recrop.reset()
    },
  })
  const pageNumber = page?.pageNumber ?? summary?.pageNumber ?? 0
  const pageProblem = usePageProblem({ label, problem, pageId, pageNumber, retry: { run: retry.run, canRun: retry.canRun, reason: retry.reason ?? undefined } })
  const status = query.isError && !page ? "error" : !page ? "loading" : "ready"
  const cropBounds = images.cropTargetId ? page?.imagesMeta.find((meta) => meta.imageId === images.cropTargetId)?.bounds : undefined
  const kept = data.entries.filter((entry) => !entry.isPruned).length
  return (
    <>
      <PageInspector
        size={size}
        pageId={pageId}
        pageNumber={pageNumber}
        status={status}
        refreshFailed={!!page && query.isRefetchError}
        onRetry={() => void query.refetch()}
        errorDetails={query.error?.message ?? null}
        ratio={summary?.pageWidth && summary.pageHeight ? summary.pageWidth / summary.pageHeight : undefined}
        preview={{ src: data.pageSrc, lowSrc: data.lowSrc, size: data.pageSize, boxes: data.entries.filter((entry) => !entry.isPruned), selection }}
        skeletonCount={summary?.imageCount ?? 2}
        countChip={t`${plural(kept, { one: "# picture", other: "# pictures" })}`}
        problemChip={pageProblem ? <PageProblemChip problem={pageProblem} hex={hex} stageName={getStageLabelI18n("extract")} onAllPages={() => {}} /> : undefined}
        versionPicker={
          page && page.versions.imageClassification != null ? (
            // Auto-save: nothing stays dirty, so the picker shows no save bar of its own.
            <ImagesVersionPicker label={label} pageId={pageId} page={page} images={{ ...images, isDirty: false }} triggerClassName={PICKER} />
          ) : undefined
        }
        onPrev={nav.onPrev}
        onNext={nav.onNext}
        onOpenPage={nav.onOpenPage}
        sections={
          page
            ? [
                { key: "pictures", title: <Trans>Pictures</Trans>, count: data.entries.length, content: <PictureLists label={label} data={data} selection={selection} /> },
                { key: "text", title: <Trans>Page text</Trans>, content: <PageText page={page} /> },
                {
                  key: "fonts",
                  title: <Trans>Fonts</Trans>,
                  count: page.fonts?.length,
                  content: hasFontInfo(page) ? (
                    <PageFontList page={page} reflowableFont={data.reflowableFont} />
                  ) : (
                    <p className="text-[0.9em] text-muted-foreground">
                      <Trans>No fonts detected</Trans>
                    </p>
                  ),
                },
              ]
            : []
        }
      />
      {images.cropTargetId && data.fullPageSrc && (
        <ImageCropDialog
          imageSrc={data.fullPageSrc}
          initialRect={cropBounds ? pageBoundsToCropRect(cropBounds) : undefined}
          onApply={async (blob) => {
            await images.recrop.mutateAsync({ imageId: images.cropTargetId ?? "", blob })
          }}
          onClose={images.closeCrop}
        />
      )}
      {images.segmentPreview && (
        <SegmentPreviewDialog
          imageSrc={images.segmentPreview.imageSrc}
          imageWidth={images.segmentPreview.imageWidth}
          imageHeight={images.segmentPreview.imageHeight}
          regions={images.segmentPreview.regions}
          onApply={(regions) => images.applySegmentation.mutateAsync({ imageId: images.segmentPreview?.imageId ?? "", regions })}
          onClose={images.closeSegmentPreview}
        />
      )}
    </>
  )
}

/**
 * Extract in lab `resultsview` a / b: page cards (A: the pane is the page inspector; B: the card only opens
 * the page), the one status row with the stage's notes, pictures that save on their own, and the page view.
 */
export function ExtractResults({
  stepProps,
  loading,
  notes,
  retry,
  resume,
  problem,
  dialogs,
  headerActions,
}: {
  stepProps: StepProps
  loading: boolean
  notes: StepNote[]
  retry: OutcomeRetry
  resume: OutcomeRetry
  problem: DescribedProblem | null
  dialogs: ReactNode
  headerActions: ReactNode
}) {
  const { label, plugin, pages } = stepProps
  const { t } = useLingui()
  const [filter, setFilter] = useState<ExtractFilter>("all")
  const [search, setSearch] = useState("")
  const query = search.trim()
  const kept = useMemo(() => pages.reduce((sum, page) => sum + (page.keptImageCount ?? page.imageCount), 0), [pages])
  const leftOut = useMemo(() => pages.reduce((sum, page) => sum + (page.filteredImageCount ?? 0), 0), [pages])
  const withLeftOut = useMemo(() => pages.filter((page) => (page.filteredImageCount ?? 0) > 0), [pages])
  const scanned = useMemo(() => pages.filter((page) => !!page.extractionWarning), [pages])
  const failed = useMemo(() => new Set(problem?.level === "partial" ? problem.pages.map((page) => page.pageId) : []), [problem])
  const shown = useMemo(
    () =>
      pages.filter(
        (page) =>
          (filter === "all" || (filter === "left-out" ? (page.filteredImageCount ?? 0) > 0 : !!page.extractionWarning)) &&
          (!query || matchesQuery([page.textPreview ?? "", String(page.pageNumber)], query)),
      ),
    [pages, filter, query],
  )
  const tabs = [
    { value: "all" as const, label: t`All`, count: pages.length },
    { value: "left-out" as const, label: t`With pictures left out`, count: withLeftOut.length },
    { value: "scanned" as const, label: t`Scanned`, count: scanned.length },
  ]
  const stat = (page: PipelinePage) =>
    (page.filteredImageCount ?? 0) > 0
      ? t`${plural(page.keptImageCount ?? page.imageCount, { one: "# picture", other: "# pictures" })} · ${page.filteredImageCount ?? 0} left out`
      : t`${plural(page.keptImageCount ?? page.imageCount, { one: "# picture", other: "# pictures" })}`
  const card = (page: PipelinePage, selected: boolean) => (
    <PageCard
      src={getPageThumbnailUrl(label, page.pageId, 400)}
      pageNumber={page.pageNumber}
      stat={stat(page)}
      dot={failed.has(page.pageId) ? "attention" : page.extractionWarning ? "attention" : null}
      failed={failed.has(page.pageId)}
      text={page.textPreview?.replace(/\n/g, " ")}
      selected={selected}
    />
  )

  const def: StageResultsDef<PipelinePage> = {
    slug: plugin.slug,
    hex: plugin.hex,
    layout: "cards",
    title: getStageLabelI18n("extract"),
    count: query ? t`${shown.length} of ${plural(pages.length, { one: "# page", other: "# pages" })}` : t`${plural(pages.length, { one: "# page", other: "# pages" })}`,
    help: {
      title: t`How extract works`,
      body: t`Extract read every page of the PDF: its text, its pictures and its fonts. Keep or leave out a picture, recrop it or split it into parts. Every change saves on its own as a new version.`,
    },
    search: { value: search, onChange: setSearch, placeholder: t`Find a page or text…`, matches: query ? { shown: shown.length, total: pages.length } : undefined },
    actions: headerActions,
    extra: dialogs,
    status: {
      finished: {
        fact: t`${plural(pages.length, { one: "# page read", other: "# pages read" })}`,
        hint: t`${plural(kept, { one: "# picture kept", other: "# pictures kept" })}, ${leftOut} left out. Check the ones left out.`,
        again: { label: <Trans>Read again</Trans>, run: retry.run, disabled: !retry.canRun },
      },
      notes,
      outcome: { pages, retry, resume },
    },
    toolbarLeft: <StepFilterTabs options={tabs} value={filter} onChange={setFilter} ariaLabel={t`Show pages`} accent={plugin.hex} />,
    toolbarCount: t`${plural(shown.length, { one: "# page", other: "# pages" })}`,
    goToPage: { pages },
    items: loading ? null : shown,
    skeletonCount: Math.max(1, pages.length || 12),
    keyOf: (page) => page.pageId,
    pageOf: (page) => page.pageId,
    ariaLabel: t`Pages`,
    listGrid: { min: 190, max: 460, heightOf: PAGE_CARD.heightOf },
    cardGrid: { min: 190, max: 460, heightOf: PAGE_CARD.heightOf },
    renderItem: (page, { selected }) => card(page, selected),
    renderSkeleton: () => <PageCard skeleton />,
    // B: the card only opens the page.
    renderCard: (page, actions) => (
      <button type="button" tabIndex={-1} onClick={() => actions.openPage(page.pageId)} className="block size-full text-left">
        {card(page, false)}
      </button>
    ),
    inspector: (pageId, size, nav) => <ExtractPageInspector label={label} hex={plugin.hex} pageId={pageId} size={size} nav={nav} problem={problem} retry={retry} />,
    railPages: shown,
    railThumb: (pageId) => getPageThumbnailUrl(label, pageId, 120),
    noMatches: (
      <NoMatches
        query={search}
        noun={t`pages`}
        total={pages.length}
        filtered={filter !== "all"}
        reason={filter === "left-out" ? t`No page has pictures left out.` : filter === "scanned" ? t`Every page has a text layer.` : undefined}
        onClear={() => {
          setSearch("")
          setFilter("all")
        }}
      />
    ),
  }
  return <ResultsScreen stepProps={stepProps} def={def} />
}
