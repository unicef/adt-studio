import { useCallback } from "react"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useBookRun } from "@/hooks/use-book-run"
import { useActiveConfig } from "@/hooks/use-debug"
import { usePages } from "@/hooks/use-pages"
import { isFixedLayoutConfig } from "@/lib/render-strategy"
import { useConsentedQueueRun } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"

export type StoryboardStartStage = "extract" | "sectioning" | "storyboard"

export interface StoryboardRun {
  run: () => void
  canRun: boolean
  /** The book has an AI provider for structured text (any provider, as develop; not only an OpenAI key), or needs none. */
  hasProvider: boolean
  hasSections: boolean
  isRunning: boolean
}

export function resolveStoryboardStartStage(
  extractCovered: boolean,
  sectioningCovered: boolean,
): StoryboardStartStage {
  if (!extractCovered) return "extract"
  if (!sectioningCovered) return "sectioning"
  return "storyboard"
}

export function useStoryboardRun(label: string, layout?: Record<string, unknown>): StoryboardRun {
  const { apiKey } = useApiKey()
  // A fixed layout is drawn from the PDF, without AI (develop's rule).
  const { data: config } = useActiveConfig(label)
  const connected = useBookStructuredTextAvailability(label)
  const hasProvider = connected || isFixedLayoutConfig(config?.merged, layout)
  const { stageState } = useBookRun()
  const queueRun = useConsentedQueueRun()
  const { data: pages, isLoading: pagesLoading } = usePages(label)

  const storyboardState = stageState("storyboard")
  const isRunning = storyboardState === "running" || storyboardState === "queued"

  const covered = (stage: "extract" | "sectioning") => {
    const state = stageState(stage)
    return state === "done" || state === "running" || state === "queued"
  }

  const hasExtractedPages = (pages?.length ?? 0) > 0
  const hasSections = (pages ?? []).some((page) => page.sectionCount > 0)
  const extractCovered = covered("extract") || hasExtractedPages
  const sectioningCovered = covered("sectioning") || hasSections
  const canRun = hasProvider && hasSections && !isRunning && !pagesLoading

  const run = useCallback(() => {
    if (!canRun) return
    void queueRun({
      fromStage: resolveStoryboardStartStage(extractCovered, sectioningCovered),
      toStage: "storyboard",
      apiKey,
    })
  }, [canRun, queueRun, extractCovered, sectioningCovered, apiKey])

  return { run, canRun, hasProvider, hasSections, isRunning }
}
