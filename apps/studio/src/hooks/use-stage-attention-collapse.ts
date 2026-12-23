import { useCallback, useEffect, useRef, useSyncExternalStore } from "react"
import { OUTPUT_KIND_TO_STAGE, STAGE_ORDER, type OutputStageSummaryResponse, type StageName } from "@adt/types"

/** Which stage pages show their "items needing attention" box collapsed.
 *
 * A presentation preference only: it lives in this browser profile / desktop
 * install (localStorage), keyed by book and stage, and is never written to the
 * book directory or its archive. Only collapsed entries are stored, so the
 * default — and the result of every reset — is the full box. */
const STORAGE_KEY = "adt.stage-attention-collapsed"

/** A Map, never a plain object: a book may be labelled `toString` or
 * `__proto__`, which a plain record would answer from Object.prototype. */
type Collapsed = Map<string, StageName[]>

/** Stages whose page shows the box, i.e. the only ones a preference can exist for. */
const OUTPUT_STAGES: StageName[] = STAGE_ORDER.filter((stage) => Object.values(OUTPUT_KIND_TO_STAGE).includes(stage))

function read(): Collapsed {
  const result: Collapsed = new Map()
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return result
    // JSON.parse and Object.entries both treat `__proto__` as an ordinary own key.
    for (const [book, stages] of Object.entries(parsed)) {
      if (!Array.isArray(stages)) continue
      const valid = OUTPUT_STAGES.filter((stage) => stages.includes(stage))
      if (valid.length) result.set(book, valid)
    }
    return result
  } catch {
    return new Map()
  }
}

let current = read()
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    // `key` is null when another window clears the whole store.
    if (event.key !== null && event.key !== STORAGE_KEY) return
    current = read()
    emit()
  })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function write(next: Collapsed) {
  current = next
  try {
    // Object.fromEntries defines own properties, so `__proto__` round-trips as a key.
    if (next.size) localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(next)))
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* The choice still holds for this session. */
  }
  emit()
}

export function isStageAttentionCollapsed(bookLabel: string, stage: StageName): boolean {
  return current.get(bookLabel)?.includes(stage) ?? false
}

export function setStageAttentionCollapsed(bookLabel: string, stage: StageName, collapsed: boolean) {
  if (!bookLabel || isStageAttentionCollapsed(bookLabel, stage) === collapsed) return
  const stages = current.get(bookLabel) ?? []
  const next = new Map(current)
  const updated = collapsed ? [...stages, stage] : stages.filter((item) => item !== stage)
  if (updated.length) next.set(bookLabel, updated)
  else next.delete(bookLabel)
  write(next)
}

/** A deleted book's label can be reused; the next book must start with full boxes.
 *
 * Known limit: the preference is keyed by book label alone, and this is its
 * only cleanup. A book removed outside this window's Delete (from the file
 * system, or by another client) keeps its entry, so a later book reusing that
 * label opens collapsed until **Review** is used or the stage reaches zero.
 * Likewise the same Studio origin pointed at a different books directory
 * shares entries between same-named books. Nothing is lost in either case. */
export function clearBookAttentionCollapse(bookLabel: string) {
  if (!current.has(bookLabel)) return
  const next = new Map(current)
  next.delete(bookLabel)
  write(next)
}

export function useStageAttentionCollapsed(bookLabel: string, stage: StageName | undefined) {
  const collapsed = useSyncExternalStore(subscribe, () => !!stage && isStageAttentionCollapsed(bookLabel, stage))
  const setCollapsed = useCallback((value: boolean) => {
    if (stage) setStageAttentionCollapsed(bookLabel, stage, value)
  }, [bookLabel, stage])
  return [collapsed, setCollapsed] as const
}

/** True only for a settled, successful read. A loading, failed, refetching or
 * placeholder result is not evidence that a stage has nothing to review. */
export function isConfirmedRead(query: { isSuccess?: boolean; isFetching?: boolean; isPlaceholderData?: boolean }): boolean {
  return query.isSuccess === true && query.isFetching === false && query.isPlaceholderData !== true
}

/** Speech hides its Missing output while a Speech run is queued or running:
 * the server then leaves `speech` out of `missingStages`. A zero reached only
 * because of that is temporary, not resolved work, so it must not forget the
 * collapsed choice. The server reports the same shape for a Speech stage that
 * was never attempted, which is a real zero, so the hold applies only while
 * this app knows a Speech run is active (`speechRunActive`, from run state),
 * and afterwards until a read newer than that run arrives: the read on screen
 * when the run ends may still describe the run.
 *
 * Returns a check for effects; call this hook before the effect that uses it. */
export function useSpeechMissingSuppressed(speechRunActive: boolean, dataUpdatedAt = 0) {
  const endedAt = useRef(Number.NEGATIVE_INFINITY)
  useEffect(() => {
    if (speechRunActive) return () => { endedAt.current = Date.now() }
  }, [speechRunActive])
  return useCallback((stage: StageName, missingStages: readonly StageName[] | undefined, hasMissing: boolean): boolean =>
    stage === "speech" && hasMissing && !missingStages?.includes("speech") && (speechRunActive || dataUpdatedAt <= endedAt.current),
  [speechRunActive, dataUpdatedAt])
}

/** Forget a stage's collapsed choice once it has no items needing attention, so
 * the next warnings appear in full — also for stages whose page is not open.
 *
 * Uses the stage page's own rule for Missing output (attention only after the
 * stage's first attempt). The summary counts every item and conflict the stage
 * page shows, so a zero here is a zero there. */
export function useResetStageAttentionCollapseAtZero(bookLabel: string, query: {
  data?: OutputStageSummaryResponse; isSuccess?: boolean; isFetching?: boolean; isPlaceholderData?: boolean; dataUpdatedAt?: number
}, speechRunActive: boolean) {
  const data = isConfirmedRead(query) ? query.data : undefined
  const speechMissingSuppressed = useSpeechMissingSuppressed(speechRunActive, query.dataUpdatedAt)
  useEffect(() => {
    if (!data) return
    for (const stage of OUTPUT_STAGES) {
      if (speechMissingSuppressed(stage, data.missingStages, !!data.stages[stage]?.missing)) continue
      const summary = (data.missingStages.includes(stage) ? data.stages : data.stagesWithoutMissing)[stage]
      const { updates = 0, reviews = 0, warnings = 0, missing = 0 } = summary ?? {}
      if (!updates && !reviews && !warnings && !missing) setStageAttentionCollapsed(bookLabel, stage, false)
    }
  }, [bookLabel, data, speechMissingSuppressed])
}
