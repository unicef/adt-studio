import type { TaskInfoResponse } from "@/api/client"

export const GENERATE_ACTIVITY_KIND = "generate-activity"

export const STALE_TASK_MS = 30_000

export function createdSectionIndexOf(result: unknown): number | undefined {
  const toolCalls = (result as { toolCalls?: unknown } | null | undefined)?.toolCalls
  if (!Array.isArray(toolCalls)) return undefined
  for (const call of [...toolCalls].reverse()) {
    const { name, result: callResult } = (call ?? {}) as { name?: string; result?: unknown }
    if (name !== "createTemplatedActivity" && name !== "createCustomSection") continue
    const index = (callResult as { sectionIndex?: unknown } | null | undefined)?.sectionIndex
    if (typeof index === "number" && Number.isInteger(index) && index >= 0) return index
  }
  return undefined
}

export const AI_IMAGE_KIND = "image-generate"
export const AI_EDIT_KIND = "ai-edit"

/** The work whose end the canvas announces. The panel that asks for an AI edit answers for it. */
const ANNOUNCED = new Set([GENERATE_ACTIVITY_KIND, AI_IMAGE_KIND])

function isPageTask(task: TaskInfoResponse, pageId: string | null, kind?: string): boolean {
  return (kind ? task.kind === kind : ANNOUNCED.has(task.kind)) && !!pageId && task.pageId === pageId
}

export function isRunning(tasks: TaskInfoResponse[], pageId: string | null, kind: string): boolean {
  return tasks.some((task) => isPageTask(task, pageId, kind) && (task.status === "running" || task.status === "queued"))
}

export function isGenerating(tasks: TaskInfoResponse[], pageId: string | null): boolean {
  return isRunning(tasks, pageId, GENERATE_ACTIVITY_KIND)
}

export function finishedTasks<T extends TaskInfoResponse>(
  tasks: T[],
  pageId: string | null,
  status: "completed" | "failed",
  seen: Set<string>,
): T[] {
  return tasks.filter((task) => isPageTask(task, pageId) && task.status === status && !seen.has(task.taskId))
}

export function staleTaskIds(tasks: TaskInfoResponse[], now: number): string[] {
  return tasks
    .filter(
      (task) =>
        ANNOUNCED.has(task.kind) &&
        (task.status === "completed" || task.status === "failed") &&
        now - (task.completedAt ?? 0) > STALE_TASK_MS,
    )
    .map((task) => task.taskId)
}
