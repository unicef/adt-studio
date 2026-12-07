/** Guided's four steps, in order. */
export const STEPS = ["upload", "reading", "check", "create"] as const
export type StepId = (typeof STEPS)[number]

/** What the flow knows, for working out its step. */
export type StepFacts = {
  /** A readable PDF is chosen, and the drop zone has shown it is fine. */
  ready: boolean
  /** The engine has read the book. */
  read: boolean
  /** The last Set up's status (none yet: null). */
  run: "saving" | "extracting" | "done" | "failed" | null
  /** Check's screen on view ("name" is the summary, shown as step 4). */
  checkAt: string
}

/**
 * The step the flow is at. The summary is step 4, Set up: reaching it (or a set-up that is under
 * way or done) leaves Check. A failed set-up is like none: the book can still change, so an Edit
 * from the summary opens Check again.
 */
export function stepAt({ ready, read, run, checkAt }: StepFacts): StepId {
  if (!ready) return "upload"
  if (!read) return "reading"
  return (run && run !== "failed") || checkAt === "name" ? "create" : "check"
}

/** The step on screen: one already passed that the user opened from the stepper, else the step the flow is at. */
export function stepShown(view: StepId | null, at: StepId): StepId {
  return view && STEPS.indexOf(view) < STEPS.indexOf(at) ? view : at
}
