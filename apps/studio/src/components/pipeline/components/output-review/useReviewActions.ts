import { useMutation, useQueryClient } from "@tanstack/react-query"
import type { OutputStatus } from "@adt/types"
import { api } from "@/api/client"
import { useApiKey } from "@/hooks/use-api-key"
import { useBookRun } from "@/hooks/use-book-run"
import { useOutputReviewRun } from "@/hooks/use-output-review-run"
import { useFloatingSaveDirtyEntries } from "../floating-save"
import { buildReviewPlan, reviewGuard, reviewRunOptions } from "./review-plan"

export type ReviewAction = "keep" | "update" | "replace"

/** Keep, Update and Replace for a set of outputs: what each would touch (`plan`) and the action itself. */
export function useReviewActions(bookLabel: string, outputs: OutputStatus[], catalog: OutputStatus[], onDone?: () => void) {
  const { apiKey } = useApiKey()
  const client = useQueryClient()
  const dirty = useFloatingSaveDirtyEntries().length > 0
  const { isRunning } = useBookRun()
  const { updating, accepted } = useOutputReviewRun(bookLabel)
  const plan = buildReviewPlan(outputs, catalog)
  const mutation = useMutation({
    mutationKey: ["books", bookLabel, "output-review"],
    mutationFn: async (action: ReviewAction) => {
      if (dirty || isRunning) return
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
    onSettled: (_data, error, action) => {
      if (error || action === "keep") return client.invalidateQueries({ queryKey: ["books", bookLabel] })
    },
  })
  return { plan, mutation, updating, dirty, isRunning, disabled: dirty || isRunning || mutation.isPending }
}
