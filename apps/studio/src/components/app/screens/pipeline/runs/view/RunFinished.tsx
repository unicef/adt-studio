import type { CSSProperties } from "react"
import { ArrowRight, Check } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { useNextStep } from "@/components/app/screens/pipeline/shared/useNextStep"
import { cn } from "@/lib/utils"
import { RunFinishedSlot } from "./RunMeter"
import { REVIEW_LABEL } from "./stepCopy"

const PRIMARY =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-semibold text-white transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[color:var(--run-hex)] focus-visible:ring-offset-2 focus-visible:outline-none"
const QUIET =
  "inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-[12.5px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-[color:var(--run-hex)] focus-visible:outline-none"

function useFinishedActions(label: string, slug: string, onReview: () => void) {
  const { i18n } = useLingui()
  const next = useNextStep(label, slug)
  const review = REVIEW_LABEL[slug]
  return {
    review: review ? i18n._(review) : null,
    next,
    onReview,
  }
}

/** Spotlight: the run slot once the run is done — the result, a full bar, Review and a quiet Next. */
export function RunFinishedPanel({ label, slug, hex, result, onReview }: { label: string; slug: string; hex: string; result: string; onReview: () => void }) {
  const actions = useFinishedActions(label, slug, onReview)
  const style = { "--run-hex": hex } as CSSProperties
  return (
    <RunFinishedSlot
      hex={hex}
      result={result}
      actions={
        <span style={style} className="flex min-w-0 items-center gap-2">
          <button type="button" data-run-primary onClick={onReview} className={PRIMARY} style={{ background: hex }}>
            {actions.review ?? <Trans>Review</Trans>}
            <ArrowRight aria-hidden className="size-3.5" />
          </button>
          {actions.next && (
            <button type="button" onClick={actions.next.open} className={cn(QUIET, "min-w-0")}>
              <span className="truncate">
                <Trans>Next: {actions.next.name}</Trans>
              </span>
            </button>
          )}
        </span>
      }
    />
  )
}

/** Results / Fill-in: the finished state of the 52 px status row. */
export function RunFinishedRow({ label, slug, hex, result, onReview }: { label: string; slug: string; hex: string; result: string; onReview?: () => void }) {
  const actions = useFinishedActions(label, slug, onReview ?? (() => {}))
  return (
    <div style={{ "--run-hex": hex } as CSSProperties} className="flex h-[52px] items-center gap-3 rounded-xl border bg-card px-3.5">
      <Check aria-hidden className="size-4 shrink-0 text-[color:var(--run-hex)]" strokeWidth={2.8} />
      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">{result}</span>
      {onReview && (
        <button type="button" data-run-primary onClick={onReview} className={PRIMARY} style={{ background: hex }}>
          {actions.review ?? <Trans>Review</Trans>}
          <ArrowRight aria-hidden className="size-3.5" />
        </button>
      )}
      {actions.next && (
        <button type="button" onClick={actions.next.open} className={QUIET}>
          <Trans>Next: {actions.next.name}</Trans>
          <ArrowRight aria-hidden className="size-3.5" />
        </button>
      )}
    </div>
  )
}
