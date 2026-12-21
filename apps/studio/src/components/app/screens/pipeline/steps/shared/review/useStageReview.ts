import { useCallback, useMemo, useState } from "react"
import type { OutputStatus, StageName } from "@adt/types"
import { stageOutputs } from "@/components/pipeline/components/OutputReview"
import { identityKey, needsAttention } from "@/components/pipeline/components/output-review/review-plan"
import { useReviewActions, type ReviewAction } from "@/components/pipeline/components/output-review/useReviewActions"
import { useOutputs } from "@/hooks/use-outputs"

const NONE: OutputStatus[] = []

/**
 * A stage's output review for its results screen: develop's data and actions (Keep, Update, Replace), plus what
 * the last action here did, read from the outputs themselves so a run that failed half way claims nothing.
 */
export function useStageReview(label: string, stage: StageName) {
  const { data } = useOutputs(label)
  const catalog = data?.outputs ?? NONE
  const outputs = useMemo(() => stageOutputs(data, stage), [data, stage])
  const affected = useMemo(() => outputs.filter(needsAttention), [outputs])
  const { plan, mutation, updating, dirty, isRunning, disabled } = useReviewActions(label, affected, catalog)
  const [last, setLast] = useState<{ action: ReviewAction; keys: Set<string> } | null>(null)

  const { mutate } = mutation
  const run = (action: ReviewAction) => {
    if (disabled) return
    const targets = action === "keep" ? plan.keep : action === "replace" ? plan.replacement : plan.update
    const own = new Set(outputs.map((output) => identityKey(output.identity)))
    setLast({ action, keys: new Set(targets.map((output) => identityKey(output.identity)).filter((key) => own.has(key))) })
    mutate(action)
  }

  // Coming back to the screen during an update: the targets are what an update would still touch.
  const targets = updating ? (last && last.action !== "keep" ? last.keys : new Set(plan.update.map((output) => identityKey(output.identity)))) : null
  const writing = affected.filter((output) => targets?.has(identityKey(output.identity)))
  const writingIds = writing.map((output) => output.identity.id).join("\n")
  const open = new Set(affected.map((output) => identityKey(output.identity)))
  const settled = last && !updating && !mutation.isPending ? [...last.keys].filter((key) => !open.has(key)).length : 0

  const byId = useMemo(() => new Map(outputs.map((output) => [output.identity.id, output])), [outputs])
  // A missing item already has its own mark ("no description yet").
  const flagged = useMemo(() => affected.filter((output) => !output.missing), [affected])
  const marks = useMemo(
    () => ({
      byId,
      attention: new Set(flagged.map((output) => output.identity.id)),
      writing: new Set(writingIds ? writingIds.split("\n") : []),
    }),
    [byId, flagged, writingIds],
  )
  const onPage = useCallback((pageId: string) => flagged.filter((output) => output.pageIds.includes(pageId)).length, [flagged])

  return {
    affected,
    plan,
    run,
    updating,
    applying: mutation.isPending && !updating,
    writing: writing.length,
    /** What the last action here settled: these items no longer need attention. */
    done: last && settled > 0 ? { action: last.action, count: settled } : null,
    error: mutation.error,
    dirty,
    isRunning,
    disabled,
    marks,
    onPage,
  }
}

export type StageReview = ReturnType<typeof useStageReview>
export type ReviewMarks = StageReview["marks"]
