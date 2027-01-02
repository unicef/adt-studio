import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/client"
import { useEffectiveBasePromptModel } from "@/hooks/use-effective-base-prompt-model"
import { promptModelForSelectedModel } from "./promptModel"
import { taskPromptQueryKey } from "@/hooks/task-prompt-query"
import type { PromptViewerProps } from "./types"

/**
 * Whether this book has its own copy of a prompt ("Edited") or uses the default one.
 * Shares PromptViewer's query, so the options list and the open instruction agree
 * and nothing is fetched twice. With `read.task` the API resolves the model that task runs with, as the viewer does.
 */
export function usePromptOverride(
  promptName: string,
  bookLabel: string | undefined,
  model?: string,
  read: Pick<PromptViewerProps, "task" | "reviewContext" | "draftDefaultStrategy" | "enabled"> = {},
) {
  const basePromptModel = useEffectiveBasePromptModel(bookLabel)
  const { task, reviewContext, draftDefaultStrategy, enabled = true } = read
  const clientModelId = promptModelForSelectedModel(model, basePromptModel)
  const draftModel = model?.trim()
  const query = useQuery({
    queryKey: task && bookLabel
      ? taskPromptQueryKey(promptName, bookLabel, task, draftModel, reviewContext, draftDefaultStrategy)
      : ["prompts", promptName, bookLabel, clientModelId],
    queryFn: () => task && bookLabel
      ? api.getTaskPrompt(promptName, bookLabel, task, draftModel, reviewContext, draftDefaultStrategy)
      : api.getPrompt(promptName, bookLabel, clientModelId),
    enabled: Boolean(bookLabel) && enabled,
    staleTime: 30_000,
  })
  return {
    promptModelId: task ? query.data?.input?.model.promptModelId ?? null : clientModelId,
    loading: query.isLoading,
    edited: bookLabel != null && query.data?.source === "book",
  }
}
