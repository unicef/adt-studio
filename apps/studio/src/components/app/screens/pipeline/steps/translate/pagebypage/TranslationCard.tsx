import { memo } from "react"
import { Languages } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { OutputStatus } from "@adt/types"
import { cn } from "@/lib/utils"
import { AutoSaveText } from "../../shared/pagebypage/AutoSaveText"
import { ReviewPill } from "../../shared/review/ReviewPill"
import { textName } from "../../shared/pagebypage/itemNames"
import { ATTENTION_BORDER, GROWING_BOX, KindTag } from "../../easy-read/pagebypage/EasyReadTextCard"
import { isUntranslated, type TranslateRow } from "../translateState"
import { languageName } from "../languageName"
import { placeTag } from "./placeTag"

/** A text row: border, 12 px corners, two equal halves 24 px apart (results figma round 9). */
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
export const ROW = "grid grid-cols-1 gap-x-6 gap-y-3 rounded-xl border bg-card px-4 pt-3 pb-1.5 @[720px]/pbp:grid-cols-2"

/**
 * One text in Languages, as a full-width row (results figma round 9, like Easy Read): on the left "Text 38 of
 * 41" (the id in the tooltip), the place tag and the book text as quiet text; on the right the language and
 * the translation in an always-editable box. A text not translated yet is tinted and has Translate inside
 * the box (it fills in every missing text, keeping translations and edits).
 */
export const TranslationCard = memo(function TranslationCard({
  label,
  row,
  outputs,
  attention,
  writing,
  index,
  count,
  language,
  edited,
  locked,
  lockedReason,
  saved,
  saving,
  onSave,
  onUndo,
  translateMissing,
}: {
  label: string
  row: TranslateRow
  /** The translation in develop's output review (its marks and Keep / Regenerate). */
  outputs?: readonly OutputStatus[]
  /** It may need attention: amber border. */
  attention: boolean
  /** The running update writes it again. */
  writing: boolean
  index: number
  count: number
  language: string
  edited: boolean
  locked: boolean
  lockedReason?: string
  saved: boolean
  saving: boolean
  onSave: (row: TranslateRow, text: string) => void
  onUndo: (id: string) => void
  translateMissing: { run: () => void; disabled: boolean; reason?: string }
}) {
  const { t, i18n } = useLingui()
  const name = textName(i18n, index, count)
  const tag = placeTag(row.id)
  const missing = isUntranslated(row)
  return (
    <article data-text-card={row.id} aria-label={name} className={cn(ROW, attention && ATTENTION_BORDER)}>
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex h-6 min-w-0 items-center gap-2 text-[13px]">
          <span className="shrink-0 font-medium text-foreground" title={row.id}>
            {name}
          </span>
          {tag && <KindTag>{i18n._(tag)}</KindTag>}
        </div>
        <p dir="auto" className="text-[13px] leading-5 whitespace-pre-line text-muted-foreground">
          {row.source}
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex h-6 min-w-0 items-center gap-2">
          <span className="truncate text-[13px] font-medium text-[color-mix(in_oklab,var(--chrome-hex)_85%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_70%,white)]">
            {languageName(language, i18n.locale)}
          </span>
          <ReviewPill label={label} outputs={outputs} edited={edited && !missing} className="ml-auto text-muted-foreground" />
        </div>
        <AutoSaveText
          value={row.target}
          onCommit={(next) => onSave(row, next)}
          ariaLabel={t`Translation of ${name}`}
          placeholder={t`Not translated yet`}
          disabled={locked || row.readOnly}
          disabledReason={lockedReason}
          saved={saved}
          saving={saving}
          onUndo={() => onUndo(row.id)}
          heightClass={GROWING_BOX}
          note={writing ? <span role="status" className="text-amber-800 dark:text-amber-300">{t`Translating it…`}</span> : undefined}
          tone={missing ? "missing" : "default"}
          lang={language}
          hint={t`Saves when you click away · Esc undoes typing`}
          inset={
            missing ? (
              <button
                type="button"
                onClick={translateMissing.run}
                disabled={translateMissing.disabled || locked}
                title={translateMissing.reason ?? t`Translates only the texts that aren't translated yet. Your translations and edits are kept.`}
                className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border bg-card px-2.5 text-[13px] font-medium text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
              >
                <Languages aria-hidden className="size-3.5" />
                <Trans>Translate</Trans>
              </button>
            ) : undefined
          }
        />
      </div>
    </article>
  )
})

/** A translation row's placeholder (the same boxes as a loaded row). */
export function TranslationCardSkeleton() {
  return (
    <div aria-hidden className={ROW}>
      <div className="flex flex-col gap-1.5">
        <span className="flex h-6 items-center">
          <span className="h-3 w-32 rounded bg-muted-foreground/15" />
        </span>
        <span className="h-3 w-full rounded bg-muted" />
        <span className="h-3 w-3/4 rounded bg-muted" />
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="flex h-6 items-center">
          <span className="h-3 w-16 rounded bg-muted-foreground/15" />
        </span>
        <span className="h-[40px] rounded-lg bg-muted" />
        <span className="h-[18px]" />
      </div>
    </div>
  )
}
