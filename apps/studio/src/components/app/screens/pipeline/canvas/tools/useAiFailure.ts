import { useCallback } from "react"
import { useLingui } from "@lingui/react/macro"
import type { TaskInfoResponse } from "@/api/client"
import { knownErrorMessage } from "@/lib/sectioning-error"
import { causeOf } from "@/components/app/screens/pipeline/outcome/describeOutcome"

/** Why AI work on a page failed, in the person's language: `fallback` when all there is is the server's own text. */
export function useAiFailure() {
  const { t } = useLingui()
  return useCallback(
    (failure: unknown, fallback: string): string => {
      const task = failure as Partial<TaskInfoResponse> & { errorIsKnown?: boolean }
      if (task?.errorIsKnown && task.error) return task.error
      const known = knownErrorMessage(failure)
      if (known) return known
      const cause = causeOf(failure instanceof Error ? failure.message : (task?.error ?? ""))
      const what = fallback.replace(/\.$/, "")
      if (cause === "busy") return `${what}. ${t`The AI service is busy`}.`
      if (cause === "key") return `${what}. ${t`The AI key was rejected`}.`
      return fallback
    },
    [t],
  )
}
