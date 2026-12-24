import { Trans, useLingui } from "@lingui/react/macro"
import { Archive, Check, FileStack, Link2, LoaderCircle, Send, X, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { BookPublishRunController, PublishChecklistState } from "@/hooks/use-book-publication"
import { formatElapsed } from "@/lib/elapsed"
import { cn } from "@/lib/utils"
import { publishFailureAction, publishFailureTitle } from "@/components/pipeline/stages/publish/PublishErrorNotice"
import { CancelControl } from "@/components/pipeline/stages/publish/run/CancelControl"
import { PublishCountLabel } from "@/components/pipeline/stages/publish/run/PublishBigSlot"
import { PublishLiveRegion } from "@/components/pipeline/stages/publish/run/PublishLiveRegion"
import { ELAPSED_VISIBLE_AFTER_MS } from "@/components/pipeline/stages/publish/run/PublishStatusBand"
import { formatCount } from "@/components/pipeline/stages/publish/run/publish-format"
import { PUBLISH_STEP_COPY } from "@/components/pipeline/stages/publish/run/publish-steps"
import { usePublishAggregate } from "@/components/pipeline/stages/publish/run/progress/usePublishAggregate"
import { usePublishAnnouncer } from "@/components/pipeline/stages/publish/run/progress/usePublishAnnouncer"
import { usePublishStall } from "@/components/pipeline/stages/publish/run/progress/usePublishStall"
import { takeoverDetail, takeoverHeading } from "@/components/pipeline/stages/publish/run/takeover-copy"
import { failureBody } from "./failureWords"
import { Block, Note, PanelTitle, PRIMARY, QUIET, Small } from "./parts"

export interface RunPanelProps {
  run: BookPublishRunController
  title: string
  /** The version readers keep while an update runs. */
  fromVersion: number | null
  elapsedMs: number
}

/** A share or an update on its way: how far it is, its four steps and the way to stop it. */
export function RunPanel({ run, title, fromVersion, elapsedMs }: RunPanelProps) {
  const { t, i18n } = useLingui()
  const { percent } = usePublishAggregate(run)
  const { stall } = usePublishStall(run)
  const announcement = usePublishAnnouncer(run, { title })
  const at = run.stepStates.findIndex((state) => state === "running")
  const step = at >= 0 ? PUBLISH_STEP_COPY[at] : null
  const stepTitle = step ? i18n._(step.title) : ""
  const counted = run.progress !== null && run.progress.total > 0
  const sent = formatCount(run.progress?.done ?? 0, i18n.locale)
  const outOf = formatCount(run.progress?.total ?? 0, i18n.locale)
  const done = run.status === "done"
  const number = Math.max(at + 1, 1)
  const steps = PUBLISH_STEP_COPY.length
  const clock = <span className="tabular-nums">{formatElapsed(elapsedMs)}</span>
  return (
    <div data-testid="sharing-run" className="flex flex-col">
      <Block className="gap-1">
        <PanelTitle>{takeoverHeading({ run, title, fromVersion })}</PanelTitle>
        <Small>{takeoverDetail({ run, title, fromVersion })}</Small>
      </Block>
      <Block className="gap-3">
        <p className="text-[40px] leading-[1.15] font-semibold tracking-tight text-foreground tabular-nums">
          {counted && run.progress ? <PublishCountLabel progress={run.progress} locale={i18n.locale} /> : done ? <Trans>Getting your link ready…</Trans> : <Trans>Step {number} of {steps}</Trans>}
        </p>
        <div
          role="progressbar"
          aria-label={t`How far the sharing is`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={done ? t`Sharing finished.` : counted ? t`${stepTitle} — ${sent} of ${outOf}` : t`${stepTitle} — still working`}
          className="h-2 overflow-hidden rounded-full bg-indigo-100 dark:bg-indigo-400/20"
        >
          <div className="h-full rounded-full bg-indigo-600 transition-[width] duration-400 ease-out motion-reduce:transition-none dark:bg-indigo-400" style={{ width: `${percent}%` }} />
        </div>
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <Small>
            {stall !== "moving" ? (
              <Trans>Still working — large books can take a few minutes.</Trans>
            ) : elapsedMs >= ELAPSED_VISIBLE_AFTER_MS ? (
              <Trans>{clock} elapsed · usually 1 to 5 minutes</Trans>
            ) : (
              <Trans>usually 1 to 5 minutes</Trans>
            )}
          </Small>
          {!done && <CancelControl onCancel={run.reset} align="end" emphasis="primary" />}
        </div>
      </Block>
      <Steps states={run.stepStates} />
      <Small className="pt-1">
        <Trans>You can leave this page. It keeps going, and a note tells you when it ends.</Trans>
      </Small>
      <PublishLiveRegion {...announcement} />
    </div>
  )
}

/** The run that didn't finish: where it stopped, why in plain words, and what to do next. */
export function FailedPanel({ run, title, fromVersion, hasLink }: Omit<RunPanelProps, "elapsedMs"> & { hasLink: boolean }) {
  const first = run.kind === "publish"
  const { failure } = run
  return (
    <div data-testid="sharing-failed" className="flex flex-col">
      <Block className="gap-1">
        <PanelTitle>{takeoverHeading({ run, title, fromVersion })}</PanelTitle>
        <Small>{takeoverDetail({ run, title, fromVersion })}</Small>
      </Block>
      <Block>
        <Steps states={run.stepStates} />
        <div role="alert">
          <Note
            tone="bad"
            icon={X}
            title={failure ? publishFailureTitle(failure) : <Trans>Sharing couldn't finish</Trans>}
            body={failure ? failureBody(failure) : <Trans>Sharing stopped before it finished. Trying again is safe.</Trans>}
            actions={failure ? publishFailureAction(failure) : undefined}
          />
        </div>
      </Block>
      <div className="flex flex-wrap items-center gap-2 pt-4">
        <Button className={cn(PRIMARY, "h-10 px-5 text-[14px]")} onClick={run.retry}>
          <Trans>Try again</Trans>
        </Button>
        <Button variant="ghost" className={cn(QUIET, "h-10 px-3.5")} onClick={run.reset}>
          {hasLink ? <Trans>Back to the link</Trans> : first ? <Trans>Change how you share</Trans> : <Trans>Back</Trans>}
        </Button>
      </div>
    </div>
  )
}

const STEP_ICON: readonly LucideIcon[] = [FileStack, Archive, Send, Link2]

function Steps({ states }: { states: readonly PublishChecklistState[] }) {
  const { i18n, t } = useLingui()
  const said: Record<PublishChecklistState, string> = { done: t`Done`, running: t`In progress`, error: t`Didn't finish`, pending: t`Not started` }
  return (
    <ol aria-label={t`Sharing steps`} className="flex list-none flex-col gap-3.5 py-4">
      {PUBLISH_STEP_COPY.map((step, index) => {
        const state = states[index] ?? "pending"
        const Own = STEP_ICON[index] ?? Link2
        const Icon = state === "done" ? Check : state === "running" ? LoaderCircle : state === "error" ? X : Own
        return (
          <li key={step.id} data-step-state={state} aria-current={state === "running" ? "step" : undefined} className="flex items-start gap-3">
            <span
              aria-hidden
              className={cn(
                "grid size-7 shrink-0 place-items-center rounded-full",
                state === "done"
                  ? "bg-emerald-600 text-white"
                  : state === "error"
                    ? "bg-destructive text-white"
                    : state === "running"
                      ? "border border-indigo-400 bg-indigo-50 text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300"
                      : "border text-muted-foreground",
              )}
            >
              <Icon className={cn("size-3.5", state === "running" && "motion-safe:animate-spin")} strokeWidth={2.4} />
            </span>
            <span className="flex min-w-0 flex-col pt-1">
              <span className={cn("text-[14px] leading-5", state === "pending" ? "text-muted-foreground" : "font-semibold text-foreground")}>
                {i18n._(step.title)}
                <span className="sr-only">, {said[state]}</span>
              </span>
              {state === "running" && <span className="text-[13px] leading-5 text-muted-foreground">{i18n._(step.detail)}</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
