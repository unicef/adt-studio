import { useLingui } from "@lingui/react/macro"
import type { StageName } from "@adt/types"
import { useBookRun, type StepProgress } from "@/hooks/use-book-run"
import { useOptionalStageActivity, useRunActivity, type RunStageActivity } from "../useRunActivity"
import { STEP_METER_LABEL, STEP_UNIT, type ProgressUnit } from "./stepCopy"

export type RunPhase = "idle" | "queued" | "running" | "cancelling"

/**
 * One stage's run as the meter shows it: the running step, its own `done of total` (never a percent of
 * the whole stage), the step's position, and what a queued stage waits for. Only what the app really
 * knows while it runs (see the running-states spec §1).
 */
export interface RunProgress {
  slug: string
  hex: string
  phase: RunPhase
  step?: string
  stepLabel: string
  /** 1-based position of the (first) running step; `stepIndexEnd` > `stepIndex` when two run together. */
  stepIndex: number
  stepIndexEnd: number
  stepCount: number
  done?: number
  total?: number
  unit?: ProgressUnit
  waitingFor?: { slug: string; label: string }
  failedCount: number
}

const COUNT = /(\d+)\s*\/\s*(\d+)/

function countsOf(raw: StepProgress | undefined, text: string | undefined): { done: number; total: number } | null {
  if (raw?.totalPages && raw.totalPages > 0 && raw.page != null) return { done: Math.min(raw.page, raw.totalPages), total: raw.totalPages }
  const match = text?.match(COUNT)
  if (!match) return null
  const total = Number(match[2])
  return total > 0 ? { done: Math.min(Number(match[1]), total), total } : null
}

function failedCountOf(errors: readonly (string | undefined)[]): number {
  return errors.reduce((sum, error) => {
    if (!error) return sum
    const match = error.match(/(\d+)\s+pages?/)
    return sum + (match ? Number(match[1]) : 1)
  }, 0)
}

export function progressFromActivity(
  activity: RunStageActivity | null,
  options: {
    stepProgress?: (step: string) => StepProgress | undefined
    isCancelling: boolean
    running: readonly RunStageActivity[]
    stepLabel: (step: string, fallback: string) => string
  },
): RunProgress | null {
  if (!activity) return null
  const phase: RunPhase = !activity.isActive ? "idle" : activity.state === "queued" ? "queued" : options.isCancelling ? "cancelling" : "running"
  const steps = activity.steps
  const runningIndexes = steps.flatMap((step, index) => (step.state === "running" ? [index] : []))
  const current = activity.current
  const currentIndex = current ? steps.findIndex((step) => step.name === current.name) : -1
  const counts = current ? countsOf(options.stepProgress?.(current.name), current.progress) : null
  const waitingFor = phase === "queued" ? options.running.find((stage) => stage.slug !== activity.slug && stage.state === "running") : undefined
  return {
    slug: activity.slug,
    hex: activity.hex,
    phase,
    step: current?.name,
    // The meters add their own "…"; the stage's running label already ends with one.
    stepLabel: current ? options.stepLabel(current.name, current.label) : activity.runningLabel.replace(/\s*(\.\.\.|…)$/, ""),
    stepIndex: Math.max(1, currentIndex + 1),
    stepIndexEnd: Math.max(currentIndex + 1, ...runningIndexes.map((index) => index + 1)),
    stepCount: steps.length,
    done: counts?.done,
    total: counts?.total,
    unit: current ? STEP_UNIT[current.name] : undefined,
    waitingFor: waitingFor ? { slug: waitingFor.slug, label: waitingFor.label } : undefined,
    failedCount: phase === "idle" ? 0 : failedCountOf(steps.map((step) => step.error)),
  }
}

/** The run progress of a pipeline stage, or of a given activity (Accessibility check runs as a task). */
export function useRunProgress(stage: string, override?: RunStageActivity | null): RunProgress | null {
  const { i18n } = useLingui()
  const run = useBookRun()
  const all = useRunActivity()
  const own = useOptionalStageActivity(stage as StageName)
  const activity = override ?? own
  return progressFromActivity(activity, {
    stepProgress: run.stepProgress,
    isCancelling: run.isCancelling,
    running: all.activeStages,
    stepLabel: (step, fallback) => {
      const descriptor = STEP_METER_LABEL[step]
      return descriptor ? i18n._(descriptor) : fallback
    },
  })
}
