
export interface StageFailView {
  form: "notice" | "strip" | "outcome"
  marks: boolean
}

/**
 * How a stage shows a failed run: the run's outcome in the fixed status row (`outcome/`), always with marks.
 */
export function useStageFailView(): StageFailView {
  return { form: "outcome", marks: true }
}
