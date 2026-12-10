import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/client"
import { useEffectiveBasePromptModel } from "@/hooks/use-effective-base-prompt-model"
import { promptModelForSelectedModel } from "./promptModel"

/**
 * Whether this book has its own copy of a prompt ("Edited") or uses the default one.
 * Shares PromptViewer's query, so the options list and the open instruction agree
 * and nothing is fetched twice.
 */
export function usePromptOverride(promptName: string, bookLabel: string | undefined, model?: string) {
  const basePromptModel = useEffectiveBasePromptModel(bookLabel)
  const promptModelId = promptModelForSelectedModel(model, basePromptModel)
  const query = useQuery({
    queryKey: ["prompts", promptName, bookLabel, promptModelId],
    queryFn: () => api.getPrompt(promptName, bookLabel, promptModelId),
    enabled: Boolean(bookLabel),
    staleTime: 30_000,
  })
  return {
    promptModelId,
    loading: query.isLoading,
    edited: bookLabel != null && query.data?.source === "book",
  }
}
