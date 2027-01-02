import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api, type RunStagesOptions } from "@/api/client"
import { isFixedLayoutConfig } from "@/lib/render-strategy"
import { useBookRun } from "@/hooks/use-book-run"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useHasUnsavedChanges } from "./floating-save"
import { useStageRunConfirmation } from "./use-stage-run-confirmation"

/** What can be done about Quizzes, Glossary or Contents made before the book's last edit: Re-run makes the whole
 * stage again (with its confirmation), Keep accepts what is there for the book as it is now. */
export function useSourceGeneration(bookLabel: string, stage: string, follow: boolean) {
  const queryClient = useQueryClient()
  const { isRunning, isCancelling, queueRun } = useBookRun()
  const { apiKey } = useApiKey()
  const hasStructuredProvider = useBookStructuredTextAvailability(bookLabel)
  const { data: activeConfig } = useQuery({ queryKey: ["debug", "config", bookLabel], queryFn: () => api.getActiveConfig(bookLabel), enabled: stage === "storyboard" })
  const hasProvider = hasStructuredProvider || (stage === "storyboard" && isFixedLayoutConfig(activeConfig?.merged))
  const hasUnsavedChanges = useHasUnsavedChanges()
  const keep = useMutation({
    mutationFn: () => api.keepSourceGeneration(bookLabel, stage),
    // Step status carries the warning and the stage's completed state.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["books", bookLabel] }),
  })
  const busy = isRunning || isCancelling || hasUnsavedChanges || keep.isPending
  const confirmation = useStageRunConfirmation({ bookLabel, stage, currentStoryboard: stage === "storyboard", available: !busy && hasProvider, colorClass: "bg-amber-600 hover:bg-amber-700" })
  const rerunDisabled = busy || !hasProvider || !!confirmation.disabledReason
  const queue = (options: Pick<RunStagesOptions, "replaceManual" | "protectedReplacements" | "storyboardConsent"> = {}) =>
    queueRun({ fromStage: stage, toStage: stage, apiKey, viewAfter: follow, ...options })
  const rerun = () => {
    if (rerunDisabled) return
    void confirmation.requestRun(options => queue(options))
  }
  const keepDisabled = busy || confirmation.busy
  const runKeep = () => {
    if (!keepDisabled) keep.mutate()
  }
  return { isPending: keep.isPending, error: keep.error, runKeep, keepDisabled, rerun, rerunDisabled, confirmation, hasProvider, hasUnsavedChanges }
}
