let bypass = false

export function skipEntryGateOnce() {
  bypass = true
}

export function consumeEntryGateSkip(): boolean {
  const skip = bypass
  bypass = false
  return skip
}

/** Stages the lab's `entry=gated` sends a book to until they are done; after them the book opens on the storyboard. */
const GATED_FOUNDATIONS = ["extract", "sectioning"] as const

/**
 * The stage a book opens on instead of the storyboard, or null for the storyboard. A book whose Extract
 * hasn't finished opens on Extract (its not-run screen for a new book); lab `entry=gated` also holds it on
 * Sectioning until that is done.
 */
export function entryStage(stages: Readonly<Record<string, string | undefined>>, entry: "current" | "gated"): string | null {
  const gate = entry === "gated" ? GATED_FOUNDATIONS : (["extract"] as const)
  return gate.find((stage) => stages[stage] !== "done") ?? null
}
