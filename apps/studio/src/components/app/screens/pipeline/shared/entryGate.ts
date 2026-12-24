import type { QueryClient } from "@tanstack/react-query"
import { api, type BookSummary } from "@/api/client"
import { isStageNotNeeded } from "./notNeeded"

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
export function entryStage(stages: Readonly<Record<string, string | undefined>>, book?: Pick<BookSummary, "workingSource">): string | null {
  // An imported ADT never runs them: it opens on its storyboard.
  return FOUNDATIONS.find((stage) => stages[stage] !== "done" && !isStageNotNeeded(book, stage)) ?? null
}

/** The book, to know whether it was imported. A book just imported is not in the cached list yet. When it can't be read, the run status decides alone. */
export async function readEntryBook(client: QueryClient, label: string): Promise<Pick<BookSummary, "workingSource"> | undefined> {
  return (
    client.getQueryData<BookSummary[]>(["books"])?.find((book) => book.label === label) ??
    client.getQueryData<BookSummary>(["books", label]) ??
    (await api.getBook(label).catch(() => undefined))
  )
}

type StepStatus = Awaited<ReturnType<typeof api.getStepStatus>>

/**
 * The run status that decides where a book opens. Read directly when it is not cached yet: `useBookRun` cancels the
 * shared step-status query as its live stream connects, and a route waiting on that query would fail with it.
 */
export async function readEntryStatus(client: QueryClient, label: string): Promise<StepStatus> {
  return client.getQueryData<StepStatus>(["books", label, "step-status"]) ?? (await api.getStepStatus(label))
}
