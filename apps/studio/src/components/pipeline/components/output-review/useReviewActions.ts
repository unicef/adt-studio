import { useMutation, useQueryClient } from "@tanstack/react-query"
import type { OutputStatus } from "@adt/types"
import { api } from "@/api/client"
import { useApiKey } from "@/hooks/use-api-key"
import { useBookRun } from "@/hooks/use-book-run"
import { useOutputReviewRun } from "@/hooks/use-output-review-run"
import { useFloatingSaveDirtyEntries } from "../floating-save"
import { buildReviewPlan, reviewGuard, reviewRunOptions } from "./review-plan"

export type ReviewAction = "keep" | "update" | "replace"
/** An action on all the set's outputs, or on some of them only (one text's own "Translate again"). */
export type ReviewRequest = ReviewAction | { action: ReviewAction; only: OutputStatus[] }
export const reviewActionOf = (request: ReviewRequest): ReviewAction => (typeof request === "string" ? request : request.action)

/** Keep, Update and Replace for a set of outputs: what each would touch (`plan`) and the action itself. */
export function useReviewActions(bookLabel: string, outputs: OutputStatus[], catalog: OutputStatus[], onDone?: () => void) {
  const { apiKey } = useApiKey()
  const client = useQueryClient()
  const dirty = useFloatingSaveDirtyEntries().length > 0
  const { isRunning } = useBookRun()
  const { updating, active, accepted } = useOutputReviewRun(bookLabel)
  const all = buildReviewPlan(outputs, catalog)
  const mutation = useMutation({
    mutationKey: ["books", bookLabel, "output-review"],
    mutationFn: async (request: ReviewRequest) => {
      if (dirty || isRunning) return
      const action = reviewActionOf(request)
      const plan = typeof request === "string" ? all : buildReviewPlan(request.only, catalog, true)
      if (action === "keep") {
        for (const output of plan.keep) {
          await api.reviewOutput(bookLabel, { ...reviewGuard(output), action: output.protected ? "keep" : "checked" })
        }
        return
      }
      const targets = action === "replace" ? plan.replacement : plan.update
      if (!targets.length) return
      const run = await api.runStages(bookLabel, apiKey, reviewRunOptions(targets, action === "replace"))
      await accepted(run.id)
    },
    onSuccess: onDone,
    // Generation admission has not published anything yet. The run boundary
    // refreshes outputs; acceptance and rejected/partial actions refresh now.
    onSettled: (_data, error, request) => {
      if (error || reviewActionOf(request) === "keep") return client.invalidateQueries({ queryKey: ["books", bookLabel] })
    },
  })
  return { plan: all, mutation, updating, active, dirty, isRunning, disabled: dirty || isRunning || mutation.isPending }
}
