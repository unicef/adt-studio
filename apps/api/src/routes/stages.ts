import { storyboardWorkProjector } from "../services/storyboard-review.js"
import { storyboardInputSources } from "../services/storyboard-input-sources.js"
import type { ReviewApplicationContext } from "@adt/pipeline"
import { requireExistingBook } from "../utils/book-exists.js"
import { storyboardPackageComplete, currentStoryboardCoverage, currentStoryboardSourceDifferences } from "../services/storyboard-package-coverage.js"
import fs from "node:fs"
import path from "node:path"
import { Hono } from "hono"
import { streamSSE } from "hono/streaming"
import { HTTPException } from "hono/http-exception"
import { z } from "zod"
import { createBookStorage, openBookDb, withBookWriter, ExtractionAdmissionError } from "@adt/storage"
import type { Storage, StepRunRow } from "@adt/storage"
import type { ExtractRerunDiscards, ExtractRerunStatus, StepWarningSource, StepWarningView, StoryboardSourceDifference } from "@adt/types"
import { StoryboardConsent, ExtractRerunRequest, AuthoredRunOptions, OUTPUT_KIND_TO_STAGE, SourceGeneratorStep, OutputSkipRequest, OutputRunScope, StageName, STAGE_ORDER, STEP_TO_STAGE, PIPELINE, IMPORTED_ADT_LOCKED_STAGES, parseBookLabel, getStageRerunClearNodes, getStageClearOrder, PageErrorPolicy, DecisionBody, SkipPagesBody, ResumePagesBody, ResumePagesActiveResponse, ResumePagesIdleResponse, ResumePagesStoryboardProtection, TTSOutput, WordTimestampOutput, parseVoiceSlotEntryId, sectionIdOfAnswerTextId } from "@adt/types"
import { assertStageRunModelCredentials } from "@adt/llm"
import {
  loadBookConfig, AuthoredReplacementError, readStoryboardProtection, observeStoryboardProtection, selectStoryboardPages, assertStoryboardRenderRequest,
  getSourceGenerationUpdates,
  keepSourceGeneration,
  withSourceGenerationTracking,
  activeSectioningPages, sectioningReplacementSignature, admitSectioningRun, storyboardCoverage,
  isFixedLayoutBook,
  prepareSectioningRun,
  readExtractRerunStatus,
  currentExtractionInputs,
  collectSpentSectionIds,
  retireSectionIds,
  NOTHING_RETIRED,
  PAGE_SECTIONING_NODE,
  prepareStoryboardContextEvidence,
  SectioningSafetyError,
} from "@adt/pipeline"
import type { SectionIdRetirementResult } from "@adt/pipeline"
import { isImportedAdtProjectLabel } from "../services/adt-import/source.js"
import type { StageService } from "../services/stage-service.js"
import type { BookEventBus, BookSSEEvent } from "../services/book-event-bus.js"
import type { PageErrorDecisions } from "../services/page-error-decisions.js"
import { readProviderCredentials } from "../middleware/provider-credentials.js"
import { protectedAuthoredRecords } from "../services/authored-output-service.js"
import { onlySkippedPagesMissing, readSkippedPageIds, restoreRunPlan } from "../services/page-skips.js"
import { retireWithPreservedRecordings, DETACHED_AUDIO_DIR } from "../services/detached-audio.js"

const StageRunBody = z
  .object({
    ...AuthoredRunOptions.shape,
    storyboardConsent: StoryboardConsent.optional(),
    fromStage: StageName,
    toStage: StageName,
    renderOnly: z.boolean().optional(),
    pageErrorPolicy: PageErrorPolicy.optional(),
    outputScope: OutputRunScope.optional(),
    extraction: ExtractRerunRequest.optional(),
    restorePageIds: SkipPagesBody.shape.pageIds.optional(),
  })
  .strict()
  // SPEC-0003 RAC-21: an Extract re-run never extends into later stages.
  .refine((body) => !body.extraction || (body.fromStage === "extract" && body.toStage === "extract"), {
    message: "extraction is accepted only on a run from extract to extract",
    path: ["extraction"],
  })

/**
 * Does this rerun delete the `page-sectioning` history that section ids are
 * allocated from?
 *
 * Only that node. Storyboard keeps `fixed-layout-sectioning` history and switches
 * its active tree during publication. Its id is not allocated — `sectionFixedLayoutPage` derives the page's
 * single section id from the pageId alone, so regenerating it produces the same
 * id and nothing pinned to it was ever at risk. Retiring those ids would detach
 * every pinned video on each storyboard rerun of a fixed-layout book, and on a
 * reflowable book carrying a stale fixed-layout row it would retire a `_sec001`
 * the live `page-sectioning` still owns.
 */
function clearsSectionIdHistory(fromStage: StageName, toStage: StageName): boolean {
  // `clearExtractedData` drops every node except the font ones, sectioning included.
  if (fromStage === "extract") return true
  const cleared: string[] = getStageRerunClearNodes(fromStage, toStage)
  return cleared.includes(PAGE_SECTIONING_NODE)
}

/**
 * Does any speech manifest hold audio keyed to a section at all?
 *
 * Only `${sectionId}_ans_*` entries can ever be retired, so a book whose audio
 * is all page text, glossary and quiz content has nothing at stake no matter how
 * its sections are renumbered. Reads the rows rather than merely checking that
 * they exist, which is what makes the fast path below still worth having.
 */
function hasAnswerSpeechEntries(storage: Storage): boolean {
  const isAnswer = (textId: string): boolean => sectionIdOfAnswerTextId(textId) !== null
  for (const itemId of storage.getNodeItemIds("tts")) {
    const parsed = TTSOutput.safeParse(storage.getLatestNodeData("tts", itemId)?.data)
    // An unreadable row cannot be ruled out, so treat it as a reason to look.
    if (!parsed.success) return true
    // `failed` counts as much as `entries`: the prune reconciles both, so a row
    // whose only answer reference is a failed item still has work to do.
    if (parsed.data.entries.some((entry) => isAnswer(entry.textId))) return true
    if (parsed.data.failed?.some((entry) => isAnswer(entry.textId))) return true
  }
  for (const itemId of storage.getNodeItemIds("tts-timestamps")) {
    const parsed = WordTimestampOutput.safeParse(
      storage.getLatestNodeData("tts-timestamps", itemId)?.data
    )
    if (!parsed.success) return true
    if (
      Object.keys(parsed.data.entries).some((key) =>
        isAnswer(parseVoiceSlotEntryId(key).textId)
      )
    ) {
      return true
    }
    if (parsed.data.failed?.some((entry) => isAnswer(entry.textId))) return true
  }
  return false
}

/** Legacy extraction-reset reconciliation. Ordinary reruns now retain sectioning
 * history and return immediately here; their worker retires only the successfully
 * replaced page, inside its publication transaction. Existing-book extraction is
 * refused by makeBeforeRun until its preservation prerequisite is available. */
export function retireSectionIdsForClearedSectioning(
  storage: Storage,
  fromStage: StageName,
  toStage: StageName
): SectionIdRetirementResult {
  if (!clearsSectionIdHistory(fromStage, toStage)) return NOTHING_RETIRED
  // Scanning every stored sectioning version of every page is not free —
  // `JSON.stringify` plus a global regex per version — so establish that
  // *something* could be retired before paying for it. "Any book that has run
  // speech" would be too coarse a guard to be worth having: the manifests are
  // small and in memory, so ask them whether they hold any answer audio at all.
  if (
    !storage.getSignLanguageVideos().some((video) => video.sectionId !== null) &&
    !hasAnswerSpeechEntries(storage)
  ) {
    return NOTHING_RETIRED
  }

  const retired = new Set<string>()
  for (const page of storage.getPages()) {
    for (const id of collectSpentSectionIds(storage, page.pageId, [PAGE_SECTIONING_NODE])) {
      retired.add(id)
    }
  }
  // Page-scoped by construction, so glossary assignments (`gl001`…) are untouched.
  return retireSectionIds(storage, retired)
}

/** Invalidate downstream execution status while retaining authored output.
 *  The returned function is idempotent — only runs once even if called multiple times.
 *  Exported so tests can pin the preserve-retirement-clear boundary. */
function runIncludesStoryboard(run: { fromStage: string; toStage: string }): boolean {
  const storyboard = STAGE_ORDER.indexOf("storyboard")
  return STAGE_ORDER.indexOf(run.fromStage as StageName) <= storyboard && storyboard <= STAGE_ORDER.indexOf(run.toStage as StageName)
}

export function makeBeforeRun(label: string, fromStage: StageName, toStage: StageName, booksDir: string, outputScope?: OutputRunScope, configPath?: string, extraction?: ExtractRerunRequest): () => void {
  let ran = false
  return () => {
    if (ran) return
    requireExistingBook(label, booksDir)
    prepareSectioningRun(label, booksDir, fromStage, toStage, configPath, extraction)
    // A resume that passed admission (RAC-21) runs on the book as it is: no
    // data, section id or step record is cleared. An admitted retry or replace
    // (RAC-22/23) is validated only: the reset in the runner owns every change.
    if (fromStage === "extract" && extraction) {
      ran = true
      return
    }
    const storage = createBookStorage(label, booksDir)
    try {
      if (fromStage === "extract" && storage.getPages().length) {
        // Interim mapping until SPEC-0010 (#886) lands its typed admission error:
        // a plain Error became an opaque 500 in Studio.
        throw new HTTPException(409, { message: "UNSAFE_RESUME_UNAVAILABLE: Re-extracting an existing book is not available in this version. Create a new book to extract it again; this book's content has been preserved." })
      }
      const { retired, preserved } = retireWithPreservedRecordings(
        storage,
        path.join(path.resolve(booksDir), label),
        () => retireSectionIdsForClearedSectioning(storage, fromStage, toStage)
      )
      // A failed preservation rolls retirement back and must remain retryable.
      ran = true
      if (retired.videos > 0) {
        console.warn(
          `[stages] ${label}: unassigned ${retired.videos} sign-language video(s) — the sections they were pinned to are being regenerated. The uploads are kept and can be reattached.`
        )
      }
      if (retired.detachedRecordings.length > 0) {
        console.warn(
          `[stages] ${label}: detached ${retired.detachedRecordings.length} uploaded audio recording(s) — the sections their text belonged to are being regenerated, so the recordings no longer match. ${preserved.length} file(s) backed up to ${DETACHED_AUDIO_DIR}/ so this run cannot overwrite the backups; re-upload the ones you still want.`
        )
      }

      if (fromStage === "extract") {
        // clearExtractedData also clears step_runs
        storage.clearExtractedData()
      } else {
        // Content changes belong to the admitted worker: Sectioning has an
        // explicit reset transaction; ordinary Storyboard publishes per page.
        const nodes = fromStage === "sectioning" || fromStage === "storyboard"
          ? [] : getStageRerunClearNodes(fromStage, toStage)
        if (nodes.length > 0) {
          withSourceGenerationTracking(storage, () => storage.clearNodesByType(nodes))
        }
        // Clear step run records for all downstream stages
        const stagesToClear = fromStage === "sectioning" || fromStage === "storyboard" ? [] : getStageClearOrder(fromStage)
        const stepsToClear = PIPELINE
          .filter((s) => stagesToClear.includes(s.name))
          .flatMap((s) => s.steps.map((step) => step.name))
        const selectedStages = new Set(STAGE_ORDER.slice(STAGE_ORDER.indexOf(fromStage), STAGE_ORDER.indexOf(toStage) + 1)
          .filter(stage => !outputScope?.selection?.identities || outputScope.selection.identities.some(identity => OUTPUT_KIND_TO_STAGE[identity.kind] === stage)))
        storage.clearStepRuns(stepsToClear.filter(step => selectedStages.has(STEP_TO_STAGE[step]) ||
          (!outputScope?.selection?.identities && !SourceGeneratorStep.safeParse(step).success)))
      }
    } finally {
      storage.close()
    }
  }
}

function formatStepErrors(stepErrors: Record<string, string>): string {
  const entries = Object.entries(stepErrors)
  if (entries.length === 1) return entries[0][1]
  return entries.map(([step, err]) => `${step}: ${err}`).join("\n")
}

export function createStageRoutes(
  stageService: StageService,
  eventBus: BookEventBus,
  decisions: PageErrorDecisions,
  booksDir: string,
  promptsDir: string,
  webAssetsDir: string,
  configPath?: string,
  reviewApplicationContext?: ReviewApplicationContext
): Hono {
  const app = new Hono()

  // POST /books/:label/stages/run — Start or queue a stage-scoped run
  app.post("/books/:label/stages/run", async (c) => {
    const { label } = c.req.param()
    requireExistingBook(label, booksDir)

    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      throw new HTTPException(400, { message: "Invalid JSON body" })
    }

    const parsed = StageRunBody.safeParse(body)
    if (!parsed.success) {
      throw new HTTPException(400, {
        message: `Invalid stage run options: ${parsed.error.message}`,
      })
    }

    const { fromStage, toStage, renderOnly, pageErrorPolicy, outputScope, replaceManual, protectedReplacements, storyboardConsent, extraction, restorePageIds } = parsed.data
    if (storyboardConsent && fromStage !== "storyboard") throw new HTTPException(400, { message: "STORYBOARD_REQUEST_INVALID: Storyboard replacement consent requires a run starting at Storyboard." })
    const credentials = readProviderCredentials(c)

    const fromIndex = STAGE_ORDER.indexOf(fromStage)
    const toIndex = STAGE_ORDER.indexOf(toStage)

    if (isImportedAdtProjectLabel(label, booksDir)) {
      const includesLockedStage = STAGE_ORDER
        .slice(fromIndex, toIndex + 1)
        .some((stage) => IMPORTED_ADT_LOCKED_STAGES.has(stage))
      if (includesLockedStage) {
        throw new HTTPException(409, {
          message: "Extract and Sectioning are not available while imported HTML is the source. Open Storyboard to edit the imported HTML, or run Storyboard or an enhancement stage.",
        })
      }
    }

    // Fail before beforeRun clears any stage data: a run that cannot make a
    // single LLM call must not wipe the book. Scoped to the stages being run —
    // a speech-only rerun must not demand the text default's key, and a
    // per-step model override must be credentialed too, not just the default.
    // Keyless providers pass through.
    const config = loadBookConfig(label, booksDir, configPath)
    const requestedStages = (fromIndex <= toIndex ? STAGE_ORDER.slice(fromIndex, toIndex + 1) : STAGE_ORDER)
      .filter(stage => !outputScope?.selection?.identities || outputScope.selection.identities.some(identity => OUTPUT_KIND_TO_STAGE[identity.kind] === stage))
    // Fixed Storyboard uses extracted positioned content, with no model call.
    // Sectioning and any other requested generative stages still need keys.
    const modelStages = isFixedLayoutBook(config)
      ? requestedStages.filter((stage) => stage !== "storyboard") : requestedStages
    assertStageRunModelCredentials(config, modelStages, credentials)

    console.log(
      `[stages] ${label}: ${fromStage}→${toStage}${renderOnly ? " (render-only)" : ""} ` +
      `credentialProviders=${Object.keys(credentials).join(",") || "(none)"}`,
    )

    const { active: activeRun, queue } = stageService.getStatus(label)
    // SPEC-0003 RAC-22/23: a retry or replace is never queued. It is bound to
    // the book as it is now, which the run ahead of it may change.
    if (extraction && extraction.action !== "resume" && (activeRun?.status === "running" || activeRun?.status === "cancelling" || queue.length > 0)) {
      throw new ExtractionAdmissionError("EXTRACTION_RERUN_STALE")
    }
    if (activeRun?.status !== "running" && activeRun?.status !== "cancelling") {
      withBookWriter(path.join(path.resolve(booksDir), parseBookLabel(label)), () => {
        prepareSectioningRun(label, booksDir, fromStage, toStage, configPath, extraction)
        const storage = createBookStorage(label, booksDir)
        try {
          admitSectioningRun(storage, label, booksDir, { fromStage, toStage, replaceManual, protectedReplacements, outputScope }, configPath, promptsDir)
          if (requestedStages.includes("storyboard")) {
            const snapshot = readStoryboardProtection(storage, label, booksDir, configPath, storyboardInputSources(promptsDir, configPath, booksDir, label))
            selectStoryboardPages(snapshot, storyboardConsent)
            for (const pageId of restorePageIds ?? []) assertStoryboardRenderRequest(storage, snapshot, { pageId, origin: { kind: "stage", scope: "page" }, sectionIds: [], consent: storyboardConsent })
          }
        }
        finally { storage.close() }
      })
    }
    const prepare = makeBeforeRun(label, fromStage, toStage, booksDir, outputScope, configPath, extraction)
    const clearData = () => {
      const storage = createBookStorage(label, booksDir)
      try {
        admitSectioningRun(storage, label, booksDir, { fromStage, toStage, replaceManual, protectedReplacements, outputScope }, configPath, promptsDir)
          if (requestedStages.includes("storyboard")) {
            const snapshot = readStoryboardProtection(storage, label, booksDir, configPath, storyboardInputSources(promptsDir, configPath, booksDir, label))
            selectStoryboardPages(snapshot, storyboardConsent)
            for (const pageId of restorePageIds ?? []) assertStoryboardRenderRequest(storage, snapshot, { pageId, origin: { kind: "stage", scope: "page" }, sectionIds: [], consent: storyboardConsent })
          }
      }
      finally { storage.close() }
      prepare()
    }

    const result = stageService.startStageRun(label, {
      reviewApplicationContext,
      booksDir,
      credentials,
      promptsDir,
      webAssetsDir,
      configPath,
      fromStage,
      toStage,
      outputScope,
      replaceManual,
      protectedReplacements,
      storyboardConsent,
      renderOnly,
      pageErrorPolicy,
      extraction,
      restorePageIds,
      // Queued jobs clear data when they start executing
      beforeRun: clearData,
    })

    return c.json({ id: result.id, status: result.status, label, fromStage, toStage })
  })

  // Accept retained Quiz, Glossary or TOC content as current for today's
  // inputs (SPEC-0001 Keep). The book writer middleware admits this route, so
  // an active run or task answers 409 instead of racing a publication.
  app.post("/books/:label/source-generation/:stage/keep", (c) => {
    const safeLabel = parseBookLabel(c.req.param("label"))
    const stage = c.req.param("stage")
    const step = SourceGeneratorStep.options.find((candidate) => STEP_TO_STAGE[candidate] === stage)
    if (!step) throw new HTTPException(400, { message: "Keep applies to Quizzes, Glossary and Table of Contents." })
    const storage = createBookStorage(safeLabel, booksDir)
    try {
      if (!storage.getLatestNodeData(step, "book")) {
        throw new HTTPException(409, { message: "No retained content to keep. Run this stage to generate it." })
      }
      const kept = keepSourceGeneration(storage, step)
      return c.json({ stage, step, inputSignature: kept.inputSignature })
    } finally {
      storage.close()
    }
  })

  app.post("/books/:label/stages/skip-outputs", async (c) => {
    const label = parseBookLabel(c.req.param("label"))
    const parsed = OutputSkipRequest.safeParse(await c.req.json())
    if (!parsed.success) throw new HTTPException(400, { message: "Invalid output selection" })
    if (!stageService.skipStageOutputs(label, parsed.data.identities)) throw new HTTPException(409, { message: "No active run to skip" })
    return c.json({ skipped: parsed.data.identities })
  })

  // POST /books/:label/stages/cancel — Cancel the active run. Queued runs remain queued.
  app.post("/books/:label/stages/cancel", (c) => {
    const { label } = c.req.param()
    const result = stageService.cancelStageRun(label)
    if (!result) {
      // Nothing to cancel. Benign race: the run may have completed between the
      // click and this request — the frontend treats 404 as silent success.
      throw new HTTPException(404, { message: "No active run to cancel" })
    }
    return c.json(result, 202)
  })

  // POST /books/:label/stages/decision — Resolve a pending page-error decision.
  app.post("/books/:label/stages/decision", async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      throw new HTTPException(400, { message: "Invalid JSON body" })
    }
    const parsed = DecisionBody.safeParse(body)
    if (!parsed.success) {
      throw new HTTPException(400, {
        message: `Invalid decision: ${parsed.error.message}`,
      })
    }
    const { decisionId, action, applyToAll } = parsed.data
    const ok = decisions.resolveDecision(decisionId, action, applyToAll)
    if (!ok) {
      // Already resolved (timeout/cancel) or unknown — the frontend drops the
      // stale dialog silently on 409.
      throw new HTTPException(409, { message: "Decision already resolved" })
    }
    return c.json({ ok: true })
  })

  app.post("/books/:label/stages/skip-pages", async (c) => {
    const { label } = c.req.param()
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      throw new HTTPException(400, { message: "Invalid JSON body" })
    }
    const parsed = SkipPagesBody.safeParse(body)
    if (!parsed.success) {
      throw new HTTPException(400, {
        message: `Invalid skip request: ${parsed.error.message}`,
      })
    }
    if (!decisions.skipPages(label, parsed.data.pageIds)) {
      throw new HTTPException(409, { message: "No Storyboard rendering to skip pages in" })
    }
    return c.json({ ok: true })
  })

  app.post("/books/:label/stages/resume-pages", async (c) => {
    const { label } = c.req.param()
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      throw new HTTPException(400, { message: "Invalid JSON body" })
    }
    const parsed = ResumePagesBody.safeParse(body)
    if (!parsed.success) {
      throw new HTTPException(400, {
        message: `Invalid resume request: ${parsed.error.message}`,
      })
    }
    const { pageIds, retry, storyboardConsent } = parsed.data
    const runActive = () => {
      const status = stageService.getStatus(label).active?.status
      return status === "running" || status === "cancelling"
    }
    const busy = () => new HTTPException(409, { message: "Pages can be retried once the current run ends" })
    const active = stageService.getStatus(label).active
    // A fresh Retry expects an idle book: it never reaches these active Resume
    // paths, which belong to the running operation's original admission.
    if (!retry) {
      // Before Storyboard starts, undo only an in-memory skip. This grants no
      // admission and never removes a saved skip; the eventual planner still
      // applies protection and the original run's consent.
      if (active?.status === "running" && active.storyboardPageIds === undefined
        && pageIds.every(pageId => decisions.isPageSkipped(label, pageId))
        && decisions.resumePages(label, pageIds)) return c.json(ResumePagesActiveResponse.parse({ ok: true }))
      if (active?.status === "running" && active.storyboardResumeAdmission) {
        active.storyboardResumeAdmission(pageIds)
        if (decisions.resumePages(label, pageIds)) return c.json(ResumePagesActiveResponse.parse({ ok: true }))
      }
    }
    if (active?.status === "running" || active?.status === "cancelling") throw busy()
    requireExistingBook(label, booksDir)
    const safeLabel = parseBookLabel(label)
    const storage = createBookStorage(safeLabel, booksDir)
    try {
      // Plan data only. Nothing here queues, clears a skip or writes output,
      // evidence or cache; stages/run and its own admission remain authority.
      const requested = new Set(pageIds)
      const saved = readSkippedPageIds(storage).filter((pageId) => requested.has(pageId))
      if (saved.length === 0) throw new HTTPException(409, { message: "None of these pages are skipped" })
      const sources = storyboardInputSources(promptsDir, configPath, booksDir, safeLabel)
      // The request-owned pair: a plain observation, or for a confirmed choice
      // the existing stage preparation whose scope derives from that consent.
      const owned = storyboardConsent
        ? await prepareStoryboardContextEvidence(storage, safeLabel, booksDir, configPath, sources,
          { intent: { kind: "stage", priorConsent: storyboardConsent }, signal: c.req.raw.signal })
        : observeStoryboardProtection(storage, safeLabel, booksDir, configPath, sources)
      // A run admitted meanwhile owns the book; this old request cannot plan for it.
      if (runActive()) throw busy()
      const { snapshot } = owned
      const activeIds = new Set(snapshot.pages.map(page => page.pageId))
      if (saved.some(pageId => !activeIds.has(pageId))) {
        throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Review the current pages before retrying.")
      }
      const scope = new Set(saved)
      if (storyboardConsent?.action === "stage" && storyboardConsent.pages.some(page => !scope.has(page.pageId))) {
        throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Review the current pages before retrying.")
      }
      const projected = storyboardWorkProjector({ storage, label: safeLabel, booksDir, configPath, webAssetsDir,
        applicationContext: reviewApplicationContext, credentials: readProviderCredentials(c), signal: c.req.raw.signal })(owned)
      let restored: string[]
      let storyboardProtection: z.input<typeof ResumePagesStoryboardProtection>
      if (snapshot.layoutSwitch) {
        // The complete window and disclosure. Only explicit full-window
        // switch consent (validated by preparation) selects executable scope.
        restored = storyboardConsent ? selectStoryboardPages(snapshot, storyboardConsent) : []
        storyboardProtection = { ...projected.snapshot, workProjection: projected.plan, workCount: projected.plan.workCount,
          workPageIds: projected.plan.work.map(page => page.pageId) }
      } else {
        const selected = new Set(selectStoryboardPages(snapshot, storyboardConsent))
        restored = saved.filter(pageId => selected.has(pageId))
        const inScope = <T extends { pageId: string }>(items: readonly T[]) => items.filter(item => scope.has(item.pageId))
        const plan = projected.plan
        const work = inScope(plan.work)
        storyboardProtection = { ...projected.snapshot, pages: inScope(snapshot.pages),
          workProjection: { work, manual: inScope(plan.manual), unknown: inScope(plan.unknown), workCount: work.length,
            replacementWork: { manual: inScope(plan.replacementWork.manual), unknown: inScope(plan.replacementWork.unknown) } },
          workCount: work.length, workPageIds: work.map(page => page.pageId),
          ...(snapshot.contextClosures ? { contextClosures: inScope(snapshot.contextClosures) } : {}) }
      }
      const canonical = isFixedLayoutBook(owned.captured.config)
        ? { fromStage: "storyboard" as const, toStage: "storyboard" as const } : restoreRunPlan(storage, restored)
      // stages/run binds Storyboard consent only to runs starting at Storyboard.
      // A confirmed retry needing upstream Sectioning therefore gets the honest
      // prerequisite-only range (the existing book-level missing-fill, not
      // limited to `restored`). Storyboard then needs a new Retry choice; a
      // receipt is invalidated only where the prerequisite changed its facts.
      const range = storyboardConsent && canonical.fromStage === "sectioning"
        ? { fromStage: "sectioning" as const, toStage: "sectioning" as const } : canonical
      return c.json(ResumePagesIdleResponse.parse({ ok: true, restored, ...range, storyboardProtection }))
    } finally {
      storage.close()
    }
  })

  // GET /books/:label/step-status — Unified stage + step status
  // DB step_runs is the single source of truth for step/stage state.
  // Only "queued" comes from the in-memory run queue.
  app.get("/books/:label/step-status", (c) => {
    const { label } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }
    const resolvedDir = path.resolve(booksDir)
    const dbPath = path.join(resolvedDir, safeLabel, `${safeLabel}.db`)

    const { active, runRevision, publicationAgeMs } = stageService.getStatus(label)
    // Explicitly queued stages (waiting behind the active run) — always
    // override "done" so re-runs show as queued before data is cleared.
    const queuedStages = new Set(stageService.getQueuedStages(label))
    // Stages in the active run's range that haven't started yet — should
    // show as "queued" only if their steps aren't already done.
    const activeRunRange = new Set<string>()
    if (active?.status === "running") {
      const from = STAGE_ORDER.indexOf(active.fromStage as StageName)
      const to = STAGE_ORDER.indexOf(active.toStage as StageName)
      if (from !== -1 && to !== -1) {
        for (let i = from; i <= to; i++) {
          activeRunRange.add(STAGE_ORDER[i])
        }
      }
    }

    const failedActiveSteps = new Set<string>()
    if (active?.status === "failed") {
      const from = STAGE_ORDER.indexOf(active.fromStage as StageName)
      const to = STAGE_ORDER.indexOf(active.toStage as StageName)
      if (from !== -1 && to !== -1) {
        const failedStages = new Set(STAGE_ORDER.slice(from, to + 1))
        for (const stage of PIPELINE) {
          if (!failedStages.has(stage.name)) continue
          for (const step of stage.steps) {
            failedActiveSteps.add(step.name)
          }
        }
      }
    }

    // One synchronous read scope: retain the same database admission through
    // status, coverage and replacement disclosure, then release on every exit.
    const storage = fs.existsSync(dbPath) ? createBookStorage(safeLabel, booksDir) : undefined
    try {
      // Read step_runs from DB (or empty if no DB)
      let stepRunRows: StepRunRow[] = []
      let sourceUpdateStages: string[] = []
      if (storage) {
        stepRunRows = storage.getStepRuns()
        sourceUpdateStages = getSourceGenerationUpdates(storage).map(step => STEP_TO_STAGE[step])
      }

      const stepRunMap = new Map(stepRunRows.map((r) => [r.step, r]))

      // Build steps
      const steps: Record<string, string> = {}
      const stepErrors: Record<string, string> = {}
      const stepMessages: Record<string, string> = {}
      const stepWarnings: Record<string, StepWarningView[]> = {}
      const stepWarningSources: Record<string, StepWarningSource> = {}
      const stepWarningLegacyParts: Record<string, number> = {}
      for (const stage of PIPELINE) {
        for (const step of stage.steps) {
          const row = stepRunMap.get(step.name)
          let status = row?.status ?? "idle"
          if (status === "running" && failedActiveSteps.has(step.name)) {
            status = "error"
            stepErrors[step.name] = active?.error ?? "Stage run failed"
          }
          steps[step.name] = status
          if (row?.status === "error" && row.error) {
            stepErrors[step.name] = row.error
          }
          // Surface the message for running steps (page X/Y) and terminal steps
          // (e.g. "Completed — 2 page(s) skipped") so a skip note survives refetch.
          if ((status === "running" || status === "done" || status === "skipped") && row?.message) {
            stepMessages[step.name] = row.message
          }
          // Typed warnings of a finished step, for Studio to translate, and who
          // recorded them: this app, or an older one (SPEC-0021, §Step warnings).
          if (status === "done" && row?.warningSource) {
            stepWarningSources[step.name] = row.warningSource
            // For a "mixed" step: how many parts an older version completed.
            if (row.legacyParts) stepWarningLegacyParts[step.name] = row.legacyParts
            if (row.warnings) stepWarnings[step.name] = row.warnings
          }
        }
      }

      const savedSkips = storage ? readSkippedPageIds(storage) : []
      const allSkippedPages = [...new Set([...savedSkips, ...decisions.getSkippedPages(label)])]
      const retrying = new Set(active?.status === "running" && runIncludesStoryboard(active) ? active.storyboardPageIds ?? [] : [])
      const skippedPages = allSkippedPages.filter((pageId) => !retrying.has(pageId) || decisions.isPageSkipped(label, pageId))
      let coverage: ReturnType<typeof storyboardCoverage> | undefined
      let packagedComplete = false
      let storyboardSourceDifferences: StoryboardSourceDifference[] = []
      if (storage) {
        const config = loadBookConfig(safeLabel, booksDir, configPath)
        const pageIds = activeSectioningPages(storage, config, path.dirname(dbPath)).map(page => page.pageId)
        coverage = currentStoryboardCoverage(storage, path.dirname(dbPath), pageIds)
        // Exact owners and the stage flag come from one cached projection.
        storyboardSourceDifferences = currentStoryboardSourceDifferences(storage, path.dirname(dbPath), pageIds)
        if (storyboardSourceDifferences.length) sourceUpdateStages.push("storyboard")
        packagedComplete = storyboardPackageComplete(storage, path.dirname(dbPath), pageIds, config)
        if (!onlySkippedPagesMissing(coverage, allSkippedPages) && ["done", "skipped"].includes(steps["web-rendering"])) steps["web-rendering"] = "idle"
      }

      // Derive stage state from steps.
      // Two sources of "queued":
      //   queuedStages — explicit queue items waiting behind the active run.
      //     These always override done (re-run data not yet cleared).
      //   activeRunRange — stages within the currently executing job.
      //     These only show as queued if their steps haven't completed yet.
      const stages: Record<string, string> = {}
      for (const stage of PIPELINE) {
        const ss = stage.steps.map((s) => steps[s.name])
        const allComplete = ss.length > 0 && ss.every((s) => s === "done" || s === "skipped")
        if (ss.some((s) => s === "running")) {
          stages[stage.name] = "running"
        } else if (queuedStages.has(stage.name)) {
          stages[stage.name] = "queued"
        } else if (allComplete) {
          stages[stage.name] = "done"
        } else if (activeRunRange.has(stage.name)) {
          stages[stage.name] = "queued"
        } else if (ss.some((s) => s === "error")) {
          stages[stage.name] = "error"
        } else {
          stages[stage.name] = "idle"
        }
      }

      // Check if ADT is packaged (preview stage)
      if (packagedComplete) stages.preview = "done"

      const hasStepErrors = Object.keys(stepErrors).length > 0
      const hasStepMessages = Object.keys(stepMessages).length > 0
      const error = active?.error ?? (hasStepErrors ? formatStepErrors(stepErrors) : null)

      // Expose the run's job status so `isCancelling` (and any future run-level
      // state) survives a refresh, and any pending page-error decisions so the
      // decision dialog can be recovered via polling after a reconnect/F5.
      const runStatus = active?.status ?? "idle"
      const pendingDecisions = decisions.getPendingDecisions(label)

      let protectedWork: Array<import("@adt/types").AuthoredReplacement & { pageNumber?: number }> = []
      if (storage) {
        const numbers = new Map(activeSectioningPages(storage, loadBookConfig(safeLabel, booksDir, configPath), path.dirname(dbPath)).map((p) => [p.pageId, p.pageNumber]))
        const records = protectedAuthoredRecords(storage)
        let signature: string | undefined
        if (records.some(record => record.node === "page-sectioning")) {
          try { signature = sectioningReplacementSignature(storage, safeLabel, booksDir, configPath, promptsDir) }
          catch (error) {
            // An unavailable replacement receipt must not hide usable status or
            // prevent a genuine no-op. Admission still refuses replacement.
            if (!(error instanceof AuthoredReplacementError)) throw error
          }
        }
        protectedWork = records.filter(record => record.node !== "page-sectioning" || numbers.has(record.itemId))
          .map(record => ({ ...record, ...(record.node === "page-sectioning" ? { sectioningInputSignature: signature } : {}), pageNumber: numbers.get(record.itemId) }))
      }
      // SPEC-0003 RAC-24: which Extract re-run actions this book allows. Read
      // in the same admission; a failure here must not hide the rest of status.
      let extractRerun: ExtractRerunStatus = { actions: [], attemptId: null, contentToken: null, blockedReason: null }
      if (storage) {
        const runActive = active?.status === "running" || active?.status === "cancelling" || queuedStages.size > 0
        try { extractRerun = readExtractRerunStatus(storage, runActive, () => currentExtractionInputs(safeLabel, booksDir, configPath)) }
        catch (error) {
          console.error(`[stages] ${safeLabel}: Extract re-run availability could not be read: ${error instanceof Error ? error.message : String(error)}`)
          extractRerun = { actions: [], attemptId: null, contentToken: null, blockedReason: "unrecognized-content" }
        }
      }
      // What the confirmation of a replace must state (RAC-23/24). Read after
      // the content token above: a write between the two reads leaves a token
      // older than these counts, so confirming them is refused, never accepted.
      // A failure to count must not hide the rest of status either: the
      // replace stays offered and its confirmation is shown without counts.
      let extractRerunDiscards: ExtractRerunDiscards | null = null
      if (extractRerun.actions.includes("replace")) {
        try { extractRerunDiscards = storage?.countExtractDiscards?.() ?? null }
        catch (error) {
          console.error(`[stages] ${safeLabel}: what an Extract replace discards could not be counted: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      let storyboardProtection: ReturnType<typeof readStoryboardProtection> | null = null
      if (storage && c.req.query("storyboardProtection") === "true") {
        try { storyboardProtection = storyboardWorkProjector({ storage, label: safeLabel, booksDir, configPath, webAssetsDir, applicationContext: reviewApplicationContext, credentials: readProviderCredentials(c), signal: c.req.raw.signal })(observeStoryboardProtection(storage, safeLabel, booksDir, configPath, storyboardInputSources(promptsDir, configPath, booksDir, safeLabel))).snapshot }
        catch (error) { if (!(error instanceof AuthoredReplacementError)) throw error }
      }
      return c.json({
        storyboardProtection,
        protectedWork,
        coverage,
        stages,
        steps,
        extractRerun,
        extractRerunDiscards,
        sourceUpdateStages,
        storyboardSourceDifferences,
        error,
        stepErrors: hasStepErrors ? stepErrors : null,
        stepMessages: hasStepMessages ? stepMessages : null,
        stepWarnings: Object.keys(stepWarnings).length > 0 ? stepWarnings : null,
        stepWarningSources: Object.keys(stepWarningSources).length > 0 ? stepWarningSources : null,
        stepWarningLegacyParts: Object.keys(stepWarningLegacyParts).length > 0 ? stepWarningLegacyParts : null,
        runStatus,
        runRevision,
        publicationAgeMs,
        pendingDecisions,
        skippedPages,
      })
    } finally { storage?.close() }
  })

  // GET /books/:label/stages/status — Always-on SSE stream for stage run events.
  // The connection stays open until the client disconnects. Events are pushed
  // whenever a stage run emits progress, completes, errors, or a queued run starts.
  app.get("/books/:label/stages/status", (c) => {
    const { label } = c.req.param()
    const accept = c.req.header("accept") ?? ""

    if (accept.includes("text/event-stream")) {
      return streamSSE(c, async (stream) => {
        const eventQueue: BookSSEEvent[] = []
        let done = false

        const unsubscribe = eventBus.addListener(label, (event) => {
          if (done) return
          eventQueue.push(event)
        })

        stream.onAbort(() => {
          done = true
          unsubscribe()
        })

        // Flush a frame after registration even when no new progress arrives.
        // Reconnecting clients may have missed an already committed page.
        try { await stream.writeSSE({ event: "ready", data: JSON.stringify({ label, runStatus: stageService.getStatus(label).active?.status ?? "idle" }) }) }
        catch { done = true; unsubscribe(); return }

        // Keep streaming until the client disconnects
        while (!done) {
          while (eventQueue.length > 0) {
            const event = eventQueue.shift()!
            try {
              if (event.type === "progress") {
                await stream.writeSSE({
                  event: "progress",
                  data: JSON.stringify(event.data),
                })
              } else if (event.type === "queue-next") {
                await stream.writeSSE({
                  event: "queue-next",
                  data: JSON.stringify({
                    fromStage: event.fromStage,
                    toStage: event.toStage,
                  }),
                })
              } else if (event.type === "stage-run-complete") {
                await stream.writeSSE({
                  event: "complete",
                  data: JSON.stringify({ label: event.label }),
                })
              } else if (event.type === "stage-run-error") {
                await stream.writeSSE({
                  event: "error",
                  data: JSON.stringify({
                    label: event.label,
                    error: event.error,
                    code: event.code,
                  }),
                })
              } else if (event.type === "stage-run-cancelled") {
                await stream.writeSSE({
                  event: "cancelled",
                  data: JSON.stringify({ label: event.label }),
                })
              } else if (event.type === "decision-required") {
                await stream.writeSSE({
                  event: "decision-required",
                  data: JSON.stringify({
                    decisionId: event.decisionId,
                    step: event.step,
                    pageId: event.pageId,
                    error: event.error,
                  }),
                })
              } else if (event.type === "task") {
                await stream.writeSSE({
                  event: "task",
                  data: JSON.stringify(event.data),
                })
              }
            } catch {
              done = true
              break
            }
          }
          if (!done) {
            await new Promise((r) => setTimeout(r, 50))
          }
        }

        unsubscribe()
      })
    }

    // JSON fallback for non-SSE requests
    const { active, queue } = stageService.getStatus(label)
    if (!active) {
      return c.json({ status: "idle", label, queue: [] })
    }
    // Omit the internal AbortController from the serialized payload.
    const { controller: _controller, ...activepublic } = active
    return c.json({ ...activepublic, queue })
  })

  // Removed Feb 2026: POST /books/:label/steps/run was renamed to /stages/run.
  // Return 410 Gone with an actionable message so callers know exactly what changed.
  app.post("/books/:label/steps/run", (c) => {
    return c.json(
      {
        error:
          "This endpoint was removed. Use POST /books/:label/stages/run " +
          "with body { fromStage: string, toStage: string }.",
      },
      410
    )
  })

  return app
}
