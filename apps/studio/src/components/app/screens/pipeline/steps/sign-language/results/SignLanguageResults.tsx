import { useMemo, useState, type ReactNode } from "react"
import { Loader2, Trash2, Upload } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { getPageThumbnailUrl, getSignLanguageVideoUrl, type SignLanguageVideo } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { SectionAssignmentCombobox } from "@/components/pipeline/stages/sign-language/components/SectionAssignmentCombobox"
import { cn } from "@/lib/utils"
import { StepFilterTabs } from "../../shared/StepFilterTabs"
import type { StepProps } from "../../shared/types"
import { NoMatches } from "../../shared/list/NoMatches"
import type { StepNote } from "../../shared/notes/NoteRow"
import { ResultsScreen } from "../../shared/results/ResultsScreen"
import { MediaTile } from "../../shared/results/ItemCard"
import type { StageResultsDef } from "../../shared/results/types"
import { formatSize } from "../formatSize"
import { SignLanguageVideoCard } from "../SignLanguageVideoCard"
import { VideoFrame } from "../VideoFrame"
import { ALL_VIDEOS, NOT_PLACED, type SignLanguageModel, type VideoFilter } from "../useSignLanguageModel"

const keyOf = (video: SignLanguageVideo) => video.videoId

/** A media tile's height for its width: the 16:9 poster plus one line under it (results design §2.6). */
const tileHeight = (width: number, fontSize: number) => Math.round((width * 9) / 16 + 3.4 * fontSize + 2)

export interface SignLanguageResultsProps {
  stepProps: StepProps
  model: SignLanguageModel
  loading: boolean
  notes: StepNote[]
  canUpload: boolean
  uploadReason: ReactNode
  uploading: boolean
  assigningId: string | null
  deletingId: string | null
  saveError: Error | null
  onUpload: (sectionId: string | null) => void
  onAssign: (videoId: string, sectionId: string | null) => void
  onDelete: (videoId: string) => void
}

/** The pane (A): the player, the part it is on (with that page), and Delete. */
function VideoPane({
  label,
  hex,
  video,
  model,
  pageThumb,
  assigning,
  deleting,
  onAssign,
  onDelete,
}: {
  label: string
  hex: string
  video: SignLanguageVideo
  model: SignLanguageModel
  pageThumb: string | null
  assigning: boolean
  deleting: boolean
  onAssign: (videoId: string, sectionId: string | null) => void
  onDelete: (videoId: string) => void
}) {
  const { t, i18n } = useLingui()
  const section = video.sectionId ? model.sectionById.get(video.sectionId) : undefined
  const heading = "text-[0.78em] font-semibold tracking-wide text-muted-foreground uppercase"
  return (
    <section className="flex size-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <span title={video.originalName} className="min-w-0 flex-1 truncate text-[14px] font-semibold text-foreground">
          {video.originalName}
        </span>
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{formatSize(video.sizeBytes, i18n.locale)}</span>
        <button
          type="button"
          onClick={() => onDelete(video.videoId)}
          disabled={deleting}
          aria-label={t`Delete ${video.originalName}`}
          className="grid size-8 shrink-0 place-items-center rounded-md text-destructive hover:bg-destructive/10 disabled:opacity-50"
        >
          {deleting ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : <Trash2 aria-hidden className="size-4" />}
        </button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]">
        <div className="shrink-0">
          <VideoFrame src={getSignLanguageVideoUrl(label, video.videoId)} name={video.originalName} hex={hex} />
        </div>
        <div className="flex flex-col gap-1.5">
          <h3 className={heading}>
            <Trans>Put on</Trans>
          </h3>
          <div className="relative">
            <SectionAssignmentCombobox
              sections={model.sections}
              value={video.sectionId}
              accent={hex}
              disabled={assigning || deleting}
              placeholder={t`Choose a page…`}
              orphanLabel={t`Choose a new page…`}
              ariaLabel={t`Page for ${video.originalName}`}
              onAssign={(sectionId) => onAssign(video.videoId, sectionId)}
            />
            {assigning && <Loader2 className="pointer-events-none absolute top-1/2 right-8 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground motion-reduce:animate-none" />}
          </div>
        </div>
        {section ? (
          <div className="flex flex-col gap-1.5">
            <h3 className={heading}>{section.pageLabel}</h3>
            {section.sectionLabel !== section.pageLabel && <p className="text-[0.92em] text-muted-foreground">{section.sectionLabel}</p>}
            {pageThumb && (
              <div className="grid aspect-[4/3] w-full place-items-center overflow-hidden rounded-lg bg-muted">
                <img src={pageThumb} alt="" loading="lazy" className="max-h-full max-w-full object-contain" />
              </div>
            )}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed px-3 py-2 text-[0.9em] text-muted-foreground">
            {model.isOrphan(video) ? <Trans>Its part was removed. Choose a new page for it.</Trans> : <Trans>Not on a page yet. Readers only see videos that are on a page.</Trans>}
          </p>
        )}
      </div>
    </section>
  )
}

/**
 * Sign language in lab `resultsview` a / b (results design §3.3, §4.1): video tiles; A shows the selected
 * video's player, the part it is on and Delete in the pane; B puts the section picker on each tile. Every
 * change is saved at once (as today), reported in the header tick.
 */
export function SignLanguageResults({
  stepProps,
  model,
  loading,
  notes,
  canUpload,
  uploadReason,
  uploading,
  assigningId,
  deletingId,
  saveError,
  onUpload,
  onAssign,
  onDelete,
}: SignLanguageResultsProps) {
  const { label, plugin, pages } = stepProps
  const { t } = useLingui()
  const [filter, setFilter] = useState<VideoFilter>(ALL_VIDEOS)
  const [search, setSearch] = useState("")
  const { videos, covered, total } = model
  const pageIdOfNumber = useMemo(() => new Map(pages.map((page) => [page.pageNumber, page.pageId])), [pages])
  const placeOf = (video: SignLanguageVideo) => {
    const section = video.sectionId ? model.sectionById.get(video.sectionId) : undefined
    if (!section) return t`Not on a page`
    return section.sectionLabel && section.sectionLabel !== section.pageLabel ? `${section.pageLabel} · ${section.sectionLabel}` : section.pageLabel
  }
  const needle = search.trim().toLowerCase()
  const shown = useMemo(
    () => videos.filter((video) => model.matches(video, filter) && (!needle || video.originalName.toLowerCase().includes(needle))),
    [videos, model, filter, needle],
  )
  const scopePage = filter !== ALL_VIDEOS && filter !== NOT_PLACED ? Number(filter) : null
  const tabs = [
    { value: ALL_VIDEOS, label: t`All`, count: videos.length },
    { value: NOT_PLACED, label: t`Not on a page`, count: model.unplaced.length },
  ]
  const videoPages = useMemo(() => {
    const numbers = new Set(videos.map((video) => model.pageOf(video)).filter((page): page is number => page !== null))
    return pages.filter((page) => numbers.has(page.pageNumber))
  }, [videos, model, pages])

  const def: StageResultsDef<SignLanguageVideo> = {
    slug: plugin.slug,
    hex: plugin.hex,
    layout: "tiles",
    title: getStageLabelI18n("sign-language"),
    count: t`${plural(videos.length, { one: "# video", other: "# videos" })}`,
    help: {
      title: t`How sign language works`,
      body: t`Each part of the book can have one sign language video. Upload your videos, then put each one on its part. Readers see it in a small player beside that passage. A video that isn't on a page never reaches the book.`,
    },
    search: { value: search, onChange: setSearch, placeholder: t`Search videos…`, matches: needle ? { shown: shown.length, total: videos.length } : undefined },
    actions: (
      <button
        type="button"
        onClick={() => onUpload(null)}
        disabled={!canUpload}
        title={typeof uploadReason === "string" ? uploadReason : undefined}
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] border bg-card px-3 text-[12.5px] font-semibold text-foreground shadow-sm hover:bg-muted disabled:opacity-50"
      >
        {uploading ? <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" /> : <Upload aria-hidden className="size-3.5" />}
        <Trans>Upload videos</Trans>
      </button>
    ),
    status: {
      finished: {
        fact: t`${covered} of ${plural(total, { one: "# part has a video", other: "# parts have a video" })}`,
        hint: t`Put each video on its part.`,
      },
      notes,
      outcome: { pages },
    },
    toolbarLeft: <StepFilterTabs options={tabs} value={scopePage ? ALL_VIDEOS : filter} onChange={setFilter} ariaLabel={t`Show videos`} accent={plugin.hex} />,
    goToPage: {
      pages: videoPages,
      onJump: (page) => setFilter(String(page.pageNumber)),
      scope: scopePage ? { pageNumber: scopePage } : null,
      onClearScope: () => setFilter(ALL_VIDEOS),
    },
    toolbarCount: t`${shown.length} of ${videos.length}`,
    items: loading ? null : shown,
    skeletonCount: Math.max(4, videos.length || 8),
    keyOf,
    pageOf: (video) => {
      const page = model.pageOf(video)
      return page !== null ? (pageIdOfNumber.get(page) ?? null) : null
    },
    ariaLabel: t`Sign language videos`,
    listGrid: { min: 240, max: 420, heightOf: tileHeight },
    cardGrid: { min: 260, max: 440, heightOf: (width) => Math.round((width * 9) / 16 + 92) },
    renderItem: (video, { selected }) => (
      <MediaTile
        selected={selected}
        poster={<video aria-hidden src={getSignLanguageVideoUrl(label, video.videoId)} preload="metadata" muted playsInline className="pointer-events-none size-full bg-black object-contain" />}
        title={video.originalName}
        meta={<span className={cn(model.pageOf(video) === null && "text-[#b45309] dark:text-[#fbbf24]")}>{placeOf(video)}</span>}
      />
    ),
    renderSkeleton: () => <MediaTile skeleton />,
    renderCard: (video) => (
      <SignLanguageVideoCard
        video={video}
        label={label}
        hex={plugin.hex}
        sections={model.sections}
        orphan={model.isOrphan(video)}
        placed={model.pageOf(video) !== null}
        isAssigning={assigningId === video.videoId}
        isDeleting={deletingId === video.videoId}
        onAssign={onAssign}
        onDelete={onDelete}
      />
    ),
    renderCardSkeleton: () => <MediaTile skeleton />,
    renderPane: (video) => {
      const page = model.pageOf(video)
      const pageId = page !== null ? pageIdOfNumber.get(page) : undefined
      return (
        <VideoPane
          label={label}
          hex={plugin.hex}
          video={video}
          model={model}
          pageThumb={pageId ? getPageThumbnailUrl(label, pageId, 600) : null}
          assigning={assigningId === video.videoId}
          deleting={deletingId === video.videoId}
          onAssign={onAssign}
          onDelete={onDelete}
        />
      )
    },
    onRemove: onDelete,
    noMatches: (
      <NoMatches
        query={search}
        noun={t`videos`}
        total={videos.length}
        filtered={filter !== ALL_VIDEOS}
        reason={filter === NOT_PLACED ? t`Every video is on a page.` : scopePage ? t`No videos on page ${scopePage} any more.` : undefined}
        onClear={() => {
          setSearch("")
          setFilter(ALL_VIDEOS)
        }}
        clearLabel={t`Show all videos`}
      />
    ),
    save: { saving: !!assigningId || !!deletingId || uploading, saveError },
  }
  return <ResultsScreen stepProps={stepProps} def={def} />
}
