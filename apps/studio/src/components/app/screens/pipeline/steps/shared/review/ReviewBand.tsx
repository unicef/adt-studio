import { useState, type ReactNode } from "react"
import { AlertCircle, CircleCheck, Loader2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { identityKey } from "@/components/pipeline/components/output-review/review-plan"
import { reviewStatus } from "@/components/pipeline/components/output-review/review-status"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { StageReview } from "./useStageReview"

/** The step's own words for its items ("3 descriptions"). */
export interface ReviewCopy {
  count: (count: number) => string
  updating: (count: number) => string
  updated: (count: number) => string
  kept: (count: number) => string
  /** After an update that left edits alone ("Your edit on page 3 was kept: …"). */
  editsKept: () => string | null
}

const SHELL = "mb-3 flex shrink-0 flex-col gap-1 rounded-xl border px-3.5 py-2.5 text-xs"
const AMBER = "border-amber-200 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10"
const GREEN = "border-emerald-200 bg-emerald-50 dark:border-emerald-500/40 dark:bg-emerald-500/10"

/**
 * Output review above a step's results (board card 12, S1–S5): develop's Keep, Update and Replace for the
 * items that may need attention. Nothing to review and nothing just done: no band.
 */
export function ReviewBand({ review, copy, only, onOnly }: { review: StageReview; copy: ReviewCopy; only: boolean; onOnly: (only: boolean) => void }) {
  const { t } = useLingui()
  const [confirming, setConfirming] = useState(false)
  const { affected, plan, updating, done, disabled } = review
  const error = review.error && (
    <p role="alert" className="text-red-700 dark:text-red-400">
      <Trans>Some items could not be updated. The list has been refreshed; completed changes are kept.</Trans> {review.error.message}
    </p>
  )

  if (updating) {
    const waiting = affected.length - review.writing
    return (
      <Band tone={AMBER} icon={<Loader2 aria-hidden className="size-5 text-amber-600 motion-safe:animate-spin" />} title={copy.updating(review.writing)}>
        {waiting > 0 && (
          <span className="mr-4 text-[13px] text-muted-foreground">
            <Trans>{waiting} still to review</Trans>
          </span>
        )}
        <Button size="sm" variant="secondary" className="h-8 text-xs" disabled>
          <Trans>Updating…</Trans>
        </Button>
        <Line>{t`Updates are running. You can continue reviewing the book.`}</Line>
      </Band>
    )
  }

  if (affected.length === 0) {
    if (!done && !error) return null
    if (!done) return <div className={cn(SHELL, AMBER)}>{error}</div>
    const kept = done.action === "keep"
    return (
      <Band
        tone={GREEN}
        icon={<CircleCheck aria-hidden className="size-5 fill-emerald-600 text-white" />}
        title={kept ? t`Kept as they are` : t`Up to date`}
      >
        <span className="text-[13px] text-muted-foreground">{kept ? copy.kept(done.count) : copy.updated(done.count)}</span>
      </Band>
    )
  }

  const countOf = (status: ReturnType<typeof reviewStatus>) => affected.filter((output) => reviewStatus(output) === status).length
  const issues = [
    { key: "update", label: t`Out of sync`, count: countOf("update") },
    { key: "review", label: t`Needs review`, count: countOf("review") },
    { key: "warning", label: t`Warnings`, count: countOf("warning") },
    { key: "missing", label: t`Missing`, count: countOf("missing") },
  ].filter((issue) => issue.count > 0)
  const count = plan.replace.length
  const canUpdate = plan.update.length > 0
  const updated = done && done.action !== "keep" ? copy.updated(done.count) : null
  return (
    <Band tone={AMBER} icon={<AlertCircle aria-hidden className="size-5 fill-amber-500 text-amber-500 [&>:not(circle)]:stroke-white" />} title={t`May need attention`}>
      <span className="text-[13px] text-muted-foreground">{copy.count(affected.length)}</span>
      <span className="mr-4 flex items-center gap-1">
        {issues.map((issue) => (
          <span key={issue.key} className="rounded-full bg-white px-2 py-0.5 text-[12px] font-medium text-amber-800 dark:bg-transparent dark:text-amber-300">
            {issue.label} <span className="tabular-nums">{issue.count}</span>
          </span>
        ))}
      </span>
      <Button size="sm" variant="ghost" className="h-8 text-xs" aria-pressed={only} onClick={() => onOnly(!only)}>
        {only ? <Trans>Show all</Trans> : <Trans>Review items</Trans>}
      </Button>
      {plan.keep.length > 0 && (
        <Button size="sm" variant="outline" className="h-8 text-xs" disabled={disabled} onClick={() => review.run("keep")}>
          <Trans>Keep all existing content</Trans>
        </Button>
      )}
      {canUpdate && (
        <Button
          size="sm"
          className="h-8 border border-amber-600 bg-amber-500 text-xs text-amber-950 shadow-sm hover:bg-amber-400"
          disabled={disabled}
          onClick={() => review.run("update")}
        >
          <Trans>Update all</Trans>
        </Button>
      )}
      {!canUpdate && count > 0 && (
        <Button size="sm" variant="ghost" className="h-8 text-xs" disabled={disabled} aria-expanded={confirming} onClick={() => setConfirming(!confirming)}>
          <Trans>Replace edits…</Trans>
        </Button>
      )}
      <Line>
        {updated ? (
          <>
            {updated} {copy.editsKept()}
          </>
        ) : (
          <>
            {canUpdate && <Trans>Updates preserve manual edits.</Trans>} {plan.keep.length > 0 && <Trans>Keep accepts existing content without regenerating it.</Trans>}
          </>
        )}
      </Line>
      {review.dirty && <Line>{t`Save or cancel your draft before reviewing outputs.`}</Line>}
      {review.isRunning && <Line>{t`Updates are running. You can continue reviewing the book.`}</Line>}
      {review.applying && <Line>{t`Applying changes…`}</Line>}
      {confirming && !canUpdate && count > 0 && (
        <div className="mt-1 flex w-full flex-col gap-2 rounded-lg border bg-card p-3">
          <p>
            <Trans>Regenerate and replace {count} protected items? This replaces the edits listed below and updates their affected outputs.</Trans>
          </p>
          <ul className="max-h-32 list-disc overflow-auto pl-4 text-muted-foreground">
            {plan.replace.map((output) => (
              <li key={identityKey(output.identity)}>{output.text || output.sourceText || output.identity.id}</li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => {
                setConfirming(false)
                review.run("replace")
              }}
            >
              <Trans>Regenerate and replace edits</Trans>
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              <Trans>Cancel</Trans>
            </Button>
          </div>
        </div>
      )}
      {error}
    </Band>
  )
}

function Band({ tone, icon, title, children }: { tone: string; icon: ReactNode; title: ReactNode; children: ReactNode }) {
  const { t } = useLingui()
  return (
    <section aria-label={t`Content updates`} data-review-band="" className={cn(SHELL, tone)}>
      <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
        {icon}
        <span role="status" className="text-sm font-semibold">
          {title}
        </span>
        {children}
      </div>
    </section>
  )
}

function Line({ children }: { children: ReactNode }) {
  return <p className="w-full text-muted-foreground">{children}</p>
}
