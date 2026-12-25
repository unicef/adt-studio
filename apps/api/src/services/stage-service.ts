import type { ReviewApplicationContext } from "@adt/pipeline"
import { randomUUID } from "node:crypto"
import { requireExistingBook } from "../utils/book-exists.js"
import { STAGE_ORDER, type OutputRunScope, type OutputIdentity, type ProgressEvent } from "@adt/types"
import { prepareSectioningRun } from "@adt/pipeline"
import type { StageName, StepName, PageErrorPolicy, PageErrorAction } from "@adt/types"
import { createBookStorage, resolveBookPaths, withBookWriter } from "@adt/storage"
import type { ResolvedCredentials } from "@adt/llm"
import type { BookEventBus } from "./book-event-bus.js"
import type { PageErrorDecisions } from "./page-error-decisions.js"

export type StageRunStatus =
  | "idle"
  | "running"
  | "cancelling"
  | "cancelled"
  | "completed"
  | "failed"

export interface StageRunJob {
  id: string
  label: string
  status: StageRunStatus
  fromStage: string
  toStage: string
  error?: string
  startedAt?: number
  completedAt?: number
  /** Per-job cancellation. abort() is called by cancelStageRun. */
  controller: AbortController
  outputScope: OutputRunScope
  restorePageIds?: string[]
  /** Live work from the admitted publisher, never client-supplied IDs. */
  storyboardPageIds?: readonly string[]
  storyboardResumeAdmission?: (pageIds: readonly string[]) => void
}

export interface QueuedStageRun {
  id: string
  fromStage: string
  toStage: string
  options: StageRunOptions
}

interface BookRunState {
  active: StageRunJob | null
  queue: QueuedStageRun[]
  runRevision: string
  publicationTime: number
}

export interface BookRunStatus {
  /** Changes after a run settles or the service restarts; survives queue drain. */
  runRevision?: string
  /** Monotonic age of the publication/epoch, independent of client wall clocks. */
  publicationAgeMs?: number
  active: StageRunJob | null
  queue: Array<{ id: string; fromStage: string; toStage: string }>
}

export interface StageRunOptions {
  storyboardConsent?: import("@adt/types").StoryboardConsent
  /** Process-owned review binding; consumed by the preservation caller migration. */
  readonly reviewApplicationContext?: ReviewApplicationContext
  replaceManual?: boolean
  protectedReplacements?: import("@adt/types").AuthoredReplacement[]
  outputScope?: OutputRunScope
  /** Internal publication boundary for one guarded catalog review operation. */
  publishReviewSource?: (identities: OutputIdentity[], publish: () => void) => void
  booksDir: string
  /** Request-scoped provider credentials. Values are never persisted. */
  credentials: ResolvedCredentials
  promptsDir: string
  webAssetsDir?: string
  configPath?: string
  fromStage: string
  toStage: string
  /** When true, skip page-sectioning and only re-render from existing section data. */
  renderOnly?: boolean
  /** Extract re-run request (SPEC-0003 RAC-21), re-checked at every admission. */
  extraction?: import("@adt/types").ExtractRerunRequest
  restorePageIds?: string[]
  beforeRun?: () => void
  /** Cancellation signal for the run. Aborts in-flight LLM calls and stops the
   *  runner at the next checkpoint. Set by the service per job. */
  signal?: AbortSignal
  /** How to react when a page fails inside a per-page step. Defaults to "stop"
   *  (accumulate + fail at the end — the historical behavior). */
  pageErrorPolicy?: PageErrorPolicy
  /** Ask the user how to handle a failed page (only used when pageErrorPolicy
   *  is "ask"). Bound to this run's label by the service. */
  requestPageDecision?: (input: {
    step: StepName
    pageId: string
    error: string
  }) => Promise<PageErrorAction>
  pageSkips?: {
    admit?(pageIds: readonly string[], validate: (pageIds: readonly string[]) => void): void
    clearSkipped?(pageId: string): void
    isSkipped(pageId: string): boolean
    onSkip(listener: (pageId: string) => void): () => void
    onResume?(listener: (pageId: string) => void): () => void
    close?(): void
  }
}

export interface StageRunProgress {
  emit(event: ProgressEvent): void
}

export interface StageRunner {
  run(
    label: string,
    options: StageRunOptions,
    progress: StageRunProgress
  ): Promise<void>
}

export interface StageService {
  getStatus(label: string): BookRunStatus
  /** Get stage names that are queued (waiting to run). */
  getQueuedStages(label: string): StageName[]
  startStageRun(
    label: string,
    options: StageRunOptions
  ): { status: "started" | "queued"; id: string }
  /** Request cancellation of the active run. Queued runs are preserved and will
   *  start after the active run unwinds. Returns "cancelling" while the run
   *  unwinds, "cancelled" if only a queue was cleared, or null when there is
   *  nothing to cancel (→ 404). */
  cancelStageRun(label: string): { status: "cancelling" | "cancelled" } | null
  skipStageOutputs(label: string, identities: OutputIdentity[]): boolean
}


function runIncludesStage(options: Pick<StageRunOptions, "fromStage" | "toStage">, stage: StageName): boolean {
  const index = STAGE_ORDER.indexOf(stage)
  return (
    STAGE_ORDER.indexOf(options.fromStage as StageName) <= index &&
    index <= STAGE_ORDER.indexOf(options.toStage as StageName)
  )
}

export function createStageService(
  runner: StageRunner,
  eventBus: BookEventBus,
  decisions?: PageErrorDecisions
): StageService {
  const books = new Map<string, BookRunState>()
  const initialRunRevision = randomUUID()
  const initialPublicationTime = performance.now()

  function getOrCreateState(label: string): BookRunState {
    let state = books.get(label)
    if (!state) {
      state = { active: null, queue: [], runRevision: initialRunRevision, publicationTime: initialPublicationTime }
      books.set(label, state)
    }
    return state
  }

  async function executeJob(
    label: string,
    job: StageRunJob,
    options: StageRunOptions
  ): Promise<void> {
    const progress: StageRunProgress = {
      emit(event: ProgressEvent) {
        eventBus.emit(label, { type: "progress", data: event })
      },
    }

    // Inject the cancellation signal and (interactive-mode) decision hook. Done
    // here — not in the route — so both immediate and queued jobs get the job's
    // own controller and a label-bound broker.
    const effectiveOptions: StageRunOptions = {
      ...options,
      outputScope: job.outputScope,
      signal: job.controller.signal,
      requestPageDecision: decisions
        ? (input) => decisions.requestDecision({ label, ...input })
        : undefined,
      pageSkips: decisions
        ? {
            isSkipped: (pageId) => decisions.isPageSkipped(label, pageId),
            clearSkipped: (pageId) => decisions.clearSkippedPage(label, pageId),
            onSkip: (listener) => decisions.onPageSkip(label, listener),
            onResume: (listener) => decisions.onPageResume(label, listener),
            admit: (pageIds, validate) => { job.storyboardPageIds = [...pageIds]; job.storyboardResumeAdmission = validate },
            close: () => { job.storyboardPageIds = []; job.storyboardResumeAdmission = undefined; decisions.closePageSkips(label) },
          }
        : undefined,
    }

    if (runIncludesStage(options, "storyboard")) decisions?.openPageSkips(label)

    try {
      await withBookWriter(requireExistingBook(label, options.booksDir), async () => {
        try {
          job.controller.signal.throwIfAborted()
          prepareSectioningRun(label, options.booksDir, options.fromStage as StageName, options.toStage as StageName, options.configPath, options.extraction)
          options.beforeRun?.()
          await runner.run(label, effectiveOptions, progress)
        } catch (err) {
          if (job.controller.signal.aborted) {
            // Keep the same lease through cancellation unwind. A queued job
            // has no outer admission lease: releasing here before cleanup
            // would let us erase a subsequent writer's running-step records.
            try {
              const storage = createBookStorage(label, options.booksDir)
              try { storage.clearRunningStepRuns() } finally { storage.close() }
            } catch (cleanupErr) {
              console.error(`[stage-run] ${label} cancel cleanup failed:`, cleanupErr)
            }
          }
          throw err
        }
      })
      // Resolved: either a real completion, or a cancel that landed after the
      // last checkpoint so all remaining work finished. Both are "completed" —
      // no cancelled event, no step reset (the run genuinely finished).
      job.status = "completed"
      job.completedAt = Date.now()
      Object.assign(getOrCreateState(label), { runRevision: job.id, publicationTime: performance.now() })
      eventBus.emit(label, { type: "stage-run-complete", label })
    } catch (err) {
      if (job.controller.signal.aborted) {
        // The runner and its cleanup have settled under the writer lease.
        job.status = "cancelled"
        job.completedAt = Date.now()
        Object.assign(getOrCreateState(label), { runRevision: job.id, publicationTime: performance.now() })
        eventBus.emit(label, { type: "stage-run-cancelled", label })
      } else {
        const message = err instanceof Error ? err.message : String(err)
        console.error(`[stage-run] ${label} failed:`, message)
        job.status = "failed"
        job.error = message
        job.completedAt = Date.now()
        Object.assign(getOrCreateState(label), { runRevision: job.id, publicationTime: performance.now() })
        eventBus.emit(label, { type: "stage-run-error", label, error: message, ...((err instanceof Error && "code" in err && typeof err.code === "string") ? { code: err.code } : {}) })
      }
    } finally {
      // Clear any per-run page-error policy / pending decisions so they never
      // leak into the next run of this book.
      decisions?.clearForRun(label)
      decisions?.closePageSkips(label)
    }

    drainQueue(label)
  }

  function drainQueue(label: string): void {
    const state = books.get(label)
    if (!state) return
    if (state.queue.length === 0) {
      // Keep failed jobs so active?.error survives page refresh.
      // Clear completed AND cancelled jobs — their post-run state is fully
      // captured in the DB (cancelled steps are back to idle), so there's
      // nothing to preserve for a refresh.
      if (state.active?.status !== "failed") {
        state.active = null
      }
      return
    }

    const next = state.queue.shift()!
    const job: StageRunJob = {
      id: next.id,
      label,
      status: "running",
      fromStage: next.fromStage,
      toStage: next.toStage,
      startedAt: Date.now(),
      controller: new AbortController(),
      outputScope: structuredClone(next.options.outputScope ?? {}),
      restorePageIds: next.options.restorePageIds,
    }
    state.active = job

    eventBus.emit(label, {
      type: "queue-next",
      label,
      fromStage: next.fromStage,
      toStage: next.toStage,
    })

    executeJob(label, job, next.options).catch(() => {})
  }

  return {
    getStatus(label: string): BookRunStatus {
      const state = books.get(label)
      if (!state) return { active: null, queue: [], runRevision: initialRunRevision, publicationAgeMs: performance.now() - initialPublicationTime }
      return {
        active: state.active,
        runRevision: state.runRevision,
        publicationAgeMs: performance.now() - state.publicationTime,
        queue: state.queue.map((q) => ({
          id: q.id,
          fromStage: q.fromStage,
          toStage: q.toStage,
        })),
      }
    },

    getQueuedStages(label: string): StageName[] {
      const state = books.get(label)
      if (!state) return []
      const queued = new Set<StageName>()

      for (const q of state.queue) {
        const from = STAGE_ORDER.indexOf(q.fromStage as StageName)
        const to = STAGE_ORDER.indexOf(q.toStage as StageName)
        if (from !== -1 && to !== -1) {
          for (let i = from; i <= to; i++) {
            queued.add(STAGE_ORDER[i])
          }
        }
      }

      return [...queued]
    },

    startStageRun(
      label: string,
      options: StageRunOptions
    ): { status: "started" | "queued"; id: string } {
      requireExistingBook(label, options.booksDir)
      const state = getOrCreateState(label)
      const id = randomUUID()

      // Queue behind a run that is active OR still unwinding a cancel. Without
      // the "cancelling" case a start during the cancel window would begin
      // immediately, in parallel with the run still tearing down — two runners
      // on one book, and the cancel's cleanup would delete the new run's rows.
      // The post-cancel drainQueue picks this up instead.
      if (
        state.active?.status === "running" ||
        state.active?.status === "cancelling"
      ) {
        state.queue.push({
          id,
          fromStage: options.fromStage,
          toStage: options.toStage,
          options,
        })
        return { status: "queued", id }
      }

      // Start immediately
      const job: StageRunJob = {
        id,
        label,
        status: "running",
        fromStage: options.fromStage,
        toStage: options.toStage,
        startedAt: Date.now(),
        controller: new AbortController(),
        outputScope: structuredClone(options.outputScope ?? {}),
        restorePageIds: options.restorePageIds,
      }
      // Admission precedes the success response. Retain that
      // same lease across deferred execution; no competing writer can enter
      // between preparation and the runner's first instruction.
      const work = withBookWriter(requireExistingBook(label, options.booksDir), () => {
        // Request validation is read-only. Mutating preparation belongs to
        // executeJob, after its cancellation check and execution-time guards.
        state.active = job
        return new Promise<void>((resolve) => setImmediate(() => {
          executeJob(label, job, options).finally(resolve)
        }))
      })
      void work.catch(() => {}) // executeJob records the task result.

      return { status: "started", id }
    },

    skipStageOutputs(label: string, identities: OutputIdentity[]): boolean {
      const job = books.get(label)?.active
      if (job?.status !== "running") return false
      const skipped = job.outputScope.skip ??= []
      for (const identity of identities) {
        if (!skipped.some((item) => item.kind === identity.kind && item.id === identity.id && item.language === identity.language && item.voiceSlot === identity.voiceSlot)) skipped.push(identity)
      }
      return true
    },

    cancelStageRun(
      label: string
    ): { status: "cancelling" | "cancelled" } | null {
      const state = books.get(label)
      const active = state?.active

      // Second click / duplicate request while the cancel is already unwinding:
      // idempotent no-op.
      if (active?.status === "cancelling") {
        return { status: "cancelling" }
      }

      if (active?.status === "running") {
        active.status = "cancelling"
        active.controller.abort()
        // Unblock any pending page-error decision so the runner unwinds now
        // rather than waiting out the safety timeout.
        decisions?.clearForRun(label, "stop")
        // The abort branch of executeJob emits stage-run-cancelled once the
        // runner settles and flips the status to "cancelled".
        return { status: "cancelling" }
      }

      // No active running job. Only a queue to clear (e.g. jobs waiting behind
      // one that already finished, or a hung failed job kept for its error).
      if (state && state.queue.length > 0) {
        state.queue = []
        return { status: "cancelled" }
      }

      // Nothing to cancel — includes a "failed" job pinned as active with no
      // queue. Aborting it would strand isCancelling forever with no executeJob
      // to emit "cancelled".
      return null
    },
  }
}
