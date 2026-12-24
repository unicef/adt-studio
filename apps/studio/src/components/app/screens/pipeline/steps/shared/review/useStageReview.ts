import { useCallback, useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { OutputKind, OutputStatus, StageName } from "@adt/types"
import { stageOutputs } from "@/components/pipeline/components/OutputReview"
import { buildReviewPlan, identityKey, needsAttention } from "@/components/pipeline/components/output-review/review-plan"
import { reviewStatus } from "@/components/pipeline/components/output-review/review-status"
import { useReviewActions, type ReviewAction } from "@/components/pipeline/components/output-review/useReviewActions"
import { useOutputs } from "@/hooks/use-outputs"
import { normalizeLocale } from "@/lib/languages"

const NONE: OutputStatus[] = []

/** What the screen shows of a stage: the picked language and voice, and the output kinds its cards carry. */
export interface ReviewScope {
  language?: string
  voiceSlot?: string
  /** Default: every kind the stage makes. */
  kinds?: readonly OutputKind[]
  /** Leaves out the outputs the screen has no row for, so Update never writes something that isn't listed. */
  shows?: (output: OutputStatus) => boolean
}

/** What the running update writes: another step's or language's screen must not claim it. */
interface UpdateTargets {
  scope: string
  items: string[]
}

type IssueStatus = ReturnType<typeof reviewStatus>
/** An item with several outputs (a clip's audio and word timing) counts once, under its first issue here. */
const ISSUE_ORDER: IssueStatus[] = ["update", "missing", "review", "warning"]

/** An output within one language and voice. */
export const outputKey = (kind: OutputKind, id: string) => `${kind}:${id}`
export const localeKey = (code: string) => normalizeLocale(code).toLowerCase()

/**
 * A stage's output review for its results screen: develop's data and actions (Keep, Update, Replace), plus what
 * the last action here did, read from the outputs themselves so a run that failed half way claims nothing.
 */
export function useStageReview(label: string, stage: StageName, { language, voiceSlot, kinds, shows }: ReviewScope = {}) {
  const { data } = useOutputs(label)
  const client = useQueryClient()
  const catalog = data?.outputs ?? NONE
  const inScope = useMemo(() => {
    const wanted = language ? localeKey(language) : null
    return ({ identity }: OutputStatus) =>
      (!wanted || !identity.language || localeKey(identity.language) === wanted) && (!voiceSlot || !identity.voiceSlot || identity.voiceSlot === voiceSlot)
  }, [language, voiceSlot])
  const outputs = useMemo(() => stageOutputs(data, stage).filter((output) => inScope(output) && (!shows || shows(output))), [data, stage, inScope, shows])
  const affected = useMemo(() => outputs.filter(needsAttention), [outputs])
  const { plan: stagePlan, mutation, updating: anyUpdating, dirty, isRunning, disabled } = useReviewActions(label, affected, catalog)

  // A clip's audio and word timing are one item; elsewhere each output is one.
  const itemOf = useCallback((output: OutputStatus) => (stage === "speech" ? output.identity.id : identityKey(output.identity)), [stage])
  const scope = [stage, language, voiceSlot].join("|")
  const [last, setLast] = useState<{ action: ReviewAction; scope: string; items: Set<string> } | null>(null)
  const targetsKey = ["books", label, "output-review-targets"]
  const { data: targets } = useQuery<UpdateTargets | null>({ queryKey: targetsKey, queryFn: () => null, initialData: null, enabled: false, gcTime: 24 * 60 * 60 * 1000 })

  const { mutate } = mutation
  /** `only`: one text's own action; without it, the whole list's. */
  const run = (action: ReviewAction, only?: OutputStatus[]) => {
    if (disabled) return
    const own = new Set(outputs.map(itemOf))
    const plan = only ? buildReviewPlan(only, catalog, true) : stagePlan
    // Keep can settle an item at its source (the speech text of a clip), so any item here may settle.
    const touched = action === "keep" ? (only ?? affected) : action === "replace" ? plan.replacement : plan.update
    const items = new Set(touched.map(itemOf).filter((key) => own.has(key)))
    setLast({ action, scope, items })
    if (action !== "keep") client.setQueryData<UpdateTargets>(targetsKey, { scope, items: [...items] })
    mutate(only ? { action, only } : action)
  }

  const preparations = useMemo(() => (stage === "speech" ? catalog.filter((output) => output.identity.kind === "preparation" && !output.excluded && inScope(output)) : NONE), [catalog, stage, inScope])
  const issues = useMemo(() => {
    const byItem = new Map<string, IssueStatus>()
    const own = new Set(affected.map(itemOf))
    // A clip waiting for its own speech text has that text's issue ("Needs review"), not a bare warning.
    const texts = stage === "speech" ? preparations.filter((output) => own.has(itemOf(output)) && needsAttention(output) && !output.missing) : NONE
    for (const output of [...affected, ...texts]) {
      const status = reviewStatus(output)
      const before = byItem.get(itemOf(output))
      if (!before || ISSUE_ORDER.indexOf(status) < ISSUE_ORDER.indexOf(before)) byItem.set(itemOf(output), status)
    }
    return byItem
  }, [affected, preparations, itemOf, stage])

  const updating = anyUpdating && (!targets || targets.scope === scope)
  const targetItems = updating ? new Set(targets?.items ?? stagePlan.update.map(itemOf)) : null
  const writing = affected.filter((output) => targetItems?.has(itemOf(output)))
  const writingIds = [...new Set(writing.map((output) => output.identity.id))].join("\n")
  const mine = last?.scope === scope ? last : null
  const settled = mine && !updating && !mutation.isPending ? [...mine.items].filter((key) => !issues.has(key)).length : 0

  const cardKinds = kinds?.join()
  const onCards = useCallback((output: OutputStatus) => !cardKinds || cardKinds.split(",").includes(output.identity.kind), [cardKinds])
  // Speech preparation isn't the stage's own work, but its text is on the clip's card.
  const byId = useMemo(() => {
    const map = new Map<string, OutputStatus[]>()
    const add = (output: OutputStatus) => map.set(output.identity.id, [...(map.get(output.identity.id) ?? []), output])
    if (cardKinds?.split(",").includes("preparation")) preparations.forEach(add)
    outputs.filter(onCards).forEach(add)
    return map
  }, [preparations, outputs, onCards, cardKinds])
  // A missing item already has its own mark ("no description yet").
  const flagged = useMemo(() => affected.filter((output) => !output.missing && onCards(output)), [affected, onCards])
  const marks = useMemo(
    () => ({
      byId,
      attention: new Set(flagged.map((output) => output.identity.id)),
      /** Everything the band counts, the missing ones too. */
      affected: new Set(affected.filter(onCards).map((output) => output.identity.id)),
      writing: new Set(writingIds ? writingIds.split("\n") : []),
    }),
    [byId, flagged, affected, onCards, writingIds],
  )
  const byKey = useMemo(() => new Map([...outputs, ...preparations].map((output) => [outputKey(output.identity.kind, output.identity.id), output])), [outputs, preparations])
  const updates = new Set(stagePlan.update.map(itemOf).filter((key) => issues.has(key))).size || stagePlan.update.length
  const onPage = useCallback((pageId: string) => flagged.filter((output) => output.pageIds.includes(pageId)).length, [flagged])

  return {
    scope,
    /** Each item that may need attention, with its one issue. */
    issues,
    plan: stagePlan,
    /** How many of this screen's items Update writes again. */
    updates,
    /** Every output in scope by its kind and id (`outputKey`), whether or not it needs attention. */
    byKey,
    /** Whether the running update writes this output again. */
    isWriting: (output: OutputStatus) => !!targetItems?.has(itemOf(output)) && needsAttention(output),
    /** What Keep, Update and Replace would touch for one output on its own. */
    planOf: (output: OutputStatus) => buildReviewPlan([output], catalog, true),
    run,
    updating,
    applying: mutation.isPending && !updating,
    writing: new Set(writing.map(itemOf)).size,
    /** What the last action here settled: these items no longer need attention. */
    done: mine && settled > 0 ? { action: mine.action, count: settled } : null,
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
