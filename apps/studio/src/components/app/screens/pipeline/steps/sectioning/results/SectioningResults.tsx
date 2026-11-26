import { useMemo, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { getPageThumbnailUrl, type PageDetail } from "@/api/client"
import { usePage, usePages } from "@/hooks/use-pages"
import { useActiveConfig } from "@/hooks/use-debug"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { CascadeResetDialog } from "@/components/pipeline/components/CascadeResetDialog"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { lowResThumbnail, pageViewThumbnailUrl } from "@/components/app/screens/pipeline/shared/page-thumbnail/pageThumbnail"
import { StepFilterTabs } from "../../shared/StepFilterTabs"
import type { StepProps } from "../../shared/types"
import type { StepNote } from "../../shared/notes/NoteRow"
import { NoMatches } from "../../shared/list/NoMatches"
import { matchesQuery } from "../../shared/list/useListSearch"
import { ResultsScreen } from "../../shared/results/ResultsScreen"
import { PAGE_CARD, PageCard } from "../../shared/results/ItemCard"
import { PageInspector } from "../../shared/results/inspector/PageInspector"
import { useReportSave } from "../../shared/results/SaveTick"
import type { InspectorNav, StageResultsDef } from "../../shared/results/types"
import { useBoxSelection } from "../../shared/page-inspector/useBoxSelection"
import type { PageSize } from "../../shared/page-inspector/types"
import type { OutcomeRetry } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import { SectioningSectionCard } from "../SectioningSectionCard"
import { useSectioningEdits } from "../useSectioningEdits"

type SectioningFilter = "all" | "left-out" | "scanned"

const isLeftOutPage = (page: PipelinePage) => page.sectionCount > 0 && page.prunedSections.length >= page.sectionCount

/** "Why this layout": the AI's reasoning, two lines, the full text in its own tab (no blue block). */
function WhyThisLayout({ reasoning }: { reasoning: string }) {
  const [open, setOpen] = useState(false)
  if (!reasoning) {
    return (
      <p className="text-[0.9em] text-muted-foreground">
        <Trans>No reasoning was saved for this page.</Trans>
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-1">
      <p className={open ? "text-[0.92em] leading-relaxed text-foreground/85" : "line-clamp-2 text-[0.92em] leading-relaxed text-foreground/85"}>{reasoning}</p>
      {reasoning.length > 160 && (
        <button type="button" onClick={() => setOpen((value) => !value)} className="self-start rounded-sm text-[0.85em] font-medium text-muted-foreground hover:text-foreground hover:underline">
          {open ? <Trans>Show less</Trans> : <Trans>Show all</Trans>}
        </button>
      )}
    </div>
  )
}

/** The page's parts, editable: one card per part (type, In the book, lines with their roles, split, join, copy, delete). */
function SectioningParts({ label, pageId, page, hex, hasPrevPage, hasNextPage }: { label: string; pageId: string; page: PageDetail; hex: string; hasPrevPage: boolean; hasNextPage: boolean }) {
  const { data: configData } = useActiveConfig(label)
  const merged = configData?.merged
  const textRoles = merged?.role_types as Record<string, string> | undefined
  const containerStructures = merged?.structure_types as Record<string, string> | undefined
  const sectionTypes = useMemo(() => {
    const all = merged?.section_types as Record<string, string> | undefined
    if (!all) return undefined
    const disabled = new Set((merged?.disabled_section_types as string[]) ?? [])
    return Object.fromEntries(Object.entries(all).filter(([key]) => !disabled.has(key)))
  }, [merged])
  const edits = useSectioningEdits(label, pageId, page, { autoSave: true })
  useReportSave({
    saving: edits.saving || edits.structuralBusy,
    saveError: edits.saveError ? new Error(edits.saveError) : null,
    lastChange: edits.lastChange,
    retry: edits.saveNow,
  })
  const busy = edits.saving || edits.structuralBusy
  return (
    <div className="flex flex-col gap-3">
      {edits.mergedSections.length === 0 ? (
        <p className="text-[0.9em] text-muted-foreground">
          <Trans>No parts on this page.</Trans>
        </p>
      ) : (
        edits.mergedSections.map((section, index) => (
          <SectioningSectionCard
            key={section.sectionId}
            label={label}
            section={section}
            index={index}
            count={edits.mergedSections.length}
            accent={hex}
            hasPrevPage={hasPrevPage}
            hasNextPage={hasNextPage}
            edited={!!edits.pendingBySectionId[section.sectionId]}
            busy={busy}
            structuralDisabled={edits.structuralDisabled}
            dirty={false}
            sectionTypes={sectionTypes}
            textRoles={textRoles}
            containerStructures={containerStructures}
            onChange={edits.changeSection}
            onMerge={edits.mergeSection}
            onMergeCrossPage={edits.mergeSectionCrossPage}
            onRequestMerge={edits.requestSectionMerge}
            onRequestSplit={edits.requestSplitSection}
            onRequestClone={edits.requestCloneSection}
            onRequestDelete={edits.requestDeleteSection}
          />
        ))
      )}
      {edits.pendingOp && (
        <CascadeResetDialog
          open
          onOpenChange={(next) => {
            if (!next) edits.cancelPendingOp()
          }}
          affectedStages={edits.downstreamAffected}
          headerStageSlug="sectioning"
          title={edits.pendingOp.title}
          description={
            <>
              {edits.pendingOp.description}
              {edits.downstreamAffected.length > 0 && (
                <>
                  {edits.pendingOp.description ? " " : null}
                  <Trans>The completed stages below will be reset and need to run again before final outputs are available.</Trans>
                </>
              )}
            </>
          }
          confirmLabel={edits.pendingOp.confirmLabel}
          confirmColorClass={edits.pendingOp.colorClass}
          confirmIcon={edits.pendingOp.icon}
          onConfirm={edits.confirmPendingOp}
        />
      )}
    </div>
  )
}

/** One page of Sectioning in the inspector: preview + Parts + Why this layout. Wide body in the page view. */
function SectioningPageInspector({
  label,
  hex,
  pageId,
  size,
  nav,
  pages,
}: {
  label: string
  hex: string
  pageId: string
  size: "peek" | "full"
  nav: InspectorNav
  pages: readonly PipelinePage[]
}) {
  const { t } = useLingui()
  const query = usePage(label, pageId)
  const page = query.data
  const summary = usePages(label, { enabled: false }).data?.find((candidate) => candidate.pageId === pageId)
  const selection = useBoxSelection()
  const index = pages.findIndex((candidate) => candidate.pageId === pageId)
  const pageNumber = page?.pageNumber ?? summary?.pageNumber ?? 0
  const sections = page?.sectioningTree?.sections ?? []
  const status = query.isError && !page ? "error" : !page ? "loading" : "ready"
  const pageSize: PageSize | null = summary?.pageWidth && summary.pageHeight ? { w: summary.pageWidth, h: summary.pageHeight } : null
  const leftOut = sections.length > 0 && sections.every((section) => section.isPruned)
  const nextWithParts = pages.slice(index + 1).find((candidate) => candidate.sectionCount > 0)
  return (
    <PageInspector
      size={size}
      wideBody
      pageId={pageId}
      pageNumber={pageNumber}
      status={status}
      refreshFailed={!!page && query.isRefetchError}
      onRetry={() => void query.refetch()}
      errorDetails={query.error?.message ?? null}
      ratio={pageSize ? pageSize.w / pageSize.h : undefined}
      preview={{ src: pageViewThumbnailUrl(label, pageId), lowSrc: lowResThumbnail(label, pageId), size: pageSize, boxes: [], selection }}
      skeletonCount={summary?.sectionCount ?? 2}
      countChip={t`${plural(sections.length || (summary?.sectionCount ?? 0), { one: "# part", other: "# parts" })}`}
      leftOut={leftOut}
      onPrev={nav.onPrev}
      onNext={nav.onNext}
      onOpenPage={nav.onOpenPage}
      nothingHere={
        page && !page.sectioningTree
          ? {
              title: <Trans>This page has no parts</Trans>,
              body: <Trans>Sectioning hasn't split this page yet. Split again to include it.</Trans>,
              next: nextWithParts ? { label: <Trans>Next page with parts</Trans>, onClick: () => nav.goTo(nextWithParts.pageId) } : null,
            }
          : null
      }
      sections={
        page
          ? [
              {
                key: "parts",
                title: <Trans>Parts</Trans>,
                count: sections.length,
                content: <SectioningParts label={label} pageId={pageId} page={page} hex={hex} hasPrevPage={index > 0} hasNextPage={index >= 0 && index < pages.length - 1} />,
              },
              { key: "why", title: <Trans>Why this layout</Trans>, content: <WhyThisLayout reasoning={page.sectioningTree?.reasoning ?? ""} /> },
            ]
          : []
      }
    />
  )
}

/**
 * Sectioning in lab `resultsview` a / b: page cards (A: the pane is the page inspector with the part
 * editor; B: the card only opens the page), the one status row, auto-save into the header tick, and the
 * page view with a wide body for the part editor.
 */
export function SectioningResults({
  stepProps,
  loading,
  notes,
  retry,
  resume,
  dialogs,
  headerActions,
}: {
  stepProps: StepProps
  loading: boolean
  notes: StepNote[]
  retry: OutcomeRetry
  resume: OutcomeRetry
  dialogs: ReactNode
  headerActions: ReactNode
}) {
  const { label, plugin, pages } = stepProps
  const { t } = useLingui()
  const [filter, setFilter] = useState<SectioningFilter>("all")
  const [search, setSearch] = useState("")
  const total = useMemo(() => pages.reduce((sum, page) => sum + page.sectionCount, 0), [pages])
  const leftOutPages = useMemo(() => pages.filter((page) => page.prunedSections.length > 0), [pages])
  const scanned = useMemo(() => pages.filter((page) => !!page.extractionWarning), [pages])
  const query = search.trim()
  const shown = useMemo(
    () =>
      pages.filter(
        (page) =>
          (filter === "all" || (filter === "left-out" ? page.prunedSections.length > 0 : !!page.extractionWarning)) &&
          (!query || matchesQuery([page.textPreview ?? "", String(page.pageNumber)], query)),
      ),
    [pages, filter, query],
  )
  const tabs = [
    { value: "all" as const, label: t`All`, count: pages.length },
    { value: "left-out" as const, label: t`With parts left out`, count: leftOutPages.length },
    { value: "scanned" as const, label: t`Scanned`, count: scanned.length },
  ]

  const def: StageResultsDef<PipelinePage> = {
    slug: plugin.slug,
    hex: plugin.hex,
    layout: "cards",
    title: getStageLabelI18n("sectioning"),
    count: query ? t`${shown.length} of ${plural(pages.length, { one: "# page", other: "# pages" })}` : t`${plural(pages.length, { one: "# page", other: "# pages" })}`,
    help: {
      title: t`How sectioning works`,
      body: t`Each page was split into the parts readers see one at a time. Change a part's type, leave parts out of the book, or split and join them. Every change saves on its own as a new version.`,
    },
    search: { value: search, onChange: setSearch, placeholder: t`Find a page or text…`, matches: query ? { shown: shown.length, total: pages.length } : undefined },
    actions: headerActions,
    extra: dialogs,
    status: {
      finished: {
        fact: t`${plural(pages.length, { one: "# page split into", other: "# pages split into" })} ${plural(total, { one: "# part", other: "# parts" })}`,
        hint: t`Change a part's type, leave parts out, or split and join them.`,
        again: { label: <Trans>Split again</Trans>, run: retry.run, disabled: !retry.canRun },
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
    renderItem: (page, { selected }) => (
      <PageCard
        src={getPageThumbnailUrl(label, page.pageId, 400)}
        pageNumber={page.pageNumber}
        stat={
          page.prunedSections.length > 0
            ? t`${plural(page.sectionCount, { one: "# part", other: "# parts" })} · ${page.prunedSections.length} left out`
            : t`${plural(page.sectionCount, { one: "# part", other: "# parts" })}`
        }
        dot={page.sectionCount === 0 ? "missing" : null}
        text={page.textPreview?.replace(/\n/g, " ")}
        leftOut={isLeftOutPage(page)}
        selected={selected}
      />
    ),
    renderSkeleton: () => <PageCard skeleton />,
    // B: the card only opens the page (the part editor needs the whole page).
    renderCard: (page, actions) => (
      <button type="button" tabIndex={-1} onClick={() => actions.openPage(page.pageId)} className="block size-full text-left">
        <PageCard
          src={getPageThumbnailUrl(label, page.pageId, 400)}
          pageNumber={page.pageNumber}
          stat={t`${plural(page.sectionCount, { one: "# part", other: "# parts" })}`}
          dot={page.sectionCount === 0 ? "missing" : null}
          text={page.textPreview?.replace(/\n/g, " ")}
          leftOut={isLeftOutPage(page)}
        />
      </button>
    ),
    inspector: (pageId, size, nav) => <SectioningPageInspector label={label} hex={plugin.hex} pageId={pageId} size={size} nav={nav} pages={pages} />,
    railPages: shown,
    railThumb: (pageId) => getPageThumbnailUrl(label, pageId, 120),
    noMatches: (
      <NoMatches
        query={search}
        noun={t`pages`}
        total={pages.length}
        filtered={filter !== "all"}
        reason={filter === "left-out" ? t`No page has parts left out.` : filter === "scanned" ? t`Every page has a text layer.` : undefined}
        onClear={() => {
          setSearch("")
          setFilter("all")
        }}
      />
    ),
  }
  return <ResultsScreen stepProps={stepProps} def={def} />
}
