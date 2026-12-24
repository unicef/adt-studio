import { Trans, useLingui } from "@lingui/react/macro"
import type { CoreTtsCatalogEntry } from "@/api/client"
import type { SpeechSaveState } from "../../speech/pagebypage/useSpeechTextSave"
import { PlainText, SaveLine } from "../../shared/bookpage/TextRow"

/**
 * What the voice says for a translation, edited where the translation is (develop's speech text under each row): empty
 * means it is read as written. The same save as Read aloud's.
 */
export function SpokenText({
  entry,
  name,
  language,
  save,
  onSave,
  onUndo,
  onRetry,
  disabled,
  disabledReason,
}: {
  entry: CoreTtsCatalogEntry
  name: string
  language: string
  save?: SpeechSaveState
  onSave: (id: string, text: string) => void
  onUndo: (id: string) => void
  onRetry?: () => void
  disabled: boolean
  disabledReason: string
}) {
  const { t } = useLingui()
  const reworded = entry.speechText !== null && entry.speechText !== entry.displayText
  return (
    <div className="mt-2 border-t border-foreground/10 pt-2">
      <p className="text-[13px] leading-5 text-muted-foreground">
        <Trans>Read aloud as</Trans>
      </p>
      <PlainText
        value={reworded ? (entry.speechText ?? "") : ""}
        onCommit={(next) => {
          // An empty box reads the text as written.
          const text = next.trim() ? next : entry.displayText
          if (text !== (entry.speechText ?? entry.displayText)) onSave(entry.id, text)
        }}
        ariaLabel={t`What the voice says for ${name}`}
        placeholder={t`Read as written`}
        disabled={disabled}
        disabledReason={disabledReason}
        lang={language}
      />
      {save && <SaveLine state={save === "undoing" ? "saving" : save} onUndo={() => onUndo(entry.id)} onRetry={onRetry} />}
    </div>
  )
}
