import { useCallback, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react"
import { ListTree, Trash2, Upload } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { PageSummarySection, SignLanguageVideo } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { getSectionTypeLabel } from "@/lib/section-constants"
import { toast } from "@/components/ui/sonner"
import type { StepProps } from "../../shared/types"
import { NoMatches } from "../../shared/list/NoMatches"
import { pageQueryMatcher } from "../../shared/list/pageJump"
import { usePageWords } from "../../shared/list/pageWords"
import { BookPageScreen, type BookPageGroup, type PageItem } from "../../shared/bookpage/BookPageScreen"
import type { PageMark } from "../../shared/bookpage/marks"
import { TextRow } from "../../shared/bookpage/TextRow"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { useReportSave } from "../../shared/results/SaveTick"
import { HeaderButton } from "../../shared/pagebypage/headerFold"
import { usePageByPageHelp } from "../../shared/pagebypage/help"
import { firstWords } from "../../toc/sectionLabels"
import type { SignLanguageModel } from "../useSignLanguageModel"
import type { PendingUpload } from "../useVideoUploads"
import { NO_REVIEW } from "./noReview"
import { AddVideo, PutOn, UploadLine, VideoLine, type VideoActions } from "./SectionVideos"

const UNPLACED = "unplaced"

/** One section of a page, with what is on it. */
interface SectionPlace {
  section: PageSummarySection
  page: PipelinePage
  /** Its place on the page, counted from 1. */
  number: number
  words: string
  /** The one readers see is last. */
  videos: SignLanguageVideo[]
  uploads: PendingUpload[]
}

export interface SignLanguagePageByPageProps {
  stepProps: StepProps
  model: SignLanguageModel
  loading: boolean
  canUpload: boolean
  /** Why videos can't be added now. */
  uploadReason: string | null
  uploading: boolean
  pending: PendingUpload[]
  assigningId: string | null
  saveError: Error | null
  onUpload: (sectionId: string | null) => void
  onDropFiles: (files: File[], sectionId: string) => void
  /** Rejects when it wasn't saved; the header says so. */
  onAssign: (videoId: string, sectionId: string | null) => Promise<unknown>
  onRemove: (videoId: string, name: string) => void
  onRemoveAll: () => void
  onManage: () => void
  onPlay: (video: SignLanguageVideo) => void
  onRetry: (id: string) => void
  onDismiss: (id: string) => void
  dialogs: ReactNode
}

const waits = (upload: PendingUpload) => upload.state !== "failed"

/** Inside the header's save state, so a move that failed says so there. */
function SaveReport({ saving, saveError }: { saving: boolean; saveError: Error | null }) {
  useReportSave({ saving, saveError })
  return null
}

/** "12 of 65 sections covered". */
function Coverage({ covered, total }: { covered: number; total: number }) {
  const { t } = useLingui()
  const words = t`${covered} of ${plural(total, { one: "# section", other: "# sections" })} covered`
  return (
    <div className="flex shrink-0 items-center gap-2.5 text-[13.5px] whitespace-nowrap text-muted-foreground tabular-nums">
      <span role="progressbar" aria-label={t`Sections with a video`} aria-valuemin={0} aria-valuemax={total} aria-valuenow={covered} aria-valuetext={words} className="h-1.5 w-24 overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--chrome-hex)_18%,var(--card))]">
        <span className="block h-full rounded-full bg-[color:var(--chrome-hex)] transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${total > 0 ? (covered / total) * 100 : 0}%` }} />
      </span>
      <span aria-hidden>{words}</span>
    </div>
  )
}

/**
 * Sign language around the book page (round 10): every page with its sections, with or without a video. A video is
 * added straight to a section (a file chosen or dropped there, or one that is not placed), and the list under the page
 * goes through the sections that have none. Remove waits six seconds with Undo before the file is deleted.
 */
export function SignLanguagePageByPage({ stepProps, model, loading, canUpload, uploadReason, uploading, pending, assigningId, saveError, onUpload, onDropFiles, onAssign, onRemove, onRemoveAll, onManage, onPlay, onRetry, onDismiss, dialogs }: SignLanguagePageByPageProps) {
  const { label, plugin, pages } = stepProps
  const { t } = useLingui()
  const pageWords = usePageWords()
  const help = usePageByPageHelp("sign-language")
  const [onlyUnplaced, setOnlyUnplaced] = useState(false)
  const [search, setSearch] = useState("")
  const query = useDeferredValue(search).trim().toLocaleLowerCase()
  // The book page the person was at last: a video that is not placed is offered to a section there.
  const [lastPage, setLastPage] = useState<string | null>(null)
  const onPage = useCallback((page: string | null) => {
    if (page && page !== UNPLACED) setLastPage(page)
  }, [])

  // A file dropped beside a section would open in place of the app.
  useEffect(() => {
    const ignore = (event: globalThis.DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault()
    }
    window.addEventListener("dragover", ignore)
    window.addEventListener("drop", ignore)
    return () => {
      window.removeEventListener("dragover", ignore)
      window.removeEventListener("drop", ignore)
    }
  }, [])

  const { videos } = model
  const unplaced = useMemo(() => videos.filter((video) => model.pageOf(video) === null), [videos, model])
  const unplacedUploads = pending.filter((item) => !item.target || !model.sectionById.has(item.target))

  const places = useMemo(
    () =>
      pages.flatMap((page) =>
        page.sections
          .filter((section) => !section.isPruned)
          .map((section, index): SectionPlace => ({
            section,
            page,
            number: index + 1,
            words: firstWords(section.textPreview, 120) ?? "",
            videos: videos.filter((video) => video.sectionId === section.sectionId),
            uploads: pending.filter((item) => item.target === section.sectionId),
          })),
      ),
    [pages, videos, pending],
  )
  const byId = useMemo(() => new Map(places.map((place) => [place.section.sectionId, place])), [places])
  const missing = places.filter((place) => place.videos.length === 0)
  const covered = places.length - missing.length

  /** A section plays one video: the one that was there moves to "Not placed" (nothing is deleted), once the new one is on it. */
  const place = async (video: SignLanguageVideo, sectionId: string | null, before: SignLanguageVideo[]) => {
    await onAssign(video.videoId, sectionId)
    for (const other of before) {
      await onAssign(other.videoId, null)
      toast(t`“${other.originalName}” is not placed any more`)
    }
  }

  const actions: VideoActions = {
    onUpload,
    onDrop: onDropFiles,
    onPlay,
    onRetry,
    onDismiss,
    onRemove: (video) => onRemove(video.videoId, video.originalName),
    onPlace: (video, sectionId) => {
      const before = (sectionId ? (byId.get(sectionId)?.videos ?? []) : []).filter((other) => other.videoId !== video.videoId)
      void place(video, sectionId, before).catch(() => undefined)
    },
  }

  const has = (video: { originalName: string }) => video.originalName.toLocaleLowerCase().includes(query)
  const pageFound = useMemo(() => (query ? pageQueryMatcher(pages, query, () => "") : () => true), [pages, query])
  const byNumber = /^\d+$/.test(query) && pages.some(pageFound)
  const finds = (place: SectionPlace) => pageFound(place.page) || (!byNumber && (place.words.toLocaleLowerCase().includes(query) || place.section.sectionId.toLocaleLowerCase().includes(query) || place.videos.some(has)))
  const matchingUnplaced = query ? unplaced.filter(has) : unplaced
  const matchingUploads = query ? [] : unplacedUploads

  const sectionName = (place: SectionPlace) => t`Section ${place.number}`
  const alone = (place: SectionPlace) => place.page.sections.filter((section) => !section.isPruned).length === 1
  const itemOf = (place: SectionPlace): PageItem => {
    const { sectionId } = place.section
    const name = sectionName(place)
    return {
      key: sectionId,
      placeId: sectionId,
      need:
        place.videos.length > 0
          ? null
          : {
              text: alone(place) ? place.words || name : [name, place.words].filter(Boolean).join(" · "),
              mark: place.uploads.some(waits) ? { kind: "busy", words: t`Adding…` } : place.uploads.length > 0 ? { kind: "failed", words: t`Not added` } : { kind: "missing", words: t`No video` },
            },
    }
  }
  const marksOf = (own: SectionPlace[]): PageMark[] => {
    const without = own.filter((place) => place.videos.length === 0).length
    const uploads = own.flatMap((place) => place.uploads)
    const adding = uploads.filter(waits).length
    const failed = uploads.length - adding
    return [
      ...(failed > 0 ? [{ kind: "failed" as const, count: failed, words: t`${plural(failed, { one: "# not added", other: "# not added" })}` }] : []),
      ...(without > 0 ? [{ kind: "missing" as const, count: without, words: without === own.length ? t`No video yet` : t`${plural(without, { one: "# without video", other: "# without video" })}` }] : []),
      ...(adding > 0 ? [{ kind: "busy" as const, count: adding, words: t`Adding…` }] : []),
    ]
  }
  const videosLabel = (count: number) => t`${plural(count, { one: "# video", other: "# videos" })}`
  const pageGroups = (shown: (place: SectionPlace) => boolean): BookPageGroup[] =>
    pages.flatMap((page) => {
      const own = places.filter((place) => place.page.pageId === page.pageId)
      const items = own.filter(shown).map(itemOf)
      if (items.length === 0) return []
      return [
        {
          key: page.pageId,
          page,
          title: pageWords.page(page),
          short: String(page.pageNumber),
          sub: videosLabel(own.reduce((sum, place) => sum + place.videos.length, 0)),
          about: t`${plural(own.length, { one: "# section", other: "# sections" })}`,
          marks: marksOf(own),
          items,
          whole: new Map(own.map((place) => [place.section.sectionIndex, { id: place.section.sectionId, name: sectionName(place), missing: place.videos.length === 0 }])),
        },
      ]
    })
  const unplacedCount = matchingUnplaced.length + matchingUploads.length
  const unplacedGroup: BookPageGroup = {
    key: UNPLACED,
    page: null,
    title: t`Not placed`,
    short: "–",
    sub: videosLabel(matchingUnplaced.length),
    marks: matchingUnplaced.length > 0 ? [{ kind: "check", count: matchingUnplaced.length, words: videosLabel(matchingUnplaced.length) }] : matchingUploads.some(waits) ? [{ kind: "busy", words: t`Adding…` }] : [],
    items: [...matchingUnplaced.map((video) => video.videoId), ...matchingUploads.map((item) => item.id)].map((id) => ({ key: id, placeId: id, need: null })),
  }
  const needs = loading ? [] : pageGroups(() => true)
  const shownPages = onlyUnplaced ? [] : query ? pageGroups(finds) : needs
  const groups = loading ? null : unplacedCount > 0 ? [unplacedGroup, ...shownPages] : shownPages
  const shownSections = shownPages.reduce((sum, group) => sum + group.items.length, 0)

  const target = missing.find((place) => place.page.pageId === lastPage && place.uploads.length === 0) ?? missing.find((place) => place.uploads.length === 0)
  const targetPage = target?.page.pageNumber
  const targetName = target && (alone(target) ? t`Put on page ${targetPage}` : t`Put on page ${targetPage}, section ${target.number}`)

  const renderItem = (key: string, selected: boolean, select: (key: string) => void) => {
    const video = unplaced.find((candidate) => candidate.videoId === key)
    const upload = unplacedUploads.find((candidate) => candidate.id === key)
    if (video)
      return (
        <TextRow key={key} rowKey={key} name={video.originalName} selected={selected} onSelect={select} source={null}>
          <VideoLine label={label} video={video} placed={false} sections={model.sections} busy={assigningId === key} actions={actions} note={model.isOrphan(video) ? <Trans>Its section was removed. Readers don't see it.</Trans> : <Trans>Readers don't see it yet</Trans>}>
            {target && targetName ? <PutOn video={video} name={targetName} sectionId={target.section.sectionId} busy={assigningId === key} actions={actions} /> : null}
          </VideoLine>
        </TextRow>
      )
    if (upload)
      return (
        <TextRow key={key} rowKey={key} name={upload.name} selected={selected} onSelect={select} source={null}>
          <UploadLine item={upload} actions={actions} />
        </TextRow>
      )
    const place = byId.get(key)
    if (!place) return null
    const name = sectionName(place)
    const type = getSectionTypeLabel(place.section.sectionType)
    return (
      <TextRow
        key={key}
        rowKey={key}
        name={name}
        selected={selected}
        onSelect={select}
        source={
          <>
            <b className="font-semibold text-foreground">{name}</b>
            {type && ` · ${type}`}
          </>
        }
        footer={
          <>
            {place.videos.map((on, index) => (
              <VideoLine
                key={on.videoId}
                label={label}
                video={on}
                placed
                sections={model.sections}
                busy={assigningId === on.videoId}
                replaceReason={uploadReason}
                actions={actions}
                note={index === place.videos.length - 1 ? <Trans>Plays on this section</Trans> : <Trans>Readers don't see it: another video plays on this section</Trans>}
              />
            ))}
            {place.uploads.map((item) => (
              <UploadLine key={item.id} item={item} actions={actions} />
            ))}
            {place.videos.length === 0 && place.uploads.length === 0 && (
              <AddVideo sectionId={key} name={name} unplaced={unplaced} selected={selected} canUpload={canUpload} uploadReason={uploadReason} actions={actions} />
            )}
          </>
        }
      >
        <p dir="auto" className="line-clamp-2 text-[16px] leading-6 text-foreground">
          {place.words}
        </p>
      </TextRow>
    )
  }

  // From where the person is, so adding a video and going on never jumps back to the start of the book.
  const nextMissing = (key: string | null) => {
    const at = places.findIndex((place) => (key ? place.section.sectionId === key : place.page.pageId === lastPage))
    const free = (place: SectionPlace) => place.videos.length === 0 && place.uploads.length === 0
    const next = [...places.slice(key ? at + 1 : Math.max(at, 0)), ...places].find(free)?.section.sectionId
    return next === key ? undefined : next
  }
  const showAll = () => {
    setSearch("")
    setOnlyUnplaced(false)
  }

  return (
    <BookPageScreen
      stepProps={stepProps}
      def={{
        stage: "sign-language",
        scope: "book",
        header: {
          title: getStageLabelI18n("sign-language"),
          help,
          picker: loading ? undefined : <Coverage covered={covered} total={places.length} />,
          search: { value: search, onChange: setSearch, placeholder: t`Search videos, texts, pages`, matches: query ? { shown: onlyUnplaced ? 0 : shownSections, total: places.length } : undefined },
          chips: {
            options: [{ value: UNPLACED, label: t`Not placed`, count: loading ? undefined : unplaced.length }],
            value: onlyUnplaced ? UNPLACED : null,
            onChange: (next) => setOnlyUnplaced(next !== null),
            ariaLabel: t`Show videos`,
          },
          actions: (
            <>
              <HeaderButton icon={ListTree} tip={t`Manage all sections`} onClick={onManage} disabled={loading}>
                <Trans>Manage all sections</Trans>
              </HeaderButton>
              <HeaderButton main icon={Upload} tip={t`Upload videos`} onClick={() => onUpload(null)} disabled={!canUpload} title={uploadReason ?? undefined}>
                <Trans>Upload videos</Trans>
              </HeaderButton>
            </>
          ),
          menu: [{ icon: Trash2, label: <Trans>Remove all videos…</Trans>, onClick: onRemoveAll, danger: true, disabled: loading || videos.length === 0 }],
        },
        notice: <ResultsStatusRow look="notice" loading={loading} label={label} slug={plugin.slug} hex={plugin.hex} outcome={{ pages }} />,
        groups,
        needs,
        summary: loading ? null : t`${plural(shownPages.length, { one: "# page", other: "# pages" })} · ${plural(shownSections, { one: "# section", other: "# sections" })}`,
        listLabel: t`Pages and their sections`,
        onShowAll: showAll,
        onPage,
        review: NO_REVIEW,
        copy: {
          title: t`${plural(missing.length, { one: "# section has no video", other: "# sections have no video" })}`,
          settled: t`Every section has a video`,
          updating: String,
          updated: String,
          replaceTitle: String,
          again: "",
        },
        check: { next: { label: t`Next missing`, after: nextMissing } },
        renderItem,
        empty: (
          <NoMatches query={search} noun={t`videos`} total={videos.length} filtered={onlyUnplaced} reason={onlyUnplaced ? t`Every video is on a page.` : undefined} onClear={showAll} clearLabel={t`Show all videos`} />
        ),
        noPage: <Trans>These videos aren't on a section yet, so readers don't see them.</Trans>,
        extra: (
          <>
            <SaveReport saving={!!assigningId || uploading} saveError={saveError} />
            {dialogs}
          </>
        ),
      }}
    />
  )
}
