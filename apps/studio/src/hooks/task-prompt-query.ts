import type { QueryClient } from "@tanstack/react-query"
import type { PromptTask } from "@/api/client"

/**
 * A book task's prompt read (SPEC-0011 C2). Keyed by the unsaved model field
 * it previews (`undefined` when its editor has no model field: the persisted
 * config is read); the executed prompt also depends on book config the key does
 * not name (an inherited Translation model, the default), so every book config
 * save and prompt mutation invalidates these reads. A Visual Review strategy
 * context (`reviewContext`, empty for the default strategy) and its unsaved
 * default render strategy (`draftDefaultStrategy`) are further key parts.
 */
export const taskPromptQueryKey = (promptName: string, bookLabel: string, task: PromptTask, draftModel: string | undefined, reviewContext?: string, draftDefaultStrategy?: string) =>
  reviewContext === undefined
    ? ["prompts", promptName, bookLabel, "task", task, draftModel] as const
    : draftDefaultStrategy === undefined
      ? ["prompts", promptName, bookLabel, "task", task, draftModel, reviewContext] as const
      : ["prompts", promptName, bookLabel, "task", task, draftModel, reviewContext, draftDefaultStrategy] as const

export const isTaskPromptQuery = (bookLabel: string) => ({ queryKey }: { queryKey: readonly unknown[] }) =>
  queryKey[0] === "prompts" && queryKey[2] === bookLabel && queryKey[3] === "task"

export function invalidateTaskPromptReads(queryClient: QueryClient, bookLabel: string | undefined) {
  if (!bookLabel) return Promise.resolve()
  return queryClient.invalidateQueries({ queryKey: ["prompts"], predicate: isTaskPromptQuery(bookLabel) })
}
