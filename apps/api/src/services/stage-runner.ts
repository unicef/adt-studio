import { AsyncResource } from "node:async_hooks"
import { storyboardReviewSeam } from "./storyboard-review.js"
import { storyboardInputSources } from "./storyboard-input-sources.js"
import { prepareAndAdmitStoryboardGeneration, renderOrdinaryStoryboardPage, preparedStoryboardPageFailure } from "@adt/pipeline"
import { collectQuizPages, AuthoredReplacementError } from "@adt/pipeline"
import { OUTPUT_KIND_TO_STAGE, type OutputIdentity } from "@adt/types"
import { outputRunReview } from "./output-run-review.js"
import { readSkippedPageIds, writeSkippedPageIds, onlySkippedPagesMissing } from "./page-skips.js"
import { withSourceGenerationTracking, putSourceNodeData, putReflowableRendering, assertReflowableSectioning, captureSourceGeneration, publishSourceGeneration } from "@adt/pipeline"
import { bookAssetExists, readBookAsset } from "@adt/storage"
import { reconcileSectioningIdentities } from "@adt/pipeline"
import { requireExistingBook } from "../utils/book-exists.js"
import { buildOutputSources, translatedDisplayEntries } from "@adt/pipeline"
import { retainedTranslation, isProtectedContent, retireSectionIds } from "@adt/pipeline"
import { PageSectioningOutput } from "@adt/types"
import { assertEditVersion } from "./catalog-output-service.js"
import { replacementConfirmed } from "./authored-output-service.js"
import { captureOutputReferences } from "@adt/pipeline"
import { outputSkipped } from "@adt/pipeline"
import { retainedCoreTts, retainedEasyRead } from "@adt/pipeline"
import { outputIdentityKey } from "@adt/pipeline"
import { createHash } from "node:crypto"
import { speechPageId, collectElementAudioTextIds, reconcileSpeechInputs, translateCatalog, inputSignature, reconcileTextCatalog, readOutputCatalog, buildImageInventory, selectedForGeneration, outputEvidence, assertOutputPublication, timestampInputSignature, deriveOutputStatus } from "@adt/pipeline"
import { prepareSectioningRun, completeSectioning, storyboardCoverage, missingStoryboardInputMessage, activeSectioningPages, sectioningPromptRequests, sectioningReplacementSignature } from "@adt/pipeline"
import { admitSectioningRun, resetSectioningStoryboard, SectioningSafetyError } from "@adt/pipeline"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { publishSpeechOutput, createBookStorage, withBookWriter, ownsBookWriter, resolveBookPaths } from "@adt/storage"
import type { Storage } from "@adt/storage"
import {
  AiProviderError,
  capturePromptContexts,
  capturePromptSources,
  captureTaskPromptInput,
  createLLMModel,
  createPromptEngine,
  createRateLimiter,
  createAdaptiveRateLimiter,
  deriveAdmittedPromptInput,
  getDefaultProviderRegistry,
  PromptInputUnavailableError,
  renderLiquidTemplate,
  resolveProviderCredentials,
  type CapturedPromptContexts,
} from "@adt/llm"
import type { LlmLogEntry, AdaptiveRateLimiter, PromptEngine } from "@adt/llm"
import { createContextBoundPromptEngine, renderedPromptContentBasis } from "@adt/llm"
import {
  extractPDF,
  reextractPDF,
  assessmentSettingsFromConfig,
  figureExtractionFlags,
  resolveFigureExtractionMode,
  resolveFontsCacheDir,
  buildBookFontsPromptContext,
  readTypography,
  ensureBookGoogleFontsCached,
  extractMetadata,
  buildMetadataConfig,
  classifyPageImages,
  buildImageClassifyConfig,
  sectionPage,
  buildPageSectioningConfig,
  translatePageTree,
  buildTranslationConfig,
  getBaseLanguage,
  normalizeLocale,
  resolveBookLanguage,
  resolvePageDirection,
  loadBookConfig,
  renderPage,
  buildRenderStrategyResolver,
  collectReferencedImageIds,
  collectSourcePageImages,
  createTemplateEngine,
  // Proof step imports
  captionPageImages,
  buildCaptionConfig,
  collectCaptionImageIds,
  groupGlossaryImageIdsByPage,
  regenerateGlossaryPreservingEdits,
  buildGlossaryConfig,
  prepareGlossaryRun,
  captureGlossaryPromptInput,
  glossaryBackendFingerprint,
  glossaryGenerationRecipe,
  isGlossaryReusable,
  prepareGlossaryWork,
  publishGeneratedGlossary,
  retainReusedGlossary,
  generateToc,
  buildTocGenerationConfig,
  captureTocPromptInput,
  prepareTocGeneration,
  tocBackendFingerprint,
  tocGenerationRecipe,
  reusableTocVersion,
  publishGeneratedToc,
  retainReusedToc,
  generateAllQuizzes,
  assertQuizGenerationCapacity,
  buildQuizGenerationConfig,
  captureQuizPromptInput,
  LEGACY_PROMPT_PRECEDENCE,
  prepareQuizRun,
  planQuizRun,
  quizBackendFingerprint,
  publishQuizRun,
  retainQuizRun,
  // Master step imports
  getRenderSectioning,
  buildTextCatalog,
  buildEasyReadConfig,
  captureEasyReadPromptInput,
  buildEasyReadSourceBlocks,
  createEmptyEasyReadOutput,
  generateEasyRead,
  flattenEasyReadEntries,
  isDeterministicEmptyEasyReadOutput,
  createSemaphore,
  buildCatalogTranslationConfig,
  getTargetLanguages,
  buildCoreTtsPreparationConfig,
  loadCoreTtsProfiles,
  type CoreTtsProfiles,
  resolveCoreTtsProfile,
  getCoreTtsPreparationLocales,
  prepareCoreTtsCatalog,
  getCoreTtsCatalog,
  buildCoreTtsSourceContext,
  getReadyCoreTtsEntries,
  translateImage,
  buildImageTranslationConfig,
  loadVoicesConfig,
  loadSpeechInstructions,
  resolveVoice,
  resolveSpeechVoice,
  resolveInstructions,
  resolveProviderForLanguage,
  resolveSpeechModel,
  resolveGeminiTtsRateLimit,
  resolveSpeechFormat,
  computeSpeechCacheKey,
  elevenLabsVoiceSettingsFromConfig,
  buildElevenLabsTtsLogParams,
  buildTtsLogEntry,
  NO_SPEAKABLE_TEXT_REASON,
  classifyElevenLabsTtsError,
  classifyTtsError,
  elevenLabsTtsRetryDelayMs,
  openAiTtsRetryDelayMs,
  OPENAI_TTS_MAX_RETRIES,
  ELEVENLABS_TTS_MAX_CONCURRENCY,
  ELEVENLABS_TTS_MAX_RATE_LIMIT_RETRIES,
  findAdjacentSpeechText,
  generateSpeechFile,
  generatePageSpeechFiles,
  isPageBatchableSpeech,
  isBatchableSpeechEntry,
  generateWordTimestamps,
  wavDurationSeconds,
  stripEmojis,
  generateBookSummary,
  generateBookOutline,
  buildBookOutlineConfig,
  buildBookOutlineEvidence,
  readBookOutline,
  outlineContextForPage,
  BOOK_OUTLINE_NODE,
  BOOK_OUTLINE_ITEM,
  readTypeScale,
  buildBookSummaryConfig,
  filterPageImageMeaningfulness,
  buildHashDedupPlan,
  sentInFirstRound,
  settleHashDedup,
  formatStepWarnings,
  pagesSkippedWarning,
  persistStepCompletion,
  sectioningUnreadableWarning,
  buildMeaningfulnessConfig,
  buildMeaningfulnessImages,
  dedupAutoFigureCandidatesInStorage,
  cropPageImages,
  applyCrops,
  buildCroppingConfig,
  getCroppedImageId,
  segmentPageImages,
  applySegmentation,
  segmentBoundsOnPage,
  buildSegmentationConfig,
  getSegmentedImageId,
  createScreenshotRenderer,
  resolveVisualReviewModelId,
  isFixedLayoutBook,
} from "@adt/pipeline"
import type { BookOutlineConfig, PageSectioningConfig, TranslationConfig, ProviderRouting, MeaningfulnessConfig, CroppingConfig, SegmentationConfig, VisualRefinementDeps } from "@adt/pipeline"
import type { ElevenLabsVoiceSettingsOverrides } from "@adt/llm"
import { loadStyleguideContent } from "./styleguide.js"
import { admitSectioningPrompts, familyRoot, PromptFamilyDivergedError } from "./page-sectioning-prompt-family.js"
import { createTTSSynthesizer, createAzureTTSSynthesizer, createGeminiTTSSynthesizer, createElevenLabsTTSSynthesizer } from "@adt/llm"
import type { TTSSynthesizer } from "@adt/llm"
import { PIPELINE, STAGE_ORDER, DEFAULT_BASE_PROMPT_MODEL_ID, resolveTaskModel, PositionedTextOutput, ImageClassificationOutput, isTtsExcluded, voiceSlotEntryId, resolveEntryVoiceSlot, sortSpeechEntries } from "@adt/types"
import type { PageErrorPolicy, PageErrorAction } from "@adt/types"
import { beginSpeechRun, endSpeechRun } from "./speech-progress.js"
import type {
  AppConfig,
  BookMetadata,
  WebRenderingOutput,
  ImageCaptioningOutput,
  TextCatalogOutput,
  TextCatalogEntry,
  EasyReadOutput,
  SpeechFileEntry,
  SpeechFailedEntry,
  TTSOutput,
  WordTimestampEntry,
  WordTimestampOutput,
  VoiceSlot,
  StepName,
  StageName,
  BookSummaryOutput,
  GlossaryOutput,
  StepWarning,
} from "@adt/types"
import type { LLMModel } from "@adt/llm"
import type { PageData } from "@adt/storage"
import type {
  StageRunner,
  StageRunProgress,
  StageRunOptions,
} from "./stage-service.js"

const DEFAULT_METADATA_PAGES = 3
// Per-item retry budget for a 429/quota response. Higher than a plain fixed
// limiter would need, because the adaptive limiter starts optimistically high
// and takes a few back-off steps to converge on the account's real quota.
const GEMINI_TTS_MAX_RATE_LIMIT_RETRIES = 4
const GEMINI_TTS_DEFAULT_RETRY_DELAY_MS = 6_000
const GEMINI_TTS_MAX_RETRY_DELAY_MS = 20_000
// Backoff for transient server errors (500/empty audio). These clear quickly
// and aren't a rate signal, so they get a shorter delay than a 429 and do not
// throttle the shared limiter.
const GEMINI_TTS_TRANSIENT_RETRY_DELAY_MS = 1_500

// ElevenLabs concurrency cap and retry policy live in @adt/pipeline
// (ELEVENLABS_TTS_MAX_CONCURRENCY, classifyElevenLabsTtsError, …) so the
// CLI/`runFullPipeline` DAG executor applies exactly the same limits.

class StepError extends Error {
  readonly step: StepName

  constructor(step: StepName, message: string) {
    super(message)
    this.name = "StepError"
    this.step = step
  }
}

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Thrown at a cancellation checkpoint. Distinguished from real errors so the
 *  general catch neither records step errors nor emits step-error on cancel. */
export class RunCancelledError extends Error {
  constructor(message = "Run cancelled") {
    super(message)
    this.name = "RunCancelledError"
  }
}

/** True when an error is (or was caused by) an abort from one of the given
 *  signals. Detection is by signal state, not error name: the internal timeout
 *  and the external cancel both surface as AbortError/TimeoutError and SDKs wrap
 *  them, so `err.name` is unreliable. A TimeoutError with intact signals is a
 *  normal page failure and returns false here. */
function isCancellation(
  err: unknown,
  signals: Array<AbortSignal | undefined>
): boolean {
  if (err instanceof RunCancelledError) return true
  return signals.some((s) => s?.aborted === true)
}

interface FailedPage {
  pageId: string
  step: StepName
  msg: string
}

/** One-shot admission gate for processWithConcurrency. Closed while a page-error
 *  decision is pending (interactive mode) so no new items start; in-flight work
 *  continues. Opened again once the decision resolves. */
class AdmissionGate {
  private closed = false
  private waiters: Array<() => void> = []
  close(): void {
    this.closed = true
  }
  open(): void {
    this.closed = false
    const waiters = this.waiters
    this.waiters = []
    for (const w of waiters) w()
  }
  wait(): Promise<void> {
    if (!this.closed) return Promise.resolve()
    return new Promise((resolve) => this.waiters.push(resolve))
  }
}

interface PageFailureContext {
  step: StepName
  pageId: string
  err: unknown
  failedPages: FailedPage[]
  /** step name → set of pageIds skipped by user decision (interactive mode). */
  skippedByStep: Map<string, Set<string>>
  progress: StageRunProgress
  runSignal?: AbortSignal
  /** Aborts the current step when the user chooses "stop". */
  stepController: AbortController
  gate: AdmissionGate
  policy: PageErrorPolicy
  requestDecision?: (input: {
    step: StepName
    pageId: string
    error: string
  }) => Promise<PageErrorAction>
}

function recordSkippedPage(
  skippedByStep: Map<string, Set<string>>,
  step: StepName,
  pageId: string
): void {
  const set = skippedByStep.get(step) ?? new Set<string>()
  skippedByStep.set(step, set)
  set.add(pageId)
}

/** Shared handling for a page failure inside a per-page step. Covers all six
 *  emission points. Returns after recording/handling; throws only to unwind a
 *  run cancel (an aborted page is not a failure — it re-runs cheaply via cache). */
async function handlePageFailure(ctx: PageFailureContext): Promise<void> {
  const { runSignal, stepController } = ctx

  // 1. Run cancel — re-throw so the run tears down at once.
  if (isCancellation(ctx.err, [runSignal])) {
    throw ctx.err instanceof RunCancelledError ? ctx.err : new RunCancelledError()
  }
  // 2. Step already stopping (a prior "stop" decision aborted in-flight work) —
  //    swallow quietly; the step throws its own StepError after the loop.
  if (stepController.signal.aborted) return

  const msg = toErrorMessage(ctx.err)
  // Emit step-error as before (per-page). In interactive mode this briefly paints
  // the step red until the decision resolves; the step-complete hygiene clears it.
  ctx.progress.emit({
    type: "step-error",
    step: ctx.step,
    error: `${ctx.pageId} failed: ${msg}`,
  })

  if (ctx.policy === "ask" && ctx.requestDecision) {
    ctx.gate.close()
    let action: PageErrorAction
    try {
      action = await ctx.requestDecision({
        step: ctx.step,
        pageId: ctx.pageId,
        error: msg,
      })
    } finally {
      ctx.gate.open()
    }
    if (action === "skip") {
      recordSkippedPage(ctx.skippedByStep, ctx.step, ctx.pageId)
      return
    }
    // "stop": abort the step. processWithConcurrency stops admitting new items;
    // the step then throws a StepError so it's marked error and later stages halt.
    stepController.abort()
    return
  }

  // Default "stop" policy: accumulate and fail the step at the end.
  ctx.failedPages.push({ pageId: ctx.pageId, step: ctx.step, msg })
}

/** Per-step failure-handling dependencies, built once per page-processing step
 *  and reused for every page. `progress`, `step`, `pageId` and `err` are supplied
 *  per call by reportPageFailure. */
type PageFailureDeps = Omit<
  PageFailureContext,
  "step" | "pageId" | "err" | "progress"
>

/** Build the per-step failure deps from run options. */
function buildPageFailureDeps(
  options: StageRunOptions,
  shared: {
    failedPages: FailedPage[]
    skippedByStep: Map<string, Set<string>>
    gate: AdmissionGate
    stepController: AbortController
  }
): PageFailureDeps {
  return {
    ...shared,
    runSignal: options.signal,
    policy: options.pageErrorPolicy ?? "stop",
    requestDecision: options.requestPageDecision,
  }
}

function reportPageFailure(
  deps: PageFailureDeps,
  progress: StageRunProgress,
  step: StepName,
  pageId: string,
  err: unknown
): Promise<void> {
  return handlePageFailure({ ...deps, progress, step, pageId, err })
}

/** The "pages skipped" warning for a page step, or undefined if none were. */
function skipWarning(
  skippedByStep: Map<string, Set<string>>,
  step: StepName
): StepWarning | undefined {
  return pagesSkippedWarning(skippedByStep.get(step))
}

/** Emit step-complete with the step's typed warnings (SPEC-0021, §Step warnings)
 *  and their English rendering as the message; with none, the event carries
 *  neither, so the step keeps its last progress text. */
function completeStep(
  progress: StageRunProgress,
  step: StepName,
  warnings: Array<StepWarning | undefined> = [],
): void {
  const present = warnings.filter((warning): warning is StepWarning => warning !== undefined)
  progress.emit({
    type: "step-complete",
    step,
    ...(present.length > 0 ? { warnings: present, message: formatStepWarnings(present) } : {}),
  })
}

/** Finalize one page-processing step: throw if it accumulated real failures
 *  ("stop" policy), otherwise emit step-complete with its typed warnings: the
 *  pages the user chose to skip, and any `extra` warning the step found. */
function finishPageStep(
  progress: StageRunProgress,
  step: StepName,
  deps: Pick<PageFailureDeps, "failedPages" | "skippedByStep">,
  extra?: StepWarning,
): void {
  const failures = deps.failedPages.filter((f) => f.step === step)
  if (failures.length > 0) {
    const causes = ["STORYBOARD_INPUT_CHANGED", "SECTIONING_INPUT_UNREADABLE", "VERSION_CONFLICT"].filter(code => failures.some(f => f.msg.includes(code)))
    throw new StepError(
      step,
      // Detailed page errors remain in per-page events/logs. The aggregate
      // stays bounded and carries the full count through HTTP/SSE translation.
      `PIPELINE_PAGES_FAILED: ${failures.slice(0, 20).map(f => f.pageId).join(", ")}; total=${failures.length}; causes=${causes.join(",")}`
    )
  }
  completeStep(progress, step, [skipWarning(deps.skippedByStep, step), extra])
}

/**
 * Compare two text catalogs by content (entry id + text, in order). Used to
 * skip writing a new node version when a rebuild produced identical output.
 */
function textCatalogsEqual(
  a: TextCatalogOutput | undefined,
  b: TextCatalogOutput
): boolean {
  if (!a) return false
  if (a.entries.length !== b.entries.length) return false
  for (let i = 0; i < a.entries.length; i++) {
    if (a.entries[i].id !== b.entries[i].id || a.entries[i].text !== b.entries[i].text) {
      return false
    }
  }
  return true
}

function isGeminiTtsRateLimitMessage(message: string): boolean {
  return /\(429\)|quota exceeded|rate limit|too many requests/i.test(message)
}

// Transient Gemini server-side failures that typically clear on a plain retry
// (Google's own 500 message says "Please retry"). Unlike a 429 these are not a
// rate signal, so they must not penalize the adaptive limiter.
function isGeminiTtsTransientError(message: string): boolean {
  return /\(50\d\)|internal error|did not include audio|overloaded|unavailable|try again/i.test(
    message
  )
}

function parseGeminiRetryDelayMs(message: string): number | null {
  const match = message.match(/retry in ([\d.]+)s/i)
  if (!match) return null

  const seconds = Number.parseFloat(match[1])
  if (!Number.isFinite(seconds) || seconds < 0) return null

  const baseMs = Math.ceil(seconds * 1000)
  return Math.min(baseMs > 0 ? baseMs + 250 : 0, GEMINI_TTS_MAX_RETRY_DELAY_MS)
}

/** Resolves early (never rejects) when the signal aborts, so retry backoffs
 *  don't hold a cancelled run open — callers re-check the signal after. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

function wrapStepError(step: StepName, err: unknown): never {
  if (err instanceof StepError) throw err
  throw new StepError(step, toErrorMessage(err))
}

export function buildStageRunnerImageClassifyConfig(
  config: AppConfig,
  storage: Pick<Storage, "getImageBase64">
): ReturnType<typeof buildImageClassifyConfig> {
  return {
    ...buildImageClassifyConfig(config),
    getImageBytes: (imageId: string) =>
      Buffer.from(storage.getImageBase64(imageId), "base64"),
  }
}

interface ConcurrencyControls {
  /** Run cancel — never start remaining items; throw RunCancelledError. */
  runSignal?: AbortSignal
  /** Step "stop" — stop admitting new items (in-flight ones finish). */
  stopSignal?: AbortSignal
  /** Pause admission while a page-error decision is pending. */
  gate?: AdmissionGate
  /** Delay between launches while filling the first wave (see LAUNCH_RAMP_MS).
   *  Set to 0 to disable the ramp. Defaults to LAUNCH_RAMP_MS. */
  rampMs?: number
}

/** Stagger between the first `concurrency` launches of a page-level step.
 *  Firing the whole first wave at once opens that many cold TLS connections
 *  simultaneously — a thundering herd the model provider/CDN resets (surfacing
 *  as `write EPIPE` / `ECONNRESET` / "other side closed" bursts at step start).
 *  Spacing the opening wave lets keep-alive sockets warm up and be reused; once
 *  the pool is full, completions pace new launches so steady-state throughput is
 *  unchanged. ~100ms × concurrency adds a few seconds once per step — far less
 *  than the many multi-second failed-request retries it avoids. */
const LAUNCH_RAMP_MS = 100

export async function processWithConcurrency<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
  controls?: ConcurrencyControls
): Promise<void> {
  const executing = new Set<Promise<void>>()
  const rampMs = controls?.rampMs ?? LAUNCH_RAMP_MS
  let launched = 0
  try {
    for (const item of items) {
      if (controls?.runSignal?.aborted) throw new RunCancelledError()
      if (controls?.gate) await controls.gate.wait()
      // Re-check after the gate: a cancel or "stop" may have arrived while paused.
      if (controls?.runSignal?.aborted) throw new RunCancelledError()
      if (controls?.stopSignal?.aborted) break
      // Space out only the opening wave (the cold-start connection burst). Once
      // `concurrency` items are in flight, completions pace the rest, so no ramp.
      if (rampMs > 0 && launched > 0 && launched < concurrency) {
        await sleep(rampMs, controls?.runSignal)
        if (controls?.runSignal?.aborted) throw new RunCancelledError()
        if (controls?.stopSignal?.aborted) break
      }
      const p = fn(item).finally(() => {
        executing.delete(p)
      })
      executing.add(p)
      launched++
      if (executing.size >= concurrency) {
        await Promise.race(executing)
      }
    }
    await Promise.all(executing)
  } catch (err) {
    // Drain any still-running items so none are orphaned (which would surface as
    // unhandled rejections when they later abort). On cancel their rejections are
    // expected; swallow them and re-throw a single RunCancelledError.
    await Promise.allSettled(executing)
    if (isCancellation(err, [controls?.runSignal])) throw new RunCancelledError()
    throw err
  }
}

function emitSpeechStepProgress(
  progress: StageRunProgress,
  audioCompleted: number,
  audioTotal: number,
  audioFailures: number,
  reusedTotal = 0,
): void {
  const reusedSuffix = reusedTotal > 0 ? ` (${reusedTotal} reused)` : ""
  const failureSuffix = audioFailures > 0 ? ` (${audioFailures} failed)` : ""
  progress.emit({
    type: "step-progress",
    step: "tts",
    message: `${audioCompleted}/${audioTotal} audio entries${reusedSuffix}${failureSuffix}`,
    page: audioCompleted,
    totalPages: audioTotal,
  })
}

function emitWordTimestampStepProgress(
  progress: StageRunProgress,
  completed: number,
  total: number,
  failures: number,
): void {
  progress.emit({
    type: "step-progress",
    step: "word-timestamps",
    message: `${completed}/${total} entries${failures > 0 ? ` (${failures} failed)` : ""}`,
    page: completed,
    totalPages: total,
  })
}

function resolveSpeechAudioPath(
  bookDir: string,
  language: string,
  fileName: string,
): string | null {
  const audioRoot = path.resolve(bookDir, "audio")
  const normalizedLanguage = normalizeLocale(language)
  const candidateDirs = [
    path.resolve(audioRoot, normalizedLanguage),
    path.resolve(audioRoot, normalizedLanguage.replace("-", "_")),
  ]

  for (const dir of candidateDirs) {
    const resolved = path.resolve(dir, fileName)
    if (!resolved.startsWith(dir + path.sep)) continue
    if (bookAssetExists(bookDir, path.relative(bookDir, resolved))) return resolved
  }

  return null
}

function resolveSpeechOutputPath(
  bookDir: string,
  language: string,
  fileName: string,
): string | null {
  if (!/^[A-Za-z0-9_.-]+$/.test(fileName)) return null

  const audioRoot = path.resolve(bookDir, "audio")
  const audioDir = path.resolve(audioRoot, normalizeLocale(language))
  const outputPath = path.resolve(audioDir, fileName)

  if (audioDir !== audioRoot && !audioDir.startsWith(audioRoot + path.sep)) {
    return null
  }
  if (!outputPath.startsWith(audioDir + path.sep)) {
    return null
  }

  return outputPath
}

function resolveSpeechCachePath(
  cacheDir: string,
  cacheKey: string,
  format: string,
): string | null {
  if (!/^[a-f0-9]{64}$/.test(cacheKey)) return null
  if (!/^[a-z0-9]+$/.test(format)) return null

  const cacheRoot = path.resolve(cacheDir, "tts")
  const cachePath = path.resolve(cacheRoot, `${cacheKey}.${format}`)
  if (!cachePath.startsWith(cacheRoot + path.sep)) {
    return null
  }

  return cachePath
}

function getExistingSpeechEntries(
  storage: Storage,
  language: string,
): Map<string, SpeechFileEntry> {
  const normalizedLanguage = normalizeLocale(language)
  const legacyLanguage = normalizedLanguage.replace("-", "_")
  const row =
    storage.getLatestNodeData("tts", normalizedLanguage) ??
    storage.getLatestNodeData("tts", legacyLanguage)
  const entries = (row?.data as TTSOutput | undefined)?.entries ?? []
  // Keyed by the slot-qualified id so primary/secondary variants of the same
  // textId are independently reusable/retryable (see voiceSlotEntryId).
  return new Map(entries.map((entry) => [voiceSlotEntryId(entry.textId, entry.voiceSlot), entry]))
}

function canReuseSpeechEntry(
  entry: SpeechFileEntry | undefined,
  options: {
    bookDir: string
    cacheDir: string
    language: string
    text: string
    provider: string
    model: string
    voice: string
    instructions: string
    sampleRate?: number
    bitRate?: string
    format: string
    voiceSlot: VoiceSlot
    geminiTemperature?: number
    geminiSeed?: number
    elevenLabsPreviousText?: string
    elevenLabsNextText?: string
    elevenLabsApplyTextNormalization?: "auto" | "on" | "off"
  } & ElevenLabsVoiceSettingsOverrides,
): entry is SpeechFileEntry {
  if (!entry) return false
  // Defensive check: the caller already looks entries up by slot-qualified id
  // (see getExistingSpeechEntries), but guard against a mismatched entry so a
  // primary/secondary mixup can never silently reuse the wrong voice's audio.
  if (resolveEntryVoiceSlot(entry) !== options.voiceSlot) return false

  if (entry.provider === "manual" || entry.source !== "ai") {
    return resolveSpeechAudioPath(options.bookDir, options.language, entry.fileName) !== null
  }

  const entryProvider = entry.provider ?? "openai"
  if (entryProvider !== options.provider) return false
  if (entry.model !== options.model) return false
  if (entry.voice !== options.voice) return false

  const expectedExt = `.${options.format.toLowerCase()}`
  if (path.extname(entry.fileName).toLowerCase() !== expectedExt) return false

  const sanitized = stripEmojis(options.text).trim()
  const cacheKey = computeSpeechCacheKey({
    format: options.format, sampleRate: options.sampleRate, bitRate: options.bitRate,
    text: sanitized,
    voice: options.voice,
    model: options.model,
    instructions: options.instructions,
    provider: options.provider,
    geminiTemperature: options.geminiTemperature,
    geminiSeed: options.geminiSeed,
    elevenLabsPreviousText: options.elevenLabsPreviousText,
    elevenLabsNextText: options.elevenLabsNextText,
    elevenLabsApplyTextNormalization: options.elevenLabsApplyTextNormalization,
    elevenLabsStability: options.elevenLabsStability,
    elevenLabsSimilarityBoost: options.elevenLabsSimilarityBoost,
    elevenLabsStyle: options.elevenLabsStyle,
    elevenLabsUseSpeakerBoost: options.elevenLabsUseSpeakerBoost,
    elevenLabsSpeed: options.elevenLabsSpeed,
  })
  const outputPath = resolveSpeechAudioPath(options.bookDir, options.language, entry.fileName)
  if (!outputPath) return false
  if (entry.speechInputSignature) return entry.speechInputSignature === cacheKey
  // Legacy output has no trustworthy input evidence. Preserve it without
  // copying a cache result over files referenced by retained manifests.
  return entry.source !== "ai"
}

/**
 * Sink for Whisper word-timestamp log rows: persist, then mirror onto the live
 * progress stream. Both halves matter — the TTS sites already pair them, so a
 * Whisper row that only lands in the DB would be missing from the debug panel
 * until the next reload.
 */
function appendWordTimestampsLog(
  storage: Storage,
  progress: StageRunProgress,
): (entry: LlmLogEntry) => void {
  return (entry) => {
    storage.appendLlmLog(entry)
    progress.emit({
      type: "llm-log",
      step: "word-timestamps",
      itemId: entry.pageId ?? "",
      promptName: entry.promptName,
      modelId: entry.modelId,
      cacheHit: entry.cacheHit,
      durationMs: entry.durationMs,
    })
  }
}

interface GenerateSpeechWordTimestampsOptions {
  storage: Storage
  scope?: import("@adt/types").OutputRunScope
  statuses?: import("@adt/types").OutputStatus[]
  label: string
  bookDir: string
  cacheDir: string
  apiKey?: string
  outputLanguages: string[]
  ttsResultsByLang: Map<string, SpeechFileEntry[]>
  textByLanguage: Map<string, Map<string, string>>
  concurrency: number
  progress: StageRunProgress
  onLog?: (entry: LlmLogEntry) => void
  /** Run cancel — stops admitting new transcription items. */
  signal?: AbortSignal
}

/** Whisper rejects audio shorter than ~0.1s; an empty page slice is 0s. */
const MIN_TRANSCRIBABLE_SECONDS = 0.1

async function generateSpeechWordTimestamps(
  options: GenerateSpeechWordTimestampsOptions,
): Promise<{
  entriesByLanguage: Map<string, Record<string, WordTimestampEntry>>
  /** Per-language failures (textId + message) so the Speech view can mark them. */
  failedByLanguage: Map<string, SpeechFailedEntry[]>
}> {
  const {
    label,
    bookDir,
    cacheDir,
    apiKey,
    outputLanguages,
    ttsResultsByLang,
    textByLanguage,
    concurrency,
    progress,
    onLog,
    signal,
  } = options

  const entriesByLanguage = new Map<string, Record<string, WordTimestampEntry>>()
  const failedByLanguage = new Map<string, SpeechFailedEntry[]>()
  for (const language of outputLanguages) {
    entriesByLanguage.set(language, { ...((options.storage.getLatestNodeData("tts-timestamps", language)?.data as WordTimestampOutput | undefined)?.entries ?? {}) })
    failedByLanguage.set(language, [])
  }

  if (!apiKey?.trim()) {
    console.warn(`[stage-run] ${label}: skipping word timestamp generation because no OpenAI key was provided`)
    return { entriesByLanguage, failedByLanguage }
  }

  const workItems = outputLanguages.flatMap((language) =>
    (ttsResultsByLang.get(language) ?? []).filter((entry) => textByLanguage.get(language)?.has(entry.textId)).filter((entry) => {
      const status = options.statuses?.find((output) => output.identity.kind === "timestamps" && output.identity.id === entry.textId && output.identity.language === language && output.identity.voiceSlot === (entry.voiceSlot ?? "primary"))
      const prior = entriesByLanguage.get(language)?.[voiceSlotEntryId(entry.textId, entry.voiceSlot)]
      if (!status) return true
      const previousAudio = (options.storage.getLatestNodeData("tts", language)?.data as TTSOutput | undefined)?.entries.find((prior) => prior.textId === entry.textId && (prior.voiceSlot ?? "primary") === (entry.voiceSlot ?? "primary"))
      // Timings belong to their physical recording. New audio requires a new
      // pair even when the selected action only names audio, or old timings
      // were manually adjusted. Their historical pair remains restorable.
      if (entry.audioHash && entry.audioHash !== previousAudio?.audioHash) {
        return !status.excluded && !outputSkipped(options.scope, status.identity) &&
          !outputSkipped(options.scope, { ...status.identity, kind: "audio" })
      }
      // Synthesis may have changed the audio since the initial projection.
      // Re-derive eligibility as well as the signature against the proposed pair.
      const effective = { ...status, ...deriveOutputStatus({
        identity: status.identity,
        signature: timestampInputSignature(entry.audioHash ?? entry.fileName, language, textByLanguage.get(language)?.get(entry.textId) ?? ""),
        content: prior ? { words: prior.words, duration: prior.duration } : undefined,
        metadata: prior, usable: !!prior && prior.audioHash === entry.audioHash,
        excluded: status.excluded,
      }), pageIds: status.pageIds, sectionIds: status.sectionIds, group: status.group }
      return selectedForGeneration(effective, prior, options.scope)
    }).map((entry) => ({
      language,
      entry,
      prompt: textByLanguage.get(language)?.get(entry.textId),
    }))
  )

  if (workItems.length === 0) {
    return { entriesByLanguage, failedByLanguage }
  }

  let completed = 0
  let failedCount = 0

  emitWordTimestampStepProgress(progress, 0, workItems.length, 0)

  await processWithConcurrency(
    workItems,
    Math.max(1, Math.min(concurrency, 4)),
    async ({ language, entry, prompt }) => {
      try {
        const audioPath = resolveSpeechAudioPath(bookDir, language, entry.fileName)
        if (!audioPath) {
          throw new Error(`Audio file not found: ${entry.fileName}`)
        }

        const audioBuffer = Buffer.from(fs.readFileSync(audioPath))

        // Page-batched slicing can leave an entry with an empty slice when it
        // isn't spoken distinctly at the page's start (typically a bare page
        // number): its [onset, nextOnset) range collapses to zero length.
        // Whisper rejects empty/too-short audio, so detect it up front and
        // report an actionable failure instead of making a doomed API call.
        if (entry.fileName.toLowerCase().endsWith(".wav")) {
          let seconds = Number.NaN
          try {
            seconds = wavDurationSeconds(audioBuffer)
          } catch {
            seconds = Number.NaN
          }
          if (Number.isFinite(seconds) && seconds < MIN_TRANSCRIBABLE_SECONDS) {
            throw new Error(
              `Audio is empty (${seconds.toFixed(2)}s) — in page-batched mode this line (often a bare page number) may not have been spoken separately. Prune it or regenerate its audio.`,
            )
          }
        }

        const result = await generateWordTimestamps({
          audioBuffer,
          audioHash: entry.audioHash,
          fileName: entry.fileName,
          apiKey,
          language: getBaseLanguage(language),
          prompt,
          cacheDir,
          onLog,
        })
        if (result.cached) {
          console.log(`[stage-run] ${label}: word timestamps cache hit for ${entry.textId} (${language})`)
        }

        const slot = resolveEntryVoiceSlot(entry)
        if (outputSkipped(options.scope, { kind: "timestamps", id: entry.textId, language, voiceSlot: slot })) return
        const audioHash = result.audioHash
        entriesByLanguage.get(language)![voiceSlotEntryId(entry.textId, slot)] = {
          textId: entry.textId,
          language,
          words: result.words,
          duration: result.duration,
          audioHash,
          source: "ai",
          input: outputEvidence(timestampInputSignature(audioHash, language, prompt ?? ""), { words: result.words, duration: result.duration }, captureOutputReferences(options.storage, "timestamps", language)),
          voiceSlot: slot,
        }
      } catch (err) {
        if (signal?.aborted || outputSkipped(options.scope, { kind: "timestamps", id: entry.textId, language, voiceSlot: resolveEntryVoiceSlot(entry) })) return
        const message = toErrorMessage(err)
        failedByLanguage.get(language)!.push({
          textId: entry.textId,
          error: message,
          voiceSlot: resolveEntryVoiceSlot(entry),
        })
        failedCount++
        console.warn(
          `[stage-run] ${label}: word timestamp generation failed for ${entry.textId} (${language}): ${message}`,
        )
      } finally {
        completed++
        emitWordTimestampStepProgress(progress, completed, workItems.length, failedCount)
      }
    },
    { runSignal: signal },
  )

  return { entriesByLanguage, failedByLanguage }
}

type RunFn = (label: string, options: StageRunOptions, progress: StageRunProgress) => Promise<void>

const STAGE_RUNNERS: Record<StageName, RunFn> = {
  "extract": runExtractStep,
  "sectioning": runSectioningStep,
  "storyboard": runStoryboardStep,
  "quizzes": runQuizzesStep,
  "captions": runCaptionsStep,
  "glossary": runGlossaryStep,
  "toc": runTocStep,
  "easy-read": runEasyReadStep,
  "translate": runTranslateStep,
  "speech": runSpeechStep,
  "package": async () => { /* packaging handled separately */ },
}

/**
 * Creates a stage runner that executes pipeline stages.
 * Supports single stages (fromStage === toStage) and ranges (e.g. extract → storyboard).
 * Stage ordering comes from the shared PIPELINE definition.
 */
export function createStageRunner(): StageRunner {
  const runner = createAdmittedStageRunner()
  return {
    run(label, options, progress) {
      const { bookDir } = resolveBookPaths(label, options.booksDir)
      return withBookWriter(bookDir, async () => {
        prepareSectioningRun(label, options.booksDir, options.fromStage as StageName, options.toStage as StageName, options.configPath, options.extraction)
        const storage = createBookStorage(label, options.booksDir)
        try {
          admitSectioningRun(storage, label, options.booksDir, options, options.configPath, options.promptsDir)
        } finally { storage.close() }
        return runner.run(label, options, progress)
      })
    },
  }
}

function createAdmittedStageRunner(): StageRunner {
  return {
    async run(
      label: string,
      options: StageRunOptions,
      progress: StageRunProgress
    ): Promise<void> {
      const bookDir = requireExistingBook(label, options.booksDir)
      if (!ownsBookWriter(bookDir)) return withBookWriter(bookDir, () => createStageRunner().run(label, options, progress))
      // Consent belongs to this invocation. Only an exact, committed retirement
      // below can advance it; never mutate the caller's queued request snapshot.
      options = { ...options, protectedReplacements: options.protectedReplacements?.map((record) => ({ ...record })) }
      const { fromStage, toStage, booksDir } = options
      console.log(`[stage-run] ${label}: starting ${fromStage}→${toStage}`)

      const fromIndex = STAGE_ORDER.indexOf(fromStage as StageName)
      const toIndex = STAGE_ORDER.indexOf(toStage as StageName)

      if (fromIndex === -1 || toIndex === -1 || fromIndex > toIndex) {
        throw new Error(`Invalid stage range "${fromStage}" to "${toStage}"`)
      }

      // Wrap progress to persist step lifecycle to the DB.
      // This is the single place where step state transitions are recorded,
      // so the step-status endpoint can read from step_runs.
      const completionStorage = createBookStorage(label, booksDir)
      const runningSteps = new Set<StepName>()
      try {
        options = { ...options, publishReviewSource: outputRunReview(options.outputScope, () => readRunOutputs(label, options, completionStorage)) }
        const trackingProgress: StageRunProgress = {
          emit(event) {
            if (event.type === "step-start") {
              // Cancellation checkpoint before every step: a cancel that lands
              // between steps stops the run here, before the step is recorded.
              if (options.signal?.aborted) throw new RunCancelledError()
              runningSteps.add(event.step)
              completionStorage.markStepStarted(event.step)
            } else if (event.type === "step-complete") {
              if (event.step === "web-rendering") {
                const coverage = storyboardCoverage(completionStorage, activeSectioningPages(completionStorage, loadBookConfig(label, booksDir, options.configPath), bookDir).map((page) => page.pageId))
                event = { ...event, outputComplete: coverage.complete || onlySkippedPagesMissing(coverage, readSkippedPageIds(completionStorage)) }
              }
              runningSteps.delete(event.step)
              persistStepCompletion(completionStorage, event)
            } else if (event.type === "step-skip") {
              runningSteps.delete(event.step)
              completionStorage.markStepSkipped(event.step, event.message)
            } else if (event.type === "step-error") {
              runningSteps.delete(event.step)
              completionStorage.recordStepError(event.step, event.error)
            } else if (event.type === "step-progress" && event.message) {
              completionStorage.updateStepMessage(event.step, event.message)
            }
            progress.emit(event)
          },
        }

        for (let i = fromIndex; i <= toIndex; i++) {
          if (options.signal?.aborted) throw new RunCancelledError()
          const stage = STAGE_ORDER[i]
          // Exact catalog selections never run unrelated source generators in
          // the interval (e.g. Glossary between Captions and Language).
          if (options.outputScope?.selection?.identities && !options.outputScope.selection.identities.some(identity => OUTPUT_KIND_TO_STAGE[identity.kind] === stage)) continue
          try {
            await STAGE_RUNNERS[stage](label, options, trackingProgress)
            progress.emit({ type: "stage-complete", stage })
          } catch (err) {
            // A cancel is a deliberate action, not a failure: don't record step
            // errors or emit step-error/stage-error (that would paint the
            // sidebar red and, with the error toast/sound, beep on cancel).
            // Just re-throw — executeJob's abort branch handles persistence cleanup.
            if (isCancellation(err, [options.signal])) {
              throw new RunCancelledError()
            }
            const message = toErrorMessage(err)
            for (const step of runningSteps) {
              completionStorage.recordStepError(step, message)
              progress.emit({ type: "step-error", step, error: message })
            }
            runningSteps.clear()
            progress.emit({ type: "stage-error", stage, error: message })
            throw err
          }
        }
      } catch (err) {
        // Fallback for unexpected throws outside the per-stage loop. Stage
        // failures are already recorded/emitted by the inner catch above.
        if (isCancellation(err, [options.signal])) {
          throw err
        }
        const message = toErrorMessage(err)
        for (const step of runningSteps) {
          completionStorage.recordStepError(step, message)
          progress.emit({ type: "step-error", step, error: message })
        }
        throw err
      } finally {
        completionStorage.close()
      }

      console.log(`[stage-run] ${label}: completed ${fromStage}→${toStage}`)
    },
  }
}

/**
 * Build request-scoped provider credentials for LLM calls.
 */
function buildLLMCredentials(options: StageRunOptions) {
  return options.credentials
}

/** Resolve a legacy call site's field through the selected provider schema,
 * including server-side environment fallback. Keep this bridge local until
 * image and speech use their registry ports end to end. */
function resolveCredentialField(
  options: StageRunOptions,
  providerId: string,
  fieldKey: string,
): string {
  const registry = getDefaultProviderRegistry()
  const values = resolveProviderCredentials(
    registry.get(providerId),
    options.credentials,
    registry.tryGet,
  )
  return values[fieldKey] ?? ""
}

function tryResolveCredentialField(
  options: StageRunOptions,
  providerId: string,
  fieldKey: string,
): string | undefined {
  try {
    return resolveCredentialField(options, providerId, fieldKey) || undefined
  } catch (err) {
    if (AiProviderError.is(err)) return undefined
    throw err
  }
}

async function generateAndStoreBookOutline(
  label: string,
  pages: PageData[],
  storage: Storage,
  outlineConfig: BookOutlineConfig,
  outlineModel: LLMModel,
  progress: StageRunProgress,
  signal?: AbortSignal,
  commitOutlineChange: (write: () => void) => void = write => write(),
): Promise<ReturnType<typeof readBookOutline>> {
  commitOutlineChange(() => progress.emit({ type: "step-start", step: "book-outline" }))
  try {
    if (pages.length === 0) {
      throw new Error("No extracted pages are available for book-outline generation.")
    }
    const evidencePages = pages.map((page) => {
      const positionedRow = storage.getLatestNodeData("positioned-text", page.pageId)
      const positioned = PositionedTextOutput.safeParse(positionedRow?.data)
      return {
        pageId: page.pageId,
        pageNumber: page.pageNumber,
        text: page.text,
        imageBase64: storage.getPageImageBase64(page.pageId),
        ...(positioned.success && { positionedText: positioned.data }),
      }
    })
    const evidence = buildBookOutlineEvidence(evidencePages, readTypeScale(storage))
    const outline = await generateBookOutline(evidence, outlineConfig, outlineModel)
    signal?.throwIfAborted()
    commitOutlineChange(() => {
      storage.putNodeData(BOOK_OUTLINE_NODE, BOOK_OUTLINE_ITEM, outline)
      progress.emit({ type: "step-complete", step: "book-outline", message: `${outline.entries.length} headings` })
    })
    console.log(`[stage-run] ${label}: book outline complete (${outline.entries.length} headings)`)
    return outline
  } catch (err) {
    if (isCancellation(err, [signal])) throw err
    const msg = toErrorMessage(err)
    console.error(`[stage-run] ${label}: book outline failed: ${msg}`)
    progress.emit({ type: "step-error", step: "book-outline", error: msg })
    throw err
  }
}

/** Step 1 of a first extraction: read the PDF into pages, images and fonts.
 * A retry or replace (SPEC-0003 RAC-22/23) first discards the extraction the
 * request is bound to, under the same writer lease. */
async function runPdfExtraction(
  label: string,
  options: StageRunOptions,
  config: AppConfig,
  storage: Storage,
  progress: StageRunProgress
): Promise<void> {
  const { booksDir } = options
  const pdfPath = path.join(path.resolve(booksDir), label, `${label}.pdf`)
  console.log(`[stage-run] ${label}: extracting PDF from ${pdfPath}`)
  const rerun = options.extraction?.action !== "resume" ? options.extraction : undefined
  const extract: (...args: Parameters<typeof extractPDF>) => Promise<unknown> = rerun
    ? (extractOptions, target, events) => reextractPDF(extractOptions, target, events, { binding: rerun, config })
    : extractPDF
  await extract(
    {
      pdfPath,
      startPage: config.start_page,
      endPage: config.end_page,
      spreadMode: config.spread_mode,
      spreadPairs: config.spread_pairs,
      ...figureExtractionFlags(config),
      removeWatermarks: config.remove_watermarks === true,
      fixedLayout: isFixedLayoutBook(config),
      fontsCacheDir: resolveFontsCacheDir(booksDir),
      assessmentSettings: assessmentSettingsFromConfig(config),
    },
    storage,
    progress
  )
  console.log(`[stage-run] ${label}: PDF extraction complete`)
}

/** Step 1 of a resume (SPEC-0003 RAC-21): keep the pages the book has. The PDF
 * and the extraction record are not read, so an older book without a record
 * and a book whose spreads were re-applied resume too. Returns the steps that
 * were done or skipped when the resume began; those do not run again. */
function resumeExtraction(label: string, storage: Storage, progress: StageRunProgress): ReadonlySet<string> {
  const settled = new Set(storage.getStepRuns().filter((run) => run.status === "done" || run.status === "skipped").map((run) => run.step))
  if (storage.getPages().length === 0) throw new Error("No extracted pages are available to resume Extract.")
  console.log(`[stage-run] ${label}: resuming Extract on the existing pages (settled steps: ${[...settled].join(", ") || "none"})`)
  if (!settled.has("extract")) {
    progress.emit({ type: "step-start", step: "extract" })
    progress.emit({ type: "step-complete", step: "extract" })
  }
  return settled
}

/** The pages each image pass handles; null when the pass does not run. */
interface ImagePassPages {
  filter: PageData[] | null
  meaningfulness: PageData[] | null
  segmentation: PageData[] | null
  cropping: PageData[] | null
}

/** A first extraction (`settled` null) runs the four passes on every page. A
 * resume (SPEC-0003 RAC-21) starts from each page's current image list, which
 * carries manual keep/prune decisions and the segmented/cropped entries, and
 * never rebuilds one: only pages without a valid list (`fresh`) are filtered.
 * Meaningfulness leaves no per-page record, so an unfinished pass re-judges
 * every page and a finished one only the fresh pages. Segmentation and
 * cropping skip a page that has its own record, however it was made, so no
 * pass segments its own segments or crops its own crops. */
function planImagePasses(
  storage: Storage,
  pages: PageData[],
  results: Map<string, ImageClassificationOutput>,
  settled: ReadonlySet<string> | null,
): ImagePassPages {
  if (!settled) return { filter: pages, meaningfulness: pages, segmentation: pages, cropping: pages }
  const fresh: PageData[] = []
  for (const page of pages) {
    const list = ImageClassificationOutput.safeParse(storage.getLatestNodeData("image-filtering", page.pageId)?.data)
    if (list.success) results.set(page.pageId, list.data)
    else fresh.push(page)
  }
  const runs = (step: StepName) => !settled.has(step) || fresh.length > 0
  // Any version counts, including one a manual segment apply wrote.
  const without = (node: string) => pages.filter((page) => storage.getSelectedNodeVersion(node, page.pageId) === null)
  return {
    filter: runs("image-filtering") ? fresh : null,
    meaningfulness: !settled.has("image-meaningfulness") ? pages : fresh.length > 0 ? fresh : null,
    segmentation: runs("image-segmentation") ? without("image-segmentation") : null,
    cropping: runs("image-cropping") ? without("image-cropping") : null,
  }
}

async function runExtractStep(
  label: string,
  options: StageRunOptions,
  progress: StageRunProgress
): Promise<void> {
  const { booksDir, promptsDir, configPath } = options

  const storage = createBookStorage(label, booksDir)

  try {
    const config = loadBookConfig(label, booksDir, configPath)

    // Step 1: Extract PDF, or on a resume keep the existing pages. The steps
    // below are shared: a resume only skips the ones already done or skipped.
    const settled = options.extraction?.action === "resume" ? resumeExtraction(label, storage, progress) : null
    if (!settled) await runPdfExtraction(label, options, config, storage, progress)
    const pending = (step: StepName) => !settled?.has(step)

    // Step 2: Extract Metadata
    const metadataConfig = buildMetadataConfig(config)
    const cacheDir = path.join(path.resolve(booksDir), label, ".cache")
    const bookPromptsDir = path.join(path.resolve(booksDir), label, "prompts")
    const promptEngine = createPromptEngine([bookPromptsDir, promptsDir], { basePromptModelId: config.base_prompt_model })
    const rateLimiter = config.rate_limit
      ? createRateLimiter(config.rate_limit.requests_per_minute)
      : undefined
    const llmCredentials = buildLLMCredentials(options)

    const onLlmLog = (entry: LlmLogEntry) => {
      storage.appendLlmLog(entry)
      const step = entry.taskType as StepName
      progress.emit({
        type: "llm-log",
        step,
        itemId: entry.pageId ?? "",
        promptName: entry.promptName,
        modelId: entry.modelId,
        cacheHit: entry.cacheHit,
        durationMs: entry.durationMs,
        inputTokens: entry.usage?.inputTokens,
        outputTokens: entry.usage?.outputTokens,
        validationErrors: entry.validationErrors,
      })
    }

    const pages = storage.getPages()
    let metadataResult: BookMetadata | null | undefined
    if (pending("metadata")) {
      const metadataPages = pages.slice(0, DEFAULT_METADATA_PAGES)
      const pageInputs = metadataPages.map((page) => ({
        pageNumber: page.pageNumber,
        text: page.text,
        imageBase64: storage.getPageImageBase64(page.pageId),
      }))

      console.log(`[stage-run] ${label}: extracting metadata from ${metadataPages.length} pages`)
      progress.emit({ type: "step-start", step: "metadata" })
      // SPEC-0011 C: capture the metadata prompt once, when the step is
      // admitted, for the model it runs with; a known include no root provides
      // is refused here, before any provider call. A resumed run whose
      // metadata step is already settled never reaches this capture.
      const frozen = captureTaskPromptInput({
        name: metadataConfig.promptName,
        task: "metadata",
        model: { effective: metadataConfig.modelId, source: resolveTaskModel(config, "metadata", metadataConfig.modelId).source },
        basePromptModelId: config.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
        roots: { book: bookPromptsDir, prompts: promptsDir },
        precedence: LEGACY_PROMPT_PRECEDENCE,
      })
      const unresolved = frozen.capture.requests.find((request) => !request.resolved || request.missing.length > 0)
      if (unresolved) throw new PromptInputUnavailableError(unresolved.missing[0] ?? unresolved.name, "missing")
      const metadataModel = createLLMModel({
        modelId: metadataConfig.modelId,
        reasoningEffort: config.metadata?.reasoning_effort ?? config.default_reasoning_effort,
        cacheDir,
        promptEngine: frozen.engine,
        rateLimiter,
        onLog: onLlmLog,
        providerCredentials: llmCredentials,
        signal: options.signal,
      })
      metadataResult = await extractMetadata(
        pageInputs,
        metadataConfig,
        metadataModel
      )
      storage.putNodeData("metadata", "book", metadataResult)
      progress.emit({ type: "step-complete", step: "metadata" })
      console.log(`[stage-run] ${label}: metadata complete (lang=${metadataResult.language_code})`)
    } else {
      // Later steps read the stored result, as the book-summary route does.
      metadataResult = storage.getLatestNodeData("metadata", "book")?.data as BookMetadata | null | undefined
    }

    // Step 3: Book summary from raw page text (no sectioning required). Written
    // in the book's detected language (just extracted above), not English.
    if (pending("book-summary")) {
      progress.emit({ type: "step-start", step: "book-summary" })
      try {
        const summaryLanguage = normalizeLocale(
          config.editing_language ?? metadataResult?.language_code ?? "en"
        )
        const bookSummaryConfig = buildBookSummaryConfig(config, summaryLanguage)
        const summaryModel = createLLMModel({
          modelId: bookSummaryConfig.modelId,
          reasoningEffort: config.book_summary?.reasoning_effort ?? config.default_reasoning_effort,
          cacheDir,
          promptEngine,
          rateLimiter,
          onLog: onLlmLog,
          providerCredentials: llmCredentials,
          signal: options.signal,
        })
        const summaryPages = pages.map((page) => ({
          pageNumber: page.pageNumber,
          text: page.text,
        }))
        const summaryResult = await generateBookSummary(summaryPages, bookSummaryConfig, summaryModel)
        storage.putNodeData("book-summary", "book", summaryResult)
        progress.emit({ type: "step-complete", step: "book-summary" })
        console.log(`[stage-run] ${label}: book summary complete`)
      } catch (err) {
        // A cancel aborts the summary LLM call — re-throw without emitting
        // step-error so the run tears down cleanly rather than showing a failure.
        if (isCancellation(err, [options.signal])) throw err
        const msg = toErrorMessage(err)
        console.error(`[stage-run] ${label}: book summary failed: ${msg}`)
        progress.emit({ type: "step-error", step: "book-summary", error: msg })
        throw err
      }
    }

    // Step 4: Build one book-wide semantic outline before page sectioning.
    // The configured default is OpenAI; no provider-specific PDF API is used.
    const outlineConfig = buildBookOutlineConfig(config)
    const outlineModel = createLLMModel({
      modelId: outlineConfig.modelId,
      reasoningEffort: config.book_outline?.reasoning_effort ?? config.default_reasoning_effort,
      cacheDir,
      promptEngine,
      rateLimiter,
      onLog: onLlmLog,
      providerCredentials: llmCredentials,
      signal: options.signal,
    })
    if (pending("book-outline")) {
      await generateAndStoreBookOutline(
        label,
        pages,
        storage,
        outlineConfig,
        outlineModel,
        progress,
        options.signal,
      )
    }

    // Step 5: Per-page image classification runs as four sequential passes,
    // each with its own progress reporting so the UI reflects real timing.
    const imageClassifyConfig = buildStageRunnerImageClassifyConfig(config, storage)
    const meaningfulnessConfig = buildMeaningfulnessConfig(config)
    const segmentationConfig = buildSegmentationConfig(config)
    const croppingConfig = buildCroppingConfig(config)

    const meaningfulnessModel = meaningfulnessConfig
      ? createLLMModel({
          modelId: meaningfulnessConfig.modelId,
          reasoningEffort: config.image_meaningfulness?.reasoning_effort ?? config.default_reasoning_effort,
          cacheDir,
          promptEngine,
          rateLimiter,
          onLog: onLlmLog,
          providerCredentials: llmCredentials,
          signal: options.signal,
        })
      : null

    const segmentationModel = segmentationConfig
      ? createLLMModel({
          modelId: segmentationConfig.modelId,
          reasoningEffort: config.image_segmentation?.reasoning_effort ?? config.default_reasoning_effort,
          cacheDir,
          promptEngine,
          rateLimiter,
          onLog: onLlmLog,
          providerCredentials: llmCredentials,
          signal: options.signal,
        })
      : null

    const croppingModel = croppingConfig
      ? createLLMModel({
          modelId: croppingConfig.modelId,
          reasoningEffort: config.image_cropping?.reasoning_effort ?? config.default_reasoning_effort,
          cacheDir,
          promptEngine,
          rateLimiter,
          onLog: onLlmLog,
          providerCredentials: llmCredentials,
          signal: options.signal,
        })
      : null

    const effectiveConcurrency = config.concurrency ?? 32
    const totalPages = pages.length
    console.log(`[stage-run] ${label}: classifying images for ${totalPages} pages (concurrency=${effectiveConcurrency})`)

    const pageResults = new Map<string, ImageClassificationOutput>()
    // The four classification passes share one failure/skip/gate/step-controller
    // context: a "stop" decision in any pass halts the whole classification phase,
    // and the end-of-stage throw considers real (non-skipped) failures per step.
    const failedPages: FailedPage[] = []
    const skippedByStep = new Map<string, Set<string>>()
    const gate = new AdmissionGate()
    const stepController = new AbortController()
    const pageFailureDeps = buildPageFailureDeps(options, {
      failedPages,
      skippedByStep,
      gate,
      stepController,
    })

    const passPages = planImagePasses(storage, pages, pageResults, settled)

    if (passPages.filter) {
      await runFilterPass(
        label, passPages.filter, storage, imageClassifyConfig,
        effectiveConcurrency, pageResults, pageFailureDeps, progress
      )
    }

    if (passPages.meaningfulness && !stepController.signal.aborted) {
      await runMeaningfulnessPass(
        label, passPages.meaningfulness, storage, meaningfulnessConfig, meaningfulnessModel,
        resolveFigureExtractionMode(config) === "auto",
        effectiveConcurrency, pageResults, pageFailureDeps, progress
      )
    }

    if (passPages.segmentation && !stepController.signal.aborted) {
      await runSegmentationPass(
        label, passPages.segmentation, storage, segmentationConfig, segmentationModel,
        effectiveConcurrency, pageResults, progress, options.signal
      )
    }

    if (passPages.cropping && !stepController.signal.aborted) {
      await runCroppingPass(
        label, passPages.cropping, storage, croppingConfig, croppingModel,
        effectiveConcurrency, pageResults, progress, options.signal
      )
    }

    // A "stop" decision aborts the classification phase; the failing step is
    // already recorded as error via its per-page step-error.
    if (stepController.signal.aborted) {
      throw new Error("Stopped by a page-error decision")
    }

    // Only real (non-skipped) failures fail the stage — matches the per-pass
    // step-complete gating in runFilterPass/runMeaningfulnessPass.
    if (failedPages.length > 0) {
      throw new Error(
        `${failedPages.length} page(s) failed:\n${failedPages
          .map((f) => `${f.pageId} [${f.step}]: ${f.msg}`)
          .join("\n")}`
      )
    }
  } finally {
    storage.close()
  }
}

// ---------------------------------------------------------------------------
// Sectioning stage (page-sectioning → translation)
// ---------------------------------------------------------------------------

async function runSectioningStep(
  label: string,
  options: StageRunOptions,
  progress: StageRunProgress
): Promise<void> {
  const { booksDir, promptsDir, configPath } = options

  const storage = createBookStorage(label, booksDir)

  try {
    const { config, allPages, pages, inputSignature: admittedSignature } = admitSectioningRun(storage, label, booksDir, options, configPath, promptsDir)
    const inputSignature = () => sectioningReplacementSignature(storage, label, booksDir, configPath, promptsDir)
    let runInputSignature = admittedSignature
    const assertRunInputs = () => {
      let current: string
      try {
        current = inputSignature()
      } catch (error) {
        // SPEC-0011 slice D: inputs that can no longer issue a receipt (for example a prompt changed outside this
        // build during generation) are changed inputs: nothing is saved, and the scoped reason is kept.
        if (!(error instanceof AuthoredReplacementError)) throw error
        throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", `Sectioning inputs changed. The generated result was not saved; retry against current inputs. ${error.message}`)
      }
      if (current !== runInputSignature) {
        throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Sectioning inputs changed. The generated result was not saved; retry against current inputs.")
      }
    }
    const unreadable = new Set<string>()
    const previous = new Map(allPages.map((page) => {
      try {
        const row = storage.getLatestNodeData("page-sectioning", page.pageId)
        if (storage.getSelectedNodeVersion("page-sectioning", page.pageId) !== null && !PageSectioningOutput.safeParse(row?.data).success) unreadable.add(page.pageId)
        return [page.pageId, row] as const
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        unreadable.add(page.pageId)
        return [page.pageId, null] as const
      }
    }))
    const selectedIds = new Set(pages.map(page => page.pageId))
    const retainedUnreadable = [...unreadable].filter(pageId => !selectedIds.has(pageId))
    const retainedWarning = retainedUnreadable.length ? `SECTIONING_INPUT_UNREADABLE: ${retainedUnreadable.slice(0, 20).join(", ")}; total=${retainedUnreadable.length}` : undefined
    if (!pages.length) {
      options.signal?.throwIfAborted()
      progress.emit({ type: "step-skip", step: "page-sectioning", message: retainedWarning })
      progress.emit({ type: "step-skip", step: "translation" })
      return
    }
    const stepStatus = new Map(storage.getStepRuns().map((run) => [run.step, run.status]))
    const outlineStepStatus = stepStatus.get("book-outline")
    const outlineStepComplete = outlineStepStatus === "done" || outlineStepStatus === "skipped"
    let bookOutline = outlineStepComplete ? readBookOutline(storage) : null
    // Deterministic prerequisite refusal must precede the confirmed reset.
    // A later provider failure still retains a valid committed reset.
    if (!bookOutline) {
      const extractStage = PIPELINE.find((stage) => stage.name === "extract")
      const incompletePrerequisites = (extractStage?.steps ?? [])
        .filter((step) => step.name !== "book-outline")
        .filter((step) => {
          const status = stepStatus.get(step.name)
          return status !== "done" && status !== "skipped"
        })
        .map((step) => step.name)
      if (incompletePrerequisites.length > 0) {
        throw new Error(
          "Cannot rebuild the book outline before Extract prerequisites complete: " +
          incompletePrerequisites.join(", "),
        )
      }
    }
    const metadataRow = storage.getLatestNodeData("metadata", "book")
    const metadata = metadataRow?.data as { language_code?: string | null } | null
    const sourceLanguage = metadata?.language_code ?? null
    // Admission capture: this run renders the prompt bytes it was admitted with,
    // for the same prompt/model list its receipt binds. The live receipt is still
    // rechecked here (an edit between admission and capture refuses the run) and
    // before every publication, so a concurrent edit refuses publication but can
    // no longer change what is sent.
    // SPEC-0011 slice D: the activated family (`page_sectioning`) through the book-family capture; a legacy
    // family's first admission attempts its migration ONCE, else keeps the read-only legacy capture.
    let admittedPrompts: ReturnType<typeof capturePromptSources>
    try {
      admittedPrompts = admitSectioningPrompts(familyRoot(booksDir, label), promptsDir, sectioningPromptRequests(config, sourceLanguage, !!bookOutline), config.base_prompt_model).captured.capture
    } catch (error) {
      if (error instanceof PromptInputUnavailableError && error.reason === "legacy-diverged") throw new PromptFamilyDivergedError("page_sectioning")
      throw error
    }
    assertRunInputs()
    const previousVersions = new Map(pages.map((page) => [page.pageId, storage.getSelectedNodeVersion("page-sectioning", page.pageId)]))
    options.signal?.throwIfAborted()
    resetSectioningStoryboard(storage, options, sectioningReplacementSignature(storage, label, booksDir, configPath, promptsDir))
    const outputVersions = new Map(pages.map(({ pageId }) => [pageId, [
      storage.getSelectedNodeVersion("web-rendering", pageId),
      storage.getSelectedNodeVersion("fixed-layout-sectioning", pageId),
    ]]))
    const cacheDir = path.join(path.resolve(booksDir), label, ".cache")
    const promptEngine = createPromptEngine(admittedPrompts)
    const rateLimiter = config.rate_limit
      ? createRateLimiter(config.rate_limit.requests_per_minute)
      : undefined
    const llmCredentials = buildLLMCredentials(options)

    const onLlmLog = (entry: LlmLogEntry) => {
      storage.appendLlmLog(entry)
      const step = entry.taskType as StepName
      progress.emit({
        type: "llm-log",
        step,
        itemId: entry.pageId ?? "",
        promptName: entry.promptName,
        modelId: entry.modelId,
        cacheHit: entry.cacheHit,
        durationMs: entry.durationMs,
        inputTokens: entry.usage?.inputTokens,
        outputTokens: entry.usage?.outputTokens,
        validationErrors: entry.validationErrors,
      })
    }

    const pageSectioningConfig = buildPageSectioningConfig(config)
    const pageDirection = resolvePageDirection(resolveBookLanguage(storage, config), config.output_languages)
    const translationConfig = buildTranslationConfig(config, sourceLanguage)

    const structuringModel = createLLMModel({
      modelId: pageSectioningConfig.modelId,
      reasoningEffort: config.page_sectioning?.reasoning_effort ?? config.default_reasoning_effort,
      cacheDir,
      promptEngine,
      rateLimiter,
      onLog: onLlmLog,
      providerCredentials: llmCredentials,
      signal: options.signal,
    })

    const translationModel = translationConfig
      ? createLLMModel({
          modelId: translationConfig.modelId,
          reasoningEffort: config.translation?.reasoning_effort ?? config.default_reasoning_effort,
          cacheDir,
          promptEngine,
          rateLimiter,
          onLog: onLlmLog,
          providerCredentials: llmCredentials,
          signal: options.signal,
        })
      : null

    if (!bookOutline) {
      const outlineConfig = buildBookOutlineConfig(config)
      const outlineModel = createLLMModel({
        modelId: outlineConfig.modelId,
        reasoningEffort: config.book_outline?.reasoning_effort ?? config.default_reasoning_effort,
        cacheDir,
        promptEngine,
        rateLimiter,
        onLog: onLlmLog,
        providerCredentials: llmCredentials,
        signal: options.signal,
      })
      bookOutline = await generateAndStoreBookOutline(
        label,
        allPages,
        storage,
        outlineConfig,
        outlineModel,
        progress,
        options.signal,
        write => {
          // Progress persists through its own connection under the shared writer.
          // Only our own synchronous outline write may advance the snapshot.
          // Never adopt another writer's inputs across a provider await.
          assertRunInputs()
          write()
          runInputSignature = inputSignature()
        },
      )
    }
    const totalPages = pages.length
    const effectiveConcurrency = config.concurrency ?? 32

    // Step 1: page-sectioning per page
    console.log(`[stage-run] ${label}: sectioning ${totalPages} pages (concurrency=${effectiveConcurrency})`)
    progress.emit({ type: "step-start", step: "page-sectioning" })
    let completedStructuring = 0
    let completedTranslation = 0
    const failedPages: FailedPage[] = []
    const skippedByStep = new Map<string, Set<string>>()
    const gate = new AdmissionGate()
    const stepController = new AbortController()
    const pageFailureDeps = buildPageFailureDeps(options, {
      failedPages,
      skippedByStep,
      gate,
      stepController,
    })

    await processWithConcurrency(
      pages,
      effectiveConcurrency,
      async (page: PageData) => {
        try {
          const imageClassRow = storage.getLatestNodeData("image-filtering", page.pageId)
          const imageClassification = (imageClassRow?.data as ImageClassificationOutput) ?? { images: [] }
          const unprunedImageIds = imageClassRow
            ? imageClassification.images.filter((img) => !img.isPruned).map((img) => img.imageId)
            : storage.getPageImages(page.pageId).map((img) => img.imageId)
          const availableImages = unprunedImageIds.map((imageId) => ({
            imageId,
            imageBase64: storage.getImageBase64(imageId),
          }))

          if (unreadable.has(page.pageId)) throw new Error(`SECTIONING_INPUT_UNREADABLE: ${page.pageId}`)
          const generatedSectioning = await sectionPage(
            {
              pageId: page.pageId,
              pageNumber: page.pageNumber,
              text: page.text,
              imageBase64: storage.getPageImageBase64(page.pageId),
              availableImages,
              outline: outlineContextForPage(bookOutline, page.pageId),
              pageDirection,
            },
            pageSectioningConfig,
            structuringModel,
          )
          const structuringResult = generatedSectioning
          let result = structuringResult
          completedStructuring++
          progress.emit({
            type: "step-progress",
            step: "page-sectioning",
            message: `${completedStructuring}/${totalPages}`,
            page: completedStructuring,
            totalPages,
          })

          if (translationConfig && translationModel) {
            const translated = await translatePageTree(
              page.pageId,
              structuringResult,
              translationConfig,
              translationModel,
            )
            result = translated
            completedTranslation++
            progress.emit({
              type: "step-progress",
              step: "translation",
              message: `${completedTranslation}/${totalPages}`,
              page: completedTranslation,
              totalPages,
            })
          }
          options.signal?.throwIfAborted()
          const tocRetirement = withSourceGenerationTracking(storage, () => {
            assertRunInputs()
            const resetVersions = outputVersions.get(page.pageId)!
            if (storage.getSelectedNodeVersion("web-rendering", page.pageId) !== resetVersions[0]
              || storage.getSelectedNodeVersion("fixed-layout-sectioning", page.pageId) !== resetVersions[1]) {
              throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Storyboard changed after the confirmed reset. Saved content is retained.")
            }
            const before = previous.get(page.pageId)
            assertEditVersion(storage.getSelectedNodeVersion("page-sectioning", page.pageId) ?? undefined, previousVersions.get(page.pageId) ?? 0)
            const reconciled = reconcileSectioningIdentities(storage, page.pageId, result)
            const sections = reconciled.sections
            const active = new Set(sections.map(section => section.sectionId))
            const old = before?.data as PageSectioningOutput | undefined
            const tocBefore = storage.getLatestNodeData("toc-generation", "book")
            const consent = options.protectedReplacements?.find((record) => record.node === "toc-generation" && record.itemId === "book")
            if (options.replaceManual && consent) assertEditVersion(tocBefore?.version, consent.version)
            const ownsTocChange = !!tocBefore && replacementConfirmed(options, "toc-generation", "book", tocBefore.version)
            retireSectionIds(storage, (old?.sections ?? []).flatMap((section) => section.sectionId && !active.has(section.sectionId) ? [section.sectionId] : []))
            putSourceNodeData(storage, "page-sectioning", page.pageId, { ...reconciled, source: "ai" })
            reconcileTextCatalog(storage)
            // Return the exact version produced by this synchronous transaction.
            // The caller advances consent only after SQLite commits successfully.
            return ownsTocChange && consent ? { consent, version: storage.getLatestNodeData("toc-generation", "book")!.version } : undefined
          }, [page.pageId])
          if (tocRetirement) tocRetirement.consent.version = tocRetirement.version
        } catch (err) {
          const step = err instanceof StepError ? err.step : "page-sectioning"
          console.error(`[stage-run] ${label}: ${page.pageId} failed at ${step}: ${toErrorMessage(err)}`)
          await reportPageFailure(pageFailureDeps, progress, step, page.pageId, err)
        }
      },
      { runSignal: options.signal, stopSignal: stepController.signal, gate },
    )

    const sectioningSkips = skippedByStep.get("page-sectioning")
    if (sectioningSkips?.size) writeSkippedPageIds(storage, [...readSkippedPageIds(storage), ...sectioningSkips])

    if (stepController.signal.aborted) {
      throw new StepError("page-sectioning", "Stopped by a page-error decision")
    }

    // A completed step carries the unreadable pages typed (AC-39); only a skipped
    // step keeps the free text above. Both name the pages in `allPages` order.
    finishPageStep(progress, "page-sectioning", pageFailureDeps, sectioningUnreadableWarning(retainedUnreadable))
    if (translationConfig) {
      finishPageStep(progress, "translation", pageFailureDeps)
    } else {
      progress.emit({ type: "step-skip", step: "translation" })
    }
    options.signal?.throwIfAborted()
    if (failedPages.length === 0 && skippedByStep.size === 0 && !retainedWarning) completeSectioning(label, booksDir, config, configPath)
  } finally {
    storage.close()
  }
}

async function runStoryboardStep(
  label: string,
  options: StageRunOptions,
  progress: StageRunProgress
): Promise<void> {
  const { booksDir, promptsDir, webAssetsDir, configPath } = options
  const storyboardConsent = options.storyboardConsent && structuredClone(options.storyboardConsent)
  const llmCredentials = buildLLMCredentials(options)

  const baseStorage = createBookStorage(label, booksDir)
  let resumeStopSignal: AbortSignal | undefined
  let operation: Awaited<ReturnType<typeof prepareAndAdmitStoryboardGeneration>> | undefined
  let publication: Awaited<ReturnType<typeof prepareAndAdmitStoryboardGeneration>>["publication"]
  const releaseOperation = () => {
    try { operation?.dispose() }
    catch (error) { console.warn(`[stage-run] ${label}: Storyboard resource cleanup failed: ${toErrorMessage(error)}`) }
  }
  try {
    // A retry is page-scoped stage work, with the same protection gate. Only
    // a confirmed layout switch may widen it to the complete active window.
    const requests = options.restorePageIds && storyboardConsent?.action !== "layout-switch"
      ? options.restorePageIds.map(pageId => ({ pageId, origin: { kind: "stage" as const, scope: "page" as const }, sectionIds: [], consent: storyboardConsent })) : undefined
    operation = await prepareAndAdmitStoryboardGeneration({ storage: baseStorage, label, booksDir, configPath, enablePromptPhases: true,
      credentials: llmCredentials,
      inputSources: storyboardInputSources(promptsDir, configPath, booksDir, label), consent: storyboardConsent, requests,
      review: storyboardReviewSeam(label, booksDir, webAssetsDir, options.reviewApplicationContext), signal: options.signal,
      prepareFonts: async signal => {
        baseStorage.assertHistoryEvidence?.()
        await ensureBookGoogleFontsCached(baseStorage, resolveFontsCacheDir(booksDir), { signal })
        signal?.throwIfAborted()
      },
      accept: (storage, { pageId }) => { writeSkippedPageIds(storage, readSkippedPageIds(storage).filter(id => id !== pageId)); return undefined },
    })
    publication = operation.publication
    options.pageSkips?.admit?.(publication.work.map(page => page.pageId), pageIds => {
      if (options.signal?.aborted || resumeStopSignal?.aborted) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Review the current pages before retrying.")
      publication.assertPageAdmission(pageIds)
    })
  } catch (err) { try { releaseOperation() } finally { baseStorage.close() }; throw err }
  const finishPublication = () => {
    try { publication.publish() }
    catch (error) {
      // A prior page error may already have removed this step from the outer
      // running set. Persist the final publication refusal for reload as well
      // as the live stream, without replacing provider diagnostics generally.
      if (error instanceof SectioningSafetyError) progress.emit({ type: "step-error", step: "web-rendering", error: error.message })
      throw error
    }
  }
  const storage = publication.storage
  let visualRefinement: VisualRefinementDeps | undefined
  let unsubscribeSkips: (() => void) | undefined
  let unsubscribeResumes: (() => void) | undefined
  let skipsClosed = false
  const closeSkips = () => { if (!skipsClosed) { skipsClosed = true; options.pageSkips?.close?.() } }
  const admittedIds = new Set(publication.work.map(page => page.pageId))
  const skippedByStep = new Map<string, Set<string>>()
  const acceptedPages = new Set<string>()
  const pageControllers = new Map<string, AbortController>()
  let resumePage: ((pageId: string) => void) | undefined
  const includeRetainedSkips = () => {
    if (!options.restorePageIds || publication.layoutSwitch) return
    const active = new Set(publication.activePages.map(page => page.pageId))
    // Publication clears only accepted skips. A partial retry still reports
    // the durable skips of active siblings it did not replace (AC-30).
    for (const pageId of readSkippedPageIds(baseStorage)) {
      if (active.has(pageId)) recordSkippedPage(skippedByStep, "web-rendering", pageId)
    }
  }
  // SPEC-0001 diagnostic-only acknowledgement: a fresh Retry of a page this
  // operation admitted but does not rewrite clears only that page's saved skip.
  // It writes no rendering, evidence or cache. The original operation's
  // canonical current-output proof is rechecked under this writer, after any
  // neighboring awaited work. Every page is verified before any skip changes.
  const currentRetryIds = options.restorePageIds && !publication.layoutSwitch
    ? options.restorePageIds.filter(pageId => !admittedIds.has(pageId)) : []
  const acknowledgeCurrentRetries = () => {
    if (!currentRetryIds.length) return
    baseStorage.transaction(() => {
      options.signal?.throwIfAborted()
      for (const pageId of currentRetryIds) if (!operation!.generation.verifyCurrent(pageId, publication.recheck)) {
        throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Current rendering could not be verified. Existing output is kept.")
      }
      const acknowledged = new Set(currentRetryIds)
      const saved = readSkippedPageIds(baseStorage)
      if (saved.some(pageId => acknowledged.has(pageId))) writeSkippedPageIds(baseStorage, saved.filter(pageId => !acknowledged.has(pageId)))
    })
  }
  const settleSkip = (pageId: string): void => {
    // A stale Skip click cannot turn an already accepted page back into
    // unfinished work. Layout-switch staging is not accepted publication.
    if (acceptedPages.has(pageId)) {
      options.pageSkips?.clearSkipped?.(pageId)
      return
    }
    // Any unaccepted staged result must be discarded. In a layout switch,
    // that keeps the whole old window until every page can commit together.
    publication.discardPage(pageId)
    recordSkippedPage(skippedByStep, "web-rendering", pageId)
    writeSkippedPageIds(baseStorage, [...readSkippedPageIds(baseStorage), pageId])
  }

  try {
    // Both renderers yield to HTTP. Register skip bookkeeping before either
    // starts preparing pages; a queued resume may undo only transient state.
    unsubscribeSkips = options.pageSkips?.onSkip((pageId) => {
      if (admittedIds.has(pageId)) settleSkip(pageId)
      pageControllers.get(pageId)?.abort()
    })
    unsubscribeResumes = options.pageSkips?.onResume?.((pageId) => {
      if (skipsClosed || options.signal?.aborted || resumeStopSignal?.aborted) return
      const wasSkipped = skippedByStep.get("web-rendering")?.delete(pageId) ?? false
      if (wasSkipped) resumePage?.(pageId)
    })
    // The configuration this run was admitted with. A change saved meanwhile
    // is refused at the next admission or publication boundary; it is never
    // mixed into this run's renders.
    const config = publication.captured.config

    if (!publication.work.length) {
      progress.emit({ type: "step-start", step: "web-rendering" })
      finishPublication()
      acknowledgeCurrentRetries()
      includeRetainedSkips()
      completeStep(progress, "web-rendering", [skipWarning(skippedByStep, "web-rendering")])
      return
    }
    if (isFixedLayoutBook(config)) {
      const pages = storage.getPages()
      const totalPages = pages.length
      // Fixed-layout: build the positioned tree (into `fixed-layout-sectioning`)
      // and render from it, driven off the positioned-text + image-filtering
      // data the extract step already wrote. No LLM call. This is the
      // web-rendering step only — the semantic `page-sectioning` is owned and
      // already produced by the sectioning stage, so we don't re-emit its
      // progress here (that would wrongly re-mark the sectioning stage running).
      console.log(`[stage-run] ${label}: fixed-layout rendering for ${totalPages} pages`)
      progress.emit({ type: "step-start", step: "web-rendering" })
      const { processFixedLayoutPages } = await import("@adt/pipeline")
      if (options.signal?.aborted) throw new RunCancelledError()
      const imageUrlPrefix = `/api/books/${label}/images`
      const unavailable = new Set<string>()
      const processed = new Set<string>()
      const resumed = new Set<string>()
      resumePage = (id) => { if (processed.has(id)) resumed.add(id) }
      for (const id of admittedIds) if (options.pageSkips?.isSkipped(id)) settleSkip(id)
      const renderFixed = async (ids: string[]) => {
        await processFixedLayoutPages(operation!.generation.fixedStorage(storage), imageUrlPrefix, ids, {
        signal: options.signal,
        beforePage: (id) => {
          if (options.pageSkips?.isSkipped(id)) { processed.add(id); settleSkip(id); return false }
          try { operation!.generation.prepare(id); return true }
          catch (error) {
            if (options.signal?.aborted || !(error instanceof SectioningSafetyError) || error.code !== "STORYBOARD_PAGE_INPUT_MISSING") throw error
            processed.add(id)
            unavailable.add(id)
            progress.emit({ type: "step-progress", step: "web-rendering", message: `STORYBOARD_PAGE_INPUT_MISSING: ${id}` })
            return false
          }
        },
        onPage: (id) => {
          if (options.signal?.aborted) throw new RunCancelledError()
          processed.add(id)
          if (options.pageSkips?.isSkipped(id)) { settleSkip(id); return }
          publication.publishPage(id)
          if (!publication.layoutSwitch) acceptedPages.add(id)
          progress.emit({ type: "step-progress", step: "web-rendering", message: id, publishedPageId: publication.layoutSwitch ? undefined : id })
        },
        onUnavailable: (id) => {
          processed.add(id)
          if (options.pageSkips?.isSkipped(id)) { settleSkip(id); return }
          unavailable.add(id)
          progress.emit({ type: "step-progress", step: "web-rendering", message: `STORYBOARD_PAGE_INPUT_MISSING: ${id}` })
        },
      })
      }
      await renderFixed([...admittedIds])
      while (resumed.size) {
        if (options.signal?.aborted) throw new RunCancelledError()
        const ids = [...resumed]; resumed.clear()
        publication.assertPageAdmission(ids)
        await renderFixed(ids)
      }
      unsubscribeResumes?.(); unsubscribeResumes = undefined
      closeSkips()
      if (options.signal?.aborted) throw new RunCancelledError()
      finishPublication()
      if (unavailable.size) throw new StepError("web-rendering", missingStoryboardInputMessage([...unavailable]))
      acknowledgeCurrentRetries()
      includeRetainedSkips()
      completeStep(progress, "web-rendering", [skipWarning(skippedByStep, "web-rendering")])
      console.log(`[stage-run] ${label}: fixed-layout rendering complete`)
      return
    }

    // Prompts, templates and the style guide were read once at admission.
    // Every page, retry and review iteration of this run renders from that
    // capture, so an edit saved meanwhile reaches only the next run.
    // Shared infrastructure for LLM calls
    const cacheDir = path.join(path.resolve(booksDir), label, ".cache")
    const promptEngine = operation!.generation.dependencies.promptEngine
    const rateLimiter = config.rate_limit
      ? createRateLimiter(config.rate_limit.requests_per_minute)
      : undefined

    const onLlmLog = (entry: LlmLogEntry) => {
      storage.appendLlmLog(entry)
      const step = entry.taskType as StepName
      progress.emit({
        type: "llm-log",
        step,
        itemId: entry.pageId ?? "",
        promptName: entry.promptName,
        modelId: entry.modelId,
        cacheHit: entry.cacheHit,
        durationMs: entry.durationMs,
        inputTokens: entry.usage?.inputTokens,
        outputTokens: entry.usage?.outputTokens,
        validationErrors: entry.validationErrors,
      })
    }

    // Create template engine
    // Book templates before the shared ones (#1230): `captureStoryboardInputs`
    // captured `[<book>/templates, <shared templates>]` at admission.
    const templateEngine = operation!.generation.dependencies.templateEngine

    // Create render model resolver (cached factory)
    const makeRenderModel = (modelId: string, engine = promptEngine, assertActive?: () => void): LLMModel => createLLMModel({
        modelId,
        cacheDir,
        promptEngine: engine,
        assertActive,
        rateLimiter,
        onLog: onLlmLog,
        providerCredentials: llmCredentials,
        signal: options.signal,
      })
    const renderModels = new Map<string, LLMModel>()
    const resolveRenderModel = (modelId: string): LLMModel => {
      const existing = renderModels.get(modelId)
      if (existing) return existing
      const model = makeRenderModel(modelId)
      renderModels.set(modelId, model)
      return model
    }

    // Set up visual refinement if any render strategy enables it
    if (webAssetsDir && operation!.generation.dependencies.reviewResources) {
      const hasVisualRefinement = Object.values(config.render_strategies ?? {}).some(
        (s) => s.config?.visual_refinement?.enabled
      )
      if (hasVisualRefinement) {
        const screenshotRenderer = await createScreenshotRenderer()
        visualRefinement = {
          screenshotRenderer,
          ...operation!.generation.dependencies.reviewResources!,
          llmModel: resolveRenderModel(resolveVisualReviewModelId(config)),
          storeScreenshot: (base64: string) => {
            const hash = crypto.createHash("sha256").update(base64).digest("hex").slice(0, 16)
            storage.putDebugImage(hash, Buffer.from(base64, "base64"))
          },
          language: operation!.language,
        }
      }
    }

    const restoring = options.restorePageIds && !publication.layoutSwitch ? new Set(options.restorePageIds) : undefined
    const bookPages = storage.getPages()
    const pages = bookPages.filter((page) => !restoring || restoring.has(page.pageId))
    const totalPages = pages.length
    const effectiveConcurrency = config.concurrency ?? 32
    // Book typography (editable size-per-role map) — resolve once, share with all pages.

    console.log(
      `[stage-run] ${label}: rendering storyboard for ${totalPages} pages (concurrency=${effectiveConcurrency})`
    )

    // Mark the step running before any page work begins. Without this the
    // step_runs row (and the sidebar) only flip to "running" on the first
    // step-progress event, i.e. after the first page has completed its full
    // render + visual-refinement loop — which reads as a minutes-long
    // "Starting…" on slow or retry-heavy models.
    progress.emit({ type: "step-start", step: "web-rendering" })

    // Font registry maintenance is an admitted book write, not staged page
    // output. Keep the publication wrapper restricted to HTML/tree pairs.


    let completedRendering = 0
    const failedPages: FailedPage[] = []
    const gate = new AdmissionGate()
    const stepController = new AbortController()
    resumeStopSignal = stepController.signal
    const pageFailureDeps = buildPageFailureDeps(options, {
      failedPages,
      skippedByStep,
      gate,
      stepController,
    })
    const pagesById = new Map(pages.map((page) => [page.pageId, page]))
    const resumedRenders: Promise<void>[] = []
    let renderingFailure: { error: unknown } | undefined
    const closeResumeAdmission = () => {
      unsubscribeResumes?.()
      unsubscribeResumes = undefined
      closeSkips()
    }
    const trackResumed = (render: Promise<void>) => {
      // Observe immediately: a resumed provider can reject before the original
      // queue reaches its drain. Keep its failure, but settle every owned task.
      resumedRenders.push(render.catch(error => {
        renderingFailure ??= { error }
        closeResumeAdmission()
      }))
    }
    const missingInputPages = new Set<string>()
    const startedPages = new Set<string>()
    // External Resume events must re-enter the originating writer scope;
    // binding does not extend that scope's lifetime or acquire a new lease.
    resumePage = AsyncResource.bind((pageId: string) => {
      // A queued page is still owned by the original concurrency queue. Resume
      // only undoes its skip; starting it here would render it twice.
      if (skipsClosed || !startedPages.has(pageId) || pageControllers.has(pageId) || stepController.signal.aborted) return
      const page = pagesById.get(pageId)
      if (!page) return
      console.log(`[stage-run] ${label}: ${pageId} resumed by user at web-rendering`)
      trackResumed(renderOne(page, true))
    })

    const renderOne = async (page: PageData, resumed = false): Promise<void> => {
      // Resume may precede a slow skip-abort settlement. A subsequent Stop
      // still wins before that settlement can restart provider work.
      if (resumed && stepController.signal.aborted) return
      if (options.pageSkips?.isSkipped(page.pageId)) {
        settleSkip(page.pageId)
        return
      }
      const pageController = new AbortController()
      pageControllers.set(page.pageId, pageController)
      const pageSignal = options.signal
        ? AbortSignal.any([options.signal, pageController.signal])
        : pageController.signal
      let phaseAttempt: ReturnType<NonNullable<typeof operation>["beginPageAttempt"]> | undefined
      try {
        if (options.signal?.aborted) throw new RunCancelledError()

        const prepared = operation!.generation.prepare(page.pageId)
        if (prepared.captured.kind !== "reflowable") throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Rendering layout changed.")
        const captured = prepared.captured
        const pageModels = new Map<string, LLMModel>()
        const scopedModel = (modelId: string, engine = promptEngine, assertActive?: () => void): LLMModel => {
          // Phase models have distinct engines/authority; only fallback models
          // may be memoized, and only within this page's accepted-cache session.
          if (!assertActive && pageModels.has(modelId)) return pageModels.get(modelId)!
          const model = createLLMModel({ modelId, cacheDir, promptEngine: engine, assertActive,
            cacheAccess: prepared.session.cache, rateLimiter, onLog: onLlmLog,
            providerCredentials: llmCredentials, signal: pageSignal })
          if (!assertActive) pageModels.set(modelId, model)
          return model
        }
        phaseAttempt = operation!.beginPageAttempt(page.pageId, scopedModel, pageSignal)
        const input = phaseAttempt.input
        console.log(`[stage-run] ${label}: rendering ${page.pageId}`)
        const refinement = visualRefinement ? { ...visualRefinement,
          llmModel: scopedModel(resolveVisualReviewModelId(config)) } : undefined
        const mayReuse = !publication.layoutSwitch && publication.admission.snapshot.pages
          .find(item => item.pageId === page.pageId)?.classification === "ai" &&
          !storyboardConsent?.pages.some(item => item.pageId === page.pageId)
        const result: Awaited<ReturnType<typeof renderOrdinaryStoryboardPage>> = mayReuse
          ? await renderOrdinaryStoryboardPage({ recipe: captured.recipe, rendering: prepared.rendering,
            renderingVersion: prepared.renderingVersion, evidence: prepared.evidence,
            uncertifiedSectionIds: prepared.uncertifiedSectionIds }, input, captured.resolveConfig,
            scopedModel, templateEngine, refinement, { signal: pageSignal, phaseModel: phaseAttempt.phaseModel })
          : { rendering: await renderPage(input, captured.resolveConfig, scopedModel, templateEngine, refinement,
            { signal: pageSignal, phaseModel: phaseAttempt.phaseModel }), reused: false, retainedSectionIds: [] }
        const renderResult = result.rendering
        phaseAttempt.complete()
        if (options.signal?.aborted) throw new RunCancelledError()
        pageController.signal.throwIfAborted()
        // Publication retires the positioned tree atomically with this HTML.
        storage.putNodeData("web-rendering", page.pageId, renderResult)
        publication.publishPage(page.pageId, renderResult.sections.flatMap(section =>
          section.sectionId && !result.retainedSectionIds.includes(section.sectionId) ? [section.sectionId] : []))
        if (!publication.layoutSwitch) acceptedPages.add(page.pageId)
        completedRendering++
        progress.emit({
          type: "step-progress",
          step: "web-rendering",
          publishedPageId: publication.layoutSwitch ? undefined : page.pageId,
          message: `${completedRendering}/${totalPages}`,
          page: completedRendering,
          totalPages,
        })
      } catch (err) {
        // The awaited renderer has settled. Seal its authority before dropping
        // candidates, so a later Resume receives a fresh session.
        phaseAttempt?.revoke()
        phaseAttempt = undefined
        publication.discardPage(page.pageId)
        operation!.generation.discard(page.pageId)
        if (pageController.signal.aborted && !options.signal?.aborted) {
          if (options.pageSkips?.isSkipped(page.pageId)) {
            console.log(`[stage-run] ${label}: ${page.pageId} skipped by user at web-rendering`)
            settleSkip(page.pageId)
          } else {
            trackResumed(renderOne(page, true))
          }
          return
        }
        const preparationFailure = preparedStoryboardPageFailure(publication.admission, page.pageId)
        const preparationCause = preparationFailure?.cause
        const missingPageInput = !preparationFailure ||
          preparationCause instanceof SectioningSafetyError && preparationCause.code === "STORYBOARD_PAGE_INPUT_MISSING"
        if (err instanceof SectioningSafetyError && err.code === "STORYBOARD_PAGE_INPUT_MISSING" && missingPageInput) {
          missingInputPages.add(page.pageId)
          recordSkippedPage(skippedByStep, "web-rendering", page.pageId)
          progress.emit({ type: "step-progress", step: "web-rendering", message: missingStoryboardInputMessage([page.pageId]), page: ++completedRendering, totalPages })
          return
        }
        if (!isCancellation(err, [options.signal])) {
          console.error(
            `[stage-run] ${label}: ${page.pageId} failed at web-rendering: ${toErrorMessage(err)}`
          )
        }
        await reportPageFailure(pageFailureDeps, progress, "web-rendering", page.pageId, err)
        if (skippedByStep.get("web-rendering")?.has(page.pageId)) settleSkip(page.pageId)
      } finally {
        phaseAttempt?.revoke()
        if (pageControllers.get(page.pageId) === pageController) pageControllers.delete(page.pageId)
      }
    }

    try {
      await processWithConcurrency(pages, effectiveConcurrency, page => {
        startedPages.add(page.pageId)
        return renderOne(page)
      }, {
        runSignal: options.signal,
        stopSignal: stepController.signal,
        gate,
      })
    } catch (error) {
      renderingFailure ??= { error }
      closeResumeAdmission()
    }
    while (resumedRenders.length > 0) {
      await Promise.all(resumedRenders.splice(0))
    }
    closeResumeAdmission()
    if (renderingFailure) throw renderingFailure.error
    writeSkippedPageIds(baseStorage, [
      ...readSkippedPageIds(baseStorage),
      ...[...(skippedByStep.get("web-rendering") ?? [])].filter((pageId) => !missingInputPages.has(pageId)),
    ])

    if (stepController.signal.aborted) {
      throw new StepError("web-rendering", "Stopped by a page-error decision")
    }

    if (options.signal?.aborted) throw new RunCancelledError()
    // The publisher names the actual unfinished pages and keeps a layout
    // switch atomic, including failed, skipped and missing-input pages.
    finishPublication()
    acknowledgeCurrentRetries()
    includeRetainedSkips()
    finishPageStep(progress, "web-rendering", pageFailureDeps)
    console.log(`[stage-run] ${label}: storyboard complete`)
  } finally {
    unsubscribeSkips?.()
    unsubscribeResumes?.()
    closeSkips()
    try {
      if (visualRefinement) {
        try { await visualRefinement.screenshotRenderer.close() }
        catch (error) { console.warn(`[stage-run] ${label}: Screenshot cleanup failed: ${toErrorMessage(error)}`) }
      }
    } finally { try { releaseOperation() } finally { storage.close() } }
  }
}

// ---------------------------------------------------------------------------
// Quizzes step
// ---------------------------------------------------------------------------

async function runQuizzesStep(
  label: string,
  options: StageRunOptions,
  progress: StageRunProgress
): Promise<void> {
  const { booksDir, promptsDir, configPath } = options

  const storage = createBookStorage(label, booksDir)

  try {
    const config = loadBookConfig(label, booksDir, configPath)
    const cacheDir = path.join(path.resolve(booksDir), label, ".cache")
    const bookPromptsDir = path.join(path.resolve(booksDir), label, "prompts")
    const rateLimiter = config.rate_limit
      ? createRateLimiter(config.rate_limit.requests_per_minute)
      : undefined
    const llmCredentials = buildLLMCredentials(options)

    // Get book language from metadata
    const metadataRow = storage.getLatestNodeData("metadata", "book")
    const metadata = metadataRow?.data as { language_code?: string | null } | null
    const language = normalizeLocale(config.editing_language ?? metadata?.language_code ?? "en")

    const onLlmLog = (entry: LlmLogEntry) => {
      storage.appendLlmLog(entry)
      const step = entry.taskType as StepName
      progress.emit({
        type: "llm-log",
        step,
        itemId: entry.pageId ?? "",
        promptName: entry.promptName,
        modelId: entry.modelId,
        cacheHit: entry.cacheHit,
        durationMs: entry.durationMs,
        inputTokens: entry.usage?.inputTokens,
        outputTokens: entry.usage?.outputTokens,
        validationErrors: entry.validationErrors,
      })
    }

    const quizConfig = buildQuizGenerationConfig(config, language)
    if (!quizConfig) {
      progress.emit({ type: "step-skip", step: "quiz-generation" })
      console.log(`[stage-run] ${label}: quizzes skipped (disabled in config)`)
      return
    }
    const reasoningEffort = config.quiz_generation?.reasoning_effort ?? config.default_reasoning_effort

    const effectiveConcurrency = config.concurrency ?? 32

    progress.emit({ type: "step-start", step: "quiz-generation" })

    const pages = storage.getPages()
    const quizPages = collectQuizPages(storage)
    const sourceReceipt = captureSourceGeneration(storage, "quiz-generation", { quiz: quizConfig })
    // SPEC-0001 B6: one read of the current quizzes and the batches (formed
    // before protected filtering). The prompt is captured once, only when an
    // unprotected group exists; generation renders exactly those bytes.
    const prepared = prepareQuizRun(storage, quizPages, quizConfig)
    const previousVersion = prepared.previous?.version ?? storage.getLatestNodeData("quiz-generation", "book")?.version ?? 0
    const assertCurrent = () => {
      options.signal?.throwIfAborted()
      assertEditVersion(storage.getLatestNodeData("quiz-generation", "book")?.version, previousVersion)
    }
    const needsPrompt = prepared.units.some((unit) => !unit.protected)
    const prompt = needsPrompt ? captureQuizPromptInput(config, quizConfig, { book: bookPromptsDir, prompts: promptsDir }) : undefined
    const plan = planQuizRun(storage, prepared, { config: quizConfig, prompt: prompt?.input,
      backend: needsPrompt ? quizBackendFingerprint({ modelId: quizConfig.modelId, reasoningEffort, providerCredentials: llmCredentials }) : undefined })
    const completeOutput = prepared.protectedPageGroups.length === 0
    const reused = plan.units.filter((unit) => unit.outcome === "reuse").length

    if (!plan.publish) {
      retainQuizRun(storage, sourceReceipt, plan, completeOutput, assertCurrent)
      console.log(`[stage-run] ${label}: quizzes unchanged (${reused} reused, ${plan.units.length - reused} protected group(s)); no new version`)
      progress.emit({ type: "step-progress", step: "quiz-generation", message: `${reused} quizzes reused` })
    } else if (plan.work.length > 0) {
      assertQuizGenerationCapacity(storage, plan.work.length)
      const quizModel = createLLMModel({
        modelId: quizConfig.modelId,
        reasoningEffort,
        cacheDir,
        promptEngine: prompt?.engine,
        rateLimiter,
        onLog: onLlmLog,
        providerCredentials: llmCredentials,
        signal: options.signal,
      })
      const quizResult = await generateAllQuizzes(quizPages, quizConfig, quizModel, {
        concurrency: effectiveConcurrency,
        protectedPageGroups: prepared.protectedPageGroups,
        batches: plan.work.map((unit) => unit.batch),
        onQuizComplete: (completed, total) => {
          progress.emit({
            type: "step-progress",
            step: "quiz-generation",
            message: `${completed}/${total}`,
            page: completed,
            totalPages: total,
          })
        },
      })
      options.signal?.throwIfAborted()
      publishQuizRun(storage, sourceReceipt, plan, quizResult, completeOutput, assertCurrent)
      console.log(
        `[stage-run] ${label}: generated ${quizResult.quizzes.length} quiz(zes), reused ${reused}, from ${quizPages.length} page(s)`
      )
      progress.emit({
        type: "step-progress",
        step: "quiz-generation",
        message: `${quizResult.quizzes.length} quizzes from ${quizPages.length} pages`,
      })
    } else {
      // No generation work (no group, or only obsolete evidenced quizzes
      // retiring): publish the retained quizzes with no provider call (the
      // empty receipt only for no group); protected quizzes, extras and all
      // prior versions remain.
      options.signal?.throwIfAborted()
      publishQuizRun(storage, sourceReceipt, plan, {
        generatedAt: new Date().toISOString(), language: quizConfig.language,
        pagesPerQuiz: quizConfig.pagesPerQuiz, quizzes: [],
      }, completeOutput, assertCurrent)
    }
    if (quizPages.length === 0) {
      // Nothing to generate. This is the silent "finished instantly, no quizzes"
      // case — surface it loudly instead of completing green with no output.
      console.warn(
        `[stage-run] ${label}: quiz-generation produced NOTHING — 0 of ${pages.length} pages ` +
          `had both web-rendering and render-sectioning. Re-run the Storyboard stage first ` +
          `(fixed-layout writes both there), then Quizzes.`
      )
      progress.emit({
        type: "step-progress",
        step: "quiz-generation",
        message: `No quizzes: 0/${pages.length} pages had rendering + sectioning`,
      })
    }

    progress.emit({ type: "step-complete", step: "quiz-generation" })
    console.log(`[stage-run] ${label}: quizzes complete`)
  } finally {
    storage.close()
  }
}

// ---------------------------------------------------------------------------
// Captions step
// ---------------------------------------------------------------------------

async function runCaptionsStep(
  label: string,
  options: StageRunOptions,
  progress: StageRunProgress
): Promise<void> {
  const { booksDir, promptsDir, configPath } = options

  const storage = createBookStorage(label, booksDir)

  try {
    const config = loadBookConfig(label, booksDir, configPath)
    const cacheDir = path.join(path.resolve(booksDir), label, ".cache")
    const bookPromptsDir = path.join(path.resolve(booksDir), label, "prompts")
    const promptEngine = createPromptEngine([bookPromptsDir, promptsDir], { basePromptModelId: config.base_prompt_model })
    const rateLimiter = config.rate_limit
      ? createRateLimiter(config.rate_limit.requests_per_minute)
      : undefined
    const llmCredentials = buildLLMCredentials(options)

    // Get book language from metadata
    const metadataRow = storage.getLatestNodeData("metadata", "book")
    const metadata = metadataRow?.data as { language_code?: string | null } | null
    const language = normalizeLocale(config.editing_language ?? metadata?.language_code ?? "en")

    // Load book summary for captioning context
    const summaryRow = storage.getLatestNodeData("book-summary", "book")
    const bookSummary = (summaryRow?.data as BookSummaryOutput | undefined)?.summary

    const glossaryRow = storage.getLatestNodeData("glossary", "book")
    const glossary = glossaryRow?.data as GlossaryOutput | undefined
    const glossaryImageIdsByPage = groupGlossaryImageIdsByPage(
      glossary,
      (imageId) => storage.getImageMeta(imageId)?.pageId,
    )

    const onLlmLog = (entry: LlmLogEntry) => {
      storage.appendLlmLog(entry)
      const step = entry.taskType as StepName
      progress.emit({
        type: "llm-log",
        step,
        itemId: entry.pageId ?? "",
        promptName: entry.promptName,
        modelId: entry.modelId,
        cacheHit: entry.cacheHit,
        durationMs: entry.durationMs,
        inputTokens: entry.usage?.inputTokens,
        outputTokens: entry.usage?.outputTokens,
        validationErrors: entry.validationErrors,
      })
    }

    const captionConfig = buildCaptionConfig(config)
    const captionModel = createLLMModel({
      modelId: captionConfig.modelId,
      reasoningEffort: config.image_captioning?.reasoning_effort ?? config.default_reasoning_effort,
      cacheDir,
      promptEngine,
      rateLimiter,
      onLog: onLlmLog,
      providerCredentials: llmCredentials,
      signal: options.signal,
    })

    const inventory = buildImageInventory(storage)
    // Only caption statuses are compared at publication: projecting every
    // kind, language and voice inside each page's transaction is 3x slower.
    const readOutputs = () => readOutputCatalog({ storage, config: loadBookConfig(label, booksDir, configPath),
      bookDir: path.join(path.resolve(booksDir), label), promptsDir,
      configDir: configPath ? path.join(path.dirname(configPath), "config") : path.resolve("config"), booksRoot: booksDir, kinds: ["caption"] })
    const captured = readOutputs()
    const pages = storage.getPages()
    const totalPages = pages.length
    const effectiveConcurrency = config.concurrency ?? 32
    let completedCaptions = 0
    const failedPages: FailedPage[] = []
    const skippedByStep = new Map<string, Set<string>>()
    const gate = new AdmissionGate()
    const stepController = new AbortController()
    const pageFailureDeps = buildPageFailureDeps(options, {
      failedPages,
      skippedByStep,
      gate,
      stepController,
    })

    progress.emit({ type: "step-start", step: "image-captioning" })
    progress.emit({
      type: "step-progress",
      step: "image-captioning",
      message: `0/${totalPages}`,
      page: 0,
      totalPages,
    })

    console.log(`[stage-run] ${label}: captioning ${totalPages} pages (concurrency=${effectiveConcurrency})`)

    await processWithConcurrency(
      pages,
      effectiveConcurrency,
      async (page: PageData) => {
        try {
          const previousRow = storage.getLatestNodeData("image-captioning", page.pageId)
          const previous = previousRow?.data as ImageCaptioningOutput | undefined
          const previousById = new Map((previous?.captions ?? []).map((entry) => [entry.imageId, entry]))
          const imageIds = inventory.filter((image) => image.pageId === page.pageId && image.available).filter((image) => {
            const status = captured.find((output) => output.identity.kind === "caption" && output.identity.id === image.id)
            return status && selectedForGeneration(status, previousById.get(image.id), options.outputScope)
          }).map((image) => image.id)
          if (!imageIds.length) {
            completedCaptions++
            return
          }

          const images = imageIds.map((imageId) => {
            const dims = storage.getImageDimensions(imageId)
            return {
              imageId,
              imageBase64: storage.getImageBase64(imageId),
              width: dims?.width,
              height: dims?.height,
            }
          })
          const pageImageBase64 = storage.getPageImageBase64(page.pageId)

          const result = await captionPageImages(
            { pageId: page.pageId, pageImageBase64, images, language, bookSummary },
            captionConfig,
            captionModel
          )

          options.signal?.throwIfAborted()
          const publishable = result.captions.filter((entry) => !outputSkipped(options.outputScope, { kind: "caption", id: entry.imageId }))
          if (!publishable.length) return
          publishReviewSource(options, publishable.map(entry => ({ kind: "caption", id: entry.imageId })), () => storage.transaction(() => {
            if (storage.getLatestNodeData("image-captioning", page.pageId)?.version !== previousRow?.version) throw new Error("Caption target changed during generation")
            assertOutputPublication(captured, readOutputs(), publishable.map((entry) => ({ kind: "caption", id: entry.imageId })))
            const merged = new Map(previousById)
            for (const entry of publishable) {
              if (!imageIds.includes(entry.imageId)) throw new Error("Caption response contains an unselected image")
              const status = captured.find((output) => output.identity.kind === "caption" && output.identity.id === entry.imageId)!
              merged.set(entry.imageId, { ...entry, source: "ai", input: outputEvidence(status.signature, { caption: entry.caption, decorative: entry.decorative === true }, captureOutputReferences(storage, "caption")) })
            }
            storage.putNodeData("image-captioning", page.pageId, { captions: [...merged.values()] })
            reconcileTextCatalog(storage)
          }))

          completedCaptions++
          progress.emit({
            type: "step-progress",
            step: "image-captioning",
            message: `${completedCaptions}/${totalPages}`,
            page: completedCaptions,
            totalPages,
          })
        } catch (err) {
          await reportPageFailure(pageFailureDeps, progress, "image-captioning", page.pageId, err)
        }
      },
      { runSignal: options.signal, stopSignal: stepController.signal, gate },
    )

    if (stepController.signal.aborted) {
      throw new StepError("image-captioning", "Stopped by a page-error decision")
    }

    finishPageStep(progress, "image-captioning", pageFailureDeps)
    console.log(`[stage-run] ${label}: captions complete`)
  } finally {
    storage.close()
  }
}

// ---------------------------------------------------------------------------
// Glossary step
// ---------------------------------------------------------------------------

async function runGlossaryStep(
  label: string,
  options: StageRunOptions,
  progress: StageRunProgress
): Promise<void> {
  const { booksDir, promptsDir, configPath } = options

  const storage = createBookStorage(label, booksDir)

  try {
    const config = loadBookConfig(label, booksDir, configPath)
    const cacheDir = path.join(path.resolve(booksDir), label, ".cache")
    const bookPromptsDir = path.join(path.resolve(booksDir), label, "prompts")
    const rateLimiter = config.rate_limit
      ? createRateLimiter(config.rate_limit.requests_per_minute)
      : undefined
    const llmCredentials = buildLLMCredentials(options)

    // Get book language from metadata
    const metadataRow = storage.getLatestNodeData("metadata", "book")
    const metadata = metadataRow?.data as { language_code?: string | null } | null
    const language = normalizeLocale(config.editing_language ?? metadata?.language_code ?? "en")

    const onLlmLog = (entry: LlmLogEntry) => {
      storage.appendLlmLog(entry)
      const step = entry.taskType as StepName
      progress.emit({
        type: "llm-log",
        step,
        itemId: entry.pageId ?? "",
        promptName: entry.promptName,
        modelId: entry.modelId,
        cacheHit: entry.cacheHit,
        durationMs: entry.durationMs,
        inputTokens: entry.usage?.inputTokens,
        outputTokens: entry.usage?.outputTokens,
        validationErrors: entry.validationErrors,
      })
    }

    const glossaryConfig = buildGlossaryConfig(config, language)
    const reasoningEffort = config.glossary?.reasoning_effort ?? config.default_reasoning_effort
    const effectiveConcurrency = config.concurrency ?? 32

    progress.emit({ type: "step-start", step: "glossary" })

    const sourceReceipt = captureSourceGeneration(storage, "glossary")
    // SPEC-0001 B6: read the consumed inputs once; the recipe names them and
    // generation consumes the same texts and renders the captured prompt bytes.
    const prepared = prepareGlossaryRun(storage, label)
    const pages = prepared.pages
    console.log(`[stage-run] ${label}: generating glossary from ${pages.length} pages`)
    const prompt = prepared.pageTexts.length > 0 ? captureGlossaryPromptInput(config, glossaryConfig, { book: bookPromptsDir, prompts: promptsDir }) : undefined
    const recipe = glossaryGenerationRecipe({ config: glossaryConfig, prepared, prompt: prompt?.input,
      backend: glossaryBackendFingerprint({ modelId: glossaryConfig.modelId, reasoningEffort, providerCredentials: llmCredentials }) })
    // The guard publication and reuse share: cancellation, then the selected
    // glossary version this run read (or materialized) is still current.
    const assertSelected = (expected: number) => () => {
      options.signal?.throwIfAborted()
      assertEditVersion(storage.getLatestNodeData("glossary", "book")?.version, expected)
    }
    if (recipe !== null && prepared.previous && isGlossaryReusable(storage, prepared, recipe)) {
      retainReusedGlossary(storage, sourceReceipt, recipe, label, assertSelected(prepared.previous.version))
      const terms = prepared.previous.items.length
      progress.emit({ type: "step-progress", step: "glossary", message: `${terms} terms reused` })
      progress.emit({ type: "step-complete", step: "glossary" })
      console.log(`[stage-run] ${label}: glossary unchanged, reused version ${prepared.previous.version}`)
      return
    }

    const glossaryModel = createLLMModel({
      modelId: glossaryConfig.modelId,
      reasoningEffort,
      cacheDir,
      promptEngine: prompt?.engine,
      rateLimiter,
      onLog: onLlmLog,
      providerCredentials: llmCredentials,
      signal: options.signal,
    })
    const baseVersion = prepareGlossaryWork(storage)
    const glossary = await regenerateGlossaryPreservingEdits({
      storage,
      pages,
      pageTexts: prepared.pageTexts,
      config: glossaryConfig,
      llmModel: glossaryModel,
      concurrency: effectiveConcurrency,
      onBatchComplete: (completed, total) => {
        progress.emit({
          type: "step-progress",
          step: "glossary",
          message: `${completed}/${total}`,
          page: completed,
          totalPages: total,
        })
      },
    })
    options.signal?.throwIfAborted()
    publishGeneratedGlossary(storage, sourceReceipt, glossary, recipe, assertSelected(baseVersion))

    progress.emit({
      type: "step-progress",
      step: "glossary",
      message: `${glossary.items.length} terms from ${glossary.pageCount} pages`,
    })
    progress.emit({ type: "step-complete", step: "glossary" })
    console.log(`[stage-run] ${label}: glossary complete (${glossary.items.length} terms)`)
  } finally {
    storage.close()
  }
}

// ---------------------------------------------------------------------------
// TOC step
// ---------------------------------------------------------------------------

async function runTocStep(
  label: string,
  options: StageRunOptions,
  progress: StageRunProgress
): Promise<void> {
  const { booksDir, promptsDir, configPath } = options

  const storage = createBookStorage(label, booksDir)

  try {
    const previous = storage.getLatestNodeData("toc-generation", "book")
    const confirmed = options.replaceManual && options.protectedReplacements?.find((record) => record.node === "toc-generation" && record.itemId === "book")
    // A named replacement that no longer matches is an error, never a successful
    // no-op. Only the exact same-run retirement path may advance this snapshot.
    if (confirmed) assertEditVersion(previous?.version, confirmed.version)
    if (previous && isProtectedContent(previous.data as { source?: "ai" | "manual" }) && !replacementConfirmed(options, "toc-generation", "book", previous.version)) {
      progress.emit({ type: "step-skip", step: "toc-generation" })
      return
    }
    const config = loadBookConfig(label, booksDir, configPath)
    const cacheDir = path.join(path.resolve(booksDir), label, ".cache")
    const bookPromptsDir = path.join(path.resolve(booksDir), label, "prompts")
    const rateLimiter = config.rate_limit
      ? createRateLimiter(config.rate_limit.requests_per_minute)
      : undefined
    const llmCredentials = buildLLMCredentials(options)

    const metadataRow = storage.getLatestNodeData("metadata", "book")
    const metadata = metadataRow?.data as { language_code?: string | null } | null
    const language = normalizeLocale(config.editing_language ?? metadata?.language_code ?? "en")

    const onLlmLog = (entry: LlmLogEntry) => {
      storage.appendLlmLog(entry)
      const step = entry.taskType as StepName
      progress.emit({
        type: "llm-log",
        step,
        itemId: entry.pageId ?? "",
        promptName: entry.promptName,
        modelId: entry.modelId,
        cacheHit: entry.cacheHit,
        durationMs: entry.durationMs,
        inputTokens: entry.usage?.inputTokens,
        outputTokens: entry.usage?.outputTokens,
        validationErrors: entry.validationErrors,
      })
    }

    const tocConfig = buildTocGenerationConfig(config, language)
    const reasoningEffort = config.toc_generation?.reasoning_effort ?? config.default_reasoning_effort
    const pages = storage.getPages()

    progress.emit({ type: "step-start", step: "toc-generation" })

    console.log(`[stage-run] ${label}: generating TOC from ${pages.length} pages`)

    const sourceReceipt = captureSourceGeneration(storage, "toc-generation", { tocMode: tocConfig.mode })
    // SPEC-0001 B6: read the consumed inputs once. Generation renders exactly
    // these prompt bytes and the recipe names them.
    const prepared = prepareTocGeneration(storage, pages, tocConfig)
    const prompt = prepared.request ? captureTocPromptInput(config, tocConfig, { book: bookPromptsDir, prompts: promptsDir }) : undefined
    const recipe = tocGenerationRecipe({ config: tocConfig, prepared, prompt: prompt?.input,
      backend: tocBackendFingerprint({ modelId: tocConfig.modelId, reasoningEffort, providerCredentials: llmCredentials }, prepared) })
    // Named replacement consent is never reused or treated as a no-op.
    const reused = confirmed ? null : reusableTocVersion(storage, recipe)
    if (recipe !== null && reused !== null && reused === previous?.version) {
      retainReusedToc(storage, sourceReceipt, recipe, reused,
        () => assertEditVersion(storage.getLatestNodeData("toc-generation", "book")?.version, previous.version))
      const entries = (previous.data as { entries: unknown[] }).entries.length
      progress.emit({ type: "step-progress", step: "toc-generation", message: `${entries} entries` })
      progress.emit({ type: "step-complete", step: "toc-generation" })
      console.log(`[stage-run] ${label}: TOC unchanged, reused version ${reused} (${entries} entries)`)
      return
    }

    const tocModel = createLLMModel({
      modelId: tocConfig.modelId,
      reasoningEffort,
      cacheDir,
      promptEngine: prompt?.engine,
      rateLimiter,
      onLog: onLlmLog,
      providerCredentials: llmCredentials,
      signal: options.signal,
    })
    const toc = await generateToc({
      storage,
      pages,
      config: tocConfig,
      llmModel: tocModel,
      prepared,
    })
    options.signal?.throwIfAborted()
    publishGeneratedToc(storage, sourceReceipt, toc, recipe,
      () => assertEditVersion(storage.getLatestNodeData("toc-generation", "book")?.version, previous?.version ?? 0))

    progress.emit({
      type: "step-progress",
      step: "toc-generation",
      message: `${toc.entries.length} entries`,
    })
    progress.emit({ type: "step-complete", step: "toc-generation" })
    console.log(`[stage-run] ${label}: TOC complete (${toc.entries.length} entries)`)
  } finally {
    storage.close()
  }
}

// ---------------------------------------------------------------------------
// Easy Read stage (text catalog + Easy Read)
// ---------------------------------------------------------------------------

type AdmittedImageTranslationInputs = NonNullable<Parameters<typeof readOutputCatalog>[0]["admittedImageTranslation"]>
type AdmittedPreparationInputs = NonNullable<Parameters<typeof readOutputCatalog>[0]["admittedPreparation"]>
type AdmittedCatalogTranslationInputs = NonNullable<Parameters<typeof readOutputCatalog>[0]["admittedCatalogTranslation"]>

function readRunOutputs(label: string, options: StageRunOptions, storage: Storage, admittedImageTranslation?: AdmittedImageTranslationInputs, admittedPreparation?: AdmittedPreparationInputs, admittedCatalogTranslation?: AdmittedCatalogTranslationInputs) {
  const config = loadBookConfig(label, options.booksDir, options.configPath)
  if (options.fromStage === "easy-read" && options.toStage === "easy-read") config.easy_read = { ...config.easy_read, enabled: true }
  return readOutputCatalog({ storage, config,
    bookDir: path.join(path.resolve(options.booksDir), label), promptsDir: options.promptsDir,
    configDir: options.configPath ? path.join(path.dirname(options.configPath), "config") : path.resolve("config"), booksRoot: options.booksDir,
    admittedImageTranslation, admittedPreparation, admittedCatalogTranslation })
}

function publishReviewSource(options: StageRunOptions, identities: OutputIdentity[], publish: () => void) {
  if (options.publishReviewSource) options.publishReviewSource(identities, publish)
  else publish()
}

async function runEasyReadStep(
  label: string,
  options: StageRunOptions,
  progress: StageRunProgress
): Promise<void> {
  const { booksDir, promptsDir, configPath } = options

  const storage = createBookStorage(label, booksDir)

  try {
    const config = loadBookConfig(label, booksDir, configPath)
    const cacheDir = path.join(path.resolve(booksDir), label, ".cache")
    const bookPromptsDir = path.join(path.resolve(booksDir), label, "prompts")
    const rateLimiter = config.rate_limit
      ? createRateLimiter(config.rate_limit.requests_per_minute)
      : undefined
    const llmCredentials = buildLLMCredentials(options)

    // Get book language from metadata
    const metadataRow = storage.getLatestNodeData("metadata", "book")
    const metadata = metadataRow?.data as { language_code?: string | null } | null
    const language = normalizeLocale(config.editing_language ?? metadata?.language_code ?? "en")

    const onLlmLog = (entry: LlmLogEntry) => {
      storage.appendLlmLog(entry)
      const step = entry.taskType as StepName
      progress.emit({
        type: "llm-log",
        step,
        itemId: entry.pageId ?? "",
        promptName: entry.promptName,
        modelId: entry.modelId,
        cacheHit: entry.cacheHit,
        durationMs: entry.durationMs,
        inputTokens: entry.usage?.inputTokens,
        outputTokens: entry.usage?.outputTokens,
        validationErrors: entry.validationErrors,
      })
    }

    const pages = storage.getPages()
    const effectiveConcurrency = config.concurrency ?? 32

    // Output languages — always include the base language so it's treated as a first-class output
    const outputLanguages = Array.from(
      new Set(
        [language, ...(config.output_languages ?? [])].map((code) => normalizeLocale(code))
      )
    )

    // ── Step 1: Build text catalog ──────────────────────────────────
    progress.emit({ type: "step-start", step: "text-catalog" })
    progress.emit({ type: "step-progress", step: "text-catalog", message: "Building text catalog..." })

    console.log(`[stage-run] ${label}: building text catalog from ${pages.length} pages`)

    const catalog = reconcileTextCatalog(storage)

    progress.emit({
      type: "step-progress",
      step: "text-catalog",
      message: `${catalog.entries.length} entries`,
    })
    progress.emit({ type: "step-complete", step: "text-catalog" })

    const baseEasyReadConfig = buildEasyReadConfig(config, language)
    const explicitEasyReadRun = options.fromStage === "easy-read" && options.toStage === "easy-read"
    const easyReadConfig = {
      ...baseEasyReadConfig,
      enabled: explicitEasyReadRun || baseEasyReadConfig.enabled,
    }
    let easyReadEntries: TextCatalogEntry[] = []

    if (!easyReadConfig.enabled) {
      // A disabled step reads no prompt and validates no prompt input.
      progress.emit({ type: "step-skip", step: "easy-read" })
      console.log(`[stage-run] ${label}: easy read skipped (disabled)`)
    } else {
      // SPEC-0011 C: captured once at admission, before the step starts (where
      // the signature was always taken for an enabled run). Every Easy Read call
      // of this run renders these bytes, and its input signature fingerprints
      // the same capture.
      const promptEngine = captureEasyReadPromptInput(config, { book: bookPromptsDir, prompts: promptsDir }).engine
      easyReadConfig.promptSignature = promptEngine.fingerprint(easyReadConfig.promptName, { modelId: easyReadConfig.modelId })
      progress.emit({ type: "step-start", step: "easy-read" })
      const blocks = buildEasyReadSourceBlocks(storage, pages)
      if (blocks.length === 0) {
        const existingEasyRead = storage.getLatestNodeData("easy-read", "book")?.data
        if (!isDeterministicEmptyEasyReadOutput(existingEasyRead)) {
          storage.putNodeData("easy-read", "book", createEmptyEasyReadOutput())
        }
        progress.emit({ type: "step-skip", step: "easy-read" })
        console.log(`[stage-run] ${label}: easy read skipped (no eligible text)`)
      } else {
        const easyReadModel = createLLMModel({
          modelId: easyReadConfig.modelId,
          reasoningEffort: config.easy_read?.reasoning_effort ?? config.default_reasoning_effort,
          cacheDir,
          promptEngine,
          rateLimiter,
          onLog: onLlmLog,
          providerCredentials: llmCredentials,
          signal: options.signal,
        })
        const totalEntries = blocks.reduce((sum, block) => sum + block.entries.length, 0)
        progress.emit({
          type: "step-progress",
          step: "easy-read",
          message: `0/${totalEntries}`,
          page: 0,
          totalPages: totalEntries,
        })
        const previousEasyReadRow = storage.getLatestNodeData("easy-read", "book")
        const previousEasyRead = retainedEasyRead(storage, blocks)
        const captured = readRunOutputs(label, options, storage)
        const easyRead = await generateEasyRead(blocks, easyReadConfig, easyReadModel, {
          previous: previousEasyRead, references: captureOutputReferences(storage, "easy-read", language), scope: options.outputScope, signal: options.signal,
          concurrency: effectiveConcurrency,
          onProgress: (completed, total) => {
            progress.emit({
              type: "step-progress",
              step: "easy-read",
              message: `${completed}/${total}`,
              page: completed,
              totalPages: total,
            })
          },
        })
        options.signal?.throwIfAborted()
        if (easyRead !== previousEasyRead) {
          const previousById = new Map((previousEasyRead?.blocks ?? []).flatMap(block => block.entries.map(entry => [entry.easyReadId, entry] as const)))
          const changed = easyRead.blocks.flatMap(block => block.entries.filter(entry => inputSignature(entry) !== inputSignature(previousById.get(entry.easyReadId))))
          const identities: OutputIdentity[] = changed.map(entry => ({ kind: "easy-read", id: entry.easyReadId, language }))
          publishReviewSource(options, identities, () => storage.transaction(() => {
            if (storage.getLatestNodeData("easy-read", "book")?.version !== previousEasyReadRow?.version) throw new Error("Easy Read changed during generation")
            assertOutputPublication(captured, readRunOutputs(label, options, storage), identities)
            storage.putNodeData("easy-read", "book", easyRead)
          }))
        }
        easyReadEntries = flattenEasyReadEntries(easyRead)
        progress.emit({
          type: "step-progress",
          step: "easy-read",
          message: `${easyReadEntries.length} entries`,
        })
        progress.emit({ type: "step-complete", step: "easy-read" })
        console.log(`[stage-run] ${label}: easy read generated ${easyReadEntries.length} entries`)
      }
    }

    console.log(`[stage-run] ${label}: easy read stage complete`)
  } finally {
    storage.close()
  }
}

// ---------------------------------------------------------------------------
// Translate stage (catalog translation + image translation)
// ---------------------------------------------------------------------------

async function runTranslateStep(
  label: string,
  options: StageRunOptions,
  progress: StageRunProgress
): Promise<void> {
  const { booksDir, promptsDir, configPath } = options

  const storage = createBookStorage(label, booksDir)

  try {
    const config = loadBookConfig(label, booksDir, configPath)
    const cacheDir = path.join(path.resolve(booksDir), label, ".cache")
    const bookPromptsDir = path.join(path.resolve(booksDir), label, "prompts")
    const promptEngine = createPromptEngine([bookPromptsDir, promptsDir], { basePromptModelId: config.base_prompt_model })
    const rateLimiter = config.rate_limit
      ? createRateLimiter(config.rate_limit.requests_per_minute)
      : undefined
    const llmCredentials = buildLLMCredentials(options)

    const metadataRow = storage.getLatestNodeData("metadata", "book")
    const metadata = metadataRow?.data as { language_code?: string | null } | null
    const language = normalizeLocale(config.editing_language ?? metadata?.language_code ?? "en")

    const onLlmLog = (entry: LlmLogEntry) => {
      storage.appendLlmLog(entry)
      const step = entry.taskType as StepName
      progress.emit({
        type: "llm-log",
        step,
        itemId: entry.pageId ?? "",
        promptName: entry.promptName,
        modelId: entry.modelId,
        cacheHit: entry.cacheHit,
        durationMs: entry.durationMs,
        inputTokens: entry.usage?.inputTokens,
        outputTokens: entry.usage?.outputTokens,
        validationErrors: entry.validationErrors,
      })
    }

    const effectiveConcurrency = config.concurrency ?? 32
    const outputLanguages = Array.from(
      new Set(
        [language, ...(config.output_languages ?? [])].map((code) => normalizeLocale(code))
      )
    )

    // Image-translation admission: its effective name, model and source language
    // come from this config snapshot, and its prompt's static dependencies (the
    // selected file and its literal include targets, never the whole namespace)
    // are read once, here. A static closure renders and signs from these bytes;
    // a later edit affects the next operation. A render-time (dynamic) target is
    // admitted the same way when its one render with the step's only context
    // ({}) completes at admission; otherwise it keeps the existing live render
    // and catalog path. An unavailable required input is reported at the step's
    // existing error point, before any provider call.
    const imageTranslation = buildImageTranslationConfig(config)
    const imageTargetLanguages = getTargetLanguages(outputLanguages, language)
    const imagePromptName = config.image_translation?.prompt ?? "image_translation"
    let imageAdmission:
      | { kind: "static"; inputs: AdmittedImageTranslationInputs; captured: CapturedPromptContexts }
      | { kind: "dynamic" }
      | { kind: "unavailable"; error: PromptInputUnavailableError }
      | undefined
    let dynamicImageInputs: AdmittedImageTranslationInputs | undefined
    if (imageTranslation.enabled && imageTranslation.selectedImageIds.length > 0 && imageTargetLanguages.length > 0) {
      try {
        const captured = await capturePromptContexts([bookPromptsDir, promptsDir], {
          requests: [{ name: imagePromptName, modelId: imageTranslation.modelId }],
          evaluations: [],
          basePromptModelId: config.base_prompt_model,
        })
        const request = captured.requests[0]
        if (request?.resolved && request.dynamic) {
          // Render-time target: capture again, rendering the one context the
          // step uses. The static capture above stays unevaluated. Only a
          // rendered evaluation admits; it sends from this capture's held bytes
          // and signs the content its render read. Any other outcome, or a basis
          // this capture cannot give, keeps the existing live path: no refusal.
          const evaluated = await capturePromptContexts([bookPromptsDir, promptsDir], {
            requests: [{ name: imagePromptName, modelId: imageTranslation.modelId }],
            evaluations: [{ name: imagePromptName, modelId: imageTranslation.modelId, context: {} }],
            basePromptModelId: config.base_prompt_model,
            continueOnEvaluationError: true,
          })
          const evaluatedRequest = evaluated.requests[0]
          if (evaluatedRequest?.resolved && evaluatedRequest.dynamic && evaluated.evaluations.some((evaluation) =>
            evaluation.name === imagePromptName && evaluation.modelId === evaluatedRequest.modelId && evaluation.outcome === "rendered")) {
            try {
              dynamicImageInputs = { name: imagePromptName, modelId: imageTranslation.modelId, sourceLanguage: language,
                prompts: createContextBoundPromptEngine(evaluated),
                promptBasis: renderedPromptContentBasis(evaluated, imagePromptName, {}, { modelId: imageTranslation.modelId }) }
            } catch {
              // Not representable by this capture: the existing live path.
            }
          }
        }
        imageAdmission = !request?.resolved ? { kind: "unavailable", error: new PromptInputUnavailableError(imagePromptName, "missing") }
          : request.dynamic ? { kind: "dynamic" }
          : { kind: "static", inputs: { name: imagePromptName, modelId: imageTranslation.modelId, sourceLanguage: language, prompts: createPromptEngine(captured) }, captured }
      } catch (cause) {
        // Only the request's static dependencies are read: a required input.
        imageAdmission = { kind: "unavailable", error: new PromptInputUnavailableError(imagePromptName, "unreadable", { cause }) }
      }
    }
    const admittedImageInputs = imageAdmission?.kind === "static" ? imageAdmission.inputs : undefined
    // Inspectable evidence of the static admission (SPEC-0011 AC-12), derived
    // once per operation from the same capture, with no file access. It never
    // enters signatures, freshness or protection. Dynamic and unavailable
    // admissions have none.
    const imagePromptInput = imageAdmission?.kind === "static"
      ? deriveAdmittedPromptInput(imageAdmission.captured, {
        name: imagePromptName,
        task: "image-translation",
        model: {
          effective: imageTranslation.modelId,
          source: config.image_translation?.image_model !== undefined ? { kind: "own" } : { kind: "default" },
        },
        roots: { book: bookPromptsDir, prompts: promptsDir },
      })
      : undefined

    // Core TTS preparation admission: its config (prompt name, model, flags) and
    // speech profiles come from this snapshot, and its prompt's static
    // dependencies are read once, here, for every language, batch and retry of
    // this operation. A static closure renders, signs and compares from these;
    // a later edit affects the next operation. A render-time (dynamic) target
    // keeps the existing live path. An unavailable required input is reported at
    // the step's existing error point, before its provider call.
    const coreTtsConfig = buildCoreTtsPreparationConfig(config)
    const coreTtsConfigDir = configPath
      ? path.join(path.dirname(configPath), "config")
      : path.resolve(process.cwd(), "config")
    let admittedProfiles: { profiles: CoreTtsProfiles } | { error: unknown }
    try { admittedProfiles = { profiles: loadCoreTtsProfiles(coreTtsConfigDir, booksDir) } }
    catch (error) { admittedProfiles = { error } }
    let preparationAdmission:
      | { kind: "static"; prompts: PromptEngine }
      | { kind: "dynamic" }
      | { kind: "unavailable"; error: PromptInputUnavailableError }
    try {
      const captured = await capturePromptContexts([bookPromptsDir, promptsDir], {
        requests: [{ name: coreTtsConfig.promptName, modelId: coreTtsConfig.modelId }],
        evaluations: [],
        basePromptModelId: config.base_prompt_model,
      })
      const request = captured.requests[0]
      preparationAdmission = !request?.resolved ? { kind: "unavailable", error: new PromptInputUnavailableError(coreTtsConfig.promptName, "missing") }
        : request.dynamic ? { kind: "dynamic" }
        : { kind: "static", prompts: createPromptEngine(captured) }
    } catch (cause) {
      // Only the request's static dependencies are read: a required input.
      preparationAdmission = { kind: "unavailable", error: new PromptInputUnavailableError(coreTtsConfig.promptName, "unreadable", { cause }) }
    }

    // Catalog-translation admission: its config (prompt name, model and source
    // language) comes from this snapshot, and its prompt's static dependencies
    // are read once, here, for every language and batch of this operation. A
    // static closure renders, signs and compares from these; a later edit
    // affects the next operation. A render-time (dynamic) target keeps the
    // existing live path. An unavailable required input is reported at the
    // step's existing error point, before its provider call, and only when that
    // step has work: without target languages or source text no prompt is needed.
    const catalogTranslationConfig = buildCatalogTranslationConfig(config, language)
    let catalogTranslationAdmission:
      | { kind: "static"; prompts: PromptEngine }
      | { kind: "dynamic" }
      | { kind: "unavailable"; error: PromptInputUnavailableError }
      | undefined
    if (getTargetLanguages(outputLanguages, language).length > 0) {
      try {
        const captured = await capturePromptContexts([bookPromptsDir, promptsDir], {
          requests: [{ name: catalogTranslationConfig.promptName, modelId: catalogTranslationConfig.modelId }],
          evaluations: [],
          basePromptModelId: config.base_prompt_model,
        })
        const request = captured.requests[0]
        catalogTranslationAdmission = !request?.resolved ? { kind: "unavailable", error: new PromptInputUnavailableError(catalogTranslationConfig.promptName, "missing") }
          : request.dynamic ? { kind: "dynamic" }
          : { kind: "static", prompts: createPromptEngine(captured) }
      } catch (cause) {
        // Only the request's static dependencies are read: a required input.
        catalogTranslationAdmission = { kind: "unavailable", error: new PromptInputUnavailableError(catalogTranslationConfig.promptName, "unreadable", { cause }) }
      }
    }

    // The text-catalog is a derived artifact (a pure read of storyboard +
    // captions + glossary + quizzes, no LLM). It's normally produced by the
    // easy-read stage, but Translate must guarantee a *fresh* catalog rather
    // than trust whatever node happens to exist:
    //   - a standalone translate run (fromStage "translate") never runs
    //     easy-read, and
    //   - GET /text-catalog lazily persists a catalog the moment the book is
    //     viewed; opened before Storyboard renders, that persisted catalog is
    //     empty and previously stuck here (we only rebuilt when the node was
    //     entirely absent), silently skipping all translation.
    // Always rebuild from current data; persist a new version only when the
    // content changed, to avoid version churn on repeated re-runs.
    const pages = storage.getPages()
    const catalog = await buildTextCatalog(storage, pages)
    const existingCatalog = storage.getLatestNodeData("text-catalog", "book")?.data as
      | TextCatalogOutput
      | undefined
    if (!textCatalogsEqual(existingCatalog, catalog)) {
      storage.putNodeData("text-catalog", "book", catalog)
      console.log(
        `[stage-run] ${label}: rebuilt text catalog (${catalog.entries.length} entries)`
      )
    }
    const translationEntries = buildOutputSources(storage, config).entries

    // ── Step 2: Translate catalog to target languages ────────────────
    const targetLanguages = getTargetLanguages(outputLanguages, language)
    if (targetLanguages.length === 0) {
      progress.emit({ type: "step-skip", step: "catalog-translation" })
      console.log(`[stage-run] ${label}: catalog translation skipped`)
    } else if (!translationEntries.some(entry => entry.text.trim())) {
      // Retire membership without resolving a prompt/provider for an empty
      // source. The prior document remains in version history.
      options.signal?.throwIfAborted()
      storage.transaction(() => {
        for (const language of targetLanguages) {
          const itemId = storage.getLatestNodeData("text-catalog-translation", language) ? language : language.replace("-", "_")
          const row = storage.getLatestNodeData("text-catalog-translation", itemId)
          const previous = row?.data as TextCatalogOutput | undefined
          const activeIds = new Set(translationEntries.map(entry => entry.id))
          const retained = previous?.entries.filter(entry => activeIds.has(entry.id)) ?? []
          if (previous && retained.length !== previous.entries.length) storage.putNodeData("text-catalog-translation", itemId, { ...previous, entries: retained, generatedAt: new Date().toISOString() })
        }
      })
      progress.emit({ type: "step-skip", step: "catalog-translation" })
    } else {
      progress.emit({ type: "step-start", step: "catalog-translation" })

      if (catalogTranslationAdmission?.kind === "unavailable") throw catalogTranslationAdmission.error
      const translationConfig = catalogTranslationConfig
      // The admitted engine for a static closure; the existing live one otherwise.
      const translationPromptEngine = catalogTranslationAdmission?.kind === "static" ? catalogTranslationAdmission.prompts : promptEngine
      const model = createLLMModel({
        modelId: translationConfig.modelId,
        reasoningEffort: config.translation?.reasoning_effort ?? config.default_reasoning_effort,
        cacheDir,
        promptEngine: translationPromptEngine,
        rateLimiter,
        onLog: onLlmLog,
        providerCredentials: llmCredentials,
        signal: options.signal,
      })
      // Languages share one budget; nested batch workers must not multiply it.
      const slots = createSemaphore(effectiveConcurrency)
      const translationModel: LLMModel = {
        ...model,
        generateObject: request => slots.run(() => model.generateObject(request), options.signal),
      }
      const batchProgress = new Map<string, { completed: number; total: number }>()

      translationConfig.promptSignature = translationPromptEngine.fingerprint(translationConfig.promptName, { modelId: translationConfig.modelId })
      const admittedTranslation: AdmittedCatalogTranslationInputs | undefined = catalogTranslationAdmission?.kind === "static"
        ? { config: { ...translationConfig, promptSignature: undefined }, prompts: catalogTranslationAdmission.prompts }
        : undefined
      await processWithConcurrency(targetLanguages, targetLanguages.length, async (lang) => {
        const legacyLang = lang.replace("-", "_")
        const itemId = !storage.getLatestNodeData("text-catalog-translation", lang) && storage.getLatestNodeData("text-catalog-translation", legacyLang) ? legacyLang : lang
        const readTranslation = () => storage.getLatestNodeData("text-catalog-translation", itemId)
        const previousRow = readTranslation()
        const previous = previousRow?.data as TextCatalogOutput | undefined
        const captured = readRunOutputs(label, options, storage, undefined, undefined, admittedTranslation)
        const output = await translateCatalog({ entries: translationEntries, language: lang, config: translationConfig,
          llmModel: translationModel, previous: retainedTranslation(storage, lang, translationEntries.map((entry) => entry.id)), references: captureOutputReferences(storage, "translation", lang), scope: options.outputScope, signal: options.signal,
          concurrency: effectiveConcurrency,
          onProgress(completed, total) {
            batchProgress.set(lang, { completed, total })
            // Every language reports its eligible total before starting requests.
            if (batchProgress.size !== targetLanguages.length) return
            const counts = [...batchProgress.values()]
            const done = counts.reduce((sum, count) => sum + count.completed, 0)
            const all = counts.reduce((sum, count) => sum + count.total, 0)
            progress.emit({ type: "step-progress", step: "catalog-translation", message: `${done}/${all}`, page: done, totalPages: all })
          },
        })
        options.signal?.throwIfAborted()
        if (inputSignature(output.entries) !== inputSignature(previous?.entries)) {
          const changed = output.entries.filter((entry) => inputSignature(entry) !== inputSignature(previous?.entries.find((prior) => prior.id === entry.id)))
          const identities: OutputIdentity[] = changed.map(entry => ({ kind: "translation", id: entry.id, language: lang }))
          publishReviewSource(options, identities, () => storage.transaction(() => {
            if (readTranslation()?.version !== previousRow?.version) throw new Error("Translation changed during generation")
            assertOutputPublication(captured, readRunOutputs(label, options, storage, undefined, undefined, admittedTranslation), identities)
            storage.putNodeData("text-catalog-translation", itemId, output)
          }))
        }
      }, { runSignal: options.signal, rampMs: 0 })

      progress.emit({ type: "step-complete", step: "catalog-translation" })
      console.log(`[stage-run] ${label}: catalog translation complete`)
    }

    // ── Step 3: Prepare the independent per-language Core TTS catalogs ──
    progress.emit({ type: "step-start", step: "core-tts-catalog" })
    if (preparationAdmission.kind === "unavailable") throw preparationAdmission.error
    // Static: the admitted capture, profiles and config. Dynamic: the existing live path.
    const coreTtsPromptEngine = preparationAdmission.kind === "static" ? preparationAdmission.prompts : promptEngine
    coreTtsConfig.promptSignature = coreTtsPromptEngine.fingerprint(coreTtsConfig.promptName, { modelId: coreTtsConfig.modelId })
    const coreTtsModel = createLLMModel({
      modelId: coreTtsConfig.modelId,
      reasoningEffort: config.core_tts?.reasoning_effort ?? config.default_reasoning_effort,
      cacheDir,
      promptEngine: coreTtsPromptEngine,
      rateLimiter,
      onLog: onLlmLog,
      providerCredentials: llmCredentials,
      signal: options.signal,
    })
    let profiles: CoreTtsProfiles
    if (preparationAdmission.kind === "static") {
      if ("error" in admittedProfiles) throw admittedProfiles.error
      profiles = admittedProfiles.profiles
    } else {
      profiles = loadCoreTtsProfiles(coreTtsConfigDir, booksDir)
    }
    const admittedPreparation: AdmittedPreparationInputs | undefined = preparationAdmission.kind === "static"
      ? { config: { ...coreTtsConfig, promptSignature: undefined }, profiles, prompts: preparationAdmission.prompts }
      : undefined
    const sourceDisplayEntries = translationEntries
    const authoredElementAudioIds = collectElementAudioTextIds(storage)
    const sourcePrepBefore = readRunOutputs(label, options, storage, undefined, admittedPreparation)
    const sourcePrepVersion = storage.getLatestNodeData("core-tts-catalog", language)?.version
    const sourceCoreTts = await prepareCoreTtsCatalog({
      entries: sourceDisplayEntries,
      selectedIds: sourcePrepBefore.filter((output) => output.identity.kind === "preparation" && output.identity.language === language && !output.excluded).map((output) => output.identity.id),
      language,
      config: coreTtsConfig,
      references: captureOutputReferences(storage, "preparation", language),
      profile: resolveCoreTtsProfile(language, profiles),
      llmModel: coreTtsModel,
      previous: retainedCoreTts(storage, language, sourceDisplayEntries.map((entry) => entry.id)),
      scope: options.outputScope, signal: options.signal,
      authoredElementAudioIds,
    })
    options.signal?.throwIfAborted()
    const sourcePrepIdentities = sourcePrepBefore.filter(status => status.identity.kind === "preparation" && status.identity.language === language).map(status => status.identity)
    publishReviewSource(options, sourcePrepIdentities, () => storage.transaction(() => {
      if (storage.getLatestNodeData("core-tts-catalog", language)?.version !== sourcePrepVersion) throw new Error("Speech text changed during preparation")
      assertOutputPublication(sourcePrepBefore, readRunOutputs(label, options, storage, undefined, admittedPreparation), sourcePrepIdentities)
      if (inputSignature(getCoreTtsCatalog(storage, language)?.entries) !== inputSignature(sourceCoreTts.entries)) storage.putNodeData("core-tts-catalog", language, sourceCoreTts)
    }))
    const sourceContext = buildCoreTtsSourceContext(
      sourceDisplayEntries,
      sourceCoreTts,
    )

    let preparedLanguages = 1
    const preparationLocales = getCoreTtsPreparationLocales(
      outputLanguages,
      language,
    )
    for (const locale of preparationLocales) {
      const lang = locale.language
      let targetDisplayEntries = sourceDisplayEntries
      if (!locale.usesSourceDisplayText) {
        targetDisplayEntries = translatedDisplayEntries(storage, lang, sourceDisplayEntries)
      }
      const targetPrepBefore = readRunOutputs(label, options, storage, undefined, admittedPreparation)
      const targetPrepVersion = storage.getLatestNodeData("core-tts-catalog", lang)?.version
      const targetCoreTts = await prepareCoreTtsCatalog({
        entries: targetDisplayEntries,
        selectedIds: targetPrepBefore.filter((output) => output.identity.kind === "preparation" && output.identity.language === lang && !output.excluded).map((output) => output.identity.id),
        language: lang,
        config: coreTtsConfig,
        references: captureOutputReferences(storage, "preparation", lang),
        profile: resolveCoreTtsProfile(lang, profiles),
        llmModel: coreTtsModel,
        previous: retainedCoreTts(storage, lang, targetDisplayEntries.map((entry) => entry.id)),
        scope: options.outputScope, signal: options.signal,
        sourceContext,
        authoredElementAudioIds,
      })
      options.signal?.throwIfAborted()
      const targetPrepIdentities = targetPrepBefore.filter(status => status.identity.kind === "preparation" && status.identity.language === lang).map(status => status.identity)
      publishReviewSource(options, targetPrepIdentities, () => storage.transaction(() => {
        if (storage.getLatestNodeData("core-tts-catalog", lang)?.version !== targetPrepVersion) throw new Error("Speech text changed during preparation")
        assertOutputPublication(targetPrepBefore, readRunOutputs(label, options, storage, undefined, admittedPreparation), targetPrepIdentities)
        if (inputSignature(getCoreTtsCatalog(storage, lang)?.entries) !== inputSignature(targetCoreTts.entries)) storage.putNodeData("core-tts-catalog", lang, targetCoreTts)
      }))
      preparedLanguages++
      progress.emit({
        type: "step-progress",
        step: "core-tts-catalog",
        message: `${preparedLanguages}/${outputLanguages.length} languages`,
        page: preparedLanguages,
        totalPages: outputLanguages.length,
      })
    }
    progress.emit({ type: "step-complete", step: "core-tts-catalog" })

    // ── Step 4: Translate burned-in text in user-selected images ────
    if (
      !imageTranslation.enabled ||
      imageTranslation.selectedImageIds.length === 0 ||
      imageTargetLanguages.length === 0
    ) {
      // Disabled/unselected variants remain recoverable; output eligibility is configuration-derived.
      progress.emit({ type: "step-skip", step: "image-translation" })
      console.log(
        `[stage-run] ${label}: image translation skipped ` +
        `(enabled=${imageTranslation.enabled}, selected=${imageTranslation.selectedImageIds.length}, targets=${imageTargetLanguages.length})`
      )
    } else {
      progress.emit({ type: "step-start", step: "image-translation" })

      // Resolve which selected images actually exist + grab their on-disk paths
      type ImageWork = {
        imageId: string
        pageId: string
        targetLanguage: string
        diskPath: string
      }
      const bookDir = path.join(path.resolve(booksDir), label)
      // A render-time target not admitted keeps the existing live render, and its
      // signature stays the existing missing-prompt one (the live engine's
      // fingerprint refuses it), never a basis read before that render.
      const liveDynamicImage: AdmittedImageTranslationInputs | undefined = imageAdmission?.kind === "dynamic" && !dynamicImageInputs
        ? { name: imagePromptName, modelId: imageTranslation.modelId, sourceLanguage: language,
          prompts: createPromptEngine([path.join(path.resolve(booksDir), label, "prompts"), promptsDir], { basePromptModelId: config.base_prompt_model }) }
        : undefined
      const imageInputs = admittedImageInputs ?? dynamicImageInputs ?? liveDynamicImage
      const imageBefore = readRunOutputs(label, options, storage, imageInputs)
      const items: ImageWork[] = []
      for (const imageId of imageTranslation.selectedImageIds) {
        const meta = storage.getImageMeta(imageId)
        if (!meta) {
          console.warn(`[stage-run] ${label}: image-translation skipping unknown image ${imageId}`)
          continue
        }
        const diskPath = path.resolve(bookDir, meta.relativePath)
        if (!fs.existsSync(diskPath)) {
          console.warn(`[stage-run] ${label}: image-translation skipping missing-on-disk image ${imageId}`)
          continue
        }
        for (const targetLang of imageTargetLanguages) {
          const status = imageBefore.find((item) => item.identity.kind === "image-translation" && item.identity.id === imageId && item.identity.language === targetLang)
          const previous = storage.getLatestNodeData("image-translation", `${imageId}_tr_${targetLang}`)?.data as import("@adt/types").TranslatedImageAsset | undefined
          if (!status || !selectedForGeneration(status, previous, options.outputScope)) continue
          items.push({
            imageId,
            pageId: meta.pageId,
            targetLanguage: targetLang,
            diskPath,
          })
        }
      }

      if (items.length === 0) {
        progress.emit({ type: "step-skip", step: "image-translation" })
        console.log(`[stage-run] ${label}: image translation skipped (no resolvable images)`)
      } else {
        // Resolve provider credentials only after selection identifies work.
        const { providerId: imageProviderId } = getDefaultProviderRegistry().resolveImage(
          imageTranslation.modelId, { credentials: buildLLMCredentials(options) },
        )
        const imageApiKey = resolveCredentialField(options, imageProviderId, "apiKey")
        const promptName = imagePromptName
        if (imageAdmission?.kind === "unavailable") throw imageAdmission.error
        // The admitted bytes, or the existing live render of a dynamic target not admitted.
        const promptText = await imageInputs!.prompts.renderText(promptName, {}, { modelId: imageTranslation.modelId })
        const total = items.length
        let completed = 0
        progress.emit({
          type: "step-progress",
          step: "image-translation",
          message: `0/${total}`,
          page: 0,
          totalPages: total,
        })

        const imageModelId = imageTranslation.modelId
        // Run with low concurrency — image edits are heavy & rate-limited.
        const imageConcurrency = Math.min(effectiveConcurrency, 4)
        await processWithConcurrency(items, imageConcurrency, async (item) => {
          try {
            const buffer = fs.readFileSync(item.diskPath)
            const result = await translateImage({
              apiKey: imageApiKey,
              modelId: imageModelId,
              prompt: promptText,
              sourceLanguage: language,
              targetLanguage: item.targetLanguage,
              imageBuffer: buffer,
              imageName: `${item.imageId}.png`,
              cacheDir,
              log: {
                taskType: "image-translation",
                pageId: item.pageId,
                promptName,
              },
              onLog: onLlmLog,
              signal: options.signal,
            })

            options.signal?.throwIfAborted()
            const identity = { kind: "image-translation" as const, id: item.imageId, language: item.targetLanguage }
            if (outputSkipped(options.outputScope, identity)) return
            assertOutputPublication(imageBefore, readRunOutputs(label, options, storage, imageInputs), [identity])
            const status = imageBefore.find((entry) => outputIdentityKey(entry.identity) === outputIdentityKey(identity))!
            storage.putTranslatedImage({
              input: outputEvidence(status.signature, createHash("sha256").update(result.buffer).digest("hex"), captureOutputReferences(storage, "image-translation", item.targetLanguage)),
              promptInput: imagePromptInput,
              sourceImageId: item.imageId,
              pageId: item.pageId,
              languageCode: item.targetLanguage,
              buffer: result.buffer,
              mimeType: result.mimeType,
              width: result.width,
              height: result.height,
            })
          } catch (err) {
            if (isCancellation(err, [options.signal])) throw err
            const message = toErrorMessage(err)
            console.warn(
              `[stage-run] ${label}: image-translation failed for ${item.imageId} → ${item.targetLanguage}: ${message}`
            )
          } finally {
            completed++
            progress.emit({
              type: "step-progress",
              step: "image-translation",
              message: `${completed}/${total}`,
              page: completed,
              totalPages: total,
            })
          }
        }, { runSignal: options.signal })

        progress.emit({ type: "step-complete", step: "image-translation" })
        console.log(`[stage-run] ${label}: image translation complete (${completed}/${total})`)
      }
    }

    console.log(`[stage-run] ${label}: translate stage complete`)
  } finally {
    storage.close()
  }
}

// ---------------------------------------------------------------------------
// Speech stage (TTS generation)
// ---------------------------------------------------------------------------

async function runSpeechStep(
  label: string,
  options: StageRunOptions,
  progress: StageRunProgress
): Promise<void> {
  const { booksDir, configPath } = options

  const storage = createBookStorage(label, booksDir)

  try {
    const config = loadBookConfig(label, booksDir, configPath)
    const cacheDir = path.join(path.resolve(booksDir), label, ".cache")
    const bookDir = path.join(path.resolve(booksDir), label)
    const configDir = configPath
      ? path.join(path.dirname(configPath), "config")
      : path.resolve(process.cwd(), "config")

    // Get book language from metadata
    const metadataRow = storage.getLatestNodeData("metadata", "book")
    const metadata = metadataRow?.data as { language_code?: string | null } | null
    const language = normalizeLocale(config.editing_language ?? metadata?.language_code ?? "en")

    const effectiveConcurrency = config.concurrency ?? 32

    // Output languages — always include the base language so TTS is generated for it too
    const outputLanguages = Array.from(
      new Set(
        [language, ...(config.output_languages ?? [])].map((code) => normalizeLocale(code))
      )
    )

    reconcileSpeechInputs({ storage, config, sourceLanguage: language, languages: outputLanguages,
      profiles: loadCoreTtsProfiles(configDir, booksDir),
      promptsDir: options.promptsDir, bookDir })

    // Resolve actual requested-language display text before checking for work.
    // This step does not launch translation or text preparation.
    const hasCoreTtsEntries = outputLanguages.some(
      (lang) => getReadyCoreTtsEntries(storage, lang).length > 0,
    )
    if (!hasCoreTtsEntries) {
      progress.emit({ type: "step-skip", step: "tts" })
      progress.emit({ type: "step-skip", step: "word-timestamps" })
      console.log(`[stage-run] ${label}: TTS skipped (empty Core TTS catalog)`)
      return
    }

    const capturedOutputs = readRunOutputs(label, options, storage)
    const capturedSpeechVersions = new Map(outputLanguages.map((lang) => [lang, {
      audio: storage.getLatestNodeData("tts", lang)?.version,
      timings: storage.getLatestNodeData("tts-timestamps", lang)?.version,
    }]))
    progress.emit({ type: "step-start", step: "tts" })
    progress.emit({ type: "step-progress", step: "tts", message: "Preparing audio..." })

    const voiceMaps = loadVoicesConfig(configDir, booksDir)
    const instructionsMap = loadSpeechInstructions(configDir, booksDir)

    const speechModel =
      config.speech?.model ?? config.default_speech_generation_model
    const defaultProvider = config.speech?.default_provider ?? "openai"
    const providerConfigs = config.speech?.providers ?? {}
    const routing: ProviderRouting = { providers: providerConfigs, defaultProvider }
    const openaiApiKey = tryResolveCredentialField(options, "openai", "apiKey")
    // ElevenLabs voice_settings overrides, resolved once for the whole step.
    // Shared helper so the reuse check, the generation call, and the other two
    // execution paths all hash the same cache key.
    const elevenLabsVoiceSettings = elevenLabsVoiceSettingsFromConfig(config.speech)

    console.log(`[stage-run] ${label}: TTS configDir=${configDir} voiceMaps=${Object.keys(voiceMaps).join(",")||"(empty)"}`)
    console.log(`[stage-run] ${label}: TTS config — defaultProvider=${defaultProvider} model=${speechModel ?? "(provider default)"} format=${config.speech?.format ?? "(provider default)"}`)
    console.log(`[stage-run] ${label}: TTS providers=${JSON.stringify(providerConfigs)}`)
    console.log(`[stage-run] ${label}: TTS credentialProviders=${Object.keys(options.credentials).join(",") || "(none)"}`)

    const synthesizers = new Map<string, TTSSynthesizer>()
    function getSynthesizer(providerName: string): TTSSynthesizer {
      if (synthesizers.has(providerName)) return synthesizers.get(providerName)!
      console.log(`[stage-run] ${label}: creating TTS synthesizer for provider="${providerName}"`)
      if (providerName === "azure") {
        const subscriptionKey = resolveCredentialField(options, "azure", "apiKey")
        const region = resolveCredentialField(options, "azure", "region")
        const synth = createAzureTTSSynthesizer(
          { subscriptionKey, region },
          { sampleRate: config.speech?.sample_rate, bitRate: config.speech?.bit_rate }
        )
        synthesizers.set("azure", synth)
        return synth
      }
      if (providerName === "gemini") {
        const apiKey = resolveCredentialField(options, "gemini", "apiKey")
        const synth = createGeminiTTSSynthesizer({ apiKey })
        synthesizers.set("gemini", synth)
        return synth
      }
      if (providerName === "elevenlabs") {
        const apiKey = resolveCredentialField(options, "elevenlabs", "apiKey")
        const synth = createElevenLabsTTSSynthesizer(
          { apiKey },
          { sampleRate: config.speech?.sample_rate, bitRate: config.speech?.bit_rate }
        )
        synthesizers.set("elevenlabs", synth)
        return synth
      }
      const apiKey = resolveCredentialField(options, "openai", "apiKey")
      const synth = createTTSSynthesizer(apiKey)
      synthesizers.set(providerName, synth)
      return synth
    }

    interface TTSWorkItem {
      textId: string
      text: string
      language: string
      /** Adjacent catalog entries' text (ElevenLabs' previous_text/next_text),
       *  only populated when elevenlabs_use_context is enabled and the entry
       *  is routed to ElevenLabs. */
      previousText?: string
      nextText?: string
      /** Which configured voice this item generates — see @adt/types VoiceSlot. */
      voiceSlot: VoiceSlot
      provider: string
      model: string
      voice: string
      voiceLabel?: string
      pageBatchFallback?: "single-item"
    }
    const ttsWorkItems: TTSWorkItem[] = []
    // Page-batched TTS (experimental, Gemini only): a page's entries are
    // synthesized in one request then sliced back into per-entry files, which
    // needs an OpenAI key for the Whisper alignment pass. Non-page entries
    // (glossary, quiz, easy-read) and non-Gemini languages keep per-entry.
    const batchByPage = config.speech?.batch_by_page === true && !!openaiApiKey
    if (config.speech?.batch_by_page === true && !openaiApiKey) {
      console.warn(`[stage-run] ${label}: batch_by_page is enabled but no OpenAI key was provided; falling back to per-entry TTS (the Whisper alignment pass needs an OpenAI key)`)
    }
    interface PageGroup {
      language: string
      pageKey: string
      voiceSlot: VoiceSlot
      model: string
      voice: string
      voiceLabel?: string
      entries: { id: string; text: string }[]
      publishIds: Set<string>
    }
    const pageGroups = new Map<string, PageGroup>()
    const textByLanguage = new Map<string, Map<string, string>>()
    const ttsResultsByLang = new Map<string, SpeechFileEntry[]>()
    const failedByLang = new Map<string, SpeechFailedEntry[]>()
    const reusedEntriesByLang = new Map<string, number>()
    for (const lang of outputLanguages) {
      ttsResultsByLang.set(lang, [...getExistingSpeechEntries(storage, lang).values()])
      failedByLang.set(lang, [])
      reusedEntriesByLang.set(lang, 0)
    }
    const storeResult = (language: string, entry: SpeechFileEntry) => {
      const entries = ttsResultsByLang.get(language)!
      const key = voiceSlotEntryId(entry.textId, entry.voiceSlot)
      const index = entries.findIndex((item) => voiceSlotEntryId(item.textId, item.voiceSlot) === key)
      if (index >= 0) entries[index] = entry
      else entries.push(entry)
    }
    const storeGenerated = (language: string, entry: SpeechFileEntry) => {
      if (outputSkipped(options.outputScope, { kind: "audio", id: entry.textId, language, voiceSlot: entry.voiceSlot ?? "primary" })) return
      const status = capturedOutputs.find((output) => output.identity.kind === "audio" && output.identity.id === entry.textId && output.identity.language === language && output.identity.voiceSlot === (entry.voiceSlot ?? "primary"))
      const audioHash = entry.audioHash ?? createHash("sha256").update(readBookAsset(bookDir, path.join("audio", language, entry.fileName))).digest("hex")
      const signature = entry.speechInputSignature ?? status?.signature
      storeResult(language, { ...entry, source: "ai", audioHash, speechInputSignature: signature,
        ...(signature && audioHash ? { input: outputEvidence(signature, audioHash, captureOutputReferences(storage, "audio", language)) } : {}) })
    }
    // Expose the (live-mutated) result arrays so GET /tts can serve a
    // progressive snapshot while this run is active. Cleared in `finally`.
    beginSpeechRun(label, ttsResultsByLang, failedByLang)
    const authoredElementAudioIds = collectElementAudioTextIds(storage)

    for (const lang of outputLanguages) {
      const existingSpeechEntries = getExistingSpeechEntries(storage, lang)

      const entries = getReadyCoreTtsEntries(storage, lang)
      const pageById = new Map(capturedOutputs.filter((output) => output.identity.kind === "preparation" && output.identity.language === lang).map((output) => [output.identity.id, speechPageId(output.identity.id, output.pageIds, authoredElementAudioIds)]))
      if (entries.length === 0) {
        console.warn(`[stage-run] ${label}: no ready Core TTS entries for ${lang}, skipping TTS for this language`)
        continue
      }

      const configuredVoices = (["primary", "secondary"] as const)
        .map((slot) => ({
          slot,
          profile: resolveSpeechVoice(lang, slot, config.speech, voiceMaps, speechModel),
        }))
        .filter(
          (item): item is {
            slot: VoiceSlot
            profile: NonNullable<ReturnType<typeof resolveSpeechVoice>>
          } => item.profile !== null,
        )
        // Page batching is a per-voice decision now that a secondary narrator
        // can route to a different provider than its language's primary.
        .map((item) => ({
          ...item,
          batchThisVoice: batchByPage && isPageBatchableSpeech(item.profile.provider, lang, config.speech),
        }))

      for (const { slot, profile, batchThisVoice } of configuredVoices) {
        if (batchByPage && profile.provider === "gemini" && !batchThisVoice) {
          console.log(
            `[stage-run] ${label}: page-batched TTS is disabled for ${lang}:${slot}; using per-entry TTS`,
          )
        }
      }

      const languageTextMap = new Map<string, string>()
      for (let entryIndex = 0; entryIndex < entries.length; entryIndex++) {
        const entry = entries[entryIndex]
        // Excluded entries get no audio at all — not generated, not reused
        // into the new TTS output version.
        if (isTtsExcluded(entry.id, config.speech, authoredElementAudioIds)) continue
        languageTextMap.set(entry.id, entry.text)

        for (const { slot, profile, batchThisVoice } of configuredVoices) {
          const { provider, model: providerModel, voice, label: voiceLabel } = profile
          const slotEntryId = voiceSlotEntryId(entry.id, slot)

          const status = capturedOutputs.find((output) => output.identity.kind === "audio" && output.identity.id === entry.id && output.identity.language === lang && output.identity.voiceSlot === slot)
          const prior = existingSpeechEntries.get(slotEntryId)
          const metadata = prior?.speechInputSignature && status ? { ...prior, input: { signature: prior.speechInputSignature, contentHash: status.contentHash, references: [] } } : prior
          if (status && !selectedForGeneration(status, metadata, options.outputScope)) {
            if (prior) {
              storeResult(lang, { ...prior, voiceSlot: slot, voiceLabel: voiceLabel || undefined })
              reusedEntriesByLang.set(lang, (reusedEntriesByLang.get(lang) ?? 0) + 1)
            }
            continue
          }
          // Route page-scoped entries of a Gemini language into a per-page group
          // (generated together below). Skips the per-entry reuse check — page
          // audio is cached at the page level inside generatePageSpeechFiles.
          // Entries with an existing MANUAL recording are left on the per-entry
          // path so canReuseSpeechEntry's manual guard preserves them (batching
          // would otherwise overwrite the uploaded audio).
          if (
            batchThisVoice &&
            pageById.get(entry.id) !== undefined
          ) {
            const pageKey = pageById.get(entry.id)!
            const groupKey = `${lang}::${pageKey}::${slot}`
            let group = pageGroups.get(groupKey)
            if (!group) {
              if (!openaiApiKey) throw new StepError("tts", "Page-batched speech requires an OpenAI key for alignment. Existing audio has been preserved.")
              group = {
                language: lang,
                pageKey,
                voiceSlot: slot,
                model: providerModel,
                voice,
                voiceLabel,
                entries: entries.filter((candidate) => pageById.get(candidate.id) === pageKey && !isTtsExcluded(candidate.id, config.speech, authoredElementAudioIds)),
                publishIds: new Set<string>(),
              }
              pageGroups.set(groupKey, group)
            }
            group.publishIds.add(entry.id)
            continue
          }

          // Record the context actually synthesized, including cache reuse. A
          // page preference without an alignment credential uses item inputs.
          const pageBatchFallback = !openaiApiKey && isBatchableSpeechEntry(pageById.get(entry.id), provider, lang, config.speech)
            ? "single-item" as const : undefined
          const outputFormat = resolveSpeechFormat(provider, config.speech?.format)
          // OpenAI consumes instructions via its `instructions` field; Gemini embeds
          // them in the prompt text (it rejects systemInstruction). Both paths must
          // resolve identically here and in the generation loop below so the cache key
          // (computeSpeechCacheKey) stays in sync with canReuseSpeechEntry.
          const instructions =
            provider === "openai" || provider === "gemini"
              ? resolveInstructions(lang, instructionsMap)
              : ""
          // ElevenLabs-only: adjacent-entry context, opt-in via
          // elevenlabs_use_context. Must resolve identically here and below so
          // the cache key stays in sync with canReuseSpeechEntry.
          const previousText =
            provider === "elevenlabs" && config.speech?.elevenlabs_use_context
              ? findAdjacentSpeechText(entries, entryIndex, -1, config.speech, authoredElementAudioIds)
              : undefined
          const nextText =
            provider === "elevenlabs" && config.speech?.elevenlabs_use_context
              ? findAdjacentSpeechText(entries, entryIndex, 1, config.speech, authoredElementAudioIds)
              : undefined
          const existingEntry = existingSpeechEntries.get(slotEntryId)

          if (
            !options.outputScope?.replace?.some((replacement) => replacement.identity.kind === "audio" && replacement.identity.id === entry.id && replacement.identity.language === lang && (replacement.identity.voiceSlot ?? "primary") === slot) &&
            canReuseSpeechEntry(existingEntry, {
              bookDir,
              cacheDir,
              language: lang,
              text: entry.text,
              provider,
              model: providerModel,
              voice,
              instructions,
              format: outputFormat,
              sampleRate: config.speech?.sample_rate, bitRate: config.speech?.bit_rate,
              voiceSlot: slot,
              geminiTemperature: config.speech?.temperature,
              geminiSeed: config.speech?.seed,
              elevenLabsPreviousText: previousText,
              elevenLabsNextText: nextText,
              elevenLabsApplyTextNormalization: config.speech?.elevenlabs_apply_text_normalization,
              ...elevenLabsVoiceSettings,
            })
          ) {
            const refreshedEntry = {
              ...existingEntry,
              ...(pageBatchFallback ? { pageBatchFallback } : {}),
              voiceSlot: slot,
            }
            if (voiceLabel) {
              refreshedEntry.voiceLabel = voiceLabel
            } else {
              delete refreshedEntry.voiceLabel
            }
            storeResult(lang, refreshedEntry)
            reusedEntriesByLang.set(lang, (reusedEntriesByLang.get(lang) ?? 0) + 1)
            continue
          }

          ttsWorkItems.push({
            textId: entry.id,
            text: entry.text,
            language: lang,
            previousText,
            nextText,
            voiceSlot: slot,
            provider,
            model: providerModel,
            voice,
            voiceLabel,
            pageBatchFallback,
          })
        }
      }
      textByLanguage.set(lang, languageTextMap)
    }

    const batchedEntryCount = [...pageGroups.values()].reduce((n, g) => n + g.entries.length, 0)
    const totalItems = ttsWorkItems.length + batchedEntryCount
    let completedItems = 0

    const reusedItems = [...reusedEntriesByLang.values()].reduce((sum, count) => sum + count, 0)
    emitSpeechStepProgress(progress, 0, totalItems, 0, reusedItems)

    console.log(`[stage-run] ${label}: generating TTS for ${totalItems} entries and reusing ${reusedItems} existing entries across ${outputLanguages.length} languages (${outputLanguages.join(", ")})`)
    console.log(`[stage-run] ${label}: TTS routing — ${[...pageGroups.values()].map((g) => `${g.language}:${g.voiceSlot}→gemini`).concat(ttsWorkItems.map((item) => `${item.language}:${item.voiceSlot}→${item.provider}`)).join(", ")}`)

    // Fail fast: build every synthesizer this run needs before admitting any
    // item, so a missing credential surfaces as one clear stage error instead
    // of one logged per-item failure for every entry that was in flight when
    // the key turned out to be absent. getSynthesizer is memoized, so the
    // generation loops below reuse these instances.
    //
    // Derived from the resolved work, not from the configured providers: a
    // secondary narrator carries its own provider (speech.secondary_voices),
    // so a per-language lookup would miss it, and a run whose entries are all
    // reused needs no synthesizer at all and must not be failed here.
    // Page groups are Gemini-only by construction (see getSynthesizer("gemini")
    // in the batched executor below).
    for (const provider of new Set([
      ...ttsWorkItems.map((item) => item.provider),
      ...(pageGroups.size > 0 ? ["gemini"] : []),
    ])) {
      getSynthesizer(provider)
    }

    const hasGeminiTts =
      pageGroups.size > 0 || ttsWorkItems.some((item) => item.provider === "gemini")
    // Adaptive limiter: start at the documented ceiling for the selected model
    // (or a user-pinned value) and back off on 429s, so a generous quota runs
    // fast while a smaller tier self-throttles instead of erroring out.
    const geminiTtsModel =
      [...pageGroups.values()][0]?.model ??
      ttsWorkItems.find((item) => item.provider === "gemini")?.model ??
      resolveSpeechModel("gemini", providerConfigs, speechModel)
    const geminiTtsRate = resolveGeminiTtsRateLimit({
      model: geminiTtsModel,
      rateLimit: providerConfigs.gemini?.rate_limit,
    })
    const geminiTtsRateLimiter: AdaptiveRateLimiter | undefined = hasGeminiTts
      ? createAdaptiveRateLimiter({
          startRpm: geminiTtsRate.startRpm,
          minRpm: geminiTtsRate.minRpm,
          maxRpm: geminiTtsRate.maxRpm,
        })
      : undefined
    if (geminiTtsRateLimiter) {
      console.log(
        `[stage-run] ${label}: Gemini TTS adaptive limiter — model=${geminiTtsModel} mode=${geminiTtsRate.mode} start=${geminiTtsRate.startRpm} range=${geminiTtsRate.minRpm}-${geminiTtsRate.maxRpm} req/min`
      )
    }

    const failedItems: string[] = []
    const geminiFailedItems: string[] = []

    // ── Page-batched pre-pass (Gemini) ──────────────────────────────
    // One synthesis request per page (consistent tone), sliced into per-entry
    // files. Shares the adaptive rate limiter, cancellation, and progress with
    // the per-entry loop below.
    if (pageGroups.size > 0) {
      const groups = [...pageGroups.values()]
      console.log(`[stage-run] ${label}: page-batched TTS — ${groups.length} page group(s), ${batchedEntryCount} entries`)
      await processWithConcurrency(
        groups,
        effectiveConcurrency,
        async (group: PageGroup) => {
          const providerModel = group.model
          const outputFormat = resolveSpeechFormat("gemini", config.speech?.format)
          const instructions = resolveInstructions(group.language, instructionsMap)
          const startMs = Date.now()
          // Record the page synthesis in the LLM log (transparency + cost
          // tracking), mirroring the per-entry path so batched Gemini calls
          // aren't invisible.
          const emitPageLog = (o: { success: boolean; cacheHit: boolean; attempt: number; error?: string; skippedReason?: string }) => {
            const logEntry = buildTtsLogEntry({
              textId: group.pageKey,
              // The slot rides along in `language` so a dual-voice book's two
              // page syntheses stay distinguishable in the LLM log.
              language: `${group.language}:${group.voiceSlot}`,
              voice: `${group.voice} (page ${group.pageKey}, ${group.entries.length} entries)`,
              model: providerModel,
              provider: "gemini",
              text: group.entries.map((entry) => entry.text).join(" "),
              durationMs: Date.now() - startMs,
              success: o.success,
              cached: o.cacheHit,
              attempt: o.attempt,
              error: o.error,
              ...(o.skippedReason ? { skippedReason: o.skippedReason } : {}),
            })
            storage.appendLlmLog(logEntry)
            progress.emit({ type: "llm-log", step: "tts", itemId: group.pageKey, promptName: logEntry.promptName, modelId: logEntry.modelId, cacheHit: o.cacheHit, durationMs: logEntry.durationMs })
          }
          let attempt = 0
          while (true) {
            attempt++
            try {
              const entries = await generatePageSpeechFiles({
                entries: group.entries,
                language: group.language,
                model: providerModel,
                voice: group.voice,
                instructions,
                format: outputFormat,
                bookDir,
                cacheDir,
                ttsSynthesizer: getSynthesizer("gemini"),
                whisperApiKey: openaiApiKey!,
                rateLimiter: geminiTtsRateLimiter,
                provider: "gemini",
                voiceSlot: group.voiceSlot,
                voiceLabel: group.voiceLabel,
                geminiTemperature: config.speech?.temperature,
                geminiSeed: config.speech?.seed,
                signal: options.signal,
                onWhisperLog: appendWordTimestampsLog(storage, progress),
              })
              for (const e of entries) if (group.publishIds.has(e.textId)) storeGenerated(group.language, e)
              // A page served from cache makes no request — don't reward the
              // limiter for it (mirrors the per-entry `!entry.cached` guard).
              const pageCached = entries.length > 0 && entries.every((e) => e.cached)
              if (entries.length > 0 && !pageCached) geminiTtsRateLimiter?.reward()
              emitPageLog({
                success: true,
                cacheHit: pageCached,
                attempt,
                // No entries back means every text in the group was
                // unspeakable, so generatePageSpeechFiles returned early
                // without calling the provider (speech.ts, `usable.length === 0`).
                ...(entries.length === 0 ? { skippedReason: NO_SPEAKABLE_TEXT_REASON } : {}),
              })
              break
            } catch (err) {
              if (isCancellation(err, [options.signal])) {
                throw err instanceof RunCancelledError ? err : new RunCancelledError()
              }
              const msg = toErrorMessage(err)
              const rateLimited = isGeminiTtsRateLimitMessage(msg)
              // generatePageSpeechFiles also calls OpenAI Whisper (alignment); a
              // transient Whisper error (429/5xx) is retryable too, but it must NOT
              // penalize the Gemini limiter (different service). Retrying prevents a
              // transient hiccup from failing the whole page and — via
              // geminiFailedItems — skipping word-timestamps for the entire book.
              const whisperTransient = /Whisper transcription failed \((?:429|5\d\d)\)/.test(msg)
              const transient = (!rateLimited && isGeminiTtsTransientError(msg)) || whisperTransient
              if (
                (rateLimited || transient) &&
                !options.signal?.aborted &&
                attempt <= GEMINI_TTS_MAX_RATE_LIMIT_RETRIES
              ) {
                const retryDelayMs = rateLimited
                  ? (parseGeminiRetryDelayMs(msg) ?? Math.min(GEMINI_TTS_DEFAULT_RETRY_DELAY_MS * attempt, GEMINI_TTS_MAX_RETRY_DELAY_MS))
                  : Math.min(GEMINI_TTS_TRANSIENT_RETRY_DELAY_MS * attempt, GEMINI_TTS_MAX_RETRY_DELAY_MS)
                if (rateLimited) geminiTtsRateLimiter?.penalize(retryDelayMs)
                console.warn(`[stage-run] ${label}: page-batched TTS ${rateLimited ? "rate limited" : "transient error"} for ${group.pageKey} (${group.language}); retry ${attempt + 1}/${GEMINI_TTS_MAX_RATE_LIMIT_RETRIES + 1} in ${retryDelayMs}ms`)
                await sleep(retryDelayMs, options.signal)
                if (options.signal?.aborted) throw new RunCancelledError()
                continue
              }
              console.error(`[stage-run] ${label}: page-batched TTS failed for ${group.pageKey} (${group.language}): ${msg}`)
              emitPageLog({ success: false, cacheHit: false, attempt, error: msg })
              for (const e of group.entries) {
                failedItems.push(`${e.id}: ${msg}`)
                failedByLang.get(group.language)?.push({
                  textId: e.id,
                  error: msg,
                  voiceSlot: group.voiceSlot,
                })
                geminiFailedItems.push(`${e.id}: ${msg}`)
              }
              break
            }
          }
          completedItems += group.entries.length
          emitSpeechStepProgress(progress, completedItems, totalItems, failedItems.length, reusedItems)
        },
        { runSignal: options.signal }
      )
    }

    // ElevenLabs' concurrent-request ceiling is low and plan-dependent, so its
    // items run in a dedicated, capped pass. Partitioning by provider (instead
    // of capping the whole `ttsWorkItems` list whenever *any* language routes
    // to ElevenLabs) keeps OpenAI/Azure/Gemini languages in the same book at
    // `effectiveConcurrency` instead of being dragged down to ElevenLabs'
    // ceiling — a mixed-provider book no longer loses ~8x TTS throughput just
    // because one of its languages uses ElevenLabs. Combined with the 429
    // retry below this still keeps a throttled ElevenLabs run from failing
    // entries outright.
    const elevenLabsWorkItems: TTSWorkItem[] = []
    const otherWorkItems: TTSWorkItem[] = []
    for (const item of ttsWorkItems) {
      if (item.provider === "elevenlabs") {
        elevenLabsWorkItems.push(item)
      } else {
        otherWorkItems.push(item)
      }
    }
    const elevenLabsConcurrency = Math.min(effectiveConcurrency, ELEVENLABS_TTS_MAX_CONCURRENCY)

    const processTtsWorkItem = async (item: TTSWorkItem) => {
      const startMs = Date.now()
      const provider = item.provider
      const providerModel = item.model
      const outputFormat = resolveSpeechFormat(provider, config.speech?.format)
      const voice = item.voice
      // Must mirror the reuse-check above: OpenAI + Gemini both receive resolved
      // instructions (Gemini embeds them in the prompt text), Azure does not.
      const instructions =
        provider === "openai" || provider === "gemini"
          ? resolveInstructions(item.language, instructionsMap)
          : ""
      // Request parameters recorded on the debug log entry so the settings that
      // produced this audio are inspectable. ElevenLabs only for now — the other
      // providers' params are a separate change.
      const logParams =
        provider === "elevenlabs"
          ? buildElevenLabsTtsLogParams({
              model: providerModel,
              voice,
              language: item.language,
              format: outputFormat,
              sampleRate: config.speech?.sample_rate,
              bitRate: config.speech?.bit_rate,
              applyTextNormalization: config.speech?.elevenlabs_apply_text_normalization,
              previousText: item.previousText,
              nextText: item.nextText,
              ...elevenLabsVoiceSettings,
            })
          : undefined
      let attemptCount = 0

      console.log(`[stage-run] ${label}: TTS ${item.textId} (${item.voiceSlot}) → provider=${provider} voice=${voice} model=${providerModel} format=${outputFormat}`)

      try {
        const ttsSynthesizer = getSynthesizer(provider)
        let entry: SpeechFileEntry | null

        while (true) {
          attemptCount++
          try {
            entry = await generateSpeechFile({
          sampleRate: config.speech?.sample_rate, bitRate: config.speech?.bit_rate,
              textId: item.textId,
              text: item.text,
              language: item.language,
              model: providerModel,
              voice,
              instructions,
              format: outputFormat,
              bookDir,
              cacheDir,
              ttsSynthesizer,
              rateLimiter: provider === "gemini" ? geminiTtsRateLimiter : undefined,
              provider,
              voiceSlot: item.voiceSlot,
              voiceLabel: item.voiceLabel,
              geminiTemperature: config.speech?.temperature,
              geminiSeed: config.speech?.seed,
              elevenLabsPreviousText: item.previousText,
              elevenLabsNextText: item.nextText,
              elevenLabsApplyTextNormalization: config.speech?.elevenlabs_apply_text_normalization,
              ...elevenLabsVoiceSettings,
              signal: options.signal,
            })
            // A real (non-cached) success means the current rate held —
            // let the limiter probe back toward the ceiling.
            if (provider === "gemini" && entry && !entry.cached) {
              geminiTtsRateLimiter?.reward()
            }
            break
          } catch (err) {
            const msg = toErrorMessage(err)

            // ElevenLabs: no adaptive limiter, but 429 (concurrency/quota)
            // and 5xx are retryable with exponential backoff so a transient
            // throttle doesn't permanently fail the entry. The per-item
            // concurrency cap above already bounds how many can be in flight.
            if (provider === "elevenlabs") {
              const kind = classifyElevenLabsTtsError(msg)
              if (
                kind !== "permanent" &&
                !options.signal?.aborted &&
                attemptCount <= ELEVENLABS_TTS_MAX_RATE_LIMIT_RETRIES
              ) {
                const retryDelayMs = elevenLabsTtsRetryDelayMs(attemptCount)
                console.warn(
                  `[stage-run] ${label}: ElevenLabs TTS ${kind === "rate-limit" ? "rate limited" : "transient error"} for ${item.textId} (${item.language}); retrying ${attemptCount + 1}/${ELEVENLABS_TTS_MAX_RATE_LIMIT_RETRIES + 1} in ${retryDelayMs}ms: ${msg}`
                )
                await sleep(retryDelayMs, options.signal)
                if (options.signal?.aborted) throw new RunCancelledError()
                continue
              }
              throw err
            }

            // OpenAI: dropped connections, no-response timeouts, 429 and 5xx
            // are transient. They arrive in bursts (a network blip fails every
            // in-flight request at once), so retry with jittered backoff
            // instead of losing the entry on its first attempt (#1067).
            if (provider === "openai") {
              const kind = classifyTtsError(msg)
              if (
                kind !== "permanent" &&
                !options.signal?.aborted &&
                attemptCount <= OPENAI_TTS_MAX_RETRIES
              ) {
                const retryDelayMs = openAiTtsRetryDelayMs(attemptCount)
                console.warn(
                  `[stage-run] ${label}: OpenAI TTS ${kind === "rate-limit" ? "rate limited" : "transient error"} for ${item.textId} (${item.language}); retrying ${attemptCount + 1}/${OPENAI_TTS_MAX_RETRIES + 1} in ${retryDelayMs}ms: ${msg}`
                )
                await sleep(retryDelayMs, options.signal)
                if (options.signal?.aborted) throw new RunCancelledError()
                continue
              }
              throw err
            }

            const rateLimited =
              provider === "gemini" && isGeminiTtsRateLimitMessage(msg)
            const transient =
              provider === "gemini" &&
              !rateLimited &&
              isGeminiTtsTransientError(msg)
            if (
              (rateLimited || transient) &&
              !options.signal?.aborted &&
              attemptCount <= GEMINI_TTS_MAX_RATE_LIMIT_RETRIES
            ) {
              if (rateLimited) {
                const retryDelayMs =
                  parseGeminiRetryDelayMs(msg) ??
                  Math.min(
                    GEMINI_TTS_DEFAULT_RETRY_DELAY_MS * attemptCount,
                    GEMINI_TTS_MAX_RETRY_DELAY_MS
                  )
                // Halve the shared rate and pause all workers for the retry
                // window, so one 429 throttles the whole batch instead of every
                // item discovering the limit independently.
                geminiTtsRateLimiter?.penalize(retryDelayMs)
                console.warn(
                  `[stage-run] ${label}: Gemini TTS rate limited for ${item.textId} (${item.language}); backing off to ${geminiTtsRateLimiter?.currentRpm() ?? "?"} req/min, retrying ${attemptCount + 1}/${GEMINI_TTS_MAX_RATE_LIMIT_RETRIES + 1} in ${retryDelayMs}ms`
                )
                await sleep(retryDelayMs, options.signal)
                if (options.signal?.aborted) throw new RunCancelledError()
                continue
              }
              // Transient server error (500/empty audio): retry without
              // penalizing the limiter — it's a Gemini hiccup, not a rate issue.
              const retryDelayMs = Math.min(
                GEMINI_TTS_TRANSIENT_RETRY_DELAY_MS * attemptCount,
                GEMINI_TTS_MAX_RETRY_DELAY_MS
              )
              console.warn(
                `[stage-run] ${label}: Gemini TTS transient error for ${item.textId} (${item.language}); retrying ${attemptCount + 1}/${GEMINI_TTS_MAX_RATE_LIMIT_RETRIES + 1} in ${retryDelayMs}ms: ${msg}`
              )
              await sleep(retryDelayMs, options.signal)
              if (options.signal?.aborted) throw new RunCancelledError()
              continue
            }
            throw err
          }
        }

        const durationMs = Date.now() - startMs
        const cached = entry?.cached ?? false

        const logEntry = buildTtsLogEntry({
          textId: item.textId,
          language: item.language,
          voice,
          model: providerModel,
          provider,
          text: item.text,
          durationMs,
          success: true,
          cached,
          attempt: attemptCount,
          params: logParams,
          // No entry means generateSpeechFile found nothing speakable (e.g. an
          // "—" entry) and never called the provider.
          ...(entry ? {} : { skippedReason: NO_SPEAKABLE_TEXT_REASON }),
        })
        storage.appendLlmLog(logEntry)
        progress.emit({
          type: "llm-log",
          step: "tts",
          itemId: item.textId,
          promptName: logEntry.promptName,
          modelId: logEntry.modelId,
          cacheHit: cached,
          durationMs,
        })

        if (entry) {
          storeGenerated(item.language, { ...entry, ...(item.pageBatchFallback ? { pageBatchFallback: item.pageBatchFallback } : {}) })
        }
      } catch (err) {
        // Run cancel — re-throw so processWithConcurrency unwinds; an aborted
        // item is not a failure (it re-runs cheaply via the TTS cache).
        if (isCancellation(err, [options.signal])) {
          throw err instanceof RunCancelledError ? err : new RunCancelledError()
        }
        const msg = toErrorMessage(err)
        const durationMs = Date.now() - startMs
        console.error(`[stage-run] ${label}: TTS failed for ${item.textId} (${item.language}): ${msg}`)
        failedItems.push(`${item.textId}: ${msg}`)
        failedByLang.get(item.language)?.push({ textId: item.textId, error: msg, voiceSlot: item.voiceSlot })
        if (provider === "gemini") {
          geminiFailedItems.push(`${item.textId}: ${msg}`)
        }

        const logEntry = buildTtsLogEntry({
          textId: item.textId,
          language: item.language,
          voice,
          model: providerModel,
          provider,
          text: item.text,
          durationMs,
          success: false,
          cached: false,
          attempt: attemptCount,
          error: msg,
          params: logParams,
        })
        storage.appendLlmLog(logEntry)
        progress.emit({
          type: "llm-log",
          step: "tts",
          itemId: item.textId,
          promptName: logEntry.promptName,
          modelId: logEntry.modelId,
          cacheHit: false,
          durationMs,
        })
        if (provider !== "gemini") {
          progress.emit({
            type: "step-error",
            step: "tts",
            error: `${item.textId} failed: ${msg}`,
          })
        }
      }

      completedItems++
      emitSpeechStepProgress(progress, completedItems, totalItems, failedItems.length, reusedItems)
    }

    await Promise.all([
      processWithConcurrency(elevenLabsWorkItems, elevenLabsConcurrency, processTtsWorkItem, {
        runSignal: options.signal,
      }),
      processWithConcurrency(otherWorkItems, effectiveConcurrency, processTtsWorkItem, {
        runSignal: options.signal,
      }),
    ])

    if (failedItems.length > 0) {
      console.error(`[stage-run] ${label}: ${failedItems.length} TTS item(s) failed:\n${failedItems.join("\n")}`)
    }

    const publish = (timestamps?: Map<string, WordTimestampOutput>) => storage.transaction(() => {
      options.signal?.throwIfAborted()
      for (const lang of outputLanguages) {
        const captured = capturedSpeechVersions.get(lang)!
        if (storage.getLatestNodeData("tts", lang)?.version !== captured.audio || storage.getLatestNodeData("tts-timestamps", lang)?.version !== captured.timings) {
          throw new Error("Audio or timings changed during generation. Previous output has been preserved.")
        }
      }
    const generatedIdentities = ttsWorkItems.map((item) => ({ kind: "audio" as const, id: item.textId, language: item.language, voiceSlot: item.voiceSlot }))
    for (const group of pageGroups.values()) for (const id of group.publishIds) generatedIdentities.push({ kind: "audio", id, language: group.language, voiceSlot: group.voiceSlot })
    const timingIdentities = [...(timestamps ?? new Map<string, WordTimestampOutput>())].flatMap(([lang, output]) => {
      const previous = storage.getLatestNodeData("tts-timestamps", lang)?.data as WordTimestampOutput | undefined
      return Object.entries(output.entries).filter(([key, entry]) => inputSignature(entry) !== inputSignature(previous?.entries[key])).map(([, entry]) => ({ kind: "timestamps" as const, id: entry.textId, language: lang, voiceSlot: entry.voiceSlot ?? "primary" as const }))
    })
    assertOutputPublication(capturedOutputs, readRunOutputs(label, options, storage), [...generatedIdentities, ...timingIdentities].filter((identity) => !outputSkipped(options.outputScope, identity)))
    for (const lang of outputLanguages) {
      let entries = ttsResultsByLang.get(lang)
      if (!entries) continue
      const retained = getExistingSpeechEntries(storage, lang)
      entries = entries.flatMap((entry) => {
        if (!outputSkipped(options.outputScope, { kind: "audio", id: entry.textId, language: lang, voiceSlot: entry.voiceSlot ?? "primary" })) return [entry]
        const old = retained.get(voiceSlotEntryId(entry.textId, entry.voiceSlot))
        return old ? [old] : []
      })
      const timings = timestamps?.get(lang)
      if (timings) for (const [key, timing] of Object.entries(timings.entries)) {
        const identity = { kind: "timestamps" as const, id: timing.textId, language: lang, voiceSlot: timing.voiceSlot ?? "primary" }
        if (!outputSkipped(options.outputScope, identity) && !outputSkipped(options.outputScope, { ...identity, kind: "audio" })) continue
        const old = (storage.getLatestNodeData("tts-timestamps", lang)?.data as WordTimestampOutput | undefined)?.entries[key]
        if (old) timings.entries[key] = old
        else delete timings.entries[key]
      }
      const oldOutput = storage.getLatestNodeData("tts", lang)?.data as TTSOutput | undefined
      const failureMap = new Map((oldOutput?.failed ?? []).map((entry) => [voiceSlotEntryId(entry.textId, entry.voiceSlot), entry]))
      for (const entry of entries) {
        const key = voiceSlotEntryId(entry.textId, entry.voiceSlot)
        if (inputSignature(entry) !== inputSignature(retained.get(key))) failureMap.delete(key)
      }
      for (const failure of failedByLang.get(lang) ?? []) {
        if (!outputSkipped(options.outputScope, { kind: "audio", id: failure.textId, language: lang, voiceSlot: failure.voiceSlot ?? "primary" })) failureMap.set(voiceSlotEntryId(failure.textId, failure.voiceSlot), failure)
      }
      const failed = [...failureMap.values()]
      // Reused entries are collected during the scan pass and generated ones
      // afterwards, so push order interleaves the two voices arbitrarily. Sort
      // into the persisted output — but not in place: the word-timestamp pass
      // below and the live-run registry hold these same array instances.
      // A language whose catalog was empty never reached the textByLanguage
      // write, hence the optional chain.
      const orderedIds = [...(textByLanguage.get(lang)?.keys() ?? [])]
      const output: TTSOutput = {
        entries: sortSpeechEntries(entries, orderedIds),
        generatedAt: new Date().toISOString(),
        ...(failed.length > 0 ? { failed } : {}),
      }
      publishSpeechOutput(storage, lang, output, timestamps?.get(lang))
    }

    })

    if (geminiFailedItems.length > 0) {
      publish()
      const summary = `${geminiFailedItems.length} Gemini TTS item(s) failed. Missing Gemini audio can be generated one by one from the Speech view.`
      // Complete the step with gaps rather than erroring. The failed items are
      // persisted per-language in the TTS output (`failed`) and surfaced in the
      // Speech/Language view for one-by-one regeneration, so a stray transient
      // failure shouldn't leave the whole stage incomplete and block the export.
      progress.emit({ type: "step-progress", step: "tts", message: summary })
      progress.emit({ type: "step-complete", step: "tts" })
      progress.emit({ type: "step-skip", step: "word-timestamps" })
      console.warn(
        `[stage-run] ${label}: speech completed with ${geminiFailedItems.length} Gemini TTS gap(s)`
      )
      return
    }

    progress.emit({ type: "step-complete", step: "tts" })

    // Word timestamps come from OpenAI Whisper. Without an OpenAI key the step
    // is skipped (Studio shows it as unavailable) instead of saving an empty
    // version that reports the step as complete. Unlike the disabled case,
    // `speech.word_highlighting` stays on, so the preview keeps serving stored
    // timestamps — publishing without timings keeps only those whose audio
    // hash still matches, so the reader never highlights against the wrong audio.
    const wordHighlightingRequested = config.speech?.word_highlighting === true
    const hasWhisperKey = Boolean(openaiApiKey?.trim())
    const wordHighlightingEnabled = wordHighlightingRequested && hasWhisperKey
    let wordTimestampsByLang = new Map<string, Record<string, WordTimestampEntry>>()
    let timestampFailedByLang = new Map<string, SpeechFailedEntry[]>()
    if (wordHighlightingEnabled) {
      progress.emit({ type: "step-start", step: "word-timestamps" })
      const generatedWordTimestamps = await generateSpeechWordTimestamps({
        storage, scope: options.outputScope, statuses: capturedOutputs,
        label,
        bookDir,
        cacheDir,
        apiKey: openaiApiKey,
        outputLanguages,
        ttsResultsByLang,
        textByLanguage,
        concurrency: effectiveConcurrency,
        progress,
        onLog: appendWordTimestampsLog(storage, progress),
        signal: options.signal,
      })
      wordTimestampsByLang = generatedWordTimestamps.entriesByLanguage
      timestampFailedByLang = generatedWordTimestamps.failedByLanguage

    }
    const timingOutputs = wordHighlightingEnabled ? new Map(outputLanguages.map((lang) => [lang, {
      entries: wordTimestampsByLang.get(lang) ?? {}, generatedAt: new Date().toISOString(), failed: timestampFailedByLang.get(lang),
    } satisfies WordTimestampOutput])) : undefined
    publish(timingOutputs)

    const totalTimestampFailed = [...timestampFailedByLang.values()].reduce(
      (sum, items) => sum + items.length,
      0,
    )

    if (!wordHighlightingEnabled) {
      progress.emit({ type: "step-skip", step: "word-timestamps" })
      if (wordHighlightingRequested) {
        console.warn(`[stage-run] ${label}: word-level highlighting needs an OpenAI key (Whisper); skipping timestamp generation`)
      } else {
        console.log(`[stage-run] ${label}: word-level highlighting disabled; skipping timestamp generation`)
      }
    } else if (totalTimestampFailed > 0) {
      // Complete the step with gaps rather than erroring, mirroring the Gemini
      // TTS gap path above. The failures are persisted per-language in
      // tts-timestamps (`failed`) and surfaced in the Speech view, so a few
      // unspeakable entries (e.g. bare page numbers) don't flip the whole
      // stage to `error` and strand the user on the Speech landing page.
      const summary = `${totalTimestampFailed} word timestamp item(s) failed. Missing highlighting is marked in the Speech view — prune those items or regenerate them one by one.`
      console.warn(
        `[stage-run] ${label}: ${summary}\n` +
          [...timestampFailedByLang.entries()]
            .flatMap(([lang, items]) => items.map((i) => `${lang}/${i.textId}: ${i.error}`))
            .join("\n"),
      )
      progress.emit({ type: "step-progress", step: "word-timestamps", message: summary })
      progress.emit({ type: "step-complete", step: "word-timestamps" })
    } else {
      progress.emit({ type: "step-complete", step: "word-timestamps" })
    }

    console.log(`[stage-run] ${label}: speech complete`)
  } finally {
    endSpeechRun(label)
    storage.close()
  }
}

/** What each image pass reads. Segments and crops are made by the later passes
 * or by the user, and uploads by the user: meaningfulness judges, and
 * segmentation splits, only images that came from the PDF, and cropping adds
 * the segments. So a resumed pass (SPEC-0003 RAC-21) never prunes, segments or
 * crops what an earlier pass or the user produced. On a first extraction no
 * other image exists when each pass runs, so this selects every image. */
const PDF_IMAGE_SOURCES: ReadonlySet<string> = new Set(["page", "extract"])
const CROPPABLE_IMAGE_SOURCES: ReadonlySet<string> = new Set([...PDF_IMAGE_SOURCES, "segment"])
function pageImagesFrom(storage: Storage, pageId: string, sources: ReadonlySet<string>) {
  return storage.getPageImages(pageId, true).filter((image) => sources.has(image.storedAsset?.source ?? ""))
}

async function runFilterPass(
  label: string,
  pages: PageData[],
  storage: Storage,
  config: ReturnType<typeof buildStageRunnerImageClassifyConfig>,
  concurrency: number,
  results: Map<string, ImageClassificationOutput>,
  deps: PageFailureDeps,
  progress: StageRunProgress,
): Promise<void> {
  const total = pages.length
  let completed = 0
  progress.emit({ type: "step-start", step: "image-filtering" })
  await processWithConcurrency(
    pages,
    concurrency,
    async (page) => {
      try {
        const images = storage.getPageImages(page.pageId)
        const result = classifyPageImages(page.pageId, images, config)
        results.set(page.pageId, result)
        storage.putNodeData("image-filtering", page.pageId, result)
      } catch (err) {
        console.error(`[stage-run] ${label}: ${page.pageId} failed at image-filtering: ${toErrorMessage(err)}`)
        await reportPageFailure(deps, progress, "image-filtering", page.pageId, err)
      } finally {
        completed++
        progress.emit({
          type: "step-progress",
          step: "image-filtering",
          message: `${completed}/${total}`,
          page: completed,
          totalPages: total,
        })
      }
    },
    { runSignal: deps.runSignal, stopSignal: deps.stepController.signal, gate: deps.gate },
  )
  // Only mark the step done when it had no real failures of its own and wasn't
  // stopped. A spurious step-complete here would overwrite the per-page error in
  // the DB with "done", leaving the run failing with no step attributed.
  const failed = deps.failedPages.some((f) => f.step === "image-filtering")
  if (!failed && !deps.stepController.signal.aborted) {
    completeStep(progress, "image-filtering", [skipWarning(deps.skippedByStep, "image-filtering")])
  }
}

async function runMeaningfulnessPass(
  label: string,
  pages: PageData[],
  storage: Storage,
  config: MeaningfulnessConfig | null,
  model: ReturnType<typeof createLLMModel> | null,
  autoDedup: boolean,
  concurrency: number,
  results: Map<string, ImageClassificationOutput>,
  deps: PageFailureDeps,
  progress: StageRunProgress,
): Promise<void> {
  if (!config || !model) {
    if (autoDedup) {
      for (const page of pages) {
        const existing = results.get(page.pageId)
        if (!existing) continue
        const updated = dedupAutoFigureCandidatesInStorage(storage, page.pageId, existing)
        if (updated !== existing) results.set(page.pageId, updated)
      }
    }
    progress.emit({ type: "step-skip", step: "image-meaningfulness" })
    return
  }

  const total = pages.length
  let completed = 0
  progress.emit({ type: "step-start", step: "image-meaningfulness" })
  // Identical bytes on several pages are judged once: only the first copy
  // goes to the model, and its verdict is copied onto the others afterwards.
  const dedupPlan = buildHashDedupPlan(storage, pages, (pageId) => results.get(pageId), PDF_IMAGE_SOURCES)
  const judgedPages = new Set<string>()
  /** Judge one page's images that `include` accepts; false when the page failed (reported for a skip/stop decision). */
  const judgePage = async (page: PageData, include: (imageId: string) => boolean): Promise<boolean> => {
    const existing = results.get(page.pageId)!
    try {
      const fromPdf = new Set(pageImagesFrom(storage, page.pageId, PDF_IMAGE_SOURCES).map((image) => image.imageId))
      const unprunedImages = buildMeaningfulnessImages(storage, page.pageId, existing, (imageId) => fromPdf.has(imageId) && include(imageId))

      if (unprunedImages.length > 0) {
        const updated = await filterPageImageMeaningfulness(
          {
            pageId: page.pageId,
            pageImageBase64: storage.getPageImageBase64(page.pageId),
            pageText: page.text,
            images: unprunedImages,
          },
          existing,
          config,
          model,
        )
        results.set(page.pageId, updated)
        storage.putNodeData("image-filtering", page.pageId, updated)
      }
      return true
    } catch (err) {
      console.error(`[stage-run] ${label}: ${page.pageId} failed at image-meaningfulness: ${toErrorMessage(err)}`)
      await reportPageFailure(deps, progress, "image-meaningfulness", page.pageId, err)
      return false
    }
  }
  await processWithConcurrency(
    pages,
    concurrency,
    async (page) => {
    try {
      if (results.has(page.pageId) && await judgePage(page, sentInFirstRound(dedupPlan))) judgedPages.add(page.pageId)
    } finally {
      completed++
      progress.emit({
        type: "step-progress",
        step: "image-meaningfulness",
        message: `${completed}/${total}`,
        page: completed,
        totalPages: total,
      })
    }
    },
    { runSignal: deps.runSignal, stopSignal: deps.stepController.signal, gate: deps.gate },
  )
  if (!deps.stepController.signal.aborted) {
    const pageById = new Map(pages.map((page) => [page.pageId, page]))
    const settled = await settleHashDedup(
      dedupPlan,
      judgedPages,
      (pageId, imageIds) => deps.stepController.signal.aborted ? Promise.resolve(false) : judgePage(pageById.get(pageId)!, (id) => imageIds.has(id)),
      (id) => results.get(id),
    )
    // A stop decided during the orphan round settles nothing, like a stop during the first round.
    if (!deps.stepController.signal.aborted) {
      for (const [pageId, updated] of settled) {
        results.set(pageId, updated)
        storage.putNodeData("image-filtering", pageId, updated)
      }
    }
  }
  const failed = deps.failedPages.some((f) => f.step === "image-meaningfulness")
  if (!failed && !deps.stepController.signal.aborted) {
    completeStep(progress, "image-meaningfulness", [skipWarning(deps.skippedByStep, "image-meaningfulness")])
  }
}

async function runSegmentationPass(
  label: string,
  pages: PageData[],
  storage: Storage,
  config: SegmentationConfig | null,
  model: ReturnType<typeof createLLMModel> | null,
  concurrency: number,
  results: Map<string, ImageClassificationOutput>,
  progress: StageRunProgress,
  runSignal?: AbortSignal,
): Promise<void> {
  if (!config || !model) {
    progress.emit({ type: "step-skip", step: "image-segmentation" })
    return
  }

  const total = pages.length
  let completed = 0
  progress.emit({ type: "step-start", step: "image-segmentation" })
  await processWithConcurrency(pages, concurrency, async (page) => {
    const existing = results.get(page.pageId)
    if (!existing) {
      completed++
      progress.emit({
        type: "step-progress",
        step: "image-segmentation",
        message: `${completed}/${total}`,
        page: completed,
        totalPages: total,
      })
      return
    }
    try {
      const images = pageImagesFrom(storage, page.pageId, PDF_IMAGE_SOURCES)
      const unprunedIds = new Set(
        existing.images.filter((img) => !img.isPruned).map((img) => img.imageId)
      )
      const segMinSide = config.minSide
      const unprunedImages = images
        .filter((img) => unprunedIds.has(img.imageId))
        .filter((img) => segMinSide === undefined || Math.min(img.width, img.height) >= segMinSide)
        .map((img) => ({
          imageId: img.imageId,
          imageBase64: storage.getImageBase64(img.imageId),
          width: img.width,
          height: img.height,
        }))

      if (unprunedImages.length > 0) {
        const segmentationResult = await segmentPageImages(
          {
            pageId: page.pageId,
            pageImageBase64: storage.getPageImageBase64(page.pageId),
            images: unprunedImages,
          },
          config,
          model,
        )
        const segDims = new Map(images.map((img) => [img.imageId, { width: img.width, height: img.height }]))
        const applied = applySegmentation(
          segmentationResult,
          (imageId) => storage.getImageBase64(imageId),
          segDims,
        )
        const srcMeta = new Map(images.map((img) => [img.imageId, img]))
        // The page's record, its images and its list commit together. A resumed
        // run (SPEC-0003 RAC-21) skips a page that has the record, so a kill
        // must never leave the record without the rest. The shared list is
        // replaced only after the commit.
        const updated: ImageClassificationOutput = { ...existing, images: existing.images.map((entry) => ({ ...entry })) }
        storage.transaction(() => {
          const segVersion = storage.putNodeData("image-segmentation", page.pageId, segmentationResult)
          for (const seg of applied) {
            const src = srcMeta.get(seg.sourceImageId)
            const bounds = src?.bounds
              ? segmentBoundsOnPage(src.bounds, src.width, src.height, seg)
              : undefined
            storage.putSegmentedImage({
              sourceImageId: seg.sourceImageId,
              segmentIndex: seg.segmentIndex,
              pageId: page.pageId,
              version: segVersion,
              buffer: seg.buffer,
              width: seg.width,
              height: seg.height,
              bounds,
            })
            updated.images.push({
              imageId: getSegmentedImageId(seg.sourceImageId, seg.segmentIndex, segVersion),
              isPruned: false,
            })
          }
          if (applied.length > 0) {
            const segmentedSourceIds = new Set(applied.map((s) => s.sourceImageId))
            for (const sourceId of segmentedSourceIds) {
              const origEntry = updated.images.find((i) => i.imageId === sourceId)
              if (origEntry) {
                origEntry.isPruned = true
                origEntry.reason = "segmented"
              }
            }
            storage.putNodeData("image-filtering", page.pageId, updated)
          }
        })
        if (applied.length > 0) results.set(page.pageId, updated)
      }
    } catch (err) {
      if (isCancellation(err, [runSignal])) throw err
      console.error(`[stage-run] ${label}: image segmentation failed for ${page.pageId}: ${toErrorMessage(err)}`)
    } finally {
      completed++
      progress.emit({
        type: "step-progress",
        step: "image-segmentation",
        message: `${completed}/${total}`,
        page: completed,
        totalPages: total,
      })
    }
  }, { runSignal })
  if (runSignal?.aborted) return
  progress.emit({ type: "step-complete", step: "image-segmentation" })
}

async function runCroppingPass(
  label: string,
  pages: PageData[],
  storage: Storage,
  config: CroppingConfig | null,
  model: ReturnType<typeof createLLMModel> | null,
  concurrency: number,
  results: Map<string, ImageClassificationOutput>,
  progress: StageRunProgress,
  runSignal?: AbortSignal,
): Promise<void> {
  if (!config || !model) {
    progress.emit({ type: "step-skip", step: "image-cropping" })
    return
  }

  const total = pages.length
  let completed = 0
  progress.emit({ type: "step-start", step: "image-cropping" })
  await processWithConcurrency(pages, concurrency, async (page) => {
    const existing = results.get(page.pageId)
    if (!existing) {
      completed++
      progress.emit({
        type: "step-progress",
        step: "image-cropping",
        message: `${completed}/${total}`,
        page: completed,
        totalPages: total,
      })
      return
    }
    try {
      const images = pageImagesFrom(storage, page.pageId, CROPPABLE_IMAGE_SOURCES)
      const prunedIds = new Set(
        existing.images.filter((img) => img.isPruned).map((img) => img.imageId)
      )
      const unprunedImages = images
        .filter((img) => !prunedIds.has(img.imageId))
        .map((img) => ({
          imageId: img.imageId,
          imageBase64: storage.getImageBase64(img.imageId),
          width: img.width,
          height: img.height,
        }))

      if (unprunedImages.length > 0) {
        const croppingResult = await cropPageImages(
          {
            pageId: page.pageId,
            pageImageBase64: storage.getPageImageBase64(page.pageId),
            images: unprunedImages,
          },
          config,
          model,
        )
        const applied = applyCrops(
          croppingResult,
          (imageId) => storage.getImageBase64(imageId)
        )
        // One commit per page, as in the segmentation pass.
        const updated: ImageClassificationOutput = { ...existing, images: existing.images.map((entry) => ({ ...entry })) }
        storage.transaction(() => {
          const croppingVersion = storage.putNodeData("image-cropping", page.pageId, croppingResult)
          for (const crop of applied) {
            storage.putCroppedImage({
              imageId: crop.imageId,
              pageId: page.pageId,
              version: croppingVersion,
              buffer: crop.buffer,
              width: crop.width,
              height: crop.height,
            })
            const origEntry = updated.images.find((i) => i.imageId === crop.imageId)
            if (origEntry) {
              origEntry.isPruned = true
              origEntry.reason = "cropped"
            }
            updated.images.push({
              imageId: getCroppedImageId(crop.imageId, croppingVersion),
              isPruned: false,
            })
          }
          if (applied.length > 0) {
            storage.putNodeData("image-filtering", page.pageId, updated)
          }
        })
        if (applied.length > 0) results.set(page.pageId, updated)
      }
    } catch (err) {
      if (isCancellation(err, [runSignal])) throw err
      console.error(`[stage-run] ${label}: image cropping failed for ${page.pageId}: ${toErrorMessage(err)}`)
    } finally {
      completed++
      progress.emit({
        type: "step-progress",
        step: "image-cropping",
        message: `${completed}/${total}`,
        page: completed,
        totalPages: total,
      })
    }
  }, { runSignal })
  if (runSignal?.aborted) return
  progress.emit({ type: "step-complete", step: "image-cropping" })
}
