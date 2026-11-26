import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { takeRunStartedHere } from "./useRunHold"
import { Check, Circle, Loader2, X } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"
import { cn } from "@/lib/utils"
import { RunMeterBar } from "./RunMeterBar"
import { countText } from "./stepCopy"
import { useRunMilestones } from "./useRunMilestones"
import type { RunProgress } from "./useRunProgress"

export type RunMeterShape = "slot" | "row" | "card"

const CANCEL =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-red-500/60 px-3 text-[12.5px] font-medium text-red-700 transition-colors hover:bg-red-500/10 disabled:cursor-default disabled:opacity-60 dark:text-red-300"

function Dot({ queued }: { queued: boolean }) {
  return queued ? (
    <Circle aria-hidden className="size-2.5 shrink-0 text-muted-foreground" strokeWidth={3} />
  ) : (
    <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-[color:var(--run-hex)] motion-safe:animate-[pulse_1.6s_ease-in-out_infinite]" />
  )
}

/**
 * The one progress element of a running stage (running-states spec §2.1), in three shapes: `slot` (the
 * Spotlight run slot, 88 px), `row` (the 52 px status row of results screens) and `card` (the Fill-in
 * aside on wide screens). Owns the progressbar, the polite live region and the focus target; Cancel is
 * never the first focus, so a second Enter cannot stop the run.
 */
export function RunMeter({
  label,
  progress,
  shape,
  onCancel,
  hint,
  autoFocus = false,
  aside,
}: {
  label: string
  progress: RunProgress
  shape: RunMeterShape
  onCancel?: () => void
  /** Line 3 hint (defaults to the generic "usually a few minutes" line). */
  hint?: ReactNode
  autoFocus?: boolean
  /** Card shape: extra content under the step list ("While you wait"). */
  aside?: ReactNode
}) {
  const { t, i18n } = useLingui()
  const nav = usePipelineNavigation(label)
  const groupRef = useRef<HTMLDivElement>(null)
  const announcement = useRunMilestones(progress)
  const queued = progress.phase === "queued"
  const stopping = progress.phase === "cancelling"
  const hasCount = progress.done != null && progress.total != null
  const count = hasCount ? countText(i18n, progress.done ?? 0, progress.total ?? 0, progress.unit) : null
  const waitingName = progress.waitingFor?.label ?? t`another stage`
  const title = queued ? t`Waiting for ${waitingName}` : stopping ? t`Stopping…` : `${progress.stepLabel}…`
  const stepText =
    progress.stepCount > 1
      ? progress.stepIndexEnd > progress.stepIndex
        ? t`Step ${progress.stepIndex} and ${progress.stepIndexEnd} of ${progress.stepCount}`
        : t`Step ${progress.stepIndex} of ${progress.stepCount}`
      : null
  const hintText = queued ? (
    <Trans>Starts by itself when {waitingName} finishes.</Trans>
  ) : (
    hint ?? <Trans>Usually a few minutes. You can work in other stages meanwhile.</Trans>
  )

  // R08: focus moves to the meter only when the run was started from this screen (not when the user
  // opens a stage that is already running); the flag is read once, when the meter appears.
  const [focusOnMount] = useState(() => autoFocus && takeRunStartedHere(progress.slug))
  useEffect(() => {
    if (!focusOnMount) return
    const active = document.activeElement
    if (!active || active === document.body || active.closest("[data-landing-root],[data-run-start]")) groupRef.current?.focus({ preventScroll: true })
  }, [focusOnMount])

  const openWaiting = () => {
    const slug = progress.waitingFor?.slug
    if (!slug) return
    if (slug === "storyboard") nav.openWorkspace()
    else nav.openStep(slug)
  }

  const action = queued ? (
    progress.waitingFor ? (
      <button type="button" onClick={openWaiting} className="shrink-0 rounded-sm text-[12.5px] font-medium text-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-[color:var(--run-hex)] focus-visible:outline-none">
        <Trans>See {getStageLabelI18n(progress.waitingFor.slug)}</Trans>
      </button>
    ) : null
  ) : onCancel ? (
    <button type="button" onClick={onCancel} disabled={stopping} className={CANCEL}>
      {stopping ? <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" /> : <X aria-hidden className="size-3.5" />}
      {stopping ? <Trans>Stopping…</Trans> : <Trans>Cancel</Trans>}
    </button>
  ) : null

  const failed =
    progress.failedCount > 0 ? (
      <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11.5px] font-medium text-amber-800 dark:text-amber-200">
        {t`${plural(progress.failedCount, { one: "# page failed", other: "# pages failed" })}`}
      </span>
    ) : null

  const bar = (
    <div
      role="progressbar"
      aria-label={title}
      aria-valuemin={0}
      aria-valuemax={hasCount ? progress.total : undefined}
      aria-valuenow={hasCount ? progress.done : undefined}
      aria-valuetext={count ?? title}
    >
      <RunMeterBar done={progress.done} total={progress.total} queued={queued} frozen={stopping} />
    </div>
  )
  const live = (
    <p aria-live="polite" className="sr-only">
      {announcement}
    </p>
  )
  const style = { "--run-hex": progress.hex } as CSSProperties

  if (shape === "row")
    return (
      <div ref={groupRef} data-run-meter="" role="group" aria-label={title} tabIndex={-1} style={style} className="flex h-[52px] items-center gap-3 rounded-xl border bg-card px-3.5 outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--run-hex)]">
        <Dot queued={queued} />
        <span className="min-w-0 shrink truncate text-[13px] font-semibold text-foreground">{title}</span>
        {count && <span className="shrink-0 font-mono text-[12px] text-foreground/80 tabular-nums">{count}</span>}
        <div className="w-[clamp(80px,14%,220px)] shrink-0">{bar}</div>
        <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">
          {stepText && `${stepText} · `}
          {hintText}
        </span>
        {failed}
        {action}
        {live}
      </div>
    )

  if (shape === "card")
    return (
      <div ref={groupRef} data-run-meter="" role="group" aria-label={title} tabIndex={-1} style={style} className="flex flex-col gap-3 rounded-2xl border bg-card p-5 outline-none">
        <span className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
          <Dot queued={queued} />
          <span className="truncate">{title}</span>
        </span>
        {hasCount ? (
          <p className="font-semibold tracking-tight text-foreground tabular-nums">
            <span className="text-[34px] leading-none">{t`${progress.done ?? 0} of ${progress.total ?? 0}`}</span>
          </p>
        ) : (
          <p className="text-[14px] text-muted-foreground">{stepText}</p>
        )}
        {bar}
        <p className="text-[12.5px] leading-snug text-muted-foreground">
          {stepText && hasCount && `${stepText} · `}
          {hintText}
        </p>
        <div className="flex items-center justify-between gap-2">
          {failed}
          {action}
        </div>
        {aside}
        {live}
      </div>
    )

  return (
    <div ref={groupRef} data-run-meter="" role="group" aria-label={title} tabIndex={-1} style={style} className="-mx-2 flex h-[88px] flex-col justify-between rounded-lg px-2 outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--run-hex)]/50">
      <div className="flex h-9 items-center gap-2.5">
        <Dot queued={queued} />
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-foreground">{title}</span>
        {count && <span className="shrink-0 font-mono text-[12.5px] text-foreground/80 tabular-nums">{count}</span>}
      </div>
      {bar}
      <div className="flex h-10 items-center gap-3">
        <p className="line-clamp-2 min-w-0 flex-1 text-[11.5px] leading-snug text-muted-foreground">
          {stepText && `${stepText} · `}
          {hintText}
        </p>
        {failed}
        {action}
      </div>
      {live}
    </div>
  )
}

/** The finished line in the same shapes: result, a full bar, and the buttons. */
export function RunFinishedSlot({ hex, result, actions }: { hex: string; result: ReactNode; actions: ReactNode }) {
  return (
    <div style={{ "--run-hex": hex } as CSSProperties} className="flex h-[88px] flex-col justify-between">
      <div className="flex h-9 items-center gap-2.5">
        <Check aria-hidden className="size-4 shrink-0 text-[color:var(--run-hex)]" strokeWidth={2.8} />
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-foreground">{result}</span>
      </div>
      <RunMeterBar complete />
      <div className="flex h-10 items-center gap-3">{actions}</div>
    </div>
  )
}
