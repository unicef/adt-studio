import type { CSSProperties } from "react"
import { ArrowRight, Check } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { RunFinishedSlot } from "./RunMeter"
import { REVIEW_LABEL } from "./stepCopy"

const PRIMARY =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-semibold text-white transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[color:var(--run-hex)] focus-visible:ring-offset-2 focus-visible:outline-none"

function useReviewLabel(slug: string): string | null {
  const { i18n } = useLingui()
  const review = REVIEW_LABEL[slug]
  return review ? i18n._(review) : null
}

/** Spotlight: the run slot once the run is done — the result, a full bar, and Review. */
export function RunFinishedPanel({ slug, hex, result, onReview }: { slug: string; hex: string; result: string; onReview: () => void }) {
  const review = useReviewLabel(slug)
  const style = { "--run-hex": hex } as CSSProperties
  return (
    <RunFinishedSlot
      hex={hex}
      result={result}
      actions={
        <span style={style} className="flex min-w-0 items-center gap-2">
          <button type="button" data-run-primary onClick={onReview} className={PRIMARY} style={{ background: hex }}>
            {review ?? <Trans>Review</Trans>}
            <ArrowRight aria-hidden className="size-3.5" />
          </button>
        </span>
      }
    />
  )
}

/** Results: the finished state of the 52 px status row. */
export function RunFinishedRow({ slug, hex, result, onReview }: { slug: string; hex: string; result: string; onReview?: () => void }) {
  const review = useReviewLabel(slug)
  return (
    <div style={{ "--run-hex": hex } as CSSProperties} className="flex h-[52px] items-center gap-3 rounded-xl border bg-card px-3.5">
      <Check aria-hidden className="size-4 shrink-0 text-[color:var(--run-hex)]" strokeWidth={2.8} />
      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">{result}</span>
      {onReview && (
        <button type="button" data-run-primary onClick={onReview} className={PRIMARY} style={{ background: hex }}>
          {review ?? <Trans>Review</Trans>}
          <ArrowRight aria-hidden className="size-3.5" />
        </button>
      )}
    </div>
  )
}
