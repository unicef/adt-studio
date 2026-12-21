import { memo } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { MessageDescriptor } from "@lingui/core"
import type { OutputStatus } from "@adt/types"
import type { EasyReadEntry } from "@/api/client"
import { cn } from "@/lib/utils"
import { AutoSaveText } from "../../shared/pagebypage/AutoSaveText"
import { ReviewPill } from "../../shared/review/ReviewPill"
import { textName } from "../../shared/pagebypage/itemNames"

 
export const GROWING_BOX = "field-sizing-content min-h-[40px] max-h-[264px]"

/** A card that may need attention, the same in every page-by-page step. */
export const ATTENTION_BORDER = "border-amber-300 dark:border-amber-500/60"

/** A small grey tag (Heading, Caption…), the same in every page-by-page card. */
export function KindTag({ children, shrink = false }: { children: React.ReactNode; shrink?: boolean }) {
  return (
    <span className={cn("inline-flex h-5 items-center rounded bg-muted px-1.5 text-[13px] whitespace-nowrap text-muted-foreground", shrink ? "min-w-0 shrink" : "shrink-0")}>
      {shrink ? <span className="truncate">{children}</span> : children}
    </span>
  )
}

/**
 * One text in Easy Read: the original as quiet text on the left, the Easy Read version in an always-editable
 * box on the right ("Text 26 of 27", the source id in the tooltip). Leaving the box saves a new version.
 */
export const EasyReadTextCard = memo(function EasyReadTextCard({
  label,
  entry,
  outputs,
  attention,
  writing,
  index,
  count,
  tag,
  locked,
  lockedReason,
  saved,
  saving,
  failed,
  onRetry,
  onText,
  onUndo,
}: {
  label: string
  entry: EasyReadEntry
  /** The text in develop's output review (its marks and Keep / Regenerate). */
  outputs?: readonly OutputStatus[]
  /** It may need attention: amber border. */
  attention: boolean
  /** The running update writes it again. */
  writing: boolean
  index: number
  count: number
  tag: MessageDescriptor | null
  locked: boolean
  lockedReason?: string
  saved: boolean
  saving: boolean
  failed: boolean
  onRetry: () => void
  onText: (entry: EasyReadEntry, text: string) => void
  onUndo: () => void
}) {
  const { t, i18n } = useLingui()
  const name = textName(i18n, index, count)
  return (
    <article data-text-card={entry.easyReadId} aria-label={name} className={cn("grid grid-cols-1 gap-x-6 gap-y-3 rounded-xl border bg-card px-4 pt-3 pb-1.5 @[720px]/pbp:grid-cols-2", attention && ATTENTION_BORDER)}>
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex h-6 min-w-0 items-center gap-2 text-[13px]">
          <span className="shrink-0 font-medium text-foreground" title={entry.sourceId}>
            {name}
          </span>
          <span className="shrink-0 text-muted-foreground">
            <Trans>Original</Trans>
          </span>
          {tag && <KindTag>{i18n._(tag)}</KindTag>}
        </div>
        <p className="text-[13px] leading-5 whitespace-pre-line text-muted-foreground">{entry.originalText}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex h-6 min-w-0 items-center gap-2">
          <span className="text-[13px] font-medium text-[color-mix(in_oklab,var(--chrome-hex)_85%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_70%,white)]">
            <Trans>Easy Read</Trans>
          </span>
          <ReviewPill label={label} outputs={outputs} edited={entry.source === "manual"} className="ml-auto text-muted-foreground" />
        </div>
        <AutoSaveText
          value={entry.text}
          onCommit={(next) => onText(entry, next)}
          ariaLabel={t`Easy Read version of ${name}`}
          placeholder={t`Write the Easy Read version…`}
          disabled={locked}
          disabledReason={lockedReason}
          saved={saved}
          saving={saving}
          failed={failed}
          onRetry={onRetry}
          onUndo={onUndo}
          heightClass={GROWING_BOX}
          note={writing ? <span role="status" className="text-amber-800 dark:text-amber-300">{t`Writing a new version…`}</span> : undefined}
          tone={entry.text.trim() === "" ? "missing" : "default"}
          hint={t`Saves when you click away · Esc undoes typing`}
          className={cn("min-w-0")}
        />
      </div>
    </article>
  )
})

/** A text card's placeholder. */
export function TextCardSkeleton() {
  return (
    <div aria-hidden className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-xl border bg-card px-4 pt-3 pb-1.5 @[720px]/pbp:grid-cols-2">
      <div className="flex flex-col gap-2">
        <span className="my-1.5 h-3 w-32 rounded bg-muted-foreground/15" />
        <span className="h-3 w-full rounded bg-muted" />
        <span className="h-3 w-3/4 rounded bg-muted" />
      </div>
      <div className="flex flex-col gap-2">
        <span className="my-1.5 h-3 w-20 rounded bg-muted-foreground/15" />
        <span className="h-[40px] rounded-lg bg-muted" />
        <span className="h-[18px]" />
      </div>
    </div>
  )
}
