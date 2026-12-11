import { memo, useState } from "react"
import { Ellipsis, Loader2, Play, Replace, Trash2, TriangleAlert } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { getSignLanguageVideoUrl, type SignLanguageVideo } from "@/api/client"
import { cn } from "@/lib/utils"
import { ActionMenu } from "@/components/ui/action-menu"
import { formatTime } from "@/components/pipeline/stages/languages/components/WaveformPlayer"
import { SectionAssignmentCombobox } from "@/components/pipeline/stages/sign-language/components/SectionAssignmentCombobox"
import type { SectionEntry } from "@/components/pipeline/stages/sign-language/components/types"

export interface VideoCardActions {
  onAssign: (videoId: string, sectionId: string | null) => void
  onReplace: (video: SignLanguageVideo) => void
  onRemove: (video: SignLanguageVideo) => void
  /** A card started playing: the screen pauses the one that played before. */
  onPlaying: (element: HTMLVideoElement) => void
}

/**
 * One sign language video, page by page (results figma 10792:4590): the video (its first frame, a play button and
 * its length; it plays in place, one at a time), the file name with ⋯ (Replace video…, Remove), and the page it is
 * on, changed in place. A video not on a page asks to be put on one.
 */
export const VideoCard = memo(function VideoCard({
  label,
  video,
  sections,
  placed,
  orphan,
  assigning,
  actions,
}: {
  label: string
  video: SignLanguageVideo
  sections: SectionEntry[]
  placed: boolean
  orphan: boolean
  assigning: boolean
  actions: VideoCardActions
}) {
  const { t } = useLingui()
  const [started, setStarted] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [length, setLength] = useState<number | null>(null)
  const [element, setElement] = useState<HTMLVideoElement | null>(null)
  const name = video.originalName

  const start = () => {
    setStarted(true)
    void element?.play().catch(() => undefined)
  }

  return (
    <article
      data-video-card={video.videoId}
      aria-label={name}
      className={cn(
        "group/video flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card transition-[border-color,box-shadow] duration-200 ease-out motion-reduce:transition-none",
        !placed && "border-dashed",
        playing && "border-[color:var(--chrome-hex)] ring-1 ring-[color:var(--chrome-hex)]",
      )}
    >
      <div className="relative aspect-video w-full overflow-hidden bg-muted">
        <video
          ref={setElement}
          src={`${getSignLanguageVideoUrl(label, video.videoId)}#t=0.1`}
          controls={started}
          preload="metadata"
          playsInline
          onLoadedMetadata={(event) => setLength(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : null)}
          onPlay={(event) => {
            setPlaying(true)
            actions.onPlaying(event.currentTarget)
          }}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          className="size-full object-contain"
        >
          <Trans>Your browser cannot play this video.</Trans>
        </video>
        <button
          type="button"
          onClick={start}
          tabIndex={started ? -1 : 0}
          aria-hidden={started || undefined}
          aria-label={t`Play ${name}`}
          className={cn(
            "absolute inset-0 grid place-items-center outline-none transition-[opacity,background-color] duration-200 ease-out hover:bg-black/10 motion-reduce:transition-none",
            "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--chrome-hex)]",
            started && "pointer-events-none opacity-0",
          )}
        >
          <span className="grid size-11 place-items-center rounded-full bg-white/95 text-foreground shadow-md transition-transform duration-200 ease-out group-hover/video:scale-105 motion-reduce:transition-none">
            <Play aria-hidden className="ml-0.5 size-4" />
          </span>
        </button>
        {!started && length !== null && (
          <span className="pointer-events-none absolute right-2 bottom-2 rounded bg-black/70 px-1.5 py-0.5 text-[11px] text-white tabular-nums">{formatTime(length)}</span>
        )}
        {orphan && !started && (
          <span className="pointer-events-none absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-medium text-white">
            <TriangleAlert aria-hidden className="size-3" />
            <Trans>Its part was removed</Trans>
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-2 px-3.5 pt-2.5 pb-3.5">
        <div className="flex h-8 min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-foreground" title={name}>
            {name}
          </span>
          <ActionMenu
            trigger={<Ellipsis aria-hidden className="size-4" />}
            triggerAriaLabel={t`More for ${name}`}
            triggerClassName="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            menuClassName="min-w-[180px] rounded-[10px] p-1 [&_[role=menuitem]]:rounded-md [&_[role=menuitem]]:text-[12.5px]"
            items={[
              { icon: Replace, label: <Trans>Replace video…</Trans>, onClick: () => actions.onReplace(video), hidden: !placed },
              { icon: Trash2, label: <Trans>Remove</Trans>, onClick: () => actions.onRemove(video), danger: true },
            ]}
          />
        </div>
        <div className="relative flex min-w-0">
          <SectionAssignmentCombobox
            sections={sections}
            value={video.sectionId}
            accent="var(--chrome-hex)"
            disabled={assigning}
            placeholder={t`Put on a page`}
            orphanLabel={t`Put on a new page`}
            ariaLabel={t`Page for ${name}`}
            className={cn(
              "h-8 w-auto max-w-full rounded-md px-2.5 text-[12.5px]",
              !placed && "border-[color:var(--chrome-hex)] font-medium text-[color-mix(in_oklab,var(--chrome-hex)_88%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_70%,white)] [&>span]:text-inherit",
              assigning && "pr-8",
            )}
            onAssign={(sectionId) => actions.onAssign(video.videoId, sectionId)}
          />
          {assigning && <Loader2 aria-hidden className="pointer-events-none absolute top-1/2 left-[calc(100%-2rem)] size-3.5 -translate-y-1/2 animate-spin text-muted-foreground motion-reduce:animate-none" />}
        </div>
      </div>
    </article>
  )
})

/** A video card's placeholder (same boxes: the 16:9 frame, the name row, the page select). */
export function VideoCardSkeleton() {
  return (
    <div aria-hidden className="flex flex-col overflow-hidden rounded-xl border bg-card">
      <span className="aspect-video w-full bg-muted" />
      <div className="flex flex-col gap-2 px-3.5 pt-2.5 pb-3.5">
        <span className="flex h-8 items-center">
          <span className="h-3 w-36 rounded bg-muted-foreground/15" />
        </span>
        <span className="h-8 w-28 rounded-md bg-muted" />
      </div>
    </div>
  )
}
