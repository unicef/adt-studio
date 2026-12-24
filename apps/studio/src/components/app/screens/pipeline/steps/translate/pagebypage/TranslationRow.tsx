import { useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { ItemState, reasonOf, type ItemStateCopy } from "../../shared/bookpage/ItemState"
import { BusyWords, ConflictLine, EditedWords, PlainText, SaveLine, StateLine, TextRow, useTypedHere } from "../../shared/bookpage/TextRow"
import { useAnnounce } from "../../shared/bookpage/announce"
import { isShortPair } from "../../shared/bookpage/shortPair"
import { textName } from "../../shared/pagebypage/itemNames"
import type { RowSave } from "../useTranslationSave"
import type { StageReview } from "../../shared/review/useStageReview"
import type { OutputStatus } from "@adt/types"
import { isUntranslated, type TranslateRow } from "../translateState"
import type { CoreTtsCatalogEntry } from "@/api/client"
import type { SpeechSaveState } from "../../speech/pagebypage/useSpeechTextSave"
import { needsAttention, type ReviewItem } from "../review/reviewState"
import { AppliedLine, ReviewedLine, TranslationCheck } from "./TranslationCheck"
import { SpokenText } from "./SpokenText"
import { rowTag } from "./placeTag"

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
  save: RowSave | undefined
  onSave: (row: TranslateRow, text: string) => void
  onUndo: (id: string) => void
  onRetry: (id: string) => void
  onResolve: (id: string, choice: "draft" | "latest") => void
  /** What the voice says for this translation, once it has been prepared for reading aloud. */
  speech?: CoreTtsCatalogEntry
  spoken?: SpeechSaveState
  onSpoken: (id: string, text: string) => void
  onSpokenUndo: (id: string) => void
  onSpokenRetry?: () => void
  /** What the AI review said about this translation, and what can be done about it. */
  check?: {
    item: ReviewItem | undefined
    /** The review item whose suggestion is this text now. */
    applied: ReviewItem | undefined
    accepting: boolean
    acceptFailed: boolean
    onUse: (row: TranslateRow, text: string) => void
    onUndoUse: (row: TranslateRow, previous: string) => void
    onAccept: (id: string) => void
  }
  locked: boolean
  lockedReason: string
  translateMissing: { run: () => void; disabled: boolean; reason?: string }
}

/** One text in Languages: the book's text in grey, its translation edited in place, and what it needs under it. */
export function TranslationRow({ label, rowKey, row, index, count, language, edited, selected, onSelect, output, review, words, save, onSave, onUndo, onRetry, onResolve, speech, spoken, onSpoken, onSpokenUndo, onSpokenRetry, check, locked, lockedReason, translateMissing }: TranslationRowProps) {
  const { t, i18n } = useLingui()
  const { focused, setFocused, holdLine } = useTypedHere(selected)
  const [changed, setChanged] = useState(false)
  const name = textName(i18n, index, count)
  // The page beside it says that a text is on the page; the others say where they come from, or an Easy Read text would read as a second copy.
  const tag = rowTag(row.id)
  const missing = isUntranslated(row)
  const reason = reasonOf(output, missing)
  const writing = !!output && review.isWriting(output)

  // The review is about the saved text: not while it is being typed, saved or written again.
  const typing = focused && changed
  const item = missing || typing || writing || save?.conflict ? undefined : check?.item
  const applied = missing || typing || save?.state === "failed" || save?.state === "saving" ? undefined : check?.applied
  const before = applied?.translated_text
  // Said once, when the person accepts it here; not for the ones accepted before.
  const accepting = useRef(false)
  if (check?.accepting) accepting.current = true
  useAnnounce(accepting.current && item && !item.acceptable && !needsAttention(item) ? t`Accepted anyway` : null)

  let footer
  if (writing)
    footer = (
      <StateLine>
        <BusyWords>{t`Translating…`}</BusyWords>
      </StateLine>
    )
  // What was typed isn't saved yet: the reason and its buttons are about the saved text, and come back after it.
  else if (typing) footer = <StateLine>{t`Saves when you click away · Esc undoes typing`}</StateLine>
  else if (save?.conflict) footer = <ConflictLine latest={save.previous} onResolve={(choice) => onResolve(row.id, choice)} />
  else if (applied && check) footer = <AppliedLine onUndo={before === undefined || locked ? undefined : () => check.onUndoUse(row, before)} />
  else if (save) footer = <SaveLine state={save.state} onUndo={() => onUndo(row.id)} onRetry={() => onRetry(row.id)} />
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
      short={!row.isImage && isShortPair(row.source, row.target)}
      source={tag ? `${i18n._(tag)}. ${row.source}` : row.source}
      footer={
        <>
          {footer}
          {item && check && (needsAttention(item) ? (
            <TranslationCheck item={item} accepting={check.accepting} acceptFailed={check.acceptFailed} disabled={locked || row.readOnly} onUse={(text) => check.onUse(row, text)} onAccept={() => check.onAccept(row.id)} />
          ) : (
            (selected || !item.acceptable) && <ReviewedLine item={item} />
          ))}
          {speech && !missing && (selected || spoken) && (
            <SpokenText entry={speech} name={name} language={language} save={spoken} onSave={onSpoken} onUndo={onSpokenUndo} onRetry={onSpokenRetry} disabled={locked || writing || !!save?.conflict} disabledReason={lockedReason} />
          )}
        </>
      }
    >
      <PlainText
        // While a clash is open the box keeps what the person wrote.
        value={save?.conflict ? save.text : row.target}
        onCommit={(next) => onSave(row, next)}
        onFocusChange={setFocused}
        onChangedChange={setChanged}
        ariaLabel={t`Translation of ${name}`}
        placeholder={t`Not translated yet`}
        disabled={locked || row.readOnly || !!save?.conflict}
        disabledReason={save?.conflict ? t`Resolve conflicting edits before saving` : lockedReason}
        lang={language}
      />
    </TextRow>
  )
}
