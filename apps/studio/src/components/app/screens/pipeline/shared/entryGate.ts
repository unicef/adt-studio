import type { QueryClient } from "@tanstack/react-query"
import { api } from "@/api/client"

let bypass = false

export function skipEntryGateOnce() {
  bypass = true
}

export function consumeEntryGateSkip(): boolean {
  const skip = bypass
  bypass = false
  return skip
}

/**
 * Board card 8, option B: a book opens on the first of these that has not finished; after them, on the storyboard.
 */
const FOUNDATIONS = ["extract", "sectioning"] as const

/**
 * The stage a book opens on instead of the storyboard, or null for the storyboard: Extract until it is done (its
 * not-run screen for a new book), then Sectioning until it is done.
 */
export function entryStage(stages: Readonly<Record<string, string | undefined>>): string | null {
  return FOUNDATIONS.find((stage) => stages[stage] !== "done") ?? null
}

type StepStatus = Awaited<ReturnType<typeof api.getStepStatus>>

/**
 * The run status that decides where a book opens. Read directly when it is not cached yet: `useBookRun` cancels the
 * shared step-status query as its live stream connects, and a route waiting on that query would fail with it.
 */
export async function readEntryStatus(client: QueryClient, label: string): Promise<StepStatus> {
  return client.getQueryData<StepStatus>(["books", label, "step-status"]) ?? (await api.getStepStatus(label))
}
