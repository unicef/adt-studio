import { useState } from "react"
import { Check, LoaderCircle, TriangleAlert, WandSparkles } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { ACTION, STEP_INK } from "../../shared/bookpage/marks"
import { StateLine } from "../../shared/bookpage/TextRow"
import { useAnnounce } from "../../shared/bookpage/announce"
import { useIssueLabels } from "../review/ReviewInline"
import type { ReviewItem } from "../review/reviewState"

const TAG = "rounded-md bg-muted px-2 py-0.5 text-[12.5px] font-medium text-foreground/75"

export interface TranslationCheckProps {
  item: ReviewItem
  accepting: boolean
  acceptFailed: boolean
  disabled: boolean
  onUse: (text: string) => void
  onAccept: () => void
}

/** What the AI review found in one translation, and its suggestion (results figma round 10, "2 texts need attention"). */
export function TranslationCheck({ item, accepting, acceptFailed, disabled, onUse, onAccept }: TranslationCheckProps) {
  const { t } = useLingui()
  const labels = useIssueLabels()
  const suggestion = item.suggested_text
  return (
    <div role="group" aria-label={t`Review of this translation`} className="mt-2.5 flex flex-col gap-2 rounded-xl border border-[color-mix(in_oklab,var(--chrome-hex)_30%,var(--border))] bg-card p-3 text-[13.5px] leading-5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-0.5 inline-flex items-center gap-1.5 font-semibold text-[#a8530a] dark:text-amber-300">
          <TriangleAlert aria-hidden className="size-3.5" />
          <Trans>Needs attention</Trans>
        </span>
        {item.issue_types?.map((issue) => (
          <span key={issue} className={TAG}>
            {labels.issue(issue)}
          </span>
        ))}
        {item.severity && <span className={TAG}>{t`Severity: ${labels.severity(item.severity)}`}</span>}
      </div>
      <p dir="auto" className="whitespace-pre-wrap text-foreground/80">{item.rationale}</p>
      {suggestion ? (
        <div className="flex flex-col gap-1 rounded-lg bg-muted px-3 py-2">
          <span className="flex items-center gap-1.5 text-[13px] text-foreground/75">
            <WandSparkles aria-hidden className={cn("size-3.5", STEP_INK)} />
            <Trans>Suggested translation</Trans>
            {item.suggestion_validated && <span className="rounded-md bg-card px-1.5 text-[12.5px]">{t`Checked`}</span>}
          </span>
          <p dir="auto" className="text-[15px] leading-[22px] whitespace-pre-wrap text-foreground">{suggestion}</p>
        </div>
      ) : item.suggestion_validated === false ? (
        <p dir="auto" className="text-foreground/80">{item.suggestion_validation_rationale ?? t`No suggestion is shown because the proposed fix didn't pass its check.`}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        {suggestion && (
          <Button size="sm" variant="outline" className="h-8 rounded-lg px-3 text-[13px] font-semibold" disabled={disabled} onClick={() => onUse(suggestion)}>
            <Trans>Use suggestion</Trans>
          </Button>
        )}
        <Button size="sm" variant="ghost" className="h-8 rounded-lg px-3 text-[13px] font-semibold" disabled={disabled || accepting} onClick={onAccept}>
          {accepting && <LoaderCircle aria-hidden className="size-3.5 motion-safe:animate-spin" />}
          {t`Accept anyway`}
        </Button>
        {acceptFailed && (
          <span role="alert" className="inline-flex items-center gap-1.5 text-destructive">
            <TriangleAlert aria-hidden className="size-3.5" />
            <Trans>Not saved</Trans>
          </span>
        )}
      </div>
    </div>
  )
}

/** Under a text the review found right, or that the person accepted: why, when they ask. */
export function ReviewedLine({ item }: { item: ReviewItem }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <StateLine>
        <span className="inline-flex items-center gap-1.5">
          <Check aria-hidden className="size-3.5" />
          {item.acceptable ? <Trans>Reviewed</Trans> : <Trans>Accepted anyway</Trans>}
        </span>
        <button type="button" aria-expanded={open} className={cn(ACTION, "text-foreground")} onClick={() => setOpen(!open)}>
          {open ? <Trans>Hide reason</Trans> : <Trans>Show reason</Trans>}
        </button>
      </StateLine>
      {open && <p dir="auto" className="pt-1 text-[13.5px] leading-5 whitespace-pre-wrap text-muted-foreground">{item.rationale}</p>}
    </>
  )
}

/** The suggestion is the translation now; the review hasn't seen it yet. */
export function AppliedLine({ onUndo }: { onUndo?: () => void }) {
  const { t } = useLingui()
  useAnnounce(t`Suggestion applied and saved. Review again to check it.`)
  return (
    <StateLine>
      <span className="inline-flex items-center gap-1.5">
        <Check aria-hidden className="size-3.5" />
        <Trans>Suggestion applied and saved. Review again to check it.</Trans>
      </span>
      {onUndo && (
        <button type="button" data-stays="" className={cn(ACTION, "text-foreground")} onClick={onUndo}>
          <Trans>Undo</Trans>
        </button>
      )}
    </StateLine>
  )
}
