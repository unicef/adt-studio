import { useCallback } from "react"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useBookRun } from "@/hooks/use-book-run"
import { usePages } from "@/hooks/use-pages"
import { useConsentedQueueRun } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"

export interface ExtractRun {
  run: () => void
  canRun: boolean
  hasApiKey: boolean
  isRunning: boolean
  isInterrupted: boolean
  hasError: boolean
}

export function useExtractRun(label: string): ExtractRun {
  const { apiKey, hasApiKey } = useApiKey()
  const structuredText = useBookStructuredTextAvailability(label)
  const { stageState } = useBookRun()
  const queueRun = useConsentedQueueRun()
  const { data: pages } = usePages(label)

  const state = stageState("extract")
  const isRunning = state === "running" || state === "queued"
  const hasPages = (pages?.length ?? 0) > 0
  const isInterrupted = hasPages && state === "idle"
  const hasError = state === "error"
  const canRun = structuredText && !isRunning

  const run = useCallback(() => {
    if (!canRun) return
    void queueRun({ fromStage: "extract", toStage: "extract", apiKey })
  }, [canRun, queueRun, apiKey])

  return { run, canRun, hasApiKey, isRunning, isInterrupted, hasError }
}
