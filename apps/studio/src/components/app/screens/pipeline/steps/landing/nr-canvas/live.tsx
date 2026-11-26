import { useEffect, useRef, type ReactNode } from "react"
import { Check } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useVariant } from "@/components/app/lab/variants"
import type { RunStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { STEP_NO_COUNT_HEADLINE, WAITING_LABEL, countText } from "@/components/app/screens/pipeline/runs/view/stepCopy"
import { publishResultLine, useRunHeld, type HoldStatus } from "@/components/app/screens/pipeline/runs/view/useRunHold"
import { useRunProgress, type RunProgress } from "@/components/app/screens/pipeline/runs/view/useRunProgress"
import type { NrLive } from "./model"
import { NrCount } from "./parts/Headline"

export interface NrRun {
  progress: RunProgress | null
  active: boolean
  held: HoldStatus | null
  /** Lab `runview` is a or b and the stage runs or a run view still holds it. */
  on: boolean
  phase: NrLive<unknown>["phase"]
}

/** The run state a stage model reads to fill its `live` layer. */
export function useNrRun(slug: string, override?: RunStageActivity | null): NrRun {
  const runview = useVariant("runview")
  const progress = useRunProgress(slug, override)
  const held = useRunHeld(slug)
  const active = !!progress && progress.phase !== "idle"
  const phase: NrRun["phase"] = active
    ? progress?.phase === "queued"
      ? "queued"
      : "running"
    : held === "finished"
      ? "finished"
      : held === "stopped"
        ? "stopped"
        : "running"
  return { progress, active, held, on: runview !== "current" && (active || held !== null), phase }
}

function isEmpty(value: unknown): boolean {
  return value == null || (Array.isArray(value) && value.length === 0)
}

/**
 * Holds a value still while `frozen` (a run is shown), so a refetch mid-run cannot re-pick the hero or
 * reorder the tiles. A value that was still empty when the run started is filled once.
 */
export function useFrozen<T>(value: T, frozen: boolean): T {
  const ref = useRef(value)
  if (!frozen || isEmpty(ref.current)) ref.current = value
  return ref.current
}

/** The running headline of a step: the step's own count in the stage colour, or what it is doing. */
export function StepHeadline({ progress }: { progress: RunProgress }) {
  const { i18n } = useLingui()
  const step = progress.step ?? ""
  // R13: steps that have no count of their own (Table of contents) say what they do, even when the
  // run data carries a count.
  const noCount = STEP_NO_COUNT_HEADLINE[step]
  if (noCount) return <>{i18n._(noCount)}</>
  if (progress.done == null || progress.total == null) return <>{`${progress.stepLabel}…`}</>
  const c = countText(i18n, progress.done, progress.total, progress.unit)
  switch (step) {
    case "extract":
      return <Trans><NrCount>{c}</NrCount> read.</Trans>
    case "image-filtering":
      return <Trans><NrCount>{c}</NrCount> have their pictures sorted.</Trans>
    case "image-meaningfulness":
      return <Trans><NrCount>{c}</NrCount> have their pictures checked.</Trans>
    case "image-segmentation":
      return <Trans><NrCount>{c}</NrCount> checked for pictures inside pictures.</Trans>
    case "image-cropping":
      return <Trans><NrCount>{c}</NrCount> have their pictures trimmed.</Trans>
    case "page-sectioning":
      return <Trans><NrCount>{c}</NrCount> split into parts.</Trans>
    case "web-rendering":
      return <Trans><NrCount>{c}</NrCount> built.</Trans>
    case "image-captioning":
      return <Trans><NrCount>{c}</NrCount> described.</Trans>
    case "quiz-generation":
      return <Trans><NrCount>{c}</NrCount> written.</Trans>
    case "glossary":
      return <Trans><NrCount>{c}</NrCount> read for hard words.</Trans>
    case "easy-read":
      return <Trans><NrCount>{c}</NrCount> simplified.</Trans>
    case "core-tts-catalog":
      return <Trans><NrCount>{c}</NrCount> prepared for audio.</Trans>
    case "tts":
      return <Trans><NrCount>{c}</NrCount> recorded.</Trans>
    case "word-timestamps":
      return <Trans><NrCount>{c}</NrCount> timed.</Trans>
    case "accessibility-assessment":
      return <Trans><NrCount>{c}</NrCount> checked.</Trans>
    case "catalog-translation":
      return <Trans><NrCount>{c}</NrCount> translated.</Trans>
    default:
      return <Trans><NrCount>{c}</NrCount> done.</Trans>
  }
}

/**
 * The common live layer: running headline, the queued / stopped sub-lines, and the stage's own finished
 * line and result. `promise` is the not-run headline (kept while queued or stopped).
 */
export function useBaseLive<T>(
  slug: string,
  run: NrRun,
  {
    promise,
    sub,
    finishedHeadline,
    finishedLine,
    finishedCount,
    result,
    itemDone,
  }: {
    promise: ReactNode
    sub?: ReactNode
    finishedHeadline: ReactNode
    finishedLine: string
    /** The count behind the finished line, from the refetched result; 0 means it isn't in yet (R04). */
    finishedCount?: number
    result?: NrLive<T>["result"]
    itemDone?: NrLive<T>["itemDone"]
  },
): NrLive<T> | undefined {
  const { t, i18n } = useLingui()
  // R04: a finished line is only claimed with a real count; until the result query has the data the
  // screen says "{Stage} finished." and never pairs "real result" copy with an Example card.
  const trusted = finishedCount === undefined || finishedCount > 0
  useEffect(() => publishResultLine(slug, trusted ? finishedLine : null), [slug, finishedLine, trusted])
  if (!run.on || !run.progress) return undefined
  const waiting = WAITING_LABEL[slug]
  const waitingLabel = waiting ? i18n._(waiting) : t`Not done yet`
  const base = { result, itemDone, finishedLine, waitingLabel }
  switch (run.phase) {
    case "queued": {
      const name = run.progress.waitingFor?.label ?? t`another stage`
      return { ...base, phase: "queued", headline: promise, sub: <Trans>Starts by itself when {name} finishes.</Trans> }
    }
    case "running":
      return {
        ...base,
        phase: "running",
        headline: <StepHeadline progress={run.progress} />,
        sub: sub ?? (run.progress.stepCount > 1 ? t`Step ${run.progress.stepIndex} of ${run.progress.stepCount}.` : undefined),
      }
    case "finished": {
      const neutral = t`${getStageLabelI18n(slug)} finished.`
      return {
        ...base,
        finishedLine: trusted ? finishedLine : neutral,
        phase: "finished",
        headline: trusted ? finishedHeadline : neutral,
        sub: result ? <Trans>Everything below is the real result. You can review and edit it.</Trans> : <Trans>It's done. Open the results to review everything it made.</Trans>,
      }
    }
    default:
      return { ...base, phase: "stopped", headline: promise, sub: <Trans>Stopped before it finished. Resume to finish; everything already done is kept.</Trans> }
  }
}

/** Small check on a strip / rail / map tile whose own data says it is done. */
export function DoneCheck() {
  return (
    <span className="nr-pill grid size-[1.35em] min-h-4 min-w-4 place-items-center rounded-full shadow-sm motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:fade-in motion-safe:duration-200">
      <Check className="size-[70%]" strokeWidth={3} />
    </span>
  )
}

/** "✓ Result" tag for the right hero card once the real result exists. */
export function ResultTag({ children }: { children?: ReactNode }) {
  return (
    <span className="nr-pill inline-flex items-center gap-[0.35em] rounded-full px-[0.6em] py-[0.25em] text-[max(10.5px,0.78em)] font-semibold tracking-[0.02em] whitespace-nowrap">
      <Check className="size-[1.05em]" strokeWidth={2.8} />
      {children ?? <Trans>Result</Trans>}
    </span>
  )
}

/** The last line of an Example foot: "Written when you run", or "Not written yet" while the run is on. */
export function WhenYouRun({ run }: { run: NrRun }) {
  return run.on && (run.phase === "running" || run.phase === "queued") ? <Trans>Not written yet</Trans> : <Trans>Written when you run</Trans>
}
