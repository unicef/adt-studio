import { useCallback } from "react"
import { resolveSectioningStartStage } from "@/components/pipeline/stages/sectioning/SectioningLandingPage.helpers"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useBookRun } from "@/hooks/use-book-run"
import { usePages } from "@/hooks/use-pages"
import { useSplitStatus } from "@/hooks/use-parts"
import { useConsentedQueueRun } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"

export interface SectioningRun {
  run: () => void
  canRun: boolean
  hasProvider: boolean
  isRunning: boolean
  isInterrupted: boolean
}

export function useSectioningRun(label: string): SectioningRun {
  const { apiKey } = useApiKey()
  const hasProvider = useBookStructuredTextAvailability(label)
  const { stageState } = useBookRun()
  const queueRun = useConsentedQueueRun()
  const { data: pages, isLoading: pagesLoading } = usePages(label)
  const { isLoading: splitStatusLoading } = useSplitStatus(label)

  const sectioningState = stageState("sectioning")
  const extractState = stageState("extract")
  const isRunning = sectioningState === "running" || sectioningState === "queued"
  const extractCovered =
    extractState === "done" || extractState === "running" || extractState === "queued"
  const hasExtractedPages = (pages?.length ?? 0) > 0
  const isInterrupted = sectioningState === "idle" && (pages?.some((page) => page.sectionCount > 0) ?? false)
  const resolvingStoredState =
    !extractCovered && (pagesLoading || (hasExtractedPages && splitStatusLoading))
  const canRun = hasProvider && !isRunning && !resolvingStoredState

  const run = useCallback(() => {
    if (!canRun) return
    void queueRun({
      // As develop: any extracted page means Sectioning runs on it. Starting at Extract would re-extract a
      // book with pages, which the server refuses (409).
      fromStage: resolveSectioningStartStage(extractCovered, hasExtractedPages),
      toStage: "sectioning",
      apiKey,
    })
  }, [canRun, queueRun, extractCovered, hasExtractedPages, apiKey])

  return { run, canRun, hasProvider, isRunning, isInterrupted }
}
