import { useLingui } from "@lingui/react/macro"
import { useBookTasks } from "@/hooks/use-book-tasks"

/** The AI work that writes a page: develop keeps the page still while one of these is on. */
const PAGE_TASKS = new Set(["ai-edit", "re-render", "layout-mirror", "generate-activity", "image-generate"])

/** Why the page can't be edited now, or null. An edit made meanwhile would be refused, or written over. */
export function useCanvasLock({
  label,
  pageId,
  storyboardRunning,
  rebuilding,
}: {
  label: string
  pageId: string | null
  storyboardRunning: boolean
  rebuilding: boolean
}): string | null {
  const { t } = useLingui()
  const { runningTasks } = useBookTasks(label)
  if (storyboardRunning) return t`Wait for the storyboard to finish building`
  const kinds = runningTasks.filter((task) => task.pageId === pageId && PAGE_TASKS.has(task.kind)).map((task) => task.kind)
  if (kinds.includes("generate-activity")) return t`Wait for the activity to finish generating`
  return rebuilding || kinds.length > 0 ? t`Wait for the current operation to finish.` : null
}
