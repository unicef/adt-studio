import type { StageReview } from "../../shared/review/useStageReview"

const NOTHING = { current: 0, redo: 0, waiting: 0, works: false }

/** People add the videos, so there is no AI result to review: the list under the page only says what has no video. */
export const NO_REVIEW: StageReview = {
  ready: true,
  scope: "",
  issues: new Map(),
  plan: { update: [], keep: [], replace: [], replacement: [], sourceStages: [] },
  updates: 0,
  keeps: 0,
  byKey: new Map(),
  rerun: NOTHING,
  nothingToRun: false,
  recheck: async () => false,
  runWork: null,
  isWriting: () => false,
  planOf: () => NO_REVIEW.plan,
  run: () => {},
  updating: false,
  applying: false,
  writing: 0,
  done: null,
  error: null,
  dirty: false,
  isRunning: false,
  disabled: true,
}
