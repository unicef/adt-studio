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
