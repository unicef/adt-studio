import { useState } from "react"
import { useLingui } from "@lingui/react/macro"
import type { OutputStatus } from "@adt/types"
import { ItemState, reasonOf, type ItemStateCopy } from "../../shared/bookpage/ItemState"
import { BusyWords, EditedWords, PlainText, SaveLine, StateLine, TextRow, useTypedHere, type SaveState } from "../../shared/bookpage/TextRow"
import { isShortPair } from "../../shared/bookpage/shortPair"
import { textName } from "../../shared/pagebypage/itemNames"
import type { StageReview } from "../../shared/review/useStageReview"

export interface EasyReadItem {
  id: string
  /** The page text it was written from: its place on the built page. */
  sourceId: string
  original: string
  text: string
  edited: boolean
  /** Several sections use it. */
  shared: boolean
  /** The book has no Easy Read text to edit here yet; the step writes it first. */
  unwritten?: boolean
}

export interface EasyReadRowProps {
  label: string
  rowKey: string
  item: EasyReadItem
  index: number
  count: number
  selected: boolean
  onSelect: (key: string) => void
  output: OutputStatus | undefined
  review: StageReview
  words: ItemStateCopy
  save: SaveState
  onText: (id: string, text: string) => void
  onUndo: () => void
  onRetry: () => void
  locked: boolean
  lockedReason: string
  writeMissing: { run: () => void; disabled: boolean; reason?: string }
}

/** One text in Easy Read: the original in grey, its Easy Read version edited in place, and what it needs under it. */
export function EasyReadRow({ label, rowKey, item, index, count, selected, onSelect, output, review, words, save, onText, onUndo, onRetry, locked, lockedReason, writeMissing }: EasyReadRowProps) {
  const { t, i18n } = useLingui()
  const { focused, setFocused, holdLine } = useTypedHere(selected)
  const [changed, setChanged] = useState(false)
  const name = textName(i18n, index, count)
  const reason = reasonOf(output, item.text.trim() === "")
  const hint = t`Saves when you click away · Esc undoes typing`

  let footer
  if (output && review.isWriting(output))
    footer = (
      <StateLine>
        <BusyWords>{t`Writing…`}</BusyWords>
      </StateLine>
    )
  else if (focused && changed) footer = <StateLine>{hint}</StateLine>
  else if (save) footer = <SaveLine state={save} onUndo={onUndo} onRetry={onRetry} />
  else if (reason || (output?.manual && !focused))
    footer = (
      <ItemState
        label={label}
        output={output}
        reason={reason}
        review={review}
        copy={words}
        locked={locked}
        onMakeMissing={writeMissing.run}
        makeDisabled={writeMissing.disabled}
        makeReason={writeMissing.reason}
      />
    )
  else if (item.edited && !focused)
    footer = (
      <StateLine>
        <EditedWords />
      </StateLine>
    )
  else if (holdLine) footer = <StateLine>{focused && hint}</StateLine>

  return (
    <TextRow
      rowKey={rowKey}
      name={name}
      selected={selected}
      onSelect={onSelect}
      short={!item.shared && isShortPair(item.original, item.text)}
      source={item.original}
      footer={
        item.shared ? (
          <>
            <p className="pt-1 text-[13px] text-muted-foreground">{t`This Easy Read text is shared across sections. Saving it updates every referring section, including sections outside the current filter.`}</p>
            {footer}
          </>
        ) : (
          footer
        )
      }
    >
      <PlainText
        value={item.text}
        onCommit={(next) => onText(item.id, next)}
        onFocusChange={setFocused}
        onChangedChange={setChanged}
        ariaLabel={t`Easy Read version of ${name}`}
        placeholder={t`Not written yet`}
        disabled={locked || item.unwritten}
        disabledReason={locked ? lockedReason : undefined}
      />
    </TextRow>
  )
}
