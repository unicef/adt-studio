import { useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Maximize2 } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import type { OutputStatus } from "@adt/types"
import { ImageLightbox } from "@/components/pipeline/stages/languages/components/ImageLightbox"
import { ItemState, reasonOf, type ItemStateCopy } from "../../shared/bookpage/ItemState"
import { BusyWords, StateLine, TextRow } from "../../shared/bookpage/TextRow"
import type { StageReview } from "../../shared/review/useStageReview"
import { pictureUrl } from "../../captions/pagebypage/pictureUrl"

/** A picture of the book beside its translated one, with what it needs under them. */
export function PictureRow({
  label,
  rowKey,
  imageId,
  translatedId,
  names,
  selected,
  onSelect,
  output,
  review,
  words,
  locked,
  translateMissing,
}: {
  label: string
  rowKey: string
  imageId: string
  translatedId: string | undefined
  names: { from: string; to: string }
  selected: boolean
  onSelect: (key: string) => void
  output: OutputStatus | undefined
  review: StageReview
  words: ItemStateCopy
  locked: boolean
  translateMissing: { run: () => void; disabled: boolean; reason?: string }
}) {
  const { t } = useLingui()
  const reason = reasonOf(output, !translatedId)
  const [open, setOpen] = useState<{ src: string; caption: string } | null>(null)
  const source = pictureUrl(label, imageId)
  // The same id after it is made again: its content's hash keeps an old copy from showing.
  // eslint-disable-next-line lingui/no-unlocalized-strings -- a URL
  const translated = translatedId && `${pictureUrl(label, translatedId)}?v=${encodeURIComponent(output?.contentHash ?? "")}`
  return (
    <TextRow
      rowKey={rowKey}
      name={t`Picture`}
      selected={selected}
      onSelect={onSelect}
      source={t`Picture`}
      footer={
        output && review.isWriting(output) ? (
          <StateLine>
            <BusyWords>{t`Translating…`}</BusyWords>
          </StateLine>
        ) : (
          <ItemState
            label={label}
            output={output}
            reason={reason}
            review={review}
            copy={words}
            locked={locked}
            onMakeMissing={translateMissing.run}
            makeDisabled={translateMissing.disabled}
            makeReason={translateMissing.reason}
          />
        )
      }
    >
      <div className="grid max-w-[430px] grid-cols-2 gap-3.5 pt-0.5">
        <Picture caption={names.from}>
          <Enlarge src={source} alt={t`The picture in ${names.from}`} onOpen={() => setOpen({ src: source, caption: names.from })} />
        </Picture>
        <Picture caption={names.to}>
          {translated ? (
            <Enlarge src={translated} alt={t`The picture in ${names.to}`} onOpen={() => setOpen({ src: translated, caption: names.to })} />
          ) : (
            <span className="grid min-h-28 flex-1 place-items-center rounded-md border border-dashed px-3 text-center text-[13px] text-muted-foreground">{t`Not translated yet`}</span>
          )}
        </Picture>
      </div>
      {open && createPortal(<ImageLightbox src={open.src} alt={open.caption} caption={open.caption} onClose={() => setOpen(null)} />, document.body)}
    </TextRow>
  )
}

/** The picture as a button that opens it large. */
function Enlarge({ src, alt, onOpen }: { src: string; alt: string; onOpen: () => void }) {
  const { t } = useLingui()
  return (
    <button type="button" onClick={onOpen} aria-label={t`${alt}, enlarge`} className="group relative block w-full cursor-zoom-in rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      <img src={src} alt="" className="block h-auto w-full rounded-md border" />
      <span aria-hidden className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md bg-background/85 text-foreground opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none">
        <Maximize2 className="size-3.5" />
      </span>
    </button>
  )
}

function Picture({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <figure className="flex min-w-0 flex-col gap-1">
      {children}
      <figcaption className="truncate text-[13px] text-muted-foreground">{caption}</figcaption>
    </figure>
  )
}
