import { useState, type DragEvent, type ReactElement, type ReactNode } from "react"
import { ArrowRight, CircleAlert, Ellipsis, LoaderCircle, Play, Replace, Trash2, Upload } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { getSignLanguageVideoUrl, type SignLanguageVideo } from "@/api/client"
import { ActionMenu } from "@/components/ui/action-menu"
import { cn } from "@/lib/utils"
import { formatTime } from "@/components/pipeline/stages/languages/components/WaveformPlayer"
import { SectionAssignmentCombobox } from "@/components/pipeline/stages/sign-language/components/SectionAssignmentCombobox"
import type { SectionEntry } from "@/components/pipeline/stages/sign-language/components/types"
import { useAnnounce } from "../../shared/bookpage/announce"
import { ACTION } from "../../shared/bookpage/marks"
import type { PendingUpload } from "../useVideoUploads"

export interface VideoActions {
  /** Opens the file picker for a section; null leaves the videos without a place. */
  onUpload: (sectionId: string | null) => void
  onDrop: (files: File[], sectionId: string) => void
  /** Puts a video on a section, or on none. */
  onPlace: (video: SignLanguageVideo, sectionId: string | null) => void
  onRemove: (video: SignLanguageVideo) => void
  onPlay: (video: SignLanguageVideo) => void
  onRetry: (id: string) => void
  onDismiss: (id: string) => void
}

/* eslint-disable lingui/no-unlocalized-strings -- Tailwind classes, not UI text */
const QUIET =
  "inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[13.5px] font-medium whitespace-nowrap text-foreground hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-3.5"
const OUTLINED = "inline-flex h-8 min-w-0 items-center rounded-lg border bg-background px-3 text-[13.5px] font-medium text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-45"
const MENU = "max-h-72 min-w-[200px] max-w-80 overflow-y-auto rounded-[10px] p-1 [&_[role=menuitem]]:rounded-md [&_[role=menuitem]]:text-[12.5px]"
/* eslint-enable lingui/no-unlocalized-strings */

/** A video's first frame with its length; it plays in a larger window, where the signing can be seen. */
function VideoThumb({ label, video, onPlay }: { label: string; video: SignLanguageVideo; onPlay: (video: SignLanguageVideo) => void }) {
  const { t } = useLingui()
  const [length, setLength] = useState<number | null>(null)
  const name = video.originalName
  return (
    <button type="button" onClick={() => onPlay(video)} aria-label={t`Play ${name}`} className="group/play relative h-[84px] w-[148px] shrink-0 overflow-hidden rounded-lg bg-zinc-800 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      <video
        src={`${getSignLanguageVideoUrl(label, video.videoId)}#t=0.1`}
        muted
        preload="metadata"
        playsInline
        tabIndex={-1}
        onLoadedMetadata={(event) => setLength(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : null)}
        className="size-full object-contain"
      />
      <span className="absolute inset-0 grid place-items-center bg-black/15 transition-colors group-hover/play:bg-black/30 motion-reduce:transition-none">
        <span className="grid size-9 place-items-center rounded-full bg-black/55 text-white">
          <Play aria-hidden className="ml-0.5 size-4" />
        </span>
      </span>
      {length !== null && <span className="absolute right-1.5 bottom-1.5 rounded bg-black/70 px-1 text-[12px] leading-[18px] text-white tabular-nums">{formatTime(length)}</span>}
    </button>
  )
}

export function VideoLine({ label, video, note, placed, sections, busy, replaceReason = null, actions, children }: { label: string; video: SignLanguageVideo; note: ReactNode; placed: boolean; sections: SectionEntry[]; busy: boolean; replaceReason?: string | null; actions: VideoActions; children?: ReactNode }) {
  const { t } = useLingui()
  const name = video.originalName
  return (
    <div data-video={video.videoId} className="flex min-w-0 gap-3.5 pt-2">
      <VideoThumb label={label} video={video} onPlay={actions.onPlay} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[14px] leading-5 font-semibold text-foreground" title={name}>
          {name}
        </span>
        <span className="text-[13px] leading-5 text-muted-foreground">{note}</span>
        <div className="mt-auto -ml-2 flex min-w-0 flex-wrap items-center gap-x-1">
          {children}
          {placed && (
            <button type="button" className={QUIET} disabled={busy || replaceReason !== null} title={replaceReason ?? undefined} aria-label={t`Replace ${name}`} onClick={() => actions.onUpload(video.sectionId)}>
              <Replace aria-hidden />
              <Trans>Replace…</Trans>
            </button>
          )}
          <PlacePicker sections={sections} video={video} busy={busy} actions={actions}>
            <button type="button" className={QUIET} disabled={busy} aria-label={t`Section for ${name}`}>
              {placed ? (
                <>
                  <ArrowRight aria-hidden />
                  <Trans>Move…</Trans>
                </>
              ) : (
                <Trans>Another place…</Trans>
              )}
            </button>
          </PlacePicker>
          <ActionMenu
            trigger={<Ellipsis aria-hidden className="size-4" />}
            triggerAriaLabel={t`More for ${name}`}
            triggerClassName={cn(QUIET, "w-8 justify-center px-0")}
            menuClassName={MENU}
            items={[{ icon: Trash2, label: <Trans>Remove</Trans>, onClick: () => actions.onRemove(video), danger: true }]}
          />
          {busy && <LoaderCircle aria-hidden className="size-3.5 text-muted-foreground motion-safe:animate-spin" />}
        </div>
      </div>
    </div>
  )
}

function PlacePicker({ sections, video, busy, actions, children }: { sections: SectionEntry[]; video: SignLanguageVideo; busy: boolean; actions: VideoActions; children: ReactElement }) {
  return <SectionAssignmentCombobox sections={sections} value={video.sectionId} accent="var(--chrome-hex)" disabled={busy} onAssign={(sectionId) => actions.onPlace(video, sectionId)} trigger={children} />
}

/** "Put on page 21, section 2": the section without a video the person was at last. */
export function PutOn({ video, name, sectionId, busy, actions }: { video: SignLanguageVideo; name: string; sectionId: string; busy: boolean; actions: VideoActions }) {
  return (
    <button type="button" className={cn(OUTLINED, "mr-1 ml-2")} disabled={busy} onClick={() => actions.onPlace(video, sectionId)}>
      <span className="truncate">{name}</span>
    </button>
  )
}

/** A section without a video: a file is chosen or dropped here, or a video that is not placed is used. */
export function AddVideo({ sectionId, name, unplaced, selected, canUpload, uploadReason, actions }: { sectionId: string; name: string; unplaced: readonly SignLanguageVideo[]; selected: boolean; canUpload: boolean; uploadReason: string | null; actions: VideoActions }) {
  const { t } = useLingui()
  const [over, setOver] = useState(false)
  const files = (event: DragEvent) => canUpload && event.dataTransfer.types.includes("Files")
  return (
    <div
      data-add-video={sectionId}
      onDragOver={(event) => {
        if (!files(event)) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(event) => {
        if (!files(event)) return
        event.preventDefault()
        setOver(false)
        actions.onDrop(Array.from(event.dataTransfer.files), sectionId)
      }}
      className={cn(
        "mt-2 flex min-h-[68px] items-center gap-2 rounded-xl border border-dashed pr-3 transition-colors motion-reduce:transition-none",
        selected ? "border-[color:var(--step-ink)] bg-card" : "border-muted-foreground/50",
        over && "border-solid border-[color:var(--step-ink)] bg-[color-mix(in_oklab,var(--chrome-hex)_12%,var(--card))]",
      )}
    >
      <button
        type="button"
        disabled={!canUpload}
        aria-label={t`Add a video to ${name}`}
        onClick={() => actions.onUpload(sectionId)}
        className="flex min-h-[66px] min-w-0 flex-1 items-center gap-3.5 rounded-xl pl-4 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none "
      >
        <Upload aria-hidden className="size-[18px] shrink-0 text-[color:var(--step-ink)]" />
        <span className="flex min-w-0 flex-col leading-5">
          <span className={cn("text-[14px] font-semibold text-foreground", !canUpload && "opacity-50")}>
            <Trans>Add a video</Trans>
          </span>
          <span className="text-[13px] text-muted-foreground">{uploadReason ?? (over ? <Trans>Drop it to add it here</Trans> : <Trans>Drop it here or choose a file</Trans>)}</span>
        </span>
      </button>
      {unplaced.length > 0 && (
        <ActionMenu
          trigger={<Trans>Use one not placed…</Trans>}
          triggerAriaLabel={t`Use a video that is not placed on ${name}`}
          triggerClassName={QUIET}
          menuClassName={MENU}
          items={unplaced.map((video) => ({ label: <span className="truncate">{video.originalName}</span>, onClick: () => actions.onPlace(video, sectionId) }))}
        />
      )}
    </div>
  )
}

/** A video on its way, or one that didn't arrive. */
export function UploadLine({ item, actions }: { item: PendingUpload; actions: VideoActions }) {
  const { t } = useLingui()
  const failed = item.state === "failed"
  const title = t`Couldn't add the video`
  useAnnounce(failed ? `${title}. ${item.error ?? ""}` : null, "assertive")
  if (failed)
    return (
      <div data-upload="failed" className="flex flex-col gap-0.5 pt-2 text-[13.5px] leading-5">
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5 text-destructive">
            <CircleAlert aria-hidden className="size-3.5" />
            {title}
          </span>
          {item.retryable && (
            <button type="button" className={cn(ACTION, "text-[color:var(--step-ink)]")} onClick={() => actions.onRetry(item.id)}>
              <Trans>Try again</Trans>
            </button>
          )}
          <button type="button" className={cn(ACTION, "text-foreground")} onClick={() => actions.onDismiss(item.id)}>
            <Trans>Dismiss</Trans>
          </button>
        </p>
        <p className="min-w-0 break-words text-muted-foreground">
          {item.name}
          {item.error && ` · ${item.error}`}
        </p>
      </div>
    )
  const words = item.state === "queued" ? t`Waiting for the video before it…` : item.target ? t`Adding to this section…` : t`Adding…`
  return (
    <div data-upload={item.state} role="status" className="mt-2 flex flex-col gap-2 rounded-xl border bg-card px-4 py-3">
      <span className="truncate text-[14px] leading-5 font-semibold text-foreground">{item.name}</span>
      {/* The server doesn't say how far it is. */}
      <span aria-hidden className="h-1 overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--chrome-hex)_16%,var(--card))]">
        <span className={cn("block h-full w-1/3 rounded-full bg-[color:var(--chrome-hex)]", item.state === "queued" ? "opacity-0" : "motion-safe:animate-pulse")} />
      </span>
      <span className="text-[13px] leading-5 text-muted-foreground">{words}</span>
    </div>
  )
}
