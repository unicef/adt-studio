import type { CSSProperties } from "react"
import { Loader2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { StageName } from "@adt/types"
import { useBookRun } from "@/hooks/use-book-run"
import { useOptionalStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { countText } from "@/components/app/screens/pipeline/runs/view/stepCopy"
import { useRunMilestones } from "@/components/app/screens/pipeline/runs/view/useRunMilestones"
import { useRunProgress, type RunProgress } from "@/components/app/screens/pipeline/runs/view/useRunProgress"

/** The step's run while it goes (null when idle). */
export function useHeaderRun(slug: string): RunProgress | null {
  const own = useOptionalStageActivity(slug as StageName)
  const progress = useRunProgress(slug, own)
  return progress && progress.phase !== "idle" ? progress : null
}

/** What a run really redoes, when the screen knows it: "Describing 3 pictures", and how many items it leaves. */
export interface RunWork {
  making: string
  current: number
}

/**
 * The running meter of the page-by-page header (results figma round 10, RS4 / Header meter): in the rerun
 * button's slot, a 16 px ring, "Describing… 12 of 36 pages", a divider and Cancel. Results keep streaming in
 * below, so nothing moves.
 */
export function HeaderMeter({ progress, work, compact = false }: { progress: RunProgress; work?: RunWork | null; compact?: boolean }) {
  const { t, i18n } = useLingui()
  const { cancelRun } = useBookRun()
  const announcement = useRunMilestones(progress)
  const queued = progress.phase === "queued"
  const stopping = progress.phase === "cancelling"
  const hasCount = progress.done != null && progress.total != null
  const count = hasCount ? countText(i18n, progress.done ?? 0, progress.total ?? 0, progress.unit) : null
  const waitingName = progress.waitingFor?.label ?? t`another stage`
  const title = queued ? t`Waiting for ${waitingName}` : stopping ? t`Stopping…` : (work?.making ?? t`${progress.stepLabel}…`)
  // The pages the server goes through say little when most of them have nothing to redo.
  const rest = work ? (work.current > 0 ? t`${work.current} already up to date` : null) : count
  return (
    <div
      data-run-meter=""
      role="progressbar"
      aria-label={title}
      aria-valuemin={0}
      aria-valuemax={hasCount ? progress.total : undefined}
      aria-valuenow={hasCount ? progress.done : undefined}
      aria-valuetext={count ?? title}
      style={{ "--run-hex": progress.hex } as CSSProperties}
      // Compact (the header at its narrowest): no verb; the ring, the count and Cancel stay, the title gives the sentence.
      title={compact ? [title, rest].filter(Boolean).join(" · ") : undefined}
      className="inline-flex h-8 shrink-0 items-center gap-2 rounded-md border bg-background pr-1 pl-2.5 text-[13px] whitespace-nowrap"
    >
      <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-[color:var(--run-hex)] motion-reduce:animate-none" />
      {(!compact || !count || queued) && <span className="font-medium text-foreground">{title}</span>}
      {compact
        ? count && !queued && <span className="font-medium text-foreground tabular-nums">{t`${progress.done} of ${progress.total}`}</span>
        : rest && !queued && !stopping && <span className="text-muted-foreground tabular-nums">{work ? `· ${rest}` : rest}</span>}
      <span aria-hidden className="h-4 w-px bg-border" />
      <button
        type="button"
        onClick={cancelRun}
        disabled={stopping || queued}
        className="h-6 rounded px-2 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
      >
        <Trans>Cancel</Trans>
      </button>
      <span aria-live="polite" className="sr-only">
        {announcement}
      </span>
    </div>
  )
}

/** The 2 px line in the stage colour along the header's bottom rule while the step runs. */
export function HeaderProgressLine({ progress }: { progress: RunProgress }) {
  const known = progress.done != null && progress.total != null && progress.total > 0
  const width = known ? `${Math.max(2, Math.min(100, ((progress.done ?? 0) / (progress.total ?? 1)) * 100))}%` : "100%"
  return (
    <span aria-hidden className="pointer-events-none absolute right-0 -bottom-px left-0 h-0.5 overflow-hidden">
      <span
        className="block h-full transition-[width] duration-200 ease-out motion-reduce:transition-none"
        style={{ width, background: progress.hex, opacity: known ? 1 : 0.4 }}
      />
    </span>
  )
}
