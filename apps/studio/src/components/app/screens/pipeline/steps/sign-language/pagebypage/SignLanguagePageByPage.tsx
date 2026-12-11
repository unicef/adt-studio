import { useCallback, useDeferredValue, useMemo, useRef, useState, type ReactNode } from "react"
import { Plus, Trash2, Upload, Video } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { SignLanguageVideo } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { cn } from "@/lib/utils"
import type { StepProps } from "../../shared/types"
import { NoMatches } from "../../shared/list/NoMatches"
import { PageByPageScreen } from "../../shared/pagebypage/PageByPageScreen"
import { PageGroup } from "../../shared/pagebypage/PageGroup"
import { PageGroupHeaderSkeleton } from "../../shared/pagebypage/PageByPageSkeleton"
import { LegendDot, type PageListEntry } from "../../shared/pagebypage/PageList"
import { PageThumb } from "../../shared/pagebypage/PageThumb"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { HeaderButton } from "../../shared/pagebypage/headerFold"
import { usePageByPageHelp } from "../../shared/pagebypage/help"
import { useReportSave } from "../../shared/results/SaveTick"
import { PendingUploadCard } from "../PendingUploadCard"
import type { SignLanguageModel } from "../useSignLanguageModel"
import type { PendingUpload } from "../useVideoUploads"
import { useDeferredRemove } from "./useDeferredRemove"
import { VideoCard, VideoCardSkeleton, type VideoCardActions } from "./VideoCard"

type SignFilter = "all" | "unplaced"

const UNPLACED = "unplaced"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
export const VIDEO_GRID = "grid grid-cols-1 items-start gap-4 @[560px]/pbp:grid-cols-2 @[820px]/pbp:grid-cols-3 @[1080px]/pbp:grid-cols-4"

interface SignGroup {
  key: string
  pageId: string | null
  pageNumber: number | null
  hasPicture: boolean
  videos: SignLanguageVideo[]
  pending: PendingUpload[]
}

export interface SignLanguagePageByPageProps {
  stepProps: StepProps
  model: SignLanguageModel
  loading: boolean
  canUpload: boolean
  uploadReason: ReactNode
  uploading: boolean
  pending: PendingUpload[]
  assigningId: string | null
  saveError: Error | null
  onUpload: (sectionId: string | null) => void
  onAssign: (videoId: string, sectionId: string | null) => void
  onRemove: (videoId: string, onError: () => void) => void
  onRemoveAll: () => void
  onRetry: (id: string) => void
  onDismiss: (id: string) => void
  dialogs: ReactNode
}

/** The loading screen's groups: two page headers over rows of video card placeholders. */
export function SignLanguageGroupsSkeleton() {
  return Array.from({ length: 2 }, (_, index) => (
    <div key={index} aria-hidden className="pb-6">
      <PageGroupHeaderSkeleton />
      <div className={VIDEO_GRID}>
        {Array.from({ length: 4 }, (_, card) => (
          <VideoCardSkeleton key={card} />
        ))}
      </div>
    </div>
  ))
}

/** "Not placed" in the page list and its group header: a dashed page with a video mark. */
function UnplacedThumb({ size }: { size: "list" | "header" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-[3px] border border-dashed border-[color:var(--chrome-hex)] text-[color:var(--chrome-hex)]",
        "aspect-[3/4] w-auto",
        size === "list" ? "h-[var(--pt-h,52px)]" : "h-[var(--pt-h,28px)]",
      )}
    >
      <Video className="size-[max(10px,30%)]" />
    </span>
  )
}

/**
 * Sign language, page by page (results figma 10792:4590): the videos not on a page first ("Readers don't see
 * these yet"), then each page with its videos and "+ Add video". A video's page is changed in place; Remove
 * waits six seconds with Undo before the file is deleted; Replace video… puts the new file on the same part and
 * moves the old one to "Not placed".
 */
export function SignLanguagePageByPage({
  stepProps,
  model,
  loading,
  canUpload,
  uploadReason,
  uploading,
  pending,
  assigningId,
  saveError,
  onUpload,
  onAssign,
  onRemove,
  onRemoveAll,
  onRetry,
  onDismiss,
  dialogs,
}: SignLanguagePageByPageProps) {
  const { label, plugin, pages } = stepProps
  const { t } = useLingui()
  const pageByPageHelp = usePageByPageHelp("sign-language")
  const [filter, setFilter] = useState<SignFilter>("all")
  const [search, setSearch] = useState("")
  const query = useDeferredValue(search).trim().toLocaleLowerCase()
  const removal = useDeferredRemove(onRemove)
  useReportSave({ saving: !!assigningId || uploading, saveError })

  const videos = useMemo(() => model.videos.filter((video) => !removal.hidden.has(video.videoId)), [model.videos, removal.hidden])
  const unplaced = videos.filter((video) => model.pageOf(video) === null)

  const playingRef = useRef<HTMLVideoElement | null>(null)
  const onPlaying = useCallback((element: HTMLVideoElement) => {
    if (playingRef.current && playingRef.current !== element) playingRef.current.pause()
    playingRef.current = element
  }, [])

  const actions = useMemo<VideoCardActions>(
    () => ({
      onAssign,
      onReplace: (video) => {
        // The new file goes on the same part; the old video moves to "Not placed" (nothing is deleted).
        if (!video.sectionId) return
        const sectionId = video.sectionId
        onAssign(video.videoId, null)
        onUpload(sectionId)
      },
      onRemove: (video) => removal.request(video.videoId, video.originalName),
      onPlaying,
    }),
    [onAssign, onUpload, removal, onPlaying],
  )

  // Not placed first, then the pages with videos (or uploads on their way), in book order.
  const groups = useMemo(() => {
    const byPage = new Map<number, SignGroup>()
    const pageByNumber = new Map(pages.map((page) => [page.pageNumber, page]))
    const groupFor = (pageNumber: number) => {
      let group = byPage.get(pageNumber)
      if (!group) {
        const page = pageByNumber.get(pageNumber)
        group = { key: page?.pageId ?? `page-${pageNumber}`, pageId: page?.pageId ?? null, pageNumber, hasPicture: (page?.imageCount ?? 0) > 0, videos: [], pending: [] }
        byPage.set(pageNumber, group)
      }
      return group
    }
    const notPlaced: SignGroup = { key: UNPLACED, pageId: null, pageNumber: null, hasPicture: false, videos: [], pending: [] }
    for (const video of videos) {
      const page = model.pageOf(video)
      if (page === null) notPlaced.videos.push(video)
      else groupFor(page).videos.push(video)
    }
    for (const item of pending) {
      const page = item.target ? model.sectionById.get(item.target)?.pageNumber : undefined
      if (page === undefined) notPlaced.pending.push(item)
      else groupFor(page).pending.push(item)
    }
    const list = [...byPage.values()].sort((a, b) => (a.pageNumber ?? 0) - (b.pageNumber ?? 0))
    return notPlaced.videos.length > 0 || notPlaced.pending.length > 0 ? [notPlaced, ...list] : list
  }, [videos, pending, pages, model])

  const matches = useCallback((video: SignLanguageVideo) => !query || video.originalName.toLocaleLowerCase().includes(query), [query])
  const shown = useMemo(
    () =>
      groups
        .filter((group) => filter === "all" || group.key === UNPLACED)
        .map((group) => ({ ...group, videos: group.videos.filter(matches), pending: query ? [] : group.pending }))
        .filter((group) => group.videos.length > 0 || group.pending.length > 0),
    [groups, filter, matches, query],
  )
  const shownCount = shown.reduce((sum, group) => sum + group.videos.length, 0)

  /** The first part of a page with no video yet ("+ Add video" puts the new one there). */
  const freePartOf = useCallback(
    (pageNumber: number) => model.sections.find((section) => section.pageNumber === pageNumber && !model.videoBySection.has(section.sectionId)) ?? null,
    [model.sections, model.videoBySection],
  )

  const videosLabel = (count: number) => t`${plural(count, { one: "# video", other: "# videos" })}`
  const entries = useMemo<PageListEntry[] | null>(
    () =>
      loading
        ? null
        : shown.map((group) => ({
            key: group.key,
            title: group.pageNumber === null ? <Trans>Not placed</Trans> : <Trans>Page {group.pageNumber}</Trans>,
            sub: t`${plural(group.videos.length, { one: "# video", other: "# videos" })}`,
            thumb: group.pageNumber === null ? <UnplacedThumb size="list" /> : group.pageId ? <PageThumb label={label} pageId={group.pageId} hasPicture={group.hasPicture} /> : <UnplacedThumb size="list" />,
            goLabel: group.pageNumber === null ? t`Go to the videos not on a page` : t`Go to page ${group.pageNumber}`,
            short: group.pageNumber === null ? "—" : String(group.pageNumber),
            ...(group.pageNumber === null ? { status: "partial" as const, statusLabel: t`These videos aren't on a page yet` } : {}),
            edited: false,
          })),
    [loading, shown, label, t],
  )


  let body: ReactNode
  if (loading) body = <SignLanguageGroupsSkeleton />
  else if (shown.length === 0)
    body = (
      <NoMatches
        query={search}
        noun={t`videos`}
        total={videos.length}
        filtered={filter !== "all"}
        reason={filter === "unplaced" ? t`Every video is on a page.` : undefined}
        onClear={() => {
          setSearch("")
          setFilter("all")
        }}
        clearLabel={t`Show all videos`}
      />
    )
  else
    body = shown.map((group) => {
      const free = group.pageNumber !== null ? freePartOf(group.pageNumber) : null
      const isUnplaced = group.key === UNPLACED
      return (
        <PageGroup
          key={group.key}
          anchor={group.key}
          thumb={isUnplaced || !group.pageId ? <UnplacedThumb size="header" /> : <PageThumb label={label} pageId={group.pageId} hasPicture={group.hasPicture} size="header" />}
          title={
            isUnplaced ? (
              <span className="inline-flex items-center gap-2">
                <span aria-hidden className="size-1.5 rounded-full bg-[#f59e0b]" />
                <Trans>Not placed</Trans>
              </span>
            ) : (
              <Trans>Page {group.pageNumber}</Trans>
            )
          }
          sub={
            isUnplaced ? (
              <>
                {videosLabel(group.videos.length)}
                <span className="ml-3 text-[12.5px]">
                  <Trans>Readers don't see these yet. Put each one on a page.</Trans>
                </span>
              </>
            ) : (
              videosLabel(group.videos.length)
            )
          }
          right={
            !isUnplaced && (
              <button
                type="button"
                onClick={() => free && onUpload(free.sectionId)}
                disabled={!canUpload || !free}
                title={!canUpload && typeof uploadReason === "string" ? uploadReason : !free ? t`Every part of this page has a video.` : undefined}
                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
              >
                <Plus aria-hidden className="size-3.5" />
                <Trans>Add video</Trans>
              </button>
            )
          }
        >
          <div className={VIDEO_GRID}>
            {group.videos.map((video) => (
              <VideoCard
                key={video.videoId}
                label={label}
                video={video}
                sections={model.sections}
                placed={!isUnplaced}
                orphan={model.isOrphan(video)}
                assigning={assigningId === video.videoId}
                actions={actions}
              />
            ))}
            {group.pending.map((item) => (
              <PendingUploadCard
                key={item.id}
                item={item}
                hex={plugin.hex}
                target={item.target ? (model.sectionById.get(item.target) ?? null) : null}
                onRetry={onRetry}
                onDismiss={onDismiss}
              />
            ))}
          </div>
        </PageGroup>
      )
    })

  return (
    <PageByPageScreen
      stepProps={stepProps}
      def={{
        title: getStageLabelI18n("sign-language"),
        count: loading ? undefined : t`${plural(videos.length, { one: "# video", other: "# videos" })}`,
        help: pageByPageHelp,
        search: { value: search, onChange: setSearch, placeholder: t`Search videos`, matches: query ? { shown: shownCount, total: videos.length } : undefined },
        searchWidth: 200,
        chips: {
          options: [{ value: "unplaced" as const, label: t`Not placed`, count: loading ? undefined : unplaced.length }],
          value: filter === "all" ? null : filter,
          onChange: (next) => setFilter(next ?? "all"),
          ariaLabel: t`Show videos`,
        },
        actions: (
          <HeaderButton
            main
            icon={Upload}
            tip={t`Upload videos`}
            onClick={() => onUpload(null)}
            disabled={!canUpload}
            title={!canUpload && typeof uploadReason === "string" ? uploadReason : undefined}
          >
            <Trans>Upload videos</Trans>
          </HeaderButton>
        ),
        menu: [{ icon: Trash2, label: <Trans>Remove all videos…</Trans>, onClick: onRemoveAll, danger: true, disabled: loading || videos.length === 0 }],
        notice: <ResultsStatusRow look="notice" loading={loading} label={label} slug={plugin.slug} hex={plugin.hex} outcome={{ pages }} />,
        entries,
        listCount: shown.length,
        listLegend: (
          <LegendDot>
            <Trans>Not placed yet</Trans>
          </LegendDot>
        ),
        listLabel: t`Pages with videos`,
        children: body,
        extra: dialogs,
      }}
    />
  )
}
