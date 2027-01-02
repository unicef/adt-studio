import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import type { ReasoningEffort, TaskModelsResponse } from "@adt/types"
import { api } from "@/api/client"
import { toast } from "@/components/ui/sonner"
import { refreshModelChoiceReads, useModelChoiceErrorMessage } from "../modelChoices"

export const TASK_MODELS_QUERY_KEY = ["task-models"] as const

export interface TaskModelChange {
  id: string
  model?: string | null
  reasoningEffort?: ReasoningEffort | null
}

export interface TaskModelsSave {
  changes: TaskModelChange[]
  defaultReasoningEffort?: ReasoningEffort | null
}

export interface TaskModelsState {
  data: TaskModelsResponse | undefined
  inherited?: TaskModelsResponse
  isLoading: boolean
  isError: boolean
  isSaving: boolean
  save: (save: TaskModelsSave) => void
}

export function useTaskModels(): TaskModelsState {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: TASK_MODELS_QUERY_KEY,
    queryFn: api.getTaskModels,
  })

  const errorMessage = useModelChoiceErrorMessage()
  const mutation = useMutation({
    mutationFn: async ({ changes, defaultReasoningEffort }: TaskModelsSave) => {
      let latest: TaskModelsResponse | undefined
      if (defaultReasoningEffort !== undefined) {
        // A Settings model choice: sent with the revision this screen loaded.
        latest = await api.updateDefaultReasoningEffort(defaultReasoningEffort, query.data?.choices.revision ?? 0)
      }
      for (const { id, ...change } of changes) {
        latest = await api.updateTaskModel(id, change)
      }
      return latest
    },
    onSuccess: async (saved) => {
      if (saved && "choices" in saved) queryClient.setQueryData(TASK_MODELS_QUERY_KEY, saved)
      await Promise.all([
        refreshModelChoiceReads(queryClient),
        queryClient.invalidateQueries({ queryKey: ["global-config"] }),
        // Prompt reads resolve their model from these pins (a book editor's
        // task read inherits them), as the default-model writer also refreshes.
        queryClient.invalidateQueries({ queryKey: ["prompts"] }),
        queryClient.invalidateQueries({ queryKey: ["debug", "config"] }),
      ])
      toast.success(t`Task models updated.`)
    },
    onError: async (error) => {
      await refreshModelChoiceReads(queryClient)
      toast.error(errorMessage(error, t`Unable to update the task models.`))
    },
  })

  return {
    data: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    isSaving: mutation.isPending,
    save: (save) => mutation.mutate(save),
  }
}
