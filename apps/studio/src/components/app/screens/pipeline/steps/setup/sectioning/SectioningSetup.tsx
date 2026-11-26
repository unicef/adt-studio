import { useCallback, useMemo, useRef, useState, type ReactNode } from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { ChevronDown, Columns2, Layers, RotateCcw, SquareSplitVertical } from "lucide-react"
import { getPageThumbnailUrl } from "@/api/client"
import { useBookConfig } from "@/hooks/use-book-config"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import type { OutcomeRetry } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"
import { usePipelineState, type PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import type { StepProps } from "../../shared/types"
import type { StepNote } from "../../shared/notes/NoteRow"
import { NoMatches } from "../../shared/list/NoMatches"
import { matchesQuery } from "../../shared/list/useListSearch"
import { ResultsScreen } from "../../shared/results/ResultsScreen"
import { PAGE_CARD, PageCard } from "../../shared/results/ItemCard"
import type { StageResultsDef } from "../../shared/results/types"
import { useSpreadReview } from "../../extract/useSpreadReview"
import { useSetupChecks } from "../useSetupChecks"
import { useCheckStore } from "../checkStore"
import type { SetupChecksInput } from "../buildSetupChecks"
import { LensBar, type Lens } from "../LensBar"
import { SETUP_QUIET, SetupStatusRow } from "../SetupStatusRow"
import { HINTS, STAGE_LINE } from "../copy"
import { useSetupGuide } from "../guide/useSetupGuide"
import { PartCard, useStoryboardNumbers, usePageName } from "../lists/PartCards"
import { PartDecision } from "../decisions/PartDecision"
import { SplitModeChoice } from "./SplitModeChoice"

export interface SectioningSetupProps {
  stepProps: StepProps
  loading: boolean
  notes: StepNote[]
  retry: OutcomeRetry
  resume: OutcomeRetry
  dialogs: ReactNode
  headerActions: ReactNode
}

type PartLens = "all" | "multi" | "leftout"
const LENSES: readonly PartLens[] = ["all", "multi", "leftout"]

const isPartsCheck = (page: PipelinePage) => page.sectionCount === 0 || page.sections.length > 0 && page.sections.every((section) => section.isPruned)

/** The toolbar's one action (design §3.3): `Split · One part per page ▾` → How to split + Split again. */
function SplitMenu({ label, retry, locked }: { label: string; retry: OutcomeRetry; locked: boolean }) {
  const { t } = useLingui()
  const { data } = useBookConfig(label)
  const mode = ((data?.config?.page_sectioning ?? {}) as Record<string, unknown>).mode === "page" ? "page" : "dynamic"
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border bg-card px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className="text-muted-foreground">
            <Trans>Split</Trans>
          </span>
          <span>{mode === "page" ? t`One part per page` : t`Let AI split busy pages`}</span>
          <ChevronDown aria-hidden className="size-3.5 opacity-70" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="flex w-[min(380px,calc(100vw-32px))] flex-col gap-3 p-4">
        <SplitModeChoice label={label} />
        <div className="flex items-center justify-between gap-2 border-t pt-3">
          <p className="text-[11.5px] leading-snug text-muted-foreground">
            <Trans>This applies when you split the book again.</Trans>
          </p>
          <button
            type="button"
            disabled={!retry.canRun || locked}
            onClick={() => {
              setOpen(false)
              retry.run()
            }}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-foreground px-3 text-[12px] font-semibold text-background disabled:opacity-50"
          >
            <RotateCcw aria-hidden className="size-3.5" />
            <Trans>Split again</Trans>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * Sectioning under lab `setupux` a (Four lenses, extract-sectioning design §3.3) and b (the Setup guide's steps 5–7,
 * §4): the Review desk frame with Sectioning's lenses (All parts · Pages with 2+ parts · Left out of the book), page
 * cards naming every part and its Storyboard page, the part decision in the pane, and the status row with the checks.
 */
export function SectioningSetup({ stepProps, loading, notes, retry, resume, dialogs, headerActions }: SectioningSetupProps) {
  const { label, plugin, pages } = stepProps
  const { t } = useLingui()
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as { lens?: unknown; sel?: unknown }
  const nav = usePipelineNavigation(label)
  const storyboardBuilt = usePipelineState(label).hasRendering
  const pageName = usePageName()
  const numbers = useStoryboardNumbers(pages)
  const [query, setQuery] = useState("")
  const needle = query.trim()
  const sectioned = pages.some((page) => page.sectionCount > 0)

  // Checks (design §2.2 row 4). Membership is stable for the visit: a page brought back stays listed, marked done.
  const firstChecks = useRef<Set<string> | null>(null)
  if (firstChecks.current === null && sectioned) firstChecks.current = new Set(pages.filter(isPartsCheck).map((page) => page.pageId))
  const spreads = useSpreadReview(label, pages)
  const checkPages = useMemo(() => {
    const ids = new Set([...(firstChecks.current ?? []), ...pages.filter(isPartsCheck).map((page) => page.pageId)])
    return pages.filter((page) => ids.has(page.pageId))
  }, [pages])
  const store = useCheckStore(label)
  const leftOutOnPurpose = store.checks.pagesLeftOut
  const parts = useMemo<SetupChecksInput["parts"]>(
    () => (sectioned ? checkPages.map((page) => ({ pageId: page.pageId, pageNumber: page.pageNumber, done: !isPartsCheck(page) || leftOutOnPurpose.includes(page.pageId) })) : null),
    [sectioned, checkPages, leftOutOnPurpose],
  )
  const checks = useSetupChecks(label, pages, spreads, { parts })
  const sectioningCount = checks.count("sectioning")
  const checkIds = useMemo(() => new Set(checkPages.map((page) => page.pageId)), [checkPages])

  const guide = useSetupGuide({ label, slug: "sectioning", hex: plugin.hex, pages, checks, sectioned, storyboardBuilt })
  const requested = typeof search.lens === "string" && (LENSES as readonly string[]).includes(search.lens) ? (search.lens as PartLens) : "all"
  const lens: PartLens = guide.active ? "leftout" : requested
  const setLens = useCallback(
    (next: PartLens) => void navigate({ to: ".", search: (prev) => ({ ...prev, lens: next === "all" ? undefined : next }), replace: true }),
    [navigate],
  )

  const totalParts = useMemo(() => pages.reduce((sum, page) => sum + page.sectionCount, 0), [pages])
  const leftOutParts = useMemo(() => pages.reduce((sum, page) => sum + page.prunedSections.length, 0), [pages])
  const multi = useMemo(() => pages.filter((page) => page.sectionCount >= 2), [pages])
  const leftOutPages = useMemo(() => {
    const list = pages.filter((page) => page.prunedSections.length > 0 || checkIds.has(page.pageId))
    return [...list.filter((page) => checkIds.has(page.pageId)), ...list.filter((page) => !checkIds.has(page.pageId))]
  }, [pages, checkIds])
  const lensPages = lens === "multi" ? multi : lens === "leftout" ? leftOutPages : pages
  const shown = useMemo(() => (needle ? lensPages.filter((page) => matchesQuery([page.textPreview ?? "", String(page.pageNumber), pageName(page)], needle)) : lensPages), [lensPages, needle, pageName])

  // Check next: the first open part check, its page selected in the Left-out lens, focus on the pane's heading.
  const openCheck = useCallback(
    (pageId: string) => {
      void navigate({ to: ".", search: (prev) => ({ ...prev, lens: guide.active ? prev.lens : "leftout", sel: pageId }), replace: true })
      requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-results-pane] h2, [data-results-pane] h3")?.focus()))
    },
    [navigate, guide.active],
  )
  const currentSel = typeof search.sel === "string" ? search.sel : null
  const checkNext = useCallback(() => {
    const next = checks.nextOpen(currentSel ? `parts:${currentSel}` : null, "sectioning")
    if (next) openCheck(next.pageId)
  }, [checks, currentSel, openCheck])

  const mode = useMemo(() => pages.every((page) => page.sectionCount <= 1), [pages])
  const nextLabel = storyboardBuilt ? t`Back to Storyboard` : t`Next: Storyboard`
  const checkLabel = t`Check next · ${sectioningCount.total - sectioningCount.open + 1} of ${sectioningCount.total}`
  const labels = [checkLabel, t`Next: Storyboard`, t`Back to Storyboard`]
  const fact = t`${plural(pages.length, { one: "# page split into", other: "# pages split into" })} ${plural(totalParts, { one: "# part", other: "# parts" })}`
  const hint =
    sectioningCount.open > 0
      ? t`Should these pages be in the book? A page with every part left out is not in the Storyboard.`
      : storyboardBuilt
        ? t(HINTS.storyboardBuilt)
        : mode && leftOutParts === 0
          ? t`One part per page. Nothing to check.`
          : leftOutParts > 0
            ? t`Each part becomes one page in the Storyboard. ${plural(leftOutParts, { one: "# part is left out of the book.", other: "# parts are left out of the book." })}`
            : t`Each part becomes one page in the Storyboard.`
  const statusLine = (
    <SetupStatusRow
      tone={sectioningCount.open > 0 ? "amber" : "done"}
      count={sectioningCount.open}
      hex={plugin.hex}
      fact={sectioningCount.open > 0 ? <>{fact} · {t`${plural(sectioningCount.open, { one: "# thing to check", other: "# things to check" })}`}</> : fact}
      hint={hint}
      quiet={
        <>
          <button type="button" className={SETUP_QUIET} disabled={!retry.canRun} onClick={retry.run}>
            <RotateCcw aria-hidden className="size-3.5" />
            <Trans>Split again</Trans>
          </button>
          {sectioningCount.open > 0 && (
            <button type="button" className={SETUP_QUIET} onClick={nav.openWorkspace}>
              <Trans>Go to Storyboard</Trans>
            </button>
          )}
        </>
      }
      primary={sectioningCount.open > 0 ? { label: checkLabel, onClick: checkNext, labels } : { label: nextLabel, onClick: nav.openWorkspace, labels }}
    />
  )

  const lensBar = (
    <LensBar<PartLens>
      label={t`What the split did`}
      value={lens}
      onChange={setLens}
      lenses={[
        {
          key: "all",
          icon: Layers,
          name: t`All parts`,
          number: String(totalParts),
          mark: sectioningCount.open > 0 ? null : "fine",
          ariaLabel: t`All parts, ${totalParts}`,
        },
        {
          key: "multi",
          icon: Columns2,
          name: t`Pages with 2+ parts`,
          number: String(multi.length),
          mark: "fine",
          ariaLabel: t`Pages with 2 or more parts, ${multi.length}`,
        },
        {
          key: "leftout",
          icon: SquareSplitVertical,
          name: t`Left out of the book`,
          number: String(leftOutParts),
          mark: sectioningCount.open > 0 ? sectioningCount.open : "fine",
          ariaLabel:
            sectioningCount.open > 0
              ? t`Left out of the book, ${leftOutParts}, ${plural(sectioningCount.open, { one: "# to check", other: "# to check" })}`
              : t`Left out of the book, ${leftOutParts}, nothing to check`,
        } satisfies Lens<PartLens>,
      ]}
    />
  )

  const afterDecision = useCallback(
    (pageId: string) => {
      const next = checks.nextOpen(`parts:${pageId}`, "sectioning")
      if (next && next.pageId !== pageId) openCheck(next.pageId)
    },
    [checks, openCheck],
  )

  const guideBody = guide.active ? guide.body : undefined
  const def: StageResultsDef<PipelinePage> = {
    slug: plugin.slug,
    hex: plugin.hex,
    layout: "cards",
    title: guide.active ? guide.title : getStageLabelI18n("sectioning"),
    count: guide.active ? guide.progress : t`${plural(pages.length, { one: "# page", other: "# pages" })} · ${plural(totalParts, { one: "# part", other: "# parts" })}`,
    help: {
      title: t`How sectioning works`,
      body: (
        <>
          {t(STAGE_LINE.sectioning)} {t`Change a part's kind, leave it out of the book or bring it back, join or split parts. Every change saves on its own as a new version.`}{" "}
          {t(HINTS.rememberedHere)}
        </>
      ),
    },
    search: guideBody ? undefined : { value: query, onChange: setQuery, placeholder: t`Go to page or find text…`, matches: needle ? { shown: shown.length, total: lensPages.length } : undefined },
    actions: headerActions,
    extra: dialogs,
    status: {
      finished: { fact, again: { label: <Trans>Split again</Trans>, run: retry.run, disabled: !retry.canRun } },
      notes,
      outcome: { pages, retry, resume },
      line: guide.active ? guide.statusLine : statusLine,
    },
    toolbarLeft: guide.active ? guide.question(guide.step === "parts" ? t`${plural(leftOutPages.length, { one: "# page has parts left out", other: "# pages have parts left out" })}` : undefined) : lensBar,
    toolbarRight: guideBody ? undefined : <SplitMenu label={label} retry={retry} locked={!retry.canRun} />,
    goToPage: guideBody ? undefined : { pages },
    toolbarCount: guideBody ? undefined : t`${plural(shown.length, { one: "# page", other: "# pages" })}`,
    body: guideBody,
    sideRail: guide.active ? guide.sideRail : undefined,
    items: loading ? null : guideBody ? [] : shown,
    total: pages.length,
    skeletonCount: Math.max(1, (lens === "all" ? pages.length : lensPages.length) || 12),
    keyOf: (page) => page.pageId,
    pageOf: (page) => page.pageId,
    ariaLabel: t`Pages`,
    listGrid: { min: 190, max: 460, heightOf: PAGE_CARD.heightOf },
    cardGrid: { min: 190, max: 460, heightOf: PAGE_CARD.heightOf },
    renderItem: (page, { selected }) => (
      <PartCard
        src={getPageThumbnailUrl(label, page.pageId, 400)}
        page={page}
        name={pageName(page)}
        numbers={numbers}
        selected={selected}
        toCheck={checkIds.has(page.pageId) && isPartsCheck(page) && !leftOutOnPurpose.includes(page.pageId)}
      />
    ),
    renderSkeleton: () => <PageCard skeleton />,
    inspector: (pageId, size, inspectorNav) => (
      <PartDecision
        label={label}
        hex={plugin.hex}
        pageId={pageId}
        size={size}
        nav={inspectorNav}
        pages={pages}
        numbers={numbers}
        store={checks.store}
        isCheck={checkIds.has(pageId)}
        onDecided={() => afterDecision(pageId)}
      />
    ),
    railPages: shown,
    railThumb: (pageId) => getPageThumbnailUrl(label, pageId, 120),
    noMatches: (
      <NoMatches
        query={query}
        noun={t`pages`}
        total={lensPages.length}
        filtered={lens !== "all"}
        reason={lens === "leftout" ? t`No page has parts left out.` : lens === "multi" ? t`Every page is one part.` : undefined}
        onClear={() => {
          setQuery("")
          setLens("all")
        }}
      />
    ),
  }
  return <ResultsScreen stepProps={stepProps} def={def} />
}
