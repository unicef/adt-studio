import type { ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import type { OutputStatus } from "@adt/types"
import { ItemState, reasonOf, type ItemStateCopy } from "../../shared/bookpage/ItemState"
import { BusyWords, StateLine, TextRow } from "../../shared/bookpage/TextRow"
import type { StageReview } from "../../shared/review/useStageReview"
import { pictureUrl } from "../../captions/pagebypage/CaptionCard"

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
          <img src={pictureUrl(label, imageId)} alt={t`The picture in ${names.from}`} className="block h-auto w-full rounded-md border" />
        </Picture>
        <Picture caption={names.to}>
          {translatedId ? (
            // The same id after it is made again: its content's hash keeps an old copy from showing.
            <img src={`${pictureUrl(label, translatedId)}?v=${encodeURIComponent(output?.contentHash ?? "")}`} alt={t`The picture in ${names.to}`} className="block h-auto w-full rounded-md border" />
          ) : (
            <span className="grid min-h-28 flex-1 place-items-center rounded-md border border-dashed px-3 text-center text-[13px] text-muted-foreground">{t`Not translated yet`}</span>
          )}
        </Picture>
      </div>
    </TextRow>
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
