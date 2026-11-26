import { useVariant } from "@/components/app/lab/variants"

export interface StageFailView {
  form: "notice" | "strip" | "outcome"
  marks: boolean
}

/**
 * Lab `failview` (replaces `stagefail`): "current" is today's notice with marks; "a" and "b" put the run's
 * outcome in the fixed status row (`outcome/`), always with marks.
 */
export function useStageFailView(): StageFailView {
  const view = useVariant("failview")
  if (view === "current") return { form: "notice", marks: true }
  return { form: "outcome", marks: true }
}
