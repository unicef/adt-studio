import { useCallback, type ReactNode } from "react"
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
  /** Why nothing can start on a book that has pages (step-status offers no re-run), as develop says it. */
  disabledReason: string | null
  /** The offered action's name ("Finish extraction", "Replace extraction"…), or null for a first extraction. */
  label: string | null
  /** Develop's replace confirmation; render it once where the run is offered. */
  dialog: ReactNode
}

/**
 * Extract runs go through develop's `useExtractRerun` (SPEC-0003 RAC-21–24): a book that already has pages is
 * resumed, retried or replaced (after a confirmation) as step-status offers, never re-run bare (the server refuses
 * that with 409 UNSAFE_RESUME_UNAVAILABLE). With nothing offered, `disabledReason` says why.
 */
export function useExtractRun(label: string): ExtractRun {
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

  return {
    run,
    canRun,
    hasApiKey,
    isRunning,
    isInterrupted,
    hasError,
    disabledReason: rerun.blocked ? (rerun.blockedReason ?? null) : null,
    label: rerun.action ? rerun.label : null,
    dialog: rerun.dialog,
  }
}
