import { useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { ItemState, reasonOf, type ItemStateCopy } from "../../shared/bookpage/ItemState"
import { BusyWords, EditedWords, PlainText, SaveLine, StateLine, TextRow, useTypedHere, type SaveState } from "../../shared/bookpage/TextRow"
import { textName } from "../../shared/pagebypage/itemNames"
import type { StageReview } from "../../shared/review/useStageReview"
import type { OutputStatus } from "@adt/types"
import { isUntranslated, type TranslateRow } from "../translateState"
import { entryPlace } from "../entryPlace"
import { placeTag } from "./placeTag"

/** Two texts this short sit side by side on one line. */
const SHORT = 26

export function isShortPair(row: Pick<TranslateRow, "source" | "target" | "isImage">): boolean {
  return !row.isImage && row.source.length <= SHORT && row.target.length <= SHORT && !/\n/.test(row.source + row.target)
}

export interface TranslationRowProps {
  label: string
  rowKey: string
  row: TranslateRow
  index: number
  count: number
  language: string
  /** The person wrote it. */
  edited: boolean
  selected: boolean
  onSelect: (key: string) => void
  output: OutputStatus | undefined
  review: StageReview
  words: ItemStateCopy
  save: SaveState
  onSave: (row: TranslateRow, text: string) => void
  onUndo: (id: string) => void
  onRetry: (id: string) => void
  locked: boolean
  lockedReason: string
  translateMissing: { run: () => void; disabled: boolean; reason?: string }
}

/** One text in Languages: the book's text in grey, its translation edited in place, and what it needs under it. */
export function TranslationRow({ label, rowKey, row, index, count, language, edited, selected, onSelect, output, review, words, save, onSave, onUndo, onRetry, locked, lockedReason, translateMissing }: TranslationRowProps) {
  const { t, i18n } = useLingui()
  const { focused, setFocused, holdLine } = useTypedHere(selected)
  const [changed, setChanged] = useState(false)
  const name = textName(i18n, index, count)
  // The page beside it says that a text is on the page; the others say where they come from.
  const place = entryPlace(row.id).kind
  const tag = place === "page-text" || place === "easy-read" ? null : placeTag(row.id)
  const missing = isUntranslated(row)
  const reason = reasonOf(output, missing)
  const writing = !!output && review.isWriting(output)

  let footer
  if (writing)
    footer = (
      <StateLine>
        <BusyWords>{t`Translating…`}</BusyWords>
      </StateLine>
    )
  // What was typed isn't saved yet: the reason and its buttons are about the saved text, and come back after it.
  else if (focused && changed) footer = <StateLine>{t`Saves when you click away · Esc undoes typing`}</StateLine>
  else if (save) footer = <SaveLine state={save} onUndo={() => onUndo(row.id)} onRetry={() => onRetry(row.id)} />
  else if (reason || (output?.manual && !focused))
    footer = (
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
  else if (edited && !missing && !focused)
    footer = (
      <StateLine>
        <EditedWords />
      </StateLine>
    )
  else if (holdLine) footer = <StateLine>{focused && t`Saves when you click away · Esc undoes typing`}</StateLine>

  return (
    <TextRow
      rowKey={rowKey}
      name={name}
      selected={selected}
      onSelect={onSelect}
      short={isShortPair(row)}
      source={tag ? `${i18n._(tag)}. ${row.source}` : row.source}
      footer={footer}
    >
      <PlainText
        value={row.target}
        onCommit={(next) => onSave(row, next)}
        onFocusChange={setFocused}
        onChangedChange={setChanged}
        ariaLabel={t`Translation of ${name}`}
        placeholder={t`Not translated yet`}
        disabled={locked || row.readOnly}
        disabledReason={lockedReason}
        lang={language}
      />
    </TextRow>
  )
}
