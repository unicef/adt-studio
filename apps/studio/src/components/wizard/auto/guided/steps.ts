/** Guided's four steps, in order. */
export const STEPS = ["upload", "reading", "check", "create"] as const
export type StepId = (typeof STEPS)[number]

export type StepFacts = {
  ready: boolean
  read: boolean
  run: "saving" | "extracting" | "done" | "failed" | null
  checkAt: string
}

/** A failed set-up is like none: the book can still change, so an Edit from the summary opens Check again. */
export function stepAt({ ready, read, run, checkAt }: StepFacts): StepId {
  if (!ready) return "upload"
  if (!read) return "reading"
  return (run && run !== "failed") || checkAt === "name" ? "create" : "check"
}

export function stepShown(view: StepId | null, at: StepId): StepId {
  return view && STEPS.indexOf(view) < STEPS.indexOf(at) ? view : at
}
