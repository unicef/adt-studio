import { useCallback, useMemo, useRef, useState } from "react"
import { RefreshCw } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { PageDetail } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import type { StepProps } from "../../shared/types"
import type { StageSurface } from "../../shared/useStageSurface"
import { NoMatches } from "../../shared/list/NoMatches"
import { matchesQuery } from "../../shared/list/useListSearch"
import { PageByPageScreen, type PageByPageApi } from "../../shared/pagebypage/PageByPageScreen"
import { type PageListEntry } from "../../shared/pagebypage/PageList"
import { PageThumb } from "../../shared/pagebypage/PageThumb"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { HeaderButton } from "../../shared/pagebypage/headerFold"
import { missingStatus } from "../../shared/pagebypage/pageStatusPriority"
import { useOptionalStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { usePageByPageHelp } from "../../shared/pagebypage/help"
import type { FilterChip } from "../../shared/pagebypage/FilterChips"
import { useBatchedPageSearch } from "../../shared/results/useBatchedPageSearch"
import { captionCountFor, pageMatchesCaptionFilter, useCaptionStats, type CaptionFilter } from "../useCaptionStats"
import { CaptionsGroupsSkeleton, CaptionsPageGroup } from "./CaptionsPageGroup"
import { CaptionZoom, type ZoomTarget } from "./CaptionZoom"

const hitsOf = (detail: PageDetail, query: string) => (detail.imageCaptioning?.captions ?? []).filter((entry) => matchesQuery([entry.caption, entry.imageId], query)).length

/**
 * Image descriptions, page by page (results figma 10775:465 / 10775:603): the page list beside every page's
 * pictures as cards with always-editable descriptions, the tabs, and the zoom view in place of the grid.
 */
export function CaptionsPageByPage({ stepProps, surface, loading }: { stepProps: StepProps; surface: StageSurface; loading: boolean }) {
  const { label, plugin, pages } = stepProps
  const { t } = useLingui()
  const pageByPageHelp = usePageByPageHelp("captions")
  const [filter, setFilter] = useState<CaptionFilter>("all")
  const [search, setSearch] = useState("")
  const [zoom, setZoom] = useState<(ZoomTarget & { from: ZoomTarget }) | null>(null)
  const api = useRef<PageByPageApi | null>(null)
  const marks = surface.marks
  const running = useOptionalStageActivity("captions")?.isActive ?? false
  const stats = useCaptionStats(pages, marks.isFailed)
  const showFailed = marks.failedCount > 0
  const active: CaptionFilter = filter === "failed" && !showFailed ? "all" : filter
  const searchResult = useBatchedPageSearch(label, stats.navPages, search, hitsOf)
  const query = searchResult.active ? search : ""
  const shown = useMemo(
    () => stats.navPages.filter((page) => pageMatchesCaptionFilter(page, active, marks.isFailed) && (!searchResult.active || searchResult.matchesOn(page.pageId) > 0)),
    [stats.navPages, active, marks, searchResult],
  )
  const countOn = useCallback(
    (page: (typeof shown)[number]) => (searchResult.active ? searchResult.matchesOn(page.pageId) : captionCountFor(page, active === "failed" ? "all" : active)),
    [searchResult, active],
  )

  const entries = useMemo<PageListEntry[] | null>(
    () =>
      loading
        ? null
        : shown.map((page) => {
            const count = countOn(page)
            return {
              key: page.pageId,
              title: <Trans>Page {page.pageNumber}</Trans>,
              sub: t`${plural(count, { one: "# picture", other: "# pictures" })}`,
              thumb: <PageThumb label={label} pageId={page.pageId} hasPicture />,
              short: String(page.pageNumber),
              goLabel: t`Go to page ${page.pageNumber}`,
              ...(marks.isFailed(page.pageId)
                ? { status: "failed" as const, statusLabel: t`Couldn't describe this page` }
                : page.uncaptionedCount > 0
                  ? {
                      status: missingStatus(running),
                      statusLabel: running
                        ? t`${plural(page.uncaptionedCount, { one: "# picture waiting for its description", other: "# pictures waiting for their descriptions" })}`
                        : t`${plural(page.uncaptionedCount, { one: "# picture has no description yet", other: "# pictures have no description yet" })}`,
                    }
                  : {}),
              edited: page.editedCaptionCount > 0,
            }
          }),
    [loading, shown, countOn, label, marks, running, t],
  )

  const onZoom = useCallback((pageId: string, imageId: string) => setZoom({ pageId, imageId, from: { pageId, imageId } }), [])
  const onMove = useCallback((target: ZoomTarget) => setZoom((current) => (current ? { ...target, from: current.from } : current)), [])
  const onClose = useCallback(() => {
    setZoom((current) => {
      if (!current) return current
      // Back to the same scroll spot; when the walk moved to another page, to the picture shown last.
      const moved = current.imageId !== current.from.imageId
      requestAnimationFrame(() => {
        let tries = 0
        const focus = () => {
          const button = document.querySelector<HTMLElement>(`[data-zoom-for="${CSS.escape(current.imageId)}"]`)
          if (button) {
            if (moved) button.closest("article")?.scrollIntoView({ block: "nearest" })
            button.focus({ preventScroll: true })
          } else if (tries++ < 20) {
            if (tries === 1) api.current?.go(current.pageId, { instant: true })
            requestAnimationFrame(focus)
          }
        }
        focus()
      })
      return null
    })
  }, [])
  const changeFilter = useCallback((next: CaptionFilter) => {
    setZoom(null)
    setFilter(next)
  }, [])

  type Chip = Exclude<CaptionFilter, "all" | "captioned">
  const countOf = (count: number) => (loading ? undefined : count)
  const chips: FilterChip<Chip>[] = [
    { value: "describe", label: t`To describe`, count: countOf(stats.toDescribe) },
    { value: "decorative", label: t`Decorative`, count: countOf(stats.decorative) },
    { value: "edited", label: t`Edited by you`, count: countOf(stats.edited) },
    ...(showFailed ? [{ value: "failed" as const, label: t`Failed`, count: marks.failedCount, tone: "attention" as const }] : []),
  ]
  const chipValue: Chip | null = active === "all" || active === "captioned" ? null : active

  let body
  if (loading) {
    body = <CaptionsGroupsSkeleton />
  } else if (shown.length === 0) {
    body = (
      <NoMatches
        query={search}
        noun={t`descriptions`}
        total={stats.total}
        filtered={active !== "all"}
        reason={
          active === "describe"
            ? t`Every picture has a description.`
            : active === "decorative"
              ? t`No picture is marked decorative.`
              : active === "edited"
                ? t`You haven't changed any description yet.`
                : active === "failed"
                  ? t`No failed pages left.`
                  : undefined
        }
        onClear={() => {
          setSearch("")
          changeFilter("all")
        }}
      />
    )
  } else {
    body = shown.map((page) => (
      <CaptionsPageGroup
        key={page.pageId}
        label={label}
        hex={plugin.hex}
        page={page}
        count={countOn(page)}
        filter={active === "failed" ? "all" : active}
        query={query}
        locked={surface.locked}
        onZoom={onZoom}
      />
    ))
  }

  return (
    <PageByPageScreen
      stepProps={stepProps}
      apiRef={api}
      def={{
        title: getStageLabelI18n("captions"),
        count: loading ? undefined : t`${plural(stats.total, { one: "# picture", other: "# pictures" })}`,
        help: pageByPageHelp,
        search: {
          value: search,
          onChange: setSearch,
          placeholder: t`Search descriptions`,
          matches: searchResult.active ? { shown: searchResult.shown, total: stats.total } : undefined,
        },
        chips: { options: chips, value: chipValue, onChange: (next) => changeFilter(next ?? "all"), ariaLabel: t`Show pictures` },
        rerun: (
          <HeaderButton main icon={RefreshCw} tip={t`Describe again`} onClick={surface.retry.run} disabled={!surface.retry.canRun}>
            <Trans>Describe again</Trans>
          </HeaderButton>
        ),
        notice: (
          <ResultsStatusRow
            look="notice" loading={loading}
            label={label}
            slug={plugin.slug}
            hex={plugin.hex}
            streams
            outcome={{ pages, retry: surface.retry, onShowFailed: () => changeFilter("failed"), onOpenPage: () => {} }}
          />
        ),
        entries,
        listCount: shown.length,
        listLegendLabels: { partial: t`Not all described`, failed: t`Couldn't describe` },
        listLabel: t`Pages with pictures`,
        children: body,
        overlay: zoom ? (
          <CaptionZoom
            label={label}
            hex={plugin.hex}
            target={zoom}
            pages={shown}
            filter={active === "failed" ? "all" : active}
            query={query}
            locked={surface.locked}
            onMove={onMove}
            onClose={onClose}
          />
        ) : null,
        overlayPage: zoom?.pageId ?? null,
        onOverlayGo: (pageId) => {
          setZoom(null)
          requestAnimationFrame(() => api.current?.go(pageId))
        },
        extra: surface.dialogs,
      }}
    />
  )
}
