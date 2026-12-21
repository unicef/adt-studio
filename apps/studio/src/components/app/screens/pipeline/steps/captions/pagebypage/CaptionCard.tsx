import { memo, useState } from "react"
import { EyeOff, Maximize2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { OutputStatus } from "@adt/types"
import { BASE_URL } from "@/api/client"
import type { CaptionEntry } from "@/components/pipeline/stages/captions/lib/types"
import { cn } from "@/lib/utils"
import { KeptImage } from "@/components/app/ui/KeptImage"
import { AutoSaveText } from "../../shared/pagebypage/AutoSaveText"
import { ReviewPill } from "../../shared/review/ReviewPill"
import { useOptionalStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"

/** Card height parts (fixed, so the skeleton and the loaded card match and nothing moves). */
export const CARD_PICTURE = "h-[200px]"
 
/** The description box fits its text, from 3 lines up to about 8; longer text scrolls (results figma round 10). */
export const CARD_BOX = "field-sizing-content min-h-[86px] max-h-[186px]"
/** The skeleton's and the decorative note's height: the 3-line minimum. */
const CARD_BOX_MIN = "h-[86px]"

export function pictureUrl(label: string, imageId: string): string {
  return `${BASE_URL}/books/${label}/images/${imageId}`
}

/**
 * The picture over a blurred copy of itself, so any shape fills the box without cropping. Both are kept decoded in the
 * image pool, so arriving at the stage again draws them in its first frame instead of a frame after the fade. The copy
 * has its own pool entry (the same file, under a `#backdrop` mark the server never sees).
 */
export function PictureStage({
  src,
  className,
  pictureClassName,
  onError,
}: {
  src: string
  className?: string
  /** Classes for the picture itself (a pooled picture sits in a wrapper, so `[&>img]` selectors miss it). */
  pictureClassName?: string
  onError?: () => void
}) {
  return (
    <div className={cn("relative overflow-hidden bg-muted", className)}>
      <KeptImage alt="" src={`${src}#backdrop`} loading="lazy" className="absolute inset-0 size-full scale-110 object-cover opacity-60 blur-xl" />
      <KeptImage alt="" src={src} loading="lazy" onError={onError} className={cn("relative size-full object-contain", pictureClassName)} />
    </div>
  )
}

/** "Mark decorative" on the picture: off reads "Mark decorative" (shown on hover / focus), on is a dark "Decorative" tag. */
export function DecorativeToggle({
  on,
  onToggle,
  disabled,
  className,
  look = "overlay",
}: {
  on: boolean
  onToggle: () => void
  disabled?: boolean
  className?: string
  look?: "overlay" | "button"
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium whitespace-nowrap",
        "transition-[background-color,opacity] duration-150 ease-out motion-reduce:transition-none",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50",
        look === "button" && "h-9 rounded-lg border px-3 text-[13px]",
        on
          ? "bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900"
          : look === "button"
            ? "bg-card text-foreground hover:bg-muted"
            : "bg-white/95 text-zinc-900 shadow-sm ring-1 ring-black/10 hover:bg-white",
        className,
      )}
    >
      <EyeOff aria-hidden className="size-3.5" />
      {on ? <Trans>Decorative</Trans> : <Trans>Mark decorative</Trans>}
    </button>
  )
}

/**
 * One picture of a page: the picture with Mark decorative (top-left) and zoom (top-right, on hover), its
 * name ("Page 6 · Picture 1 of 2", the file id in the tooltip), and the always-editable description. A
 * decorative picture shows why it needs no description instead of the box.
 */
export const CaptionCard = memo(function CaptionCard({
  label,
  entry,
  pageNumber,
  index,
  count,
  locked,
  outputs,
  attention,
  writing,
  lockedReason,
  saved,
  saving,
  failed,
  onRetry,
  onCaption,
  onDecorative,
  onUndo,
  onZoom,
}: {
  label: string
  entry: CaptionEntry
  pageNumber: number
  index: number
  count: number
  locked: boolean
  /** The description in develop's output review (its marks and Keep / Regenerate). */
  outputs?: readonly OutputStatus[]
  /** It may need attention: amber border. */
  attention: boolean
  /** The running update writes this description again. */
  writing: boolean
  lockedReason?: string
  saved: boolean
  saving: boolean
  failed: boolean
  onRetry: () => void
  onCaption: (imageId: string, caption: string) => void
  onDecorative: (imageId: string, decorative: boolean) => void
  onUndo: () => void
  onZoom: (imageId: string) => void
}) {
  const { t } = useLingui()
  // While Image descriptions runs, a picture with no description yet is still waiting for one.
  const waiting = (useOptionalStageActivity("captions")?.isActive ?? false) && entry.caption.trim() === ""
  const [broken, setBroken] = useState(false)
  const decorative = entry.decorative === true
  const pictureIndex = index
  const pictureCount = count
  const name = t`Picture ${pictureIndex} of ${pictureCount}`
  return (
    <article data-caption-card={entry.imageId} aria-label={t`Page ${pageNumber} · ${name}`} className={cn("group/card flex flex-col overflow-hidden rounded-xl border bg-card", attention && "border-amber-300 dark:border-amber-500/60")}>
      <div className={cn("relative", CARD_PICTURE)}>
        {broken ? (
          <div className="flex size-full items-center justify-center bg-muted text-[12px] text-muted-foreground">
            <Trans>Picture not found</Trans>
          </div>
        ) : (
          <PictureStage src={pictureUrl(label, entry.imageId)} className="size-full" onError={() => setBroken(true)} />
        )}
        <DecorativeToggle
          on={decorative}
          disabled={locked}
          onToggle={() => onDecorative(entry.imageId, !decorative)}
          className={cn(
            "absolute top-2.5 left-2.5",
            !decorative && "opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 focus-visible:opacity-100",
          )}
        />
        <button
          type="button"
          data-zoom-for={entry.imageId}
          onClick={() => onZoom(entry.imageId)}
          aria-label={t`Zoom in on ${name}`}
          title={t`Zoom in`}
          className={cn(
            "absolute top-2.5 right-2.5 flex size-8 items-center justify-center rounded-full bg-zinc-900/70 text-white",
            "opacity-0 transition-opacity duration-150 ease-out group-hover/card:opacity-100 group-focus-within/card:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none",
            "hover:bg-zinc-900/85 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          )}
        >
          <Maximize2 aria-hidden className="size-3.5" />
        </button>
      </div>
      <div className="flex flex-col gap-2 p-3 pb-2">
        <div className="flex h-5 min-w-0 items-center gap-2">
          <span className="min-w-0 truncate text-[13px] text-muted-foreground" title={entry.imageId}>
            <span className="font-semibold text-foreground">
              <Trans>Page {pageNumber}</Trans>
            </span>{" "}
            · {name}
          </span>
          <span className="flex-1" />
          <ReviewPill label={label} outputs={outputs} edited={entry.source === "manual"} />
        </div>
        {decorative ? (
          <div className="flex flex-col gap-1">
            <p className={cn(CARD_BOX_MIN, "rounded-lg bg-muted/70 px-3 py-2 text-[13px] leading-[1.55] text-muted-foreground")}>
              <Trans>Hidden from screen readers. No description needed.</Trans>
            </p>
            <div className="h-[18px]" />
          </div>
        ) : waiting ? (
          // A picture the running run hasn't described yet (results figma round 10): grey lines, no box to type in.
          <div className="flex flex-col gap-1">
            <div role="status" className={cn(CARD_BOX_MIN, "flex flex-col gap-2 rounded-lg border bg-card px-3 py-3")}>
              <span className="sr-only">
                <Trans>Waiting for its description</Trans>
              </span>
              <span aria-hidden className="h-2.5 w-[92%] rounded bg-muted-foreground/15 motion-safe:animate-pulse" />
              <span aria-hidden className="h-2.5 w-[78%] rounded bg-muted-foreground/15 motion-safe:animate-pulse" />
              <span aria-hidden className="h-2.5 w-[55%] rounded bg-muted-foreground/15 motion-safe:animate-pulse" />
            </div>
            <div className="h-[18px]" />
          </div>
        ) : (
          <AutoSaveText
            value={entry.caption}
            onCommit={(next) => onCaption(entry.imageId, next)}
            ariaLabel={t`Description of ${name} on page ${pageNumber}`}
            placeholder={t`Describe what the picture shows…`}
            disabled={locked}
            disabledReason={lockedReason}
            saved={saved}
            saving={saving}
            failed={failed}
            onRetry={onRetry}
            onUndo={onUndo}
            heightClass={CARD_BOX}
            note={writing ? <span role="status" className="text-amber-800 dark:text-amber-300">{t`Writing a new description…`}</span> : undefined}
            tone={entry.caption.trim() === "" ? "missing" : "default"}
          />
        )}
      </div>
    </article>
  )
})

/** A card's placeholder, the same size as the card. */
export function CaptionCardSkeleton() {
  return (
    <div aria-hidden className="flex flex-col overflow-hidden rounded-xl border bg-card">
      <div className={cn(CARD_PICTURE, "bg-muted motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]")} />
      <div className="flex flex-col gap-2 p-3 pb-2">
        <span className="my-1 h-3 w-36 rounded bg-muted-foreground/15" />
        <span className={cn(CARD_BOX_MIN, "rounded-lg bg-muted")} />
        <span className="h-[18px]" />
      </div>
    </div>
  )
}
