import { useCallback } from "react"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useBookRun } from "@/hooks/use-book-run"

/**
 * Generate/regenerate Easy Read through the normal stage runner so the run
 * shows up in the bottom-left progress like every other stage. The easy-read
 * stage is gated on `easy_read.enabled`, so make sure it is on before queueing.
 *
 * `updateBookConfig` replaces the whole config.yaml, so spread the existing
 * config rather than sending a partial — otherwise other overrides (output
 * languages, editing language, …) would be wiped.
 */
export function useRunEasyRead(bookLabel: string) {
  const { apiKey } = useApiKey()
  const hasStructuredTextProvider = useBookStructuredTextAvailability(bookLabel)
  const { isRunning, queueRun } = useBookRun()
  const { data: bookConfigData, refetch } = useBookConfig(bookLabel)
  const updateConfig = useUpdateBookConfig()

  const runEasyRead = useCallback(async () => {
    if (!hasStructuredTextProvider || isRunning) return
    // The save replaces the whole config: never build it on one that hasn't been read.
    const saved = bookConfigData ?? (await refetch()).data
    if (!saved) return
    const currentConfig = { ...saved.config } as Record<string, unknown>
    const existingEasyRead =
      currentConfig.easy_read && typeof currentConfig.easy_read === "object"
        ? { ...(currentConfig.easy_read as Record<string, unknown>) }
        : {}
    if (existingEasyRead.enabled !== true) {
      currentConfig.easy_read = { ...existingEasyRead, enabled: true }
      await updateConfig.mutateAsync({ label: bookLabel, config: currentConfig })
    }
    queueRun({ fromStage: "easy-read", toStage: "easy-read", apiKey })
  }, [apiKey, hasStructuredTextProvider, isRunning, bookConfigData, refetch, bookLabel, updateConfig, queueRun])

  return { runEasyRead, hasStructuredTextProvider, isRunning }
}
