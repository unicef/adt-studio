import { useCallback, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useBookRun } from "@/hooks/use-book-run"
import { usePages } from "@/hooks/use-pages"
import { useExtractRerun } from "@/components/pipeline/stages/extract/use-extract-rerun"

export interface ExtractRun {
  run: () => void
  canRun: boolean
  hasApiKey: boolean
  isRunning: boolean
  isInterrupted: boolean
  hasError: boolean
  /** Why nothing can start: no AI access, or step-status offers no re-run on a book that has pages, as develop says it. */
  disabledReason: string | null
  /** The offered action's name ("Finish extraction", "Replace extraction"…), or null for a first extraction. */
  label: string | null
  /** Extract again, offered beside the main action while that one only finishes the unfinished steps. */
  alternative: { label: string; run: () => void } | null
  /** Unfinished steps that can't be finished: the extraction settings changed since. */
  settingsChanged: boolean
  /** Pages, unfinished steps, and nothing that may run: why, as develop says it. */
  stuck: string | null
  /** Develop's replace confirmation; render it once where the run is offered. */
  dialog: ReactNode
}

/**
 * Extract runs go through develop's `useExtractRerun` (SPEC-0003 RAC-21–24): a book that already has pages is
 * resumed, retried or replaced (after a confirmation) as step-status offers, never re-run bare (the server refuses
 * that with 409 UNSAFE_RESUME_UNAVAILABLE). With nothing offered, `disabledReason` says why.
 */
export function useExtractRun(label: string): ExtractRun {
  const { t } = useLingui()
  const name = getStageLabelI18n("extract")
  const { hasApiKey } = useApiKey()
  const structuredText = useBookStructuredTextAvailability(label)
  const { stageState } = useBookRun()
  const rerun = useExtractRerun(label)
  const { data: pages } = usePages(label)

  const state = stageState("extract")
  const isRunning = state === "running" || state === "queued"
  const hasPages = (pages?.length ?? 0) > 0
  const isInterrupted = hasPages && state === "idle"
  const hasError = state === "error"
  const canRun = structuredText && !isRunning && !rerun.blocked

  const run = useCallback(() => {
    if (!canRun) return
    // Stay on the new Extract screen: develop's `follow` opens its own /books/… route.
    rerun.start({ follow: false })
  }, [canRun, rerun])

  const unfinished = hasPages && !isRunning && state !== "done"

  return {
    run,
    canRun,
    hasApiKey,
    isRunning,
    isInterrupted,
    hasError,
    disabledReason: rerun.blocked ? (rerun.blockedReason ?? null) : structuredText ? null : t`Set up AI access in Book settings to re-run ${name}.`,
    label: rerun.action ? rerun.label : null,
    alternative: rerun.alternative && !isRunning ? { label: rerun.alternativeLabel, run: () => void rerun.startReplace({ follow: false }) } : null,
    settingsChanged: unfinished && rerun.action === "replace",
    stuck: unfinished && rerun.blocked ? (rerun.blockedReason ?? null) : null,
    dialog: rerun.dialog,
  }
}
