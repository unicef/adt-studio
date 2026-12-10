/**
 * In-memory live results of an in-flight run, keyed by book label and node.
 *
 * Glossary, Quizzes and Easy Read save their output once, when the whole step
 * finishes (one version per run, never one per batch). While the step runs,
 * the runner keeps the latest partial output here so the step's GET route can
 * serve it, letting the view fill in as batches finish. Nothing here is ever
 * written to the book. Entries are removed in the runner's `finally`, after
 * the final output is saved, so readers fall back to storage without a gap.
 *
 * Routes serve a live result only while the book has no active saved output
 * for that node (a first run, or a rerun that cleared it): a rerun over saved
 * results keeps showing them until the new ones are saved.
 */
export type LiveNode = "glossary" | "quiz-generation" | "easy-read"

const live = new Map<string, unknown>()
const key = (label: string, node: LiveNode) => `${label}\u0000${node}`

export function setLiveResult(label: string, node: LiveNode, data: unknown): void {
  live.set(key(label, node), data)
}

export function clearLiveResult(label: string, node: LiveNode): void {
  live.delete(key(label, node))
}

/** The latest partial output of a running step, or null when none is running. */
export function getLiveResult<T>(label: string, node: LiveNode): T | null {
  return (live.get(key(label, node)) as T | undefined) ?? null
}
