import { useState } from "react"
import { EyeOff, ImageOff, Maximize2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { KeptImage } from "@/components/app/ui/KeptImage"
import { cn } from "@/lib/utils"
import { ItemState, reasonOf, type ItemStateCopy } from "../../shared/bookpage/ItemState"
import { BusyWords, EditedWords, PlainText, SaveLine, StateLine, TextRow, useTypedHere, type SaveState } from "../../shared/bookpage/TextRow"
import type { StageReview } from "../../shared/review/useStageReview"
import type { Picture } from "./bookPictures"
import { pictureUrl } from "./pictureUrl"

export interface CaptionRowProps {
  label: string
  rowKey: string
  picture: Picture
  /** Its description now, with an edit that isn't saved yet. */
  caption: string
  decorative: boolean
  edited: boolean
  count: number
  pageNumber: number
  selected: boolean
  onSelect: (key: string) => void
  review: StageReview
  words: ItemStateCopy
  /** A run is on its way to this picture's first description. */
  waiting: boolean
  save: SaveState
  onCaption: (imageId: string, caption: string) => void
  onDecorative: (imageId: string, decorative: boolean) => void
  onUndo: () => void
  onRetry: () => void
  onLarger: (key: string) => void
  locked: boolean
  lockedReason: string
  describeMissing: { run: () => void; disabled: boolean; reason?: string }
}

/** One picture of the page: its small copy, its description edited in place, what it needs, and what can be done with it. */
export function CaptionRow({
  label,
  rowKey,
  picture,
  caption,
  decorative,
  edited,
  count,
  pageNumber,
  selected,
  onSelect,
  review,
  words,
  waiting,
  save,
  onCaption,
  onDecorative,
  onUndo,
  onRetry,
  onLarger,
  locked,
  lockedReason,
  describeMissing,
}: CaptionRowProps) {
  const { t } = useLingui()
  const { focused, setFocused, holdLine } = useTypedHere(selected)
  const [changed, setChanged] = useState(false)
  const { id, number, output } = picture
  const name = t`Picture ${number} of ${count}`
  const reason = reasonOf(output, !decorative && caption.trim() === "")
  const hint = t`Saves when you click away · Esc undoes typing`
  // The step makes the picture's first description; until then there is nothing here to write into.
  const unwritten = !picture.entry

  let footer
  if (waiting || (output && review.isWriting(output)))
    footer = (
      <StateLine>
        <BusyWords>{t`Describing…`}</BusyWords>
      </StateLine>
    )
  else if (focused && changed) footer = <StateLine>{hint}</StateLine>
  else if (save) footer = <SaveLine state={save} onUndo={onUndo} onRetry={onRetry} />
  else if (reason || (output?.manual && !focused && !decorative))
    footer = (
      <ItemState
        label={label}
        output={output}
        reason={reason}
        review={review}
        copy={words}
        locked={locked}
        onMakeMissing={describeMissing.run}
        makeDisabled={describeMissing.disabled}
        makeReason={describeMissing.reason}
      />
    )
  else if (edited && !focused && !decorative)
    footer = (
      <StateLine>
        <EditedWords />
      </StateLine>
    )
  else if (holdLine) footer = <StateLine>{focused && hint}</StateLine>

  return (
    <TextRow
      rowKey={rowKey}
      name={t`Page ${pageNumber} · ${name}`}
      selected={selected}
      onSelect={onSelect}
      lead={<Thumb label={label} imageId={id} seeLarger={t`See ${name} larger`} onLarger={() => onLarger(rowKey)} />}
      source={
        <>
          {name} · <span className="font-mono text-[0.92em]">{id}</span>
        </>
      }
      footer={
        <>
          {footer}
          {selected && (
            <div className="-ml-2 flex flex-wrap items-center gap-x-1.5 pt-1.5">
              <button
                type="button"
                aria-pressed={decorative}
                disabled={locked || unwritten}
                title={locked ? lockedReason : t`Turn on if the picture only decorates the page. Screen readers skip it and it needs no description.`}
                onClick={() => onDecorative(id, !decorative)}
                className={cn(PICTURE_ACTION, decorative ? "bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200" : "text-foreground hover:bg-foreground/[0.06]")}
              >
                <EyeOff aria-hidden className="size-4" />
                {decorative ? <Trans>Decorative</Trans> : <Trans>Mark decorative</Trans>}
              </button>
              <button type="button" data-see-larger="" onClick={() => onLarger(rowKey)} className={cn(PICTURE_ACTION, "text-foreground hover:bg-foreground/[0.06]")}>
                <Maximize2 aria-hidden className="size-4" />
                <Trans>See it larger</Trans>
              </button>
            </div>
          )}
        </>
      }
    >
      {decorative ? (
        <p className="text-[16px] leading-6 text-muted-foreground">
          <Trans>Decorative. Screen readers skip it, so it needs no description.</Trans>
        </p>
      ) : (
        <PlainText
          value={caption}
          onCommit={(next) => onCaption(id, next)}
          onFocusChange={setFocused}
          onChangedChange={setChanged}
          ariaLabel={t`Description of ${name} on page ${pageNumber}`}
          placeholder={t`No description yet`}
          disabled={locked || unwritten || waiting}
          disabledReason={locked ? lockedReason : undefined}
        />
      )}
    </TextRow>
  )
}

const PICTURE_ACTION =
  "inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[13.5px] font-medium whitespace-nowrap focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-45"
const THUMB = "flex h-[84px] w-[104px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted"

/** The picture, whole, on grey. It is a button, so a decorative picture's row can be reached with the keyboard too. */
function Thumb({ label, imageId, seeLarger, onLarger }: { label: string; imageId: string; seeLarger: string; onLarger: () => void }) {
  const [broken, setBroken] = useState(false)
  if (broken)
    return (
      <span className={cn(THUMB, "flex-col gap-1.5 text-center text-[12px] text-muted-foreground")}>
        <ImageOff aria-hidden className="size-5" />
        <Trans>Picture not found</Trans>
      </span>
    )
  return (
    <button type="button" aria-label={seeLarger} title={imageId} onClick={onLarger} className={cn(THUMB, "cursor-zoom-in focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none")}>
      <KeptImage alt="" src={pictureUrl(label, imageId)} className="size-full object-contain" onError={() => setBroken(true)} />
    </button>
  )
}
