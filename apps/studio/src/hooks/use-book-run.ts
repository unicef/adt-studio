import { historyRecoveryRoute } from "@/lib/history-recovery-route"
import { useEffect, useCallback, useMemo, useRef, createContext, useContext, useState } from "react"
import { createPagePublicationRefresh } from "./page-publication-refresh"
import { invalidateBookQueries, refreshRunStatus, reconcileRunPublication } from "./run-query-invalidation"
import { sectioningErrorMessage, needsHistoryRecovery } from "@/lib/sectioning-error"
import { useQueryClient, useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { i18n } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import { toast } from "sonner"
import {
  api,
  BASE_URL,
  type TaskInfoResponse,
  type StageRunProviderCredentials,
  type PageSummaryItem,
  type PageDetail,
  type PendingDecision,
} from "@/api/client"
import {
  STEP_TO_STAGE,
  PIPELINE,
  getStageClearOrder,
  getStageRerunClearNodes,
  PAGE_PROGRESS_STEPS,
  STAGE_ORDER,
  IMPORTED_ADT_LOCKED_STAGES,
  StepWarning,
} from "@adt/types"
import type { StageName, StepWarningSource, StepWarningView } from "@adt/types"
import { isStageComplete } from "./run-state"
import { playCompletionSound, playErrorSound } from "@/lib/completion-sound"
import { useAnnouncer } from "@/components/a11y/LiveRegionAnnouncer"
import { getStageLabelI18n, getStageRunningLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { aiEditNoticeFor, type AiEditOutcomeNotice } from "@/components/pipeline/stages/storyboard/lib/ai-edit-outcome"
import { bookTasksKey } from "./use-book-tasks"
import { invalidateStoryboardDependents } from "./use-page-mutations"
import { useApiKey } from "./use-api-key"
import { useOpenBook } from "@/components/app/use-open-book"
import { isRunWatched } from "@/components/app/screens/pipeline/runs/view/useRunHold"
import { rememberStageStates } from "@/components/app/screens/pipeline/shared/stageMemory"
import { useBook } from "./use-books"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type StageState = "idle" | "queued" | "running" | "done" | "error"
export type StepState = "idle" | "running" | "done" | "error" | "skipped"

export interface StepProgress {
  page?: number
  totalPages?: number
  message?: string
}

export interface QueueRunOptions {
  storyboardConsent?: import("@adt/types").StoryboardConsent
  replaceManual?: boolean
  protectedReplacements?: import("@adt/types").AuthoredReplacement[]
  fromStage: string
  toStage: string
  apiKey: string
  /** When true, skip page-sectioning and only re-render from existing section data. */
  renderOnly?: boolean
  providerCredentials?: StageRunProviderCredentials
  /** Extract re-run action offered by step-status' `extractRerun` (SPEC-0003 RAC-21). */
  extraction?: import("@adt/types").ExtractRerunRequest
  restorePageIds?: string[]
  /**
   * When true, navigate to the `toStage` step view after queueing. A no-op from
   * the step index (it already swaps to the view once running); a real switch
   * from the settings/overview route, so the run progression stays visible.
   */
  viewAfter?: boolean
  /**
   * Like `viewAfter`, but only once the server has accepted the run. For a run
   * the server may refuse (an Extract re-run bound to the book's state), so a
   * refusal leaves the user where they are.
   */
  viewAfterStart?: boolean
}

/** Shape returned by the enriched GET /books/:label/step-status endpoint. */
interface StepStatusResponse {
  sourceUpdateStages?: string[]
  storyboardSourceDifferences?: import("@adt/types").StoryboardSourceDifference[]
  stages: Record<string, string>
  steps: Record<string, string>
  error: string | null
  stepErrors?: Record<string, string> | null
  stepMessages?: Record<string, string> | null
  /** Typed warnings of finished steps (SPEC-0021, §Step warnings). */
  stepWarnings?: Record<string, StepWarningView[]> | null
  /** Who recorded a done step's warnings: this app, or an older one (`legacy`). */
  stepWarningSources?: Record<string, StepWarningSource> | null
  /** For a "mixed" step of an assembled book: how many parts an older version completed. */
  stepWarningLegacyParts?: Record<string, number> | null
  runStatus?: "idle" | "running" | "cancelling" | "cancelled" | "completed" | "failed"
  runRevision?: string
  publicationAgeMs?: number
  pendingDecisions?: PendingDecision[]
  skippedPages?: string[]
  coverage?: import("@adt/types").StoryboardCoverage
  extractRerun?: import("@adt/types").ExtractRerunStatus
  extractRerunDiscards?: import("@adt/types").ExtractRerunDiscards | null
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export interface BookRunContextValue {
  /** Book this run state belongs to (optional so partial test doubles stay valid). */
  bookLabel?: string
  /** Retained generator content affected by a source edit; independent of run state. */
  sourceUpdateStages?: string[]
  /** Stable owners whose saved Storyboard output predates a source edit (#1206). */
  storyboardSourceDifferences?: import("@adt/types").StoryboardSourceDifference[]
  /** Actual saved-output coverage, independent of the last attempt. */
  storyboardCoverage?: import("@adt/types").StoryboardCoverage
  /** Which Extract re-run actions the book allows (SPEC-0003 RAC-24). */
  extractRerun?: import("@adt/types").ExtractRerunStatus
  /** What a replace would discard, while one is offered (SPEC-0003 RAC-23/24). */
  extractRerunDiscards?: import("@adt/types").ExtractRerunDiscards | null
  /** Read step-status from the server now and return its `extractRerun`. For a
   *  caller that must know the book's current state before it changes
   *  anything, not the state this screen last loaded. */
  refreshExtractRerun(): Promise<import("@adt/types").ExtractRerunStatus | undefined>
  /** Stage state: idle / queued / running / done / error */
  stageState(stage: string): StageState
  /** Step state: idle / running / done / error */
  stepState(step: string): StepState
  /** Sub-step progress for running steps (page X/Y) */
  stepProgress(step: string): StepProgress | undefined
  /** Per-step error message (if in error state) */
  stepError(step: string): string | undefined
  /** Per-step completion note, e.g. how many pages a step skipped */
  stepMessage?(step: string): string | undefined
  /** Warnings a finished step left for the user to check; empty when it has none. */
  stepWarnings(step: string): StepWarningView[]
  /** `legacy` when a finished step was completed by an app that does not record warnings. */
  stepWarningSource(step: string): StepWarningSource | undefined
  /** For a done step that reads as "mixed": the number of parts an older version completed. */
  stepLegacyParts(step: string): number | undefined
  /** Run error message */
  error: string | null
  /** Is any stage running or queued? */
  isRunning: boolean
  /** True from the cancel click until the run finishes unwinding. */
  isCancelling: boolean
  /** True while the initial step-status fetch is in flight */
  isStatusLoading: boolean
  /** Queue a stage run */
  queueRun(options: QueueRunOptions): void
  /** Request cancellation of the active run. Queued runs are preserved and
   *  start after it unwinds (a queue with no active run is cleared instead). */
  cancelRun(): void
  /** Page failures awaiting a skip/stop decision (interactive mode). */
  pendingDecisions: PendingDecision[]
  /** Resolve the head pending decision. */
  resolveDecision(decisionId: string, action: "skip" | "stop", applyToAll?: boolean): void
  skippedPageIds: ReadonlySet<string>
  /** Pages the Sectioning run started in this window replaces, with the version each had at the press: a page that
   *  still has it is not redone yet. Empty when that is not known (a reload, a run started elsewhere), and as soon as
   *  the run fails or is cancelled. */
  sectioningBeforeRun: ReadonlyMap<string, number>
  skipPages(pageIds: string[]): void
  resumePages(pageIds: string[]): void
}

const NO_VERSIONS: ReadonlyMap<string, number> = new Map()

const BookRunContext = createContext<BookRunContextValue | null>(null)
export const BookRunProvider = BookRunContext.Provider

/** Steps whose GET route serves the run's partial result on a first run, and the query each refreshes. */
const LIVE_RESULT_KEYS: Partial<Record<string, string>> = {
  glossary: "glossary",
  "quiz-generation": "quizzes",
  "easy-read": "easy-read",
}

export function useBookRun(): BookRunContextValue {
  const ctx = useContext(BookRunContext)
  if (!ctx) throw new Error("useBookRun must be used within a BookRunProvider")
  return ctx
}

// ---------------------------------------------------------------------------
// Query key
// ---------------------------------------------------------------------------

const stepStatusKey = (label: string) => ["books", label, "step-status"] as const
/** Stable reference for responses without owners (older servers, no book DB). */
const EMPTY_DIFFERENCES: import("@adt/types").StoryboardSourceDifference[] = []

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useBookRunStatus(label: string): BookRunContextValue {
  const queryClient = useQueryClient()
  const {
    ownCredentials: storedProviderCredentials,
    anthropicKey,
    googleKey,
    customBaseUrl,
    customApiKey,
    azureKey,
    azureRegion,
    geminiKey,
  } = useApiKey()

  // Screen-reader announcements for long-running jobs. Held in a ref so the
  // always-on SSE effect (keyed on [label, queryClient]) can announce without
  // re-subscribing whenever the announcer identity changes.
  const { announce } = useAnnouncer()
  const announceRef = useRef(announce)
  announceRef.current = announce

  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  const { data: runBook } = useBook(label)
  const workingSourceRef = useRef(runBook?.workingSource)
  workingSourceRef.current = runBook?.workingSource
  navigateRef.current = navigate

  // Held in a ref so the always-on SSE effect can navigate (from a toast action)
  // without listing it as a dependency and re-subscribing.
  const openBook = useOpenBook()
  const openBookRef = useRef(openBook)
  openBookRef.current = openBook

  // Primary source of truth: enriched step-status from the server
  const { data, isPending } = useQuery<StepStatusResponse>({
    queryKey: stepStatusKey(label),
    queryFn: ({ signal }) => api.getStepStatus(label, signal),
    enabled: !!label,
    refetchInterval: (query) => {
      if (["running", "cancelling"].includes(query.state.data?.runStatus ?? "")) return 2000
      const stages = query.state.data?.stages
      if (!stages) return false
      return Object.values(stages).some((s) => s === "running" || s === "queued")
        ? 2000
        : false
    },
  })

  // One authoritative publication receipt per settled run, including missed SSE
  // and service restarts. Step completion is not a publication boundary: prior
  // successful step records can remain done throughout a scoped rerun.
  useEffect(() => {
    if (data?.runRevision) void reconcileRunPublication(queryClient, label, data.runRevision, data.publicationAgeMs)
  }, [data?.runRevision, data?.publicationAgeMs, label, queryClient])

  // Sub-step progress is cosmetic (page X/Y during a running step).
  // Stored in a ref + state counter so we don't trigger full re-renders on
  // every progress tick — only the counter bump causes the memo to recalc.
  const progressRef = useRef<Map<string, StepProgress>>(new Map())
  const [progressTick, setProgressTick] = useState(0)

  // Throttle progressive page invalidations during storyboard runs
  const lastPageInvalidateRef = useRef<number>(0)

  // Throttle progressive TTS-list invalidations during speech runs
  const lastTtsInvalidateRef = useRef<number>(0)

  // Throttle progressive glossary / quizzes / Easy Read invalidations (per step)
  const lastLiveInvalidateRef = useRef<Record<string, number>>({})

  // Serialized run queue — chains API calls so they arrive in click order
  const runChainRef = useRef<Promise<void>>(Promise.resolve())

  // Stages whose run was asked for here and not answered yet, one entry per request. While the server is busy it can
  // answer a status read (without the run) before it takes the request: that must not undo the "queued" on screen.
  const [starting, setStarting] = useState<readonly string[]>([])

  const [replacedSectioning, setReplacedSectioning] = useState(NO_VERSIONS)

  // Cancellation UI state. Held in a ref too so the always-on SSE effect (keyed
  // on [label, queryClient]) can read/clear it without re-subscribing.
  const [isCancelling, setIsCancelling] = useState(false)
  const isCancellingRef = useRef(false)
  isCancellingRef.current = isCancelling

  // Interactive page-error decisions, keyed by decisionId. Fed by both the SSE
  // `decision-required` event and the polled `pendingDecisions` (recovery after
  // refresh/reconnect), deduped by id.
  const [pendingDecisions, setPendingDecisions] = useState<PendingDecision[]>([])

  // Per-step failed-page counts for toast/sound dedup within one run. A page
  // step emits one step-error per failed page; without this we'd fire a toast +
  // beep for each. Reset per step on step-start and wholesale on run boundaries.
  const errorCountByStepRef = useRef<Map<string, number>>(new Map())
  // Whether we've already played the error sound for the current run-level error.
  const runErrorNotifiedRef = useRef(false)

  // ------------------------------------------------------------------
  // Always-on SSE — opens on mount, closes on unmount
  // ------------------------------------------------------------------
  useEffect(() => {
    if (!label) return

    const url = `${BASE_URL}/books/${label}/stages/status`
    const es = new EventSource(url)
    const pagePublications = createPagePublicationRefresh(queryClient, label)

    // The server emits ready after registering this listener, including on an
    // otherwise idle stream. Catch up page availability as well as run status.
    let hadConnection = false
    es.addEventListener("open", () => {
      void refreshRunStatus(queryClient, label, false)
      // A reconnection means events were missed — and with them the data
      // invalidations their handlers would have run (a step-complete while the
      // connection was down leaves the status saying "done" over stale
      // content). Refetch the book's data to reconcile; skipped on the first
      // open, where mount-time fetches already cover it.
      if (hadConnection) {
        void invalidateBookQueries(queryClient, label)
      }
      hadConnection = true
    })
    es.addEventListener("ready", (event) => {
      const snapshot = JSON.parse(event.data)
      void refreshRunStatus(queryClient, label, false)
      if (["running", "cancelling"].includes(snapshot.runStatus)) {
        const pages = { queryKey: ["books", label, "pages"] }
        void queryClient.cancelQueries(pages).then(() => queryClient.invalidateQueries(pages))
      }
    })

    es.addEventListener("progress", (e) => {
      const d = JSON.parse(e.data)
      if (d.error) d.error = sectioningErrorMessage(d.error, d.code)
      if (d.message) d.message = sectioningErrorMessage(d.message, d.code)
      const pipelineStep = d.step as string
      const uiStage = (STEP_TO_STAGE as Record<string, string>)[pipelineStep]
      if (!uiStage) return

      // Cancel any in-flight step-status fetch — its response reflects a
      // point-in-time snapshot that is already stale relative to this SSE event.
      // Only cancel if we already have baseline data; otherwise the initial
      // fetch (on page load) would be killed and the UI would stay idle.
      if (queryClient.getQueryData(stepStatusKey(label))) {
        queryClient.cancelQueries({ queryKey: stepStatusKey(label), exact: true })
      }

      if (d.type === "step-start") {
        if (pipelineStep === "web-rendering") pagePublications.reset()
        // Fresh attempt at this step — reset its error toast/beep dedup so a new
        // failure notifies again, and clear any stale error state in the cache.
        errorCountByStepRef.current.delete(pipelineStep)
        // Mark step as running in the query cache
        queryClient.setQueryData<StepStatusResponse>(stepStatusKey(label), (old) => {
          if (!old) return old
          return {
            ...old,
            runStatus: "running",
            stages: { ...old.stages, [uiStage]: "running" },
            steps: { ...old.steps, [pipelineStep]: "running" },
            stepMessages: removeStepMessage(old.stepMessages, pipelineStep),
            stepWarnings: removeStepWarnings(old.stepWarnings, pipelineStep),
            stepWarningSources: removeStepWarnings(old.stepWarningSources, pipelineStep),
            stepWarningLegacyParts: removeStepWarnings(old.stepWarningLegacyParts, pipelineStep),
            stepErrors: removeStepError(old.stepErrors, pipelineStep),
          }
        })
        // Clear progress for this step
        progressRef.current.delete(pipelineStep)
        // For page-processing steps, the runner has just cleared this step's
        // page data (e.g. web-rendering on a re-run). Refetch the page list now
        // so views reflect the empty state immediately — that's what flips the
        // storyboard step to its "loading pages" panel at the start of a re-run
        // instead of leaving the stale preview on screen. Page data then streams
        // back via the throttled step-progress invalidations below.
        if ((PAGE_PROGRESS_STEPS as ReadonlySet<string>).has(pipelineStep)) {
          lastPageInvalidateRef.current = Date.now()
          queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
        }
      } else if (d.type === "step-progress") {
        const message = typeof d.message === "string" && d.message.trim().length > 0
          ? d.message
          : undefined
        const totalPages = typeof d.totalPages === "number" ? d.totalPages : undefined
        const page = typeof d.page === "number" ? d.page : undefined
        if (message || totalPages != null) {
          progressRef.current.set(pipelineStep, {
            page,
            totalPages,
            message,
          })
          setProgressTick((t) => t + 1)
        }
        // Also ensure step is marked running in the cache (handles missed step-start on reconnect)
        queryClient.setQueryData<StepStatusResponse>(stepStatusKey(label), (old) => {
          if (!old) return old
          const nextStepMessages = message
            ? { ...(old.stepMessages ?? {}), [pipelineStep]: message }
            : old.stepMessages
          if (
            old.steps[pipelineStep] === "running" &&
            (message ? old.stepMessages?.[pipelineStep] === message : true)
          ) {
            return old
          }
          return {
            ...old,
            runStatus: "running",
            stages: { ...old.stages, [uiStage]: "running" },
            steps: { ...old.steps, [pipelineStep]: "running" },
            stepMessages: nextStepMessages,
          }
        })
        // Progressively refresh page data during storyboard steps so the UI
        // can show sections/renderings as they complete (throttled to ~2s).
        // Invalidates both the page list (sidebar) and individual page details.
        if (pipelineStep === "web-rendering" && typeof d.publishedPageId === "string") {
          pagePublications.request()
        } else if ((PAGE_PROGRESS_STEPS as ReadonlySet<string>).has(pipelineStep) && (totalPages ?? 0) > 0) {
          const now = Date.now()
          if (now - lastPageInvalidateRef.current > 2000) {
            lastPageInvalidateRef.current = now
            // Never drop a read already on its way: while Extract reads the PDF the server can take longer than
            // this interval to answer, and restarting the read each time would keep the new pages away to the end.
            queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] }, { cancelRefetch: false })
          }
        }
        // Progressively refresh the TTS list during speech generation — GET
        // /tts serves the run's live snapshot, so each completed audio shows
        // up in the Speech view as it lands (throttled to ~2s).
        if (pipelineStep === "tts") {
          const now = Date.now()
          if (now - lastTtsInvalidateRef.current > 2000) {
            lastTtsInvalidateRef.current = now
            queryClient.invalidateQueries({ queryKey: ["books", label, "tts"] })
          }
        }
        // Glossary, Quizzes and Easy Read save once at the end; on a first run their
        // GET routes serve what is done so far, so the view fills in (throttled to ~2s).
        const liveKey = LIVE_RESULT_KEYS[pipelineStep]
        if (liveKey) {
          const now = Date.now()
          if (now - (lastLiveInvalidateRef.current[pipelineStep] ?? 0) > 2000) {
            lastLiveInvalidateRef.current[pipelineStep] = now
            queryClient.invalidateQueries({ queryKey: ["books", label, liveKey] })
          }
        }
      } else if (d.type === "step-complete" || d.type === "step-skip") {
        // The step finished — its failure toast/beep dedup no longer applies.
        errorCountByStepRef.current.delete(pipelineStep)
        // Mark step as done/skipped, recompute stage state
        const nextStepState: StepState = d.outputComplete === false ? "idle" : d.type === "step-skip" ? "skipped" : "done"
        // Only chime on the transition into done — not on every trailing
        // step event for a stage that's already complete (which would
        // re-register the same completion and beep repeatedly).
        let stageJustCompleted = false
        const completeMessage =
          typeof d.message === "string" && d.message.trim().length > 0 ? d.message : undefined
        const completeWarnings = d.type === "step-complete" ? readEventWarnings(d.warnings) : NO_WARNINGS
        queryClient.setQueryData<StepStatusResponse>(stepStatusKey(label), (old) => {
          if (!old) return old
          const wasComplete = old.stages[uiStage] === "done"
          const steps = { ...old.steps, [pipelineStep]: nextStepState }
          // A completed step is no longer in error — drop any stale per-page
          // error so a "skip and continue" outcome clears the red state. Also
          // preserve a completion message (e.g. "2 page(s) skipped") if present.
          const stepErrors = removeStepError(old.stepErrors, pipelineStep)
          const stepMessages = completeMessage
            ? { ...(old.stepMessages ?? {}), [pipelineStep]: completeMessage }
            : removeStepMessage(old.stepMessages, pipelineStep)
          const stepWarnings = completeWarnings.length > 0
            ? { ...(old.stepWarnings ?? {}), [pipelineStep]: completeWarnings }
            : removeStepWarnings(old.stepWarnings, pipelineStep)
          // A live completion is this app's own, so its warnings are recorded.
          const stepWarningSources = d.type === "step-complete"
            ? { ...(old.stepWarningSources ?? {}), [pipelineStep]: "recorded" as const }
            : removeStepWarnings(old.stepWarningSources, pipelineStep)

          // Recompute the parent stage from its steps without assuming "error":
          // done if all steps done/skipped, else error only if a step is still
          // errored, else preserve the running/queued state.
          const stageDef = PIPELINE.find((s) => s.name === uiStage)
          const stageStepStates = stageDef?.steps.map((s) => steps[s.name]) ?? []
          const allDone = isStageComplete(stageStepStates)
          const anyError = stageStepStates.some((s) => s === "error")
          const nextStageState = allDone
            ? "done"
            : anyError
              ? "error"
              : d.outputComplete === false ? "idle" : old.stages[uiStage]
          const stages = { ...old.stages, [uiStage]: nextStageState }

          // Recompute the run-level error banner from the remaining step errors.
          const remainingErrors = stepErrors ?? {}
          const error = Object.keys(remainingErrors).length > 0 ? old.error : null

          stageJustCompleted = allDone && !wasComplete
          return {
            ...old,
            stages,
            steps,
            stepErrors,
            stepMessages,
            stepWarnings,
            stepWarningSources,
            // A live completion or failure is this app's own: no legacy parts.
            stepWarningLegacyParts: removeStepWarnings(old.stepWarningLegacyParts, pipelineStep),
            error,
          }
        })
        if (stageJustCompleted) {
          playCompletionSound()
          if (!isRunWatched(uiStage)) {
            // A run view on the stage announces the finish itself; from
            // anywhere else, a toast with a way to the results.
            const name = getStageLabelI18n(uiStage)
            announceRef.current(i18n._(msg`${name} finished`))
            toast.success(i18n._(msg`${name} finished`), {
              duration: 10000,
              action: {
                label: i18n._(msg`Review`),
                onClick: () =>
                  uiStage === "storyboard"
                    ? void navigateRef.current({ to: "/pipeline/$label", params: { label } })
                    : void navigateRef.current({ to: "/pipeline/$label/$step", params: { label, step: uiStage } }),
              },
            })
          }
        }
        progressRef.current.delete(pipelineStep)

        // Aggregate outputs refresh once at the run boundary. Retained done
        // steps can otherwise make every step look like a completed stage.
        if (pipelineStep === "metadata") {
          queryClient.invalidateQueries({ queryKey: ["books", label], exact: true })
          queryClient.invalidateQueries({ queryKey: ["books"], exact: true })
        }
      } else if (d.type === "step-error") {
        queryClient.setQueryData<StepStatusResponse>(stepStatusKey(label), (old) => {
          if (!old) return old
          return {
            ...old,
            stages: { ...old.stages, [uiStage]: "error" },
            steps: { ...old.steps, [pipelineStep]: "error" },
            stepErrors: { ...old.stepErrors, [pipelineStep]: d.error ?? i18n._(msg`Step failed`) },
            stepMessages: removeStepMessage(old.stepMessages, pipelineStep),
            stepWarnings: removeStepWarnings(old.stepWarnings, pipelineStep),
            stepWarningSources: removeStepWarnings(old.stepWarningSources, pipelineStep),
            stepWarningLegacyParts: removeStepWarnings(old.stepWarningLegacyParts, pipelineStep),
            error: d.error ?? i18n._(msg`Step failed`),
          }
        })
        // Assertive: a failed step blocks progress; the user needs to know now.
        announceRef.current(i18n._(msg`${getStageLabelI18n(uiStage)} failed`), "assertive")
        progressRef.current.delete(pipelineStep)

        // Toast + error sound, deduplicated per step. A per-page step emits one
        // step-error per failed page; we notify once and then update the same
        // toast with the aggregated count. Honest wording: a page failing does
        // NOT mean the step stopped — it keeps processing the other pages.
        // Suppressed during a cancel (a deliberate action shouldn't beep).
        if (!isCancellingRef.current) {
          const count = (errorCountByStepRef.current.get(pipelineStep) ?? 0) + 1
          errorCountByStepRef.current.set(pipelineStep, count)
          const stageLabel = getStageLabelI18n(uiStage)
          const message =
            count === 1
              ? i18n._(msg`A page failed in ${stageLabel}`)
              : i18n._(msg`${count} pages failed in ${stageLabel}`)
          if (count === 1) playErrorSound()
          toast.error(message, {
            id: `step-error:${pipelineStep}`,
            action: {
              label: i18n._(msg`View details`),
              onClick: () => openBookRef.current(label, uiStage),
            },
          })
        }
        // Speech errors persist per-item failures into the TTS output —
        // refetch so the Speech view can mark the failed entries.
        if (pipelineStep === "tts") {
          queryClient.invalidateQueries({ queryKey: ["books", label, "tts"] })
        }
      }
    })

    // A queued run has started executing — full refetch to reconcile
    es.addEventListener("queue-next", () => {
      pagePublications.reset()
      progressRef.current.clear()
      lastPageInvalidateRef.current = 0
      errorCountByStepRef.current.clear()
      runErrorNotifiedRef.current = false
      void refreshRunStatus(queryClient, label)
    })

    // Run completed — full refetch to reconcile with DB
    es.addEventListener("complete", () => {
      pagePublications.reset()
      progressRef.current.clear()
      errorCountByStepRef.current.clear()
      runErrorNotifiedRef.current = false
      // A cancel that raced past the last checkpoint resolves as a normal
      // completion — clear the intermediate "cancelling…" state here too.
      setIsCancelling(false)
      void refreshRunStatus(queryClient, label)
    })

    // Cancellation finished unwinding — reset in-flight steps to idle and clear
    // the "cancelling…" state. No error toast/beep: this was deliberate.
    es.addEventListener("cancelled", () => {
      pagePublications.reset()
      progressRef.current.clear()
      errorCountByStepRef.current.clear()
      runErrorNotifiedRef.current = false
      setIsCancelling(false)
      setPendingDecisions([])
      queryClient.setQueryData<StepStatusResponse>(stepStatusKey(label), (old) => {
        if (!old) return old
        const steps = { ...old.steps }
        for (const [step, state] of Object.entries(steps)) {
          if (state === "running") steps[step] = "idle"
        }
        const stages = { ...old.stages }
        for (const stage of PIPELINE) {
          const ss = stage.steps.map((s) => steps[s.name])
          if (ss.some((s) => s === "running")) continue
          if (stages[stage.name] === "running") {
            stages[stage.name] = ss.some((s) => s === "error") ? "error" : "idle"
          }
        }
        return { ...old, steps, stages, runStatus: "cancelled" }
      })
      announceRef.current(i18n._(msg`Run cancelled`))
      toast.info(i18n._(msg`Run cancelled`))
      // queueRun may have emptied the page list for a run that never replaced it.
      queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
      void refreshRunStatus(queryClient, label)
    })

    // A page failed and the run is waiting for a skip/stop decision.
    es.addEventListener("decision-required", (e) => {
      const me = e as MessageEvent
      if (!me.data) return
      try {
        const d = JSON.parse(me.data) as PendingDecision
        setPendingDecisions((prev) =>
          prev.some((p) => p.decisionId === d.decisionId) ? prev : [...prev, d],
        )
      } catch { /* ignore */ }
    })

    es.addEventListener("error", (e) => {
      if (es.readyState === EventSource.CLOSED) return
      const me = e as MessageEvent
      // EventSource fires "error" for connection drops/reconnects too — those
      // carry no `data`. Only treat events WITH data as a real run error, so a
      // network blip never toasts or beeps.
      if (me.data) {
        pagePublications.reset()
        // queueRun may have emptied the page list for a run that then failed,
        // for example a queued run refused when it started.
        queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
        try {
          const d = JSON.parse(me.data)
          const runError = sectioningErrorMessage(d.error, d.code) ?? i18n._(msg`Step run failed`)
          queryClient.setQueryData<StepStatusResponse>(stepStatusKey(label), (old) => {
            if (!old) return old
            return { ...old, error: runError }
          })
          // A cancel never emits stage-run-error, so any error here is real.
          setIsCancelling(false)
          if (!isCancellingRef.current) {
            // Only beep if per-page step-errors didn't already (they usually
            // arrive just before the run-error for the same failure).
            if (errorCountByStepRef.current.size === 0 && !runErrorNotifiedRef.current) {
              playErrorSound()
            }
            runErrorNotifiedRef.current = true
            toast.error(runError, { id: `run-error:${label}` })
          }
        } catch { /* ignore */ }
      }
      // A failed run may have published successful siblings before failing.
      void refreshRunStatus(queryClient, label, !!me.data)
    })

    // Handle ad-hoc task events (image generation, packaging, etc.)
    es.addEventListener("task", (e) => {
      const d = JSON.parse(e.data) as { type: string; taskId: string; kind?: string; description?: string; pageId?: string; url?: string; error?: string; result?: unknown; message?: string; percent?: number }
      const tasksKey = bookTasksKey(label)
      const taskBeforeEvent = queryClient
        .getQueryData<{ tasks: TaskInfoResponse[] }>(tasksKey)
        ?.tasks.find((task) => task.taskId === d.taskId)
      const eventTaskKind = d.kind ?? taskBeforeEvent?.kind
      const eventPageId = d.pageId ?? taskBeforeEvent?.pageId

      queryClient.setQueryData<{ tasks: TaskInfoResponse[] }>(tasksKey, (old) => {
        const tasks = [...(old?.tasks ?? [])]
        const idx = tasks.findIndex((t) => t.taskId === d.taskId)

        if (d.type === "task-start") {
          if (idx === -1) {
            tasks.push({
              taskId: d.taskId,
              kind: d.kind ?? "package-adt",
              status: "running",
              description: d.description ?? "",
              pageId: d.pageId,
              url: d.url,
              startedAt: Date.now(),
            })
          }
        } else if (d.type === "task-complete") {
          if (idx !== -1) {
            tasks[idx] = { ...tasks[idx], status: "completed", result: d.result, completedAt: Date.now() }
          }
          // Invalidate related data using the cache entry when available and
          // the self-describing terminal event when task-start was missed.
          const completedTask = idx !== -1
            ? tasks[idx]
            : eventTaskKind
              ? { kind: eventTaskKind, pageId: eventPageId }
              : undefined
          if (completedTask?.kind === "package-adt") {
            queryClient.invalidateQueries({ queryKey: ["books", label, "step-status"], exact: true })
            queryClient.invalidateQueries({ queryKey: ["package-adt-status", label] })
            queryClient.invalidateQueries({ queryKey: ["debug", "accessibility", label] })
            queryClient.invalidateQueries({ queryKey: ["debug", "versions", label, "accessibility-assessment", "book"] })
            queryClient.invalidateQueries({ queryKey: ["book-config", label] })
          }
          if (
            (completedTask?.kind === "image-generate" ||
              completedTask?.kind === "re-render" ||
              completedTask?.kind === "ai-edit" ||
              completedTask?.kind === "layout-mirror" ||
              completedTask?.kind === "generate-activity") &&
            completedTask.pageId
          ) {
            queryClient.invalidateQueries({ queryKey: ["books", label, "pages", completedTask.pageId] })
            queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
            if (completedTask.kind === "ai-edit") {
              queryClient.invalidateQueries({ queryKey: ["books", label, "pages", completedTask.pageId, "ai-edit-history"] })
            }
            // generate-activity changes a page's section count, so the pages
            // list (which drives the storyboard sidebar) needs to refetch.
            // refetchQueries (not invalidate) makes the update deterministic —
            // it doesn't depend on the sidebar's query being marked stale or
            // active when the SSE event fires. `exact` is required: without it
            // this prefix-matches every cached ["books", label, "pages", pageId]
            // detail query and refetches them all, active or not.
            if (completedTask.kind === "generate-activity") {
              void queryClient.refetchQueries({ queryKey: ["books", label, "pages"], exact: true })
            }
          }
          if (
            completedTask?.kind === "re-render" ||
            completedTask?.kind === "ai-edit" ||
            completedTask?.kind === "image-generate" ||
            completedTask?.kind === "layout-mirror" ||
            completedTask?.kind === "generate-activity"
          ) {
            invalidateStoryboardDependents(queryClient, label)
          }
          if (completedTask?.kind === "transcribe-timestamps") {
            queryClient.invalidateQueries({ queryKey: ["books", label, "tts-timestamps"] })
          }
          if (completedTask?.kind === "translation-evaluation") {
            queryClient.invalidateQueries({ queryKey: ["evaluations", "translations", label] })
          }
          if (completedTask?.kind === "book-summary") {
            // Refresh the book detail so the banner shows the new summary.
            queryClient.invalidateQueries({ queryKey: ["books", label], exact: true })
          }
          // Always refetch tasks so we pick up the final state even if we missed start
          queryClient.invalidateQueries({ queryKey: bookTasksKey(label) })
        } else if (d.type === "task-error") {
          if (idx !== -1) {
            tasks[idx] = { ...tasks[idx], status: "failed", error: sectioningErrorMessage(d.error), completedAt: Date.now() }
          }
        } else if (d.type === "task-progress") {
          if (idx !== -1) {
            tasks[idx] = { ...tasks[idx], progressMessage: d.message, progressPercent: d.percent }
          }
        }

        return { tasks }
      })

      if (d.type === "task-error") {
        // The server may have changed step status before reporting the task
        // error. Refresh it even if task-start was missed and polling had
        // stopped because the cached pipeline previously looked complete.
        queryClient.invalidateQueries({ queryKey: ["books", label, "step-status"], exact: true })
        if (eventTaskKind === "re-render") {
          if (eventPageId) {
            queryClient.invalidateQueries({ queryKey: ["books", label, "pages", eventPageId] })
          }
          queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
          invalidateStoryboardDependents(queryClient, label)
        }
      }

      if (d.type === "task-complete") {
        const kind =
          d.kind ??
          queryClient
            .getQueryData<{ tasks: TaskInfoResponse[] }>(tasksKey)
            ?.tasks.find((t) => t.taskId === d.taskId)?.kind
        const aiEditNotice = kind === "ai-edit" ? aiEditNoticeFor(d.result) : undefined
        if (!aiEditNotice) playCompletionSound()
        announceRef.current(aiEditNotice ? aiEditNoticeMessage(aiEditNotice) : taskCompleteMessage(kind))
      } else if (d.type === "task-error") {
        const taskError = sectioningErrorMessage(d.error)
        announceRef.current(
          taskError ? i18n._(msg`Task failed: ${taskError}`) : i18n._(msg`Task failed`),
          "assertive",
        )
      }
    })

    return () => {
      pagePublications.dispose()
      es.close()
    }
  }, [label, queryClient])

  // ------------------------------------------------------------------
  // queueRun — optimistic update + API call
  // ------------------------------------------------------------------
  const queueRun = useCallback(
    (options: QueueRunOptions) => {
      const { fromStage, toStage, apiKey, renderOnly, viewAfter } = options
      // The API rejects these with 409. Stopping here keeps the optimistic
      // "queued" state and downstream cache clear from flashing before the
      // rejection lands.
      if (workingSourceRef.current === "imported-adt") {
        const locked = STAGE_ORDER
          .slice(
            STAGE_ORDER.indexOf(fromStage as StageName),
            STAGE_ORDER.indexOf(toStage as StageName) + 1,
          )
          .filter((stage) => IMPORTED_ADT_LOCKED_STAGES.has(stage))
        if (locked.length > 0) {
          toast.error(i18n._(msg`${getStageLabelI18n(locked[0])} cannot be regenerated while imported HTML is this project's source.`))
          return
        }
      }
      const providerCredentials: StageRunProviderCredentials = {
        ...options.providerCredentials,
        values: storedProviderCredentials,
        anthropicApiKey: anthropicKey || undefined,
        googleApiKey: googleKey || undefined,
        customBaseUrl: customBaseUrl || undefined,
        customApiKey: customApiKey || undefined,
        azure: { key: azureKey, region: azureRegion },
        geminiApiKey: geminiKey || undefined,
      }

      // A resume (SPEC-0003 RAC-21) clears nothing on the server: it runs only
      // the Extract steps that are not done or skipped, on the existing pages.
      // A retry or replace (RAC-22/23) extracts again, like a first extraction.
      const resume = fromStage === "extract" && toStage === "extract" && options.extraction?.action === "resume"

      setStarting((current) => [...current, fromStage])
      if (fromStage === "sectioning") {
        const replaced = options.replaceManual ? (options.protectedReplacements ?? []).filter((record) => record.node === "page-sectioning") : []
        setReplacedSectioning(new Map(replaced.map((record) => [record.itemId, record.version])))
      }

      // Optimistically mark target stage(s) as queued and clear downstream
      const stagesToClear = new Set<StageName>(resume ? ["extract"] : options.restorePageIds ? STAGE_ORDER.slice(STAGE_ORDER.indexOf(fromStage as StageName), STAGE_ORDER.indexOf(toStage as StageName) + 1) : getStageClearOrder(fromStage as StageName))
      queryClient.setQueryData<StepStatusResponse>(stepStatusKey(label), (old) => {
        // Seed a base when the initial step-status fetch hasn't resolved yet
        // (e.g. a run kicked off right after landing on the book). Bailing out
        // on a cold cache would drop the optimistic "queued" state entirely and
        // leave the UI idle until the first poll lands.
        const base: StepStatusResponse = old ?? { stages: {}, steps: {}, error: null }
        const stages = { ...base.stages }
        const steps = { ...base.steps }
        const stepMessages = base.stepMessages ? { ...base.stepMessages } : null
        // A step that is reset has no completion, so it has no warnings either.
        const stepWarnings = base.stepWarnings ? { ...base.stepWarnings } : null
        const stepWarningSources = base.stepWarningSources ? { ...base.stepWarningSources } : null
        const stepWarningLegacyParts = base.stepWarningLegacyParts ? { ...base.stepWarningLegacyParts } : null

        for (const stage of stagesToClear) {
          const stageDef = PIPELINE.find((s) => s.name === stage)
          if (stageDef) {
            for (const step of stageDef.steps) {
              // Render-only: preserve page-sectioning step state
              if (renderOnly && step.name === "page-sectioning") continue
              if (resume && (steps[step.name] === "done" || steps[step.name] === "skipped")) continue
              steps[step.name] = "idle"
              delete stepMessages?.[step.name]
              delete stepWarnings?.[step.name]
              delete stepWarningSources?.[step.name]
              delete stepWarningLegacyParts?.[step.name]
            }
          }
          stages[stage] = "idle"
        }

        // Mark the target stage as queued
        stages[fromStage] = "queued"

        return {
          ...old,
          stages,
          steps,
          stepMessages: stepMessages && Object.keys(stepMessages).length > 0 ? stepMessages : null,
          stepWarnings: stepWarnings && Object.keys(stepWarnings).length > 0 ? stepWarnings : null,
          stepWarningSources: stepWarningSources && Object.keys(stepWarningSources).length > 0 ? stepWarningSources : null,
          stepWarningLegacyParts: stepWarningLegacyParts && Object.keys(stepWarningLegacyParts).length > 0 ? stepWarningLegacyParts : null,
          error: null,
          skippedPages: base.skippedPages,
        }
      })

      // Only clear data that the server actually removes. Invalidating an
      // attempt must not blank retained rendering or protected source drafts.
      const clearedNodes = new Set(resume ? [] : getStageRerunClearNodes(fromStage as StageName, toStage as StageName))
      const clearsPages = fromStage === "extract" && !resume
      const clearsRendering = !options.restorePageIds && (clearsPages || clearedNodes.has("web-rendering"))
      const clearsSectioning = !options.restorePageIds && (clearsPages || clearedNodes.has("page-sectioning"))
      if (clearsPages) {
        // Extract drops and rebuilds every page — empty the list so the extract
        // view shows its from-scratch run card while pages re-extract.
        queryClient.setQueryData<PageSummaryItem[]>(["books", label, "pages"], [])
      } else if (clearsRendering || clearsSectioning) {
        // Page list summaries (sidebar + run-card gating).
        queryClient.setQueryData<PageSummaryItem[]>(["books", label, "pages"], (old) =>
          old?.map((p) => ({
            ...p,
            ...(clearsRendering ? { hasRendering: false, renderingVersion: null } : {}),
            ...(clearsSectioning
              ? { sectionCount: 0, sections: [], prunedSections: [], sectioningVersion: null }
              : {}),
          }))
        )
        // Page detail caches (the storyboard preview reads page.rendering).
        // Match only the per-page detail queries (key length 4), not the list
        // (length 3) or the image queries (length 5).
        queryClient.setQueriesData<PageDetail>(
          {
            queryKey: ["books", label, "pages"],
            predicate: (q) => q.queryKey.length === 4 && q.queryKey[2] === "pages",
          },
          (old) =>
            old
              ? {
                  ...old,
                  ...(clearsRendering ? { rendering: null } : {}),
                  ...(clearsSectioning ? { sectioningTree: null } : {}),
                }
              : old,
        )
      }

      // Immediate spoken confirmation that the (button-click) run has started —
      // long LLM stages otherwise give a screen-reader user no feedback at all.
      announceRef.current(getStageRunningLabelI18n(fromStage))

      // Clear cosmetic progress only for downstream steps being reset
      for (const stage of stagesToClear) {
        const stageDef = PIPELINE.find((s) => s.name === stage)
        if (stageDef) {
          for (const step of stageDef.steps) {
            if (renderOnly && step.name === "page-sectioning") continue
            progressRef.current.delete(step.name)
          }
        }
      }
      setProgressTick((t) => t + 1)

      if (viewAfter) {
        navigate({ to: "/books/$label/$step", params: { label, step: toStage } })
      }

      // The server may accept the run after the user has gone elsewhere: the
      // view follows the run only from the page it was started on.
      const startedOn = window.location.pathname

      // Chain the API call so they arrive in click order
      runChainRef.current = runChainRef.current.then(async () => {
        try {
          // The Studio always opts into interactive page-error handling.
          await api.runStages(label, apiKey, { fromStage, toStage, renderOnly, pageErrorPolicy: "ask", storyboardConsent: options.storyboardConsent, replaceManual: options.replaceManual, protectedReplacements: options.protectedReplacements, extraction: options.extraction, restorePageIds: options.restorePageIds }, providerCredentials)
          if (options.viewAfterStart && window.location.pathname === startedOn) navigate({ to: "/books/$label/$step", params: { label, step: toStage } })
        } catch (error) {
          // The server refused to start (e.g. a model in the run's range has no
          // credential). Nothing ran, so say why instead of silently snapping
          // the optimistic "queued" state back to idle; other stages may still
          // be running or queued, so nothing else is reset.
          const detail = error instanceof Error && error.message ? error.message : null
          toast.error(
            detail
              ? i18n._(msg`Could not start ${getStageLabelI18n(fromStage)}: ${detail}`)
              : i18n._(msg`Could not start ${getStageLabelI18n(fromStage)}.`),
            {
              id: `run-start:${label}:${fromStage}`,
              duration: 12_000,
              // Damaged history blocks the run until it is recovered; take the
              // user straight to the book's History recovery settings.
              action: needsHistoryRecovery(detail)
                ? {
                    label: i18n._(msg`Inspect history`),
                    onClick: () => navigate(historyRecoveryRoute(label)),
                  }
                : undefined,
            },
          )
          announceRef.current(i18n._(msg`${getStageLabelI18n(fromStage)} did not start`), "assertive")
          if (fromStage === "sectioning") setReplacedSectioning(NO_VERSIONS)
          // The optimistic wipe above emptied the page caches for a run that
          // never happened — bring the real pages back.
          queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
        } finally {
          // Refetch to reconcile — the backend either cleared step_runs or
          // never touched them.
          void refreshRunStatus(queryClient, label).finally(() =>
            setStarting((current) => {
              const index = current.indexOf(fromStage)
              return index < 0 ? current : current.filter((_, at) => at !== index)
            }),
          )
        }
      })
    },
    [label, navigate, queryClient, storedProviderCredentials, anthropicKey, googleKey, customBaseUrl, customApiKey, azureKey, azureRegion, geminiKey]
  )

  // ------------------------------------------------------------------
  // Accessors
  // ------------------------------------------------------------------
  // Remember the last known stage states so loaders drawn before the status arrives pick the right frame.
  useEffect(() => {
    if (data?.stages) rememberStageStates(label, data.stages)
  }, [data, label])

  const stageState = useCallback(
    (stage: string): StageState => {
      const state = (data?.stages[stage] as StageState) ?? "idle"
      return state !== "running" && starting.includes(stage) ? "queued" : state
    },
    [data, starting]
  )

  const stepStateAccessor = useCallback(
    (step: string): StepState => {
      return (data?.steps[step] as StepState) ?? "idle"
    },
    [data]
  )

  const stepProgressAccessor = useCallback(
    (step: string): StepProgress | undefined => {
      // Reference progressTick to ensure reactivity
      void progressTick
      const progress = progressRef.current.get(step)
      if (progress) return progress
      if (data?.steps?.[step] !== "running") return undefined
      const message = data?.stepMessages?.[step]
      return message ? { message: sectioningErrorMessage(message) } : undefined
    },
    [data?.stepMessages, data?.steps, progressTick]
  )

  const stepErrorAccessor = useCallback(
    (step: string): string | undefined => {
      return sectioningErrorMessage(data?.stepErrors?.[step])
    },
    [data]
  )

  const stepMessageAccessor = useCallback(
    (step: string): string | undefined => {
      return data?.stepMessages?.[step]
    },
    [data]
  )

  /** The warnings a finished step left (e.g. pages an optional pass could
   *  not process). Studio translates them; a finished step's free-text
   *  message is never shown. Only for steps that are done. */
  const stepWarningsAccessor = useCallback(
    (step: string): StepWarningView[] => {
      if (data?.steps?.[step] !== "done") return NO_WARNINGS
      return data?.stepWarnings?.[step] ?? NO_WARNINGS
    },
    [data?.stepWarnings, data?.steps]
  )

  const stepWarningSourceAccessor = useCallback(
    (step: string): StepWarningSource | undefined => {
      if (data?.steps?.[step] !== "done") return undefined
      return data?.stepWarningSources?.[step]
    },
    [data?.stepWarningSources, data?.steps]
  )

  const stepLegacyPartsAccessor = useCallback(
    (step: string): number | undefined => {
      if (data?.steps?.[step] !== "done") return undefined
      return data?.stepWarningLegacyParts?.[step]
    },
    [data?.stepWarningLegacyParts, data?.steps]
  )

  const isRunning = starting.length > 0 || data?.runStatus === "running" || data?.runStatus === "cancelling" || Object.values(data?.stages ?? {}).some(
    (s) => s === "running" || s === "queued"
  )

  // ------------------------------------------------------------------
  // Cancel + page-error decisions
  // ------------------------------------------------------------------
  const cancelRun = useCallback(() => {
    setIsCancelling(true)
    announceRef.current(i18n._(msg`Cancelling run…`), "assertive")
    void api.cancelRun(label).catch(() => {
      // 404s resolve inside api.cancelRun; anything else means the request
      // didn't take — refetch so the UI reflects the true state.
      void refreshRunStatus(queryClient, label)
    })
  }, [label, queryClient])

  const resolveDecision = useCallback(
    (decisionId: string, action: "skip" | "stop", applyToAll?: boolean) => {
      // Optimistically drop it from the local queue; the server call (409 ==
      // already resolved) is treated as success.
      setPendingDecisions((prev) => prev.filter((p) => p.decisionId !== decisionId))
      void api.resolveDecision(label, { decisionId, action, applyToAll }).catch(() => {
        void refreshRunStatus(queryClient, label)
      })
    },
    [label, queryClient]
  )

  const skipPages = useCallback(
    (pageIds: string[]) => {
      if (pageIds.length === 0) return
      const skipping = new Set(pageIds)
      setPendingDecisions((prev) => prev.filter((p) => !skipping.has(p.pageId)))
      queryClient.setQueryData<StepStatusResponse>(stepStatusKey(label), (old) =>
        old ? { ...old, skippedPages: [...new Set([...(old.skippedPages ?? []), ...pageIds])] } : old
      )
      void api.skipPages(label, pageIds).catch(() => {
        queryClient.invalidateQueries({ queryKey: stepStatusKey(label) })
      })
    },
    [label, queryClient]
  )

  const resumePages = useCallback(
    (pageIds: string[]) => {
      if (pageIds.length === 0) return
      // Active Resume hands the pages to the running operation's original
      // admission. Saved skips stay until server status reports them gone;
      // a plain request that raced an idle book never queues a fresh run.
      void api.resumePages(label, pageIds).then(
        () => { void queryClient.invalidateQueries({ queryKey: stepStatusKey(label) }) },
        (error) => {
          void queryClient.invalidateQueries({ queryKey: stepStatusKey(label) })
          toast.error(error instanceof Error && error.message ? error.message : i18n._(msg`Could not retry the page.`))
        },
      )
    },
    [label, queryClient]
  )

  // Forgotten when the run ends, so a later run started elsewhere is not judged by these versions. After a good end the
  // page list is read first: until then its last pages still have their old version. A page that fails reads as "error"
  // while the run asks whether to skip it: that run is not over.
  const sectioningState = stageState("sectioning")
  const sectioningEnded = sectioningState === "error" ? data?.runStatus !== "running" && data?.runStatus !== "cancelling" : sectioningState !== "queued" && sectioningState !== "running"
  useEffect(() => {
    if (!sectioningEnded || replacedSectioning.size === 0) return
    let current = true
    const forget = () => {
      if (current) setReplacedSectioning(NO_VERSIONS)
    }
    if (sectioningState === "done") void queryClient.invalidateQueries({ queryKey: ["books", label, "pages"], exact: true }).finally(forget)
    else forget()
    return () => {
      current = false
    }
  }, [sectioningEnded, sectioningState, replacedSectioning, queryClient, label])
  const sectioningBeforeRun = sectioningState === "error" || sectioningState === "idle" ? NO_VERSIONS : replacedSectioning

  const polledSkippedPages = data?.skippedPages
  const skippedPageIds = useMemo(() => new Set(polledSkippedPages ?? []), [polledSkippedPages])

  // Reconcile "cancelling…" across refresh/reconnect from the polled runStatus.
  // Force true when the server says "cancelling"; clear only on a terminal state.
  // "running" is deliberately left alone: right after the cancel click the poll
  // may still report "running" before the abort is processed, and resetting here
  // would flicker the button back to "Cancel".
  const polledRunStatus = data?.runStatus
  useEffect(() => {
    if (polledRunStatus === "cancelling") {
      setIsCancelling(true)
    } else if (
      polledRunStatus === "idle" ||
      polledRunStatus === "completed" ||
      polledRunStatus === "failed" ||
      polledRunStatus === "cancelled"
    ) {
      setIsCancelling(false)
    }
  }, [polledRunStatus])

  // Recover pending decisions from the poll (after refresh/reconnect) — union
  // with the SSE-learned ones, deduped by id. Resolution is driven by
  // resolveDecision / the cancelled event / a 409, not by absence here, so a
  // just-arrived SSE decision doesn't flicker while the poll catches up.
  const polledDecisions = data?.pendingDecisions
  useEffect(() => {
    if (!polledDecisions || polledDecisions.length === 0) return
    setPendingDecisions((prev) => {
      const ids = new Set(prev.map((p) => p.decisionId))
      const additions = polledDecisions.filter((d) => !ids.has(d.decisionId))
      return additions.length > 0 ? [...prev, ...additions] : prev
    })
  }, [polledDecisions])

  return {
    sourceUpdateStages: data?.sourceUpdateStages ?? [],
    storyboardSourceDifferences: data?.storyboardSourceDifferences ?? EMPTY_DIFFERENCES,
    storyboardCoverage: data?.coverage,
    extractRerun: data?.extractRerun,
    extractRerunDiscards: data?.extractRerunDiscards,
    refreshExtractRerun: async () => {
      // Read outside the shared status query: any status refresh cancels a read
      // of that query, and a cancelled read answers with the cached status.
      const fresh = await api.getStepStatus(label)
      void queryClient.invalidateQueries({ queryKey: stepStatusKey(label), exact: true })
      return fresh.extractRerun
    },
    bookLabel: label,
    stageState,
    stepState: stepStateAccessor,
    stepProgress: stepProgressAccessor,
    stepError: stepErrorAccessor,
    stepMessage: stepMessageAccessor,
    stepWarnings: stepWarningsAccessor,
    stepWarningSource: stepWarningSourceAccessor,
    stepLegacyParts: stepLegacyPartsAccessor,
    error: sectioningErrorMessage(data?.error ?? undefined) ?? null,
    isRunning,
    isCancelling,
    isStatusLoading: isPending,
    queueRun,
    cancelRun,
    pendingDecisions,
    resolveDecision,
    skippedPageIds,
    sectioningBeforeRun,
    skipPages,
    resumePages,
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Localized screen-reader announcement for a completed ad-hoc background task. */
function taskCompleteMessage(kind: string | undefined): string {
  switch (kind) {
    case "package-adt":
      return i18n._(msg`Book package ready`)
    case "image-generate":
      return i18n._(msg`Image generated`)
    case "ai-edit":
      return i18n._(msg`AI edit complete`)
    case "re-render":
      return i18n._(msg`Page re-rendered`)
    case "transcribe-timestamps":
      return i18n._(msg`Word highlighting ready`)
    default:
      return i18n._(msg`Task complete`)
  }
}

function aiEditNoticeMessage(notice: AiEditOutcomeNotice): string {
  return notice.kind === "unsupported"
    ? i18n._(msg`AI editing can't do this`)
    : i18n._(msg`This AI edit may not have been fully applied`)
}


function removeStepMessage(
  messages: Record<string, string> | null | undefined,
  step: string,
): Record<string, string> | null {
  if (!messages?.[step]) return messages ?? null
  const next = { ...messages }
  delete next[step]
  return Object.keys(next).length > 0 ? next : null
}

/** Stable empty list, so accessors do not hand out a new array per render. */
const NO_WARNINGS: StepWarningView[] = []

/** A live event's warnings, parsed one by one like storage does: elements this
 *  app cannot parse are counted into one `unrecognized`, never dropped. */
function readEventWarnings(raw: unknown): StepWarningView[] {
  if (!Array.isArray(raw) || raw.length === 0) return NO_WARNINGS
  const known: StepWarningView[] = []
  let unrecognized = 0
  for (const item of raw) {
    const warning = StepWarning.safeParse(item)
    if (warning.success) known.push(warning.data)
    else unrecognized++
  }
  return unrecognized > 0 ? [...known, { kind: "unrecognized", count: unrecognized }] : known
}

function removeStepWarnings<T>(
  warnings: Record<string, T> | null | undefined,
  step: string,
): Record<string, T> | null {
  if (!warnings?.[step]) return warnings ?? null
  const next = { ...warnings }
  delete next[step]
  return Object.keys(next).length > 0 ? next : null
}

function removeStepError(
  errors: Record<string, string> | null | undefined,
  step: string,
): Record<string, string> | null {
  if (!errors?.[step]) return errors ?? null
  const next = { ...errors }
  delete next[step]
  return Object.keys(next).length > 0 ? next : null
}
