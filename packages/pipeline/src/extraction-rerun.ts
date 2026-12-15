import fs from "node:fs"
import path from "node:path"
import { PIPELINE, type ExtractionInputs, type ExtractRerunAction, type ExtractRerunBlockedReason, type ExtractRerunRequest, type ExtractRerunStatus } from "@adt/types"
import { ExtractionAdmissionError, getStorageBookDir, readExtractionManifest, type ExtractOnlyInspection, type Storage } from "@adt/storage"
import type { CurrentExtractionInputs } from "./extraction-admission.js"

/** `none`: no extraction.json (a book never extracted, or extracted before the
 * record existed). `unreadable`: the file exists and does not parse. */
export type ExtractionRecordState = "none" | "complete" | "failed" | "extracting" | "unreadable"

export interface ExtractRerunInput {
  inspection: ExtractOnlyInspection
  record: ExtractionRecordState
  /** The record's attempt; null when there is none or it is unreadable. */
  attemptId: string | null
  /** Digest of the content a retry or replace discards; null when the book is
   * not Extract-only or the content could not be read. */
  contentToken: string | null
  pageCount: number
  /** Rows of step_runs; steps of other stages are ignored. */
  stepRuns: ReadonlyArray<{ step: string; status: string }>
  isPart: boolean
  /** A stage run is active or queued for this book. */
  runActive: boolean
  /** The book's saved extraction settings are no longer the ones its complete
   * extraction used. False when that cannot be told (no record, no PDF) and on
   * a part book. */
  settingsChanged: boolean
}

const EXTRACT_STEPS = PIPELINE.find((stage) => stage.name === "extract")!.steps.map((step) => step.name)

/** SPEC-0003 RAC-21–24: which of resume, retry and replace a Studio/API Extract
 * run may perform on this book, and the reason when none. Pure; the run request
 * that acts on the answer re-checks it under the writer lease. */
export function decideExtractRerun(input: ExtractRerunInput): ExtractRerunStatus {
  const { attemptId, contentToken } = input
  const none = (blockedReason: ExtractRerunBlockedReason | null): ExtractRerunStatus => ({ actions: [], attemptId, contentToken: null, blockedReason })
  /** Retry and replace discard content, so each is offered only with the token
   * its request must carry; resume discards nothing and needs none. */
  const offer = (wanted: ExtractRerunAction[], whenNone: ExtractRerunBlockedReason): ExtractRerunStatus => {
    const actions = wanted.filter((action) => action === "resume" || contentToken !== null)
    if (!actions.length) return none(wanted.length ? "unrecognized-content" : whenNone)
    return { actions, attemptId, contentToken: actions.some((action) => action !== "resume") ? contentToken : null, blockedReason: null }
  }
  if (input.runActive) return none("run-active")
  if (!input.inspection.extractOnly) return none(input.inspection.reason)
  // A failed, cancelled, interrupted or unreadable extraction keeps nothing usable.
  if (input.record !== "complete" && input.record !== "none") return offer(["retry"], "unrecognized-content")
  // No pages and no record is a first extraction, which needs no re-run action.
  if (input.pageCount === 0) return none(input.record === "complete" ? "extraction-inconsistent" : null)
  const statuses = new Map(input.stepRuns.map((run) => [run.step, run.status]))
  const pending = EXTRACT_STEPS.some((step) => !["done", "skipped"].includes(statuses.get(step) ?? "idle"))
  // A resume finishes the extraction on its existing pages. Once the settings
  // it was made with have changed, finishing would leave the change unused
  // without saying so: only a replace applies it.
  const resume = pending && !input.settingsChanged
  // A part's page window is fixed and its extraction must stay mergeable.
  return offer([...(resume ? ["resume" as const] : []), ...(input.isPart ? [] : ["replace" as const])], "part-book")
}

/** The settings a resume must still match: the ones that decide which pages
 * exist and what was read from them. `spreadPairs` is left out: applying
 * spreads after the extraction changes the pages and the settings without
 * the record, and a resume works on such a book (RAC-21). The contract version
 * is the app's, not the user's. */
const RESUME_SETTINGS = ["startPage", "endPage", "spreadMode", "vectorTextGrouping", "keepCoveredRasters", "removeWatermarks", "fixedLayout"] as const

/** Gather the inputs from an open book and decide. Reads only: no writer lease,
 * no migration beyond what opening the storage already did. `currentInputs`
 * resolves the inputs an extraction would record with the settings saved now.
 * Settings an extraction would refuse count as changed; when they cannot be
 * resolved at all (null), or without `currentInputs`, they count as unchanged. */
export function readExtractRerunStatus(storage: Storage, runActive: boolean, currentInputs?: () => CurrentExtractionInputs): ExtractRerunStatus {
  const bookDir = getStorageBookDir(storage)
  let record: ExtractionRecordState = "unreadable"
  let attemptId: string | null = null
  let recorded: ExtractionInputs | null = null
  try {
    const manifest = readExtractionManifest(bookDir)
    record = manifest?.status ?? "none"
    attemptId = manifest?.attemptId ?? null
    recorded = manifest?.inputs ?? null
  } catch (error) {
    if (!(error instanceof ExtractionAdmissionError)) throw error
  }
  // Status is polled throughout a run, when the answer cannot change: skip
  // the directory and table scan. decideExtractRerun applies the same rule.
  if (runActive) return { actions: [], attemptId, contentToken: null, blockedReason: "run-active" }
  const inspection = storage.inspectExtractOnly?.() ?? { extractOnly: false as const, reason: "unrecognized-content" as const, detail: "storage:uninspectable" }
  // A token that cannot be read leaves resume alone: retry and replace need it.
  let contentToken: string | null = null
  if (inspection.extractOnly) {
    try {
      contentToken = storage.readExtractContentToken?.() ?? null
    } catch { /* fail closed: no token, so no action that discards content */ }
  }
  const isPart = fs.existsSync(path.join(bookDir, "part.json"))
  // Compared only where it can withhold a resume: a complete record on a book
  // that is not a part. A part's window is fixed, and its other settings are
  // checked when it is retried or merged.
  let settingsChanged = false
  if (inspection.extractOnly && record === "complete" && recorded && !isPart && currentInputs) {
    const current = currentInputs()
    settingsChanged = current === "invalid" || (current !== null && RESUME_SETTINGS.some((key) => current[key] !== recorded[key]))
  }
  return decideExtractRerun({
    inspection, record, attemptId, runActive,
    contentToken,
    pageCount: storage.getPages().length,
    stepRuns: storage.getStepRuns(),
    isPart,
    settingsChanged,
  })
}

/** Blocked reasons of a book that is Extract-only and offers no action. Every
 * other reason, including one added later, means the book is not Extract-only. */
const EXTRACT_ONLY_REASONS: ReadonlySet<ExtractRerunBlockedReason | null> = new Set([null, "part-book", "extraction-inconsistent"])

/** Is the book Extract-only, with `status` read by readExtractRerunStatus? */
const isExtractOnly = (status: ExtractRerunStatus): boolean => status.actions.length > 0 || EXTRACT_ONLY_REASONS.has(status.blockedReason)

/** SPEC-0003 RAC-21–23 admission of an Extract re-run request, re-checked
 * under the writer lease by every caller. False: the book is not Extract-only,
 * and the caller keeps today's refusal. Throws before any write when the book
 * is Extract-only and the request no longer matches it. */
export function admitExtractRerun(storage: Storage, request: ExtractRerunRequest, currentInputs?: () => CurrentExtractionInputs): boolean {
  const status = readExtractRerunStatus(storage, false, currentInputs)
  if (!isExtractOnly(status)) return false
  const bound = request.action === "resume" ? status.attemptId === request.attemptId : isBoundTo(status, request)
  if (!status.actions.includes(request.action) || !bound) throw new ExtractionAdmissionError("EXTRACTION_RERUN_STALE")
  return true
}

/** What a retry or replace is bound to: the extraction, and the content the
 * request was made against (SPEC-0003 "Consent and binding"). */
export interface ExtractResetBinding { attemptId: string | null; contentToken?: string }

/** The book still holds the extraction and the content the request names. An
 * edit, an image decision or an upload made since changes the token. */
const isBoundTo = (status: ExtractRerunStatus, binding: ExtractResetBinding): boolean =>
  status.attemptId === binding.attemptId && status.contentToken !== null && status.contentToken === binding.contentToken

/** Reset step 1 (RAC-22/23): the same admission for the reset itself, which is
 * bound to an extraction and its content, not to one action. A reset serves
 * retry and replace alike, so either being offered admits it. */
export function admitExtractReset(storage: Storage, binding: ExtractResetBinding): boolean {
  const status = readExtractRerunStatus(storage, false)
  if (!isExtractOnly(status)) return false
  if (!status.actions.some((action) => action !== "resume") || !isBoundTo(status, binding)) throw new ExtractionAdmissionError("EXTRACTION_RERUN_STALE")
  return true
}

/** Reset step 5 (RAC-22/23): the book holds nothing the new extraction would
 * collide with. Initial admission cannot be reused here: it refuses the LLM
 * log, typography, style guides and the extraction record a reset keeps. */
export function assertExtractResetComplete(storage: Storage): void {
  const inspection = storage.inspectExtractOnly?.()
  const leftover = inspection?.extractOnly ? storage.findExtractResetLeftover?.() : "storage:not-extract-only"
  if (leftover !== null) throw new ExtractionAdmissionError("EXTRACTION_INCOMPLETE")
}
