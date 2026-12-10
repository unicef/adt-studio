import type { QueryClient } from "@tanstack/react-query"
import { api } from "@/api/client"
import type { StepDialogLevels } from "./stepLevels"

/**
 * Puts a step's options back to the defaults for this book: removes the config keys
 * the step owns from the book config (a new config version, so it can be rolled back)
 * and drops the book's own copies of the step's AI instructions (kept in Versions).
 */
export async function restoreStepDefaults(
  queryClient: QueryClient,
  label: string,
  levels: Pick<StepDialogLevels, "configKeys" | "prompts">,
): Promise<void> {
  const { config } = await api.getBookConfig(label)
  const owned = levels.configKeys.filter((key) => key in config)
  if (owned.length > 0) {
    const next: Record<string, unknown> = { ...config }
    for (const key of owned) delete next[key]
    await api.updateBookConfig(label, next)
  }

  await Promise.all(
    levels.prompts.map(async (name) => {
      const prompt = await api.getPrompt(name, label, null).catch(() => null)
      if (prompt?.source === "book") await api.resetPrompt(name, null, label)
    }),
  )

  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["book-config", label] }),
    queryClient.invalidateQueries({ queryKey: ["debug"] }),
    queryClient.invalidateQueries({ queryKey: ["validation", "catalog", label] }),
    queryClient.invalidateQueries({ queryKey: ["prompts"] }),
    queryClient.invalidateQueries({ queryKey: ["prompt-versions"] }),
  ])
}

/** Whether the book has anything of its own to restore for this step. */
export async function hasStepOverrides(
  label: string,
  levels: Pick<StepDialogLevels, "configKeys" | "prompts">,
): Promise<boolean> {
  const { config } = await api.getBookConfig(label)
  if (levels.configKeys.some((key) => key in config)) return true
  const prompts = await Promise.all(
    levels.prompts.map((name) => api.getPrompt(name, label, null).catch(() => null)),
  )
  return prompts.some((prompt) => prompt?.source === "book")
}
