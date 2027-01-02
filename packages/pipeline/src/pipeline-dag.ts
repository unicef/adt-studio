import { setTimeout as sleep } from "node:timers/promises"
import { collectQuizPages } from "./quiz-generation.js"
import { putSourceNodeData, withSourceGenerationTracking, captureSourceGeneration, publishSourceGeneration } from "./source-generation-state.js"
import { reconcileSectioningIdentities } from "./sectioning-identity.js"
import { buildOutputSources, translatedDisplayEntries } from "./output-sources.js"
import { missingStoryboardInputMessage } from "./storyboard-coverage.js"
import { captureOutputReferences } from "./output-references.js"
import { publishSpeechOutput } from "@adt/storage"
import { readOutputCatalog } from "./output-catalog.js"
import { outputEvidence, inputSignature } from "./output-freshness.js"
import { reconcileTextCatalog, buildImageInventory } from "./catalog-reconciliation.js"
import { withBookWriter, withNewBookWriter, resolveBookPaths, recoverSectioningTransition, ExtractionAdmissionError, atomicBookFile } from "@adt/storage"
import { prepareExtractionAdmission, extractionOptionsFromConfig, assessmentSettingsFromConfig } from "./extraction-admission.js"
import { selectSectioningPages, assertSectioningIdentityHistory } from "./authored-output.js"
import { createSectionIdFactory, retireSectionIds } from "./section-ids.js"
import { reconcileSpeechInputs } from "./speech-inputs.js"
import { completeSectioning } from "./sectioning-lifecycle.js"
import { prepareAndAdmitStoryboardGeneration } from "./storyboard-generation-policy.js"
import { renderOrdinaryStoryboardPage } from "./storyboard-reuse.js"
import type { StoryboardInputSources } from "./storyboard-captured-inputs.js"
import { preparedStoryboardPageFailure, isStoryboardMissingPromptPreparation } from "./storyboard-context-preparation.js"
import { activeSectioningPages } from "./sectioning-window.js"
import { SectioningSafetyError } from "./sectioning-errors.js"
import { countPdfPages } from "@adt/pdf"
import fs from "node:fs"
import path from "node:path"
import { captureSectioningPrompts } from "./page-sectioning-prompts.js"
import yaml from "js-yaml"
import { createBookStorage } from "@adt/storage"
import { persistStepCompletion } from "./step-warnings.js"
import type { Storage, PageData } from "@adt/storage"
import {
  createLLMModel,
  createPromptEngine,
  capturePromptSources,
  capturePromptContexts,
  PromptInputUnavailableError,
  createRateLimiter,
  createTTSSynthesizer,
  createAzureTTSSynthesizer,
  createGeminiTTSSynthesizer,
  createElevenLabsTTSSynthesizer,
} from "@adt/llm"
import type { LLMModel, LlmLogEntry, LogLevel, TTSSynthesizer } from "@adt/llm"
import type {
  StepName,
  BookMetadata,
  BookSummaryOutput,
  GlossaryOutput,
  TextCatalogOutput,
  TextCatalogEntry,
  EasyReadOutput,
  SpeechFileEntry,
  TTSOutput,
  VoiceSlot,
  WebRenderingOutput,
  ReasoningEffort,
} from "@adt/types"
import { ImageClassificationOutput, PageSectioningOutput, isTtsExcluded, voiceSlotEntryId, PIPELINE } from "@adt/types"
import { extractPDF, figureExtractionFlags, resolveFigureExtractionMode } from "./pdf-extraction.js"
import {
  resolveFontsCacheDir,
  ensureBookGoogleFontsCached,
} from "./fonts-bundle.js"
import { extractMetadata, buildMetadataConfig } from "./metadata-extraction.js"
import { generateBookSummary, buildBookSummaryConfig } from "./book-summary.js"
import {
  BOOK_OUTLINE_ITEM,
  BOOK_OUTLINE_NODE,
  buildBookOutlineConfig,
  generateBookOutline,
  outlineContextForPage,
  readBookOutline,
} from "./book-outline.js"
import { buildBookOutlineEvidence } from "./book-outline-evidence.js"
import { readTypeScale } from "./type-scale.js"
import { PositionedTextOutput } from "@adt/types"
import {
  sectionPage,
  buildPageSectioningConfig,
} from "./page-sectioning.js"
import { classifyPageImages, buildImageClassifyConfig } from "./image-filtering.js"
import {
  buildMeaningfulnessImages,
  dedupAutoFigureCandidatesInStorage,
  filterPageImageMeaningfulness,
  buildHashDedupPlan,
  sentInFirstRound,
  settleHashDedup,
  buildMeaningfulnessConfig,
} from "./image-meaningfulness.js"
import { cropPageImages, applyCrops, buildCroppingConfig, getCroppedImageId } from "./image-cropping.js"
import { segmentPageImages, applySegmentation, segmentBoundsOnPage, buildSegmentationConfig, getSegmentedImageId } from "./image-segmentation.js"
import { renderPage } from "./web-rendering.js"
import { translatePageTree, buildTranslationConfig } from "./translation.js"
import { captionPageImages, buildCaptionConfig, collectCaptionImageIds, groupGlossaryImageIdsByPage } from "./image-captioning.js"
import { regenerateGlossaryPreservingEdits, buildGlossaryConfig } from "./glossary.js"
import {
  prepareGlossaryRun, captureGlossaryPromptInput, glossaryBackendFingerprint, glossaryGenerationRecipe,
  isGlossaryReusable, prepareGlossaryWork, publishGeneratedGlossary, retainReusedGlossary,
} from "./glossary-generation-evidence.js"
import { generateToc, buildTocGenerationConfig, captureTocPromptInput, prepareTocGeneration } from "./toc-generation.js"
import { tocBackendFingerprint, tocGenerationRecipe, reusableTocVersion, publishGeneratedToc, retainReusedToc } from "./toc-generation-evidence.js"
import { generateAllQuizzes, buildQuizGenerationConfig, captureQuizPromptInput } from "./quiz-generation.js"
import { assertQuizGenerationCapacity } from "./quiz-ids.js"
import { prepareQuizRun, planQuizRun, quizBackendFingerprint, publishQuizRun, retainQuizRun } from "./quiz-generation-evidence.js"
import { buildTextCatalog } from "./text-catalog.js"
import { buildEasyReadConfig, buildEasyReadSourceBlocks, createEmptyEasyReadOutput, generateEasyRead, flattenEasyReadEntries, isDeterministicEmptyEasyReadOutput } from "./easy-read.js"
import { retainedEasyRead } from "./retained-catalog.js"
import { translateCatalog, buildCatalogTranslationConfig, getTargetLanguages } from "./catalog-translation.js"
import {
  buildCoreTtsPreparationConfig,
  loadCoreTtsProfiles,
  resolveCoreTtsProfile,
  getCoreTtsPreparationLocales,
  prepareCoreTtsCatalog,
  getCoreTtsCatalog,
  buildCoreTtsSourceContext,
  getReadyCoreTtsEntries,
} from "./core-tts.js"
import { normalizeLocale, resolvePageDirection } from "./language-context.js"
import {
  loadVoicesConfig,
  loadSpeechInstructions,
  resolveSpeechVoice,
  resolveInstructions,
  resolveSpeechFormat,
  generateSpeechFile,
  buildTtsLogEntry,
  buildElevenLabsTtsLogParams,
  NO_SPEAKABLE_TEXT_REASON,
  findAdjacentSpeechText,
  elevenLabsVoiceSettingsFromConfig,
  classifyTtsError,
  elevenLabsTtsRetryDelayMs,
  openAiTtsRetryDelayMs,
  ELEVENLABS_TTS_MAX_CONCURRENCY,
  ELEVENLABS_TTS_MAX_RATE_LIMIT_RETRIES,
  OPENAI_TTS_MAX_RETRIES,
} from "./speech.js"
import { collectElementAudioTextIds } from "./element-audio-ids.js"
import { packageAdtWeb } from "./packaging/web.js"
import { processFixedLayoutPages, isFixedLayoutBook } from "./fixed-layout-rendering.js"
import { getRenderSectioning } from "./render-sectioning.js"
import { runAccessibilityAssessment } from "./accessibility-assessment.js"
import { sectioningConfigInputs } from "./generation-config.js"
import { loadBookConfig, loadBookConfigOverrides } from "./config.js"
import { nullProgress, type Progress } from "./progress.js"
import { processWithConcurrency, createSemaphore } from "./concurrency.js"
import { runPipelineDAG, type StepExecutor, type PipelineDAGResult } from "./dag.js"

const DEFAULT_METADATA_PAGES = 3

/**
 * Wrap a Progress so only step-progress and llm-log events pass through.
 * Used when delegating to functions (extractPDF, packageAdtWeb) that emit
 * their own step-start/step-complete — the DAG runner handles those.
 */
function progressOnly(p: Progress): Progress {
  return {
    emit: (e) => {
      if (e.type === "step-progress" || e.type === "llm-log") {
        p.emit(e)
      }
    },
  }
}

export interface FullPipelineOptions {
  signal?: AbortSignal
  label: string
  pdfPath: string
  booksRoot: string
  startPage?: number
  endPage?: number
  concurrency?: number
  configPath?: string
  promptsDir: string
  templatesDir: string
  cacheDir?: string
  logLevel?: LogLevel
  /** Path to config directory (voices.yaml, speech_instructions.yaml). */
  configDir?: string
  /** Path to the ADT runner assets directory (assets/adt/). */
  webAssetsDir?: string
  azureSpeechKey?: string
  azureSpeechRegion?: string
  geminiApiKey?: string
  elevenLabsApiKey?: string
}

/** CLI intentionally consumes no style-guide content, including when a guide
 * is configured. This preserves its existing render context; it does not mean
 * filesystem absence and is not the API's book/uploaded/bundled resolver. */
function cliStoryboardInputSources(promptsDir: string, templatesDir: string): StoryboardInputSources {
  return { promptsDir, templatesDir, resolveStyleguide: () => undefined }
}

/**
 * Run the full pipeline using the DAG runner.
 *
 * Run the full pipeline using the DAG runner for CLI use.
 */
export async function runFullPipeline(options: FullPipelineOptions, progress: Progress = nullProgress): Promise<PipelineDAGResult> {
  const { bookDir } = resolveBookPaths(options.label, options.booksRoot)
  const existing = fs.existsSync(bookDir)
  if (!existing) {
    // Diagnose an unusable source before reserving a new label. Admission still
    // re-reads the PDF under the writer and validates its complete input/window.
    try {
      if (countPdfPages(fs.readFileSync(options.pdfPath)) < 1) throw new Error("Empty PDF")
    } catch { throw new ExtractionAdmissionError("EXTRACTION_INPUT_INVALID") }
  }
  const admit = existing ? withBookWriter : withNewBookWriter
  return admit(bookDir, async () => {
    options.signal?.throwIfAborted()
    recoverSectioningTransition(bookDir)
    const config = loadBookConfig(options.label, options.booksRoot, options.configPath)
    const admission = prepareExtractionAdmission(bookDir, {
      ...extractionOptionsFromConfig(options.pdfPath, config),
      startPage: options.startPage ?? config.start_page,
      endPage: options.endPage ?? config.end_page,
    })
    // Expanded existing-book resume is owned by SPEC-0010, not this increment.
    if (admission.outcome === "reused" || "fromStage" in options || "toStage" in options) {
      throw new ExtractionAdmissionError("UNSAFE_RESUME_UNAVAILABLE")
    }
    if (options.startPage !== undefined || options.endPage !== undefined) {
      // Only an admitted fresh run may persist its CLI window. Shared readers,
      // publication guards and later app opens must see the extracted scope too.
      // Admission has already validated the PDF bounds and mandatory part range.
      atomicBookFile(path.join(bookDir, "config.yaml"), yaml.dump({
        ...loadBookConfigOverrides(options.label, options.booksRoot),
        start_page: admission.inputs.startPage,
        end_page: admission.inputs.endPage,
      }))
    }
    return runAdmittedFullPipeline(options, progress)
  })
}

async function runAdmittedFullPipeline(
  options: FullPipelineOptions,
  progress: Progress = nullProgress,
): Promise<PipelineDAGResult> {
  const {
    label,
    pdfPath,
    booksRoot,
    startPage,
    endPage,
    configPath,
    promptsDir,
    templatesDir,
    logLevel,
  } = options

  if (!fs.existsSync(pdfPath)) {
    throw new Error(`PDF not found: ${pdfPath}`)
  }

  const storage = createBookStorage(label, booksRoot)
  // All entity publications share this final cancellation check, including
  // helpers and providers that finish after abort. Telemetry can still record
  // the interrupted step; owned in-flight work drains before close below.
  // Preserve the book-backed storage identity used by extraction admission.
  const putNodeData = storage.putNodeData
  storage.putNodeData = (...args) => {
    options.signal?.throwIfAborted()
    return putNodeData(...args)
  }

  // SPEC-0010 extraction snapshots source bytes only after admission. Scoped
  // reruns never copy an external PDF over the retained source.
  const bookDir = path.join(booksRoot, label)

  try {
    const config = loadBookConfig(label, booksRoot, configPath)
    const cacheDir = options.cacheDir ?? path.join(path.resolve(booksRoot), label, ".cache")
    const promptEngine = createPromptEngine([path.join(bookDir, "prompts"), promptsDir], { basePromptModelId: config.base_prompt_model })
    const rateLimiter = config.rate_limit
      ? createRateLimiter(config.rate_limit.requests_per_minute)
      : undefined
    const effectiveConcurrency = options.concurrency ?? config.concurrency ?? 32
    const processItems = <T>(items: T[], concurrency: number, run: (item: T) => Promise<void>) =>
      processWithConcurrency(items, concurrency, run, options.signal)

    // LLM log handler: write to storage and emit event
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

    // Shared model cache — avoids duplicates for same modelId
    const modelCache = new Map<string, LLMModel>()
    const getModel = (modelId: string, reasoningEffort?: ReasoningEffort): LLMModel => {
      const key = `${modelId}|${reasoningEffort ?? ""}`
      let model = modelCache.get(key)
      if (!model) {
        model = createLLMModel({ modelId, cacheDir, promptEngine, rateLimiter, logLevel, onLog: onLlmLog, reasoningEffort, signal: options.signal })
        modelCache.set(key, model)
      }
      return model
    }

    // Build all step configs upfront
    const metadataConfig = buildMetadataConfig(config)
    const bookOutlineConfig = buildBookOutlineConfig(config)
    const pageSectioningConfig = buildPageSectioningConfig(config)
    const imageClassifyConfig = buildImageClassifyConfig(config)
    const meaningfulnessConfig = buildMeaningfulnessConfig(config)
    const segmentationConfig = buildSegmentationConfig(config)
    const croppingConfig = buildCroppingConfig(config)
    const captionConfig = buildCaptionConfig(config)

    // Build executors
    const executors = new Map<StepName, StepExecutor>()

    // ── Extract stage ───────────────────────────────────────────

    executors.set("extract", async (p) => {
      await extractPDF(
        {
          pdfPath,
          startPage: startPage ?? config.start_page,
          endPage: endPage ?? config.end_page,
          spreadMode: config.spread_mode,
          spreadPairs: config.spread_pairs,
          ...figureExtractionFlags(config),
          removeWatermarks: config.remove_watermarks === true,
          // Gates the positioned-text pipeline (fixed-layout rendering is its
          // only consumer). Must match stage-runner so re-runs are consistent.
          fixedLayout: isFixedLayoutBook(config),
          fontsCacheDir: resolveFontsCacheDir(booksRoot),
          assessmentSettings: assessmentSettingsFromConfig(config),
          signal: options.signal,
        },
        storage,
        progressOnly(p),
      )
    })

    executors.set("metadata", async (p) => {
      const pages = storage.getPages()
      const metadataPages = pages.slice(0, DEFAULT_METADATA_PAGES)
      const pageInputs = metadataPages.map((page) => ({
        pageNumber: page.pageNumber,
        text: page.text,
        imageBase64: storage.getPageImageBase64(page.pageId),
      }))
      // SPEC-0011: before any provider call, read this operation's prompt's static
      // dependencies once (the selected file and its literal include targets, never
      // the whole namespace). A static closure renders from these bytes; a missing
      // or unreadable one fails typed. A render-time (dynamic) target keeps the
      // existing live render.
      const reasoningEffort = config.metadata?.reasoning_effort ?? config.default_reasoning_effort
      let metadataPrompt: Awaited<ReturnType<typeof capturePromptContexts>>
      try {
        metadataPrompt = await capturePromptContexts([path.join(bookDir, "prompts"), promptsDir], {
          requests: [{ name: metadataConfig.promptName, modelId: metadataConfig.modelId }], evaluations: [], basePromptModelId: config.base_prompt_model })
      } catch (cause) {
        throw new PromptInputUnavailableError(metadataConfig.promptName, "unreadable", { cause })
      }
      const [metadataRequest] = metadataPrompt.requests
      if (!metadataRequest?.resolved || metadataRequest.missing.length > 0) throw new PromptInputUnavailableError(metadataRequest?.missing[0] ?? metadataConfig.promptName, "missing")
      const model = metadataRequest.dynamic ? getModel(metadataConfig.modelId, reasoningEffort)
        : createLLMModel({ modelId: metadataConfig.modelId, cacheDir, promptEngine: createPromptEngine(metadataPrompt), rateLimiter, logLevel, onLog: onLlmLog, reasoningEffort, signal: options.signal })
      const result = await extractMetadata(pageInputs, metadataConfig, model)
      storage.putNodeData("metadata", "book", result)
    })

    executors.set("book-summary", async () => {
      const pages = storage.getPages()
      const summaryPages = pages.map((page) => ({
        pageNumber: page.pageNumber,
        text: page.text,
      }))
      // Resolve the language from the metadata step (book-summary depends on it)
      // so the summary is written in the book's actual language, not English.
      const bookSummaryConfig = buildBookSummaryConfig(config, getLanguage(storage, config))
      const model = getModel(bookSummaryConfig.modelId, config.book_summary?.reasoning_effort ?? config.default_reasoning_effort)
      const result = await generateBookSummary(summaryPages, bookSummaryConfig, model)
      storage.putNodeData("book-summary", "book", result)
    })

    executors.set("book-outline", async () => {
      const pages = storage.getPages()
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
      const model = getModel(bookOutlineConfig.modelId, config.book_outline?.reasoning_effort ?? config.default_reasoning_effort)
      const result = await generateBookOutline(evidence, bookOutlineConfig, model)
      storage.putNodeData(BOOK_OUTLINE_NODE, BOOK_OUTLINE_ITEM, result)
    })

    executors.set("image-filtering", async (p) => {
      const pages = storage.getPages()
      const totalPages = pages.length
      const classifyConfig = {
        ...imageClassifyConfig,
        getImageBytes: (imageId: string) =>
          Buffer.from(storage.getImageBase64(imageId), "base64"),
      }
      await processItems(pages, effectiveConcurrency, async (page) => {
        const images = storage.getPageImages(page.pageId)
        const result = classifyPageImages(page.pageId, images, classifyConfig)
        storage.putNodeData("image-filtering", page.pageId, result)
        p.emit({
          type: "step-progress",
          step: "image-filtering",
          message: page.pageId,
          page: pages.indexOf(page) + 1,
          totalPages,
        })
      })
    })

    executors.set("image-segmentation", async (p) => {
      if (!segmentationConfig) return
      const model = getModel(segmentationConfig.modelId, config.image_segmentation?.reasoning_effort ?? config.default_reasoning_effort)
      const pages = storage.getPages()
      const totalPages = pages.length
      await processItems(pages, effectiveConcurrency, async (page) => {
        const classRow = storage.getLatestNodeData("image-filtering", page.pageId)
        if (!classRow) return
        const imageClassification = classRow.data as ImageClassificationOutput
        const unprunedImageIds = new Set(
          imageClassification.images.filter((img) => !img.isPruned).map((img) => img.imageId)
        )
        const allImages = storage.getPageImages(page.pageId)
        const segMinSide = segmentationConfig.minSide
        const unprunedImages = allImages
          .filter((img) => unprunedImageIds.has(img.imageId))
          .filter((img) => segMinSide === undefined || Math.min(img.width, img.height) >= segMinSide)
          .map((img) => ({
            imageId: img.imageId,
            imageBase64: storage.getImageBase64(img.imageId),
            width: img.width,
            height: img.height,
          }))
        if (unprunedImages.length > 0) {
          try {
            const pageImageBase64 = storage.getPageImageBase64(page.pageId)
            const segmentationResult = await segmentPageImages(
              { pageId: page.pageId, pageImageBase64, images: unprunedImages },
              segmentationConfig,
              model,
            )
            const segVersion = storage.putNodeData("image-segmentation", page.pageId, segmentationResult)
            const segDims = new Map(allImages.map((img) => [img.imageId, { width: img.width, height: img.height }]))
            const applied = applySegmentation(
              segmentationResult,
              (imageId) => storage.getImageBase64(imageId),
              segDims,
            )
            const srcMeta = new Map(allImages.map((img) => [img.imageId, img]))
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
              const segImageId = getSegmentedImageId(seg.sourceImageId, seg.segmentIndex, segVersion)
              imageClassification.images.push({
                imageId: segImageId,
                isPruned: false,
              })
            }
            // Mark segmented originals as pruned
            if (applied.length > 0) {
              const segmentedSourceIds = new Set(applied.map((s) => s.sourceImageId))
              for (const sourceId of segmentedSourceIds) {
                const origEntry = imageClassification.images.find((i) => i.imageId === sourceId)
                if (origEntry) {
                  origEntry.isPruned = true
                  origEntry.reason = "segmented"
                }
              }
              storage.putNodeData("image-filtering", page.pageId, imageClassification)
            }
          } catch (err) {
            console.warn(
              `[image-segmentation] Failed for ${page.pageId}:`,
              err instanceof Error ? err.message : err
            )
          }
        }
        p.emit({
          type: "step-progress",
          step: "image-segmentation",
          message: page.pageId,
          page: pages.indexOf(page) + 1,
          totalPages,
        })
      })
    })

    executors.set("image-meaningfulness", async (p) => {
      const pages = storage.getPages()
      const totalPages = pages.length
      if (!meaningfulnessConfig) {
        if (resolveFigureExtractionMode(config) === "auto") {
          for (const page of pages) {
            const classRow = storage.getLatestNodeData("image-filtering", page.pageId)
            if (!classRow) continue
            dedupAutoFigureCandidatesInStorage(
              storage, page.pageId, classRow.data as ImageClassificationOutput,
            )
          }
        }
        return
      }
      const model = getModel(meaningfulnessConfig.modelId, config.image_meaningfulness?.reasoning_effort ?? config.default_reasoning_effort)
      const classificationOf = (pageId: string) =>
        storage.getLatestNodeData("image-filtering", pageId)?.data as ImageClassificationOutput | undefined
      // Identical bytes on several pages are judged once; see planHashDedup.
      const dedupPlan = buildHashDedupPlan(storage, pages, classificationOf)
      const judgedPages = new Set<string>()
      const judgePage = async (page: { pageId: string; text: string }, include: (imageId: string) => boolean) => {
        options.signal?.throwIfAborted()
        let imageResult = classificationOf(page.pageId)!
        const unprunedImages = buildMeaningfulnessImages(storage, page.pageId, imageResult, include)
        if (unprunedImages.length > 0) {
          const pageImageBase64 = storage.getPageImageBase64(page.pageId)
          imageResult = await filterPageImageMeaningfulness(
            {
              pageId: page.pageId,
              pageImageBase64,
              pageText: page.text,
              images: unprunedImages,
            },
            imageResult,
            meaningfulnessConfig,
            model,
          )
          storage.putNodeData("image-filtering", page.pageId, imageResult)
        }
      }
      await processItems(pages, effectiveConcurrency, async (page) => {
        if (!classificationOf(page.pageId)) return
        await judgePage(page, sentInFirstRound(dedupPlan))
        judgedPages.add(page.pageId)
        p.emit({
          type: "step-progress",
          step: "image-meaningfulness",
          message: page.pageId,
          page: pages.indexOf(page) + 1,
          totalPages,
        })
      })
      // Settled only once every page finished: a page failure fails the step
      // here, and settling while other pages are still in flight would race them.
      const pageById = new Map(pages.map((page) => [page.pageId, page]))
      const settled = await settleHashDedup(
        dedupPlan,
        judgedPages,
        async (pageId, imageIds) => {
          await judgePage(pageById.get(pageId)!, (id) => imageIds.has(id))
          return true
        },
        classificationOf,
      )
      for (const [pageId, updated] of settled) storage.putNodeData("image-filtering", pageId, updated)
    })

    executors.set("image-cropping", async (p) => {
      if (!croppingConfig) return
      const model = getModel(croppingConfig.modelId, config.image_cropping?.reasoning_effort ?? config.default_reasoning_effort)
      const pages = storage.getPages()
      const totalPages = pages.length
      await processItems(pages, effectiveConcurrency, async (page) => {
        const classRow = storage.getLatestNodeData("image-filtering", page.pageId)
        if (!classRow) return
        const imageClassification = classRow.data as ImageClassificationOutput
        const prunedImageIds = new Set(
          imageClassification.images.filter((img) => img.isPruned).map((img) => img.imageId)
        )
        const allImages = storage.getPageImages(page.pageId)
        const unprunedImages = allImages
          .filter((img) => !prunedImageIds.has(img.imageId))
          .map((img) => ({
            imageId: img.imageId,
            imageBase64: storage.getImageBase64(img.imageId),
            width: img.width,
            height: img.height,
          }))
        if (unprunedImages.length > 0) {
          const pageImageBase64 = storage.getPageImageBase64(page.pageId)
          const croppingResult = await cropPageImages(
            { pageId: page.pageId, pageImageBase64, images: unprunedImages },
            croppingConfig,
            model,
          )
          const croppingVersion = storage.putNodeData("image-cropping", page.pageId, croppingResult)
          const applied = applyCrops(
            croppingResult,
            (imageId) => storage.getImageBase64(imageId),
          )
          for (const crop of applied) {
            storage.putCroppedImage({
              imageId: crop.imageId,
              pageId: page.pageId,
              version: croppingVersion,
              buffer: crop.buffer,
              width: crop.width,
              height: crop.height,
            })
            const origEntry = imageClassification.images.find((i) => i.imageId === crop.imageId)
            if (origEntry) {
              origEntry.isPruned = true
              origEntry.reason = "cropped"
            }
            imageClassification.images.push({
              imageId: getCroppedImageId(crop.imageId, croppingVersion),
              isPruned: false,
            })
          }
          if (applied.length > 0) {
            storage.putNodeData("image-filtering", page.pageId, imageClassification)
          }
        }
        p.emit({
          type: "step-progress",
          step: "image-cropping",
          message: page.pageId,
          page: pages.indexOf(page) + 1,
          totalPages,
        })
      })
    })

    // ── Sectioning stage ─────────────────────────────────────────

    const isFixedLayout = isFixedLayoutBook(config)

    const publishedSectioningPages: string[] = []
    executors.set("page-sectioning", async (p) => {
      const sectioningPages = activeSectioningPages(storage, config, bookDir)
      const selected = selectSectioningPages(storage, sectioningPages, {})
      if (!selected.length) return
      assertSectioningIdentityHistory(storage, { fromStage: "sectioning", toStage: "sectioning" }, selected)
      const previousSectioning = new Map(selected.map((page) => [page.pageId, storage.getLatestNodeData("page-sectioning", page.pageId)]))
      const bookOutline = readBookOutline(storage)
      const metadata = storage.getLatestNodeData("metadata", "book")?.data as BookMetadata | null
      const translationConfig = buildTranslationConfig(config, metadata?.language_code ?? null)
      // SPEC-0011: capture this operation's prompt bytes once, before any
      // provider call, so a prompt saved mid-operation reaches the next run.
      const requests = [
        { name: pageSectioningConfig.promptName, modelId: pageSectioningConfig.modelId },
        ...(pageSectioningConfig.maxRefinements > 0 ? [{ name: pageSectioningConfig.refinementPromptName, modelId: pageSectioningConfig.modelId }] : []),
        ...(translationConfig ? [{ name: translationConfig.promptName, modelId: translationConfig.modelId }] : []),
      ]
      let captured: ReturnType<typeof capturePromptSources>
      try {
        // D: the same capture as the stage admission; read-only (no migration from the CLI), and a
        // diverged family refuses here, before any provider call.
        captured = captureSectioningPrompts(bookDir, label, promptsDir, requests, config.base_prompt_model).capture
      } catch (cause) {
        if (cause instanceof PromptInputUnavailableError && cause.reason === "legacy-diverged") throw cause
        throw new PromptInputUnavailableError(requests.map((request) => request.name).join(", "), "unreadable", { cause })
      }
      const unresolved = captured.requests.find((request) => !request.resolved || request.missing.length > 0)
      if (unresolved) throw new PromptInputUnavailableError(unresolved.missing[0] ?? unresolved.name, "missing")
      const operationEngine = createPromptEngine(captured)
      const operationModel = (modelId: string, reasoningEffort?: ReasoningEffort): LLMModel =>
        createLLMModel({ modelId, cacheDir, promptEngine: operationEngine, rateLimiter, logLevel, onLog: onLlmLog, reasoningEffort, signal: options.signal })
      const model = operationModel(pageSectioningConfig.modelId, config.page_sectioning?.reasoning_effort ?? config.default_reasoning_effort)
      const translationModel = translationConfig
        ? operationModel(translationConfig.modelId, config.translation?.reasoning_effort ?? config.default_reasoning_effort) : undefined
      await processItems(selected, effectiveConcurrency, async (page) => {
        options.signal?.throwIfAborted()
        const row = storage.getLatestNodeData("image-filtering", page.pageId)
        const classification = row?.data as ImageClassificationOutput | undefined
        const imageIds = classification ? classification.images.filter((image) => !image.isPruned).map((image) => image.imageId)
          : storage.getPageImages(page.pageId).map((image) => image.imageId)
        const draft = await sectionPage({ pageId: page.pageId, pageNumber: page.pageNumber, text: page.text,
          imageBase64: storage.getPageImageBase64(page.pageId),
          availableImages: imageIds.map((imageId) => ({ imageId, imageBase64: storage.getImageBase64(imageId) })),
          outline: outlineContextForPage(bookOutline, page.pageId),
          pageDirection: resolvePageDirection(getLanguage(storage, config), config.output_languages),
        }, pageSectioningConfig, model)
        options.signal?.throwIfAborted()
        // A page is the publication unit, including optional translation.
        // Deferring publication to the dependent DAG step loses completed pages
        // whenever a later generation fails and that step is skipped.
        const pageId = page.pageId
        const result = translationConfig && translationModel
          ? await translatePageTree(pageId, draft, translationConfig, translationModel) : draft
        options.signal?.throwIfAborted()
        withSourceGenerationTracking(storage, () => {
          const previous = previousSectioning.get(pageId)
          if ((storage.getLatestNodeData("page-sectioning", pageId)?.version ?? 0) !== (previous?.version ?? 0)
            || JSON.stringify(sectioningConfigInputs(loadBookConfig(label, booksRoot, configPath))) !== JSON.stringify(sectioningConfigInputs(config))
            || JSON.stringify(activeSectioningPages(storage, config, bookDir)) !== JSON.stringify(sectioningPages)) {
            throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Sectioning inputs changed during generation; previous output is kept.")
          }
          const reconciled = reconcileSectioningIdentities(storage, pageId, result)
          const active = new Set(reconciled.sections.map(section => section.sectionId))
          const old = previous?.data as PageSectioningOutput | undefined
          retireSectionIds(storage, (old?.sections ?? []).flatMap((section) => section.sectionId && !active.has(section.sectionId) ? [section.sectionId] : []))
          putSourceNodeData(storage, "page-sectioning", pageId, { ...reconciled, source: "ai" })
          reconcileTextCatalog(storage)
        }, [pageId])
        publishedSectioningPages.push(pageId)
        p.emit({ type: "step-progress", step: "page-sectioning", message: pageId,
          page: publishedSectioningPages.length, totalPages: selected.length })
      })
    })

    executors.set("translation", async (p) => {
      // Preserve the shared DAG completion step. Each page's translation is
      // already committed with its Sectioning; a failed stage stays incomplete.
      for (const pageId of publishedSectioningPages) {
        p.emit({ type: "step-progress", step: "translation", message: pageId })
      }
      options.signal?.throwIfAborted()
      completeSectioning(label, booksRoot, config, configPath)
    })

    executors.set("web-rendering", async (p) => {
      options.signal?.throwIfAborted()
      // The reuse policy composes each recipe with the CLI's own model policy:
      // the default provider registry, environment credentials (none passed)
      // and this run's cache directory. It grants no consent or authority.
      const operation = await prepareAndAdmitStoryboardGeneration({
        storage, label, booksDir: booksRoot, configPath, inputSources: cliStoryboardInputSources(promptsDir, templatesDir),
        mode: "cli", signal: options.signal, enablePromptPhases: true, cacheDir,
        prepareFonts: signal => ensureBookGoogleFontsCached(storage, resolveFontsCacheDir(booksRoot), { signal }),
      })
      let executionFailed = false
      try {
        const { publication } = operation
        const renderingStorage = publication.storage
        const admittedConfig = publication.captured.config
        if (!publication.work.length) {
          publication.publish()
          return
        }
        const unavailable: string[] = []
        const markUnavailable = (pageId: string) => {
          if (!unavailable.includes(pageId)) unavailable.push(pageId)
          p.emit({ type: "step-progress", step: "web-rendering", message: missingStoryboardInputMessage([pageId]) })
        }
        if (isFixedLayoutBook(admittedConfig)) {
          const targets = publication.work.map(page => page.pageId)
          await processFixedLayoutPages(operation.generation.fixedStorage(renderingStorage), `/api/books/${label}/images`, targets, {
            signal: options.signal,
            beforePage: (id) => {
              // Captures the page's fixed recipe for acceptance at publication.
              try { operation.generation.prepare(id); return true }
              catch (error) {
                if (!(error instanceof SectioningSafetyError) || error.code !== "STORYBOARD_PAGE_INPUT_MISSING") throw error
                markUnavailable(id)
                return false
              }
            },
            onPage: (id) => { options.signal?.throwIfAborted(); publication.publishPage(id) },
            onUnavailable: markUnavailable,
          })
          options.signal?.throwIfAborted()
          publication.publish()
          if (unavailable.length) throw new Error(missingStoryboardInputMessage(unavailable))
          p.emit({ type: "step-progress", step: "web-rendering", message: "fixed-layout pages" })
          return
        }

        const { promptEngine, templateEngine } = operation.generation.dependencies
        const pages = renderingStorage.getPages()
        await processItems(pages, options.concurrency ?? admittedConfig.concurrency ?? 32, async (page) => {
          options.signal?.throwIfAborted()
          type Prepared = ReturnType<typeof operation.generation.prepare>
          let generated: Prepared & { captured: Extract<Prepared["captured"], { kind: "reflowable" }> }
          let phaseAttempt: ReturnType<typeof operation.beginPageAttempt>
          let pageModel: (modelId: string, engine?: typeof promptEngine, assertActive?: () => void) => LLMModel
          try {
            // The facade prepares the common held input and this page's recipe
            // capture together; publication accepts only a prepared page.
            const candidate = operation.generation.prepare(page.pageId)
            if (candidate.captured.kind !== "reflowable") throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Rendering layout changed.")
            generated = { ...candidate, captured: candidate.captured }
            const session = candidate.session
            const fallbackModels = new Map<string, LLMModel>()
            // The CLI's ordinary cache directory, rate limiter, credentials and
            // log forwarding, read and written through this page's accepted-cache
            // session. Phase models keep their own authority; only fallback
            // models are memoized, and only within this page's session.
            pageModel = (modelId, engine = promptEngine, assertActive) => {
              if (!assertActive && fallbackModels.has(modelId)) return fallbackModels.get(modelId)!
              const model = createLLMModel({ modelId, cacheDir, promptEngine: engine, assertActive, cacheAccess: session.cache,
                rateLimiter, logLevel, onLog: onLlmLog, signal: options.signal })
              if (!assertActive) fallbackModels.set(modelId, model)
              return model
            }
            phaseAttempt = operation.beginPageAttempt(page.pageId, pageModel, options.signal)
          } catch (error) {
            options.signal?.throwIfAborted()
            if (!(error instanceof SectioningSafetyError) || error.code !== "STORYBOARD_PAGE_INPUT_MISSING") throw error
            const prepared = preparedStoryboardPageFailure(publication.admission, page.pageId)
            if (prepared === error && !isStoryboardMissingPromptPreparation(error)
              && !(error.cause instanceof SectioningSafetyError && error.cause.code === "STORYBOARD_PAGE_INPUT_MISSING")) throw error
            markUnavailable(page.pageId)
            return
          }
          try {
            const { captured } = generated
            const renderOptions = { signal: options.signal, phaseModel: phaseAttempt.phaseModel }
            // Only an admitted effectively generated page may reuse accepted
            // owners. The CLI carries no consent or instructions; the CLI's
            // existing absent visual review and empty guide remain unchanged.
            const mayReuse = !publication.layoutSwitch && publication.admission.snapshot.pages
              .find(item => item.pageId === page.pageId)?.classification === "ai"
            const result: Awaited<ReturnType<typeof renderOrdinaryStoryboardPage>> = mayReuse
              ? await renderOrdinaryStoryboardPage({ recipe: captured.recipe, rendering: generated.rendering,
                renderingVersion: generated.renderingVersion, evidence: generated.evidence,
                uncertifiedSectionIds: generated.uncertifiedSectionIds }, phaseAttempt.input, captured.resolveConfig,
                pageModel, templateEngine, undefined, renderOptions)
              : { rendering: await renderPage(phaseAttempt.input, captured.resolveConfig, pageModel, templateEngine, undefined, renderOptions),
                reused: false, retainedSectionIds: [] }
            phaseAttempt.complete()
            options.signal?.throwIfAborted()
            renderingStorage.putNodeData("web-rendering", page.pageId, result.rendering)
            // Only owners rendered by this attempt are refreshed; a retained
            // accepted owner is never relabeled as newly generated.
            publication.publishPage(page.pageId, result.rendering.sections.flatMap(section =>
              section.sectionId && !result.retainedSectionIds.includes(section.sectionId) ? [section.sectionId] : []))
            p.emit({ type: "step-progress", step: "web-rendering", message: page.pageId,
              page: pages.indexOf(page) + 1, totalPages: pages.length })
          } finally { phaseAttempt.revoke() }
        })
        options.signal?.throwIfAborted()
        publication.publish()
        if (unavailable.length) throw new Error(missingStoryboardInputMessage(unavailable))
      } catch (error) {
        executionFailed = true
        throw error
      } finally {
        if (executionFailed) {
          // Cleanup must run, but cannot replace the original refusal or
          // cancellation with a secondary resource-release error.
          try { operation.dispose() } catch { /* preserve primary failure */ }
        } else operation.dispose()
      }
    })

    // ── Quizzes stage ───────────────────────────────────────────

    executors.set("quiz-generation", async (p) => {
      // SPEC-0001 B6.5 item 10: this generation operation reads its configuration at its own
      // admission, not the pipeline's, and uses it for its requests and its receipt.
      const config = loadBookConfig(label, booksRoot, configPath)
      const language = getLanguage(storage, config)
      const quizConfig = buildQuizGenerationConfig(config, language)
      if (!quizConfig) return
      const reasoningEffort = config.quiz_generation?.reasoning_effort ?? config.default_reasoning_effort
      const quizPages = collectQuizPages(storage)
      const sourceReceipt = captureSourceGeneration(storage, "quiz-generation", { quiz: quizConfig })
      // SPEC-0001 B6: the same units, recipe and receipts as the API runner.
      // This adds no CLI preservation or resume guarantee.
      const prepared = prepareQuizRun(storage, quizPages, quizConfig)
      const needsPrompt = prepared.units.some((unit) => !unit.protected)
      const prompt = needsPrompt ? captureQuizPromptInput(config, quizConfig, { book: path.join(bookDir, "prompts"), prompts: promptsDir }) : undefined
      const plan = planQuizRun(storage, prepared, { config: quizConfig, prompt: prompt?.input,
        backend: needsPrompt ? quizBackendFingerprint({ modelId: quizConfig.modelId, reasoningEffort }) : undefined })
      const completeOutput = prepared.protectedPageGroups.length === 0
      if (!plan.publish) {
        retainQuizRun(storage, sourceReceipt, plan, completeOutput)
        return
      }
      if (plan.work.length === 0) {
        publishQuizRun(storage, sourceReceipt, plan, {
          generatedAt: new Date().toISOString(), language: quizConfig.language,
          pagesPerQuiz: quizConfig.pagesPerQuiz, quizzes: [],
        }, completeOutput)
        return
      }
      assertQuizGenerationCapacity(storage, plan.work.length)
      const model = prompt
        ? createLLMModel({ modelId: quizConfig.modelId, cacheDir, promptEngine: prompt.engine, rateLimiter, logLevel, onLog: onLlmLog, reasoningEffort, signal: options.signal })
        : getModel(quizConfig.modelId, reasoningEffort)
      const result = await generateAllQuizzes(quizPages, quizConfig, model, {
        concurrency: effectiveConcurrency,
        protectedPageGroups: prepared.protectedPageGroups,
        batches: plan.work.map((unit) => unit.batch),
        onQuizComplete: (completed, total) => {
          p.emit({
            type: "step-progress",
            step: "quiz-generation",
            message: `${completed}/${total}`,
            page: completed,
            totalPages: total,
          })
        },
      })
      publishQuizRun(storage, sourceReceipt, plan, result, completeOutput)
    })

    // ── Captions stage ──────────────────────────────────────────

    executors.set("image-captioning", async (p) => {
      const language = getLanguage(storage, config)
      const model = getModel(captionConfig.modelId, config.image_captioning?.reasoning_effort ?? config.default_reasoning_effort)
      const summaryRow = storage.getLatestNodeData("book-summary", "book")
      const bookSummary = (summaryRow?.data as BookSummaryOutput | undefined)?.summary
      const inventory = buildImageInventory(storage)
      const statuses = readOutputCatalog({ storage, config, bookDir: path.join(path.resolve(booksRoot), label), promptsDir, configDir: options.configDir ?? path.resolve("config"), booksRoot })
      const pages = storage.getPages()
      const totalPages = pages.length
      let completed = 0
      await processItems(pages, effectiveConcurrency, async (page) => {
        const imageIds = inventory.filter((image) => image.pageId === page.pageId && image.available).map((image) => image.id)
        if (imageIds.length === 0) {
          storage.putNodeData("image-captioning", page.pageId, { captions: [] })
        } else {
          const images = imageIds.map((imageId) => ({
            imageId,
            imageBase64: storage.getImageBase64(imageId),
          }))
          const pageImageBase64 = storage.getPageImageBase64(page.pageId)
          const result = await captionPageImages(
            { pageId: page.pageId, pageImageBase64, images, language, bookSummary },
            captionConfig,
            model,
          )
          storage.putNodeData("image-captioning", page.pageId, { ...result, captions: result.captions.map((entry) => {
            const status = statuses.find((item) => item.identity.kind === "caption" && item.identity.id === entry.imageId)!
            return { ...entry, source: "ai", input: outputEvidence(status.signature, { caption: entry.caption, decorative: entry.decorative === true }) }
          }) })
        }
        completed++
        p.emit({
          type: "step-progress",
          step: "image-captioning",
          message: `${completed}/${totalPages}`,
          page: completed,
          totalPages,
        })
      })
    })

    // ── Glossary stage ──────────────────────────────────────────

    executors.set("glossary", async (p) => {
      // SPEC-0001 B6.5 item 10: this generation operation reads its configuration at its own
      // admission, not the pipeline's, and uses it for its requests and its receipt.
      const config = loadBookConfig(label, booksRoot, configPath)
      const language = getLanguage(storage, config)
      const glossaryConfig = buildGlossaryConfig(config, language)
      const reasoningEffort = config.glossary?.reasoning_effort ?? config.default_reasoning_effort

      const sourceReceipt = captureSourceGeneration(storage, "glossary")
      // SPEC-0001 B6: the same consumed inputs, recipe and receipt as the API
      // runner. This adds no CLI preservation or resume guarantee.
      const prepared = prepareGlossaryRun(storage, label)
      const pages = prepared.pages
      const prompt = prepared.pageTexts.length > 0 ? captureGlossaryPromptInput(config, glossaryConfig, { book: path.join(bookDir, "prompts"), prompts: promptsDir }) : undefined
      const recipe = glossaryGenerationRecipe({ config: glossaryConfig, prepared, prompt: prompt?.input,
        backend: glossaryBackendFingerprint({ modelId: glossaryConfig.modelId, reasoningEffort }) })
      if (recipe !== null && isGlossaryReusable(storage, prepared, recipe)) {
        retainReusedGlossary(storage, sourceReceipt, recipe, label)
        return
      }
      const model = prompt
        ? createLLMModel({ modelId: glossaryConfig.modelId, cacheDir, promptEngine: prompt.engine, rateLimiter, logLevel, onLog: onLlmLog, reasoningEffort, signal: options.signal })
        : getModel(glossaryConfig.modelId, reasoningEffort)
      prepareGlossaryWork(storage)
      const glossary = await regenerateGlossaryPreservingEdits({
        storage,
        pages,
        pageTexts: prepared.pageTexts,
        config: glossaryConfig,
        llmModel: model,
        concurrency: effectiveConcurrency,
        onBatchComplete: (completed, total) => {
          p.emit({
            type: "step-progress",
            step: "glossary",
            message: `${completed}/${total}`,
            page: completed,
            totalPages: total,
          })
        },
      })
      publishGeneratedGlossary(storage, sourceReceipt, glossary, recipe)
    })

    // ── TOC stage ───────────────────────────────────────────────

    executors.set("toc-generation", async (p) => {
      // SPEC-0001 B6.5 item 10: this generation operation reads its configuration at its own
      // admission, not the pipeline's, and uses it for its requests and its receipt.
      const config = loadBookConfig(label, booksRoot, configPath)
      const language = getLanguage(storage, config)
      const tocConfig = buildTocGenerationConfig(config, language)
      const reasoningEffort = config.toc_generation?.reasoning_effort ?? config.default_reasoning_effort
      const pages = storage.getPages()

      p.emit({ type: "step-progress", step: "toc-generation", message: "Analyzing book structure..." })

      const sourceReceipt = captureSourceGeneration(storage, "toc-generation", { tocMode: tocConfig.mode })
      // SPEC-0001 B6: the same consumed inputs, recipe and receipt as the API
      // runner. This adds no CLI preservation or resume guarantee.
      const prepared = prepareTocGeneration(storage, pages, tocConfig)
      const prompt = prepared.request ? captureTocPromptInput(config, tocConfig, { book: path.join(bookDir, "prompts"), prompts: promptsDir }) : undefined
      const recipe = tocGenerationRecipe({ config: tocConfig, prepared, prompt: prompt?.input,
        backend: tocBackendFingerprint({ modelId: tocConfig.modelId, reasoningEffort }, prepared) })
      const reused = reusableTocVersion(storage, recipe)
      if (recipe !== null && reused !== null) {
        retainReusedToc(storage, sourceReceipt, recipe, reused)
        const entries = (storage.getLatestNodeData("toc-generation", "book")!.data as { entries: unknown[] }).entries.length
        p.emit({ type: "step-progress", step: "toc-generation", message: `${entries} entries` })
        return
      }
      const model = prompt
        ? createLLMModel({ modelId: tocConfig.modelId, cacheDir, promptEngine: prompt.engine, rateLimiter, logLevel, onLog: onLlmLog, reasoningEffort, signal: options.signal })
        : getModel(tocConfig.modelId, reasoningEffort)
      const toc = await generateToc({
        storage,
        pages,
        config: tocConfig,
        llmModel: model,
        prepared,
      })
      publishGeneratedToc(storage, sourceReceipt, toc, recipe)

      p.emit({
        type: "step-progress",
        step: "toc-generation",
        message: `${toc.entries.length} entries`,
      })
    })

    // ── Translate + Speech stages ────────────────────────────────

    executors.set("text-catalog", async () => {
      const pages = storage.getPages()
      const catalog = reconcileTextCatalog(storage)
      storage.putNodeData("text-catalog", "book", catalog)
    })

    executors.set("easy-read", async (p) => {
      const easyReadConfig = buildEasyReadConfig(config, getLanguage(storage, config))
      if (!easyReadConfig.enabled) return
      const pages = storage.getPages()
      const blocks = buildEasyReadSourceBlocks(storage, pages)
      if (blocks.length === 0) {
        const existingEasyRead = storage.getLatestNodeData("easy-read", "book")?.data
        if (!isDeterministicEmptyEasyReadOutput(existingEasyRead)) {
          storage.putNodeData("easy-read", "book", createEmptyEasyReadOutput())
        }
        return
      }
      const model = getModel(easyReadConfig.modelId, config.easy_read?.reasoning_effort ?? config.default_reasoning_effort)
      easyReadConfig.promptSignature = promptEngine.fingerprint(easyReadConfig.promptName, { modelId: easyReadConfig.modelId })
      const totalEntries = blocks.reduce((sum, block) => sum + block.entries.length, 0)
      const output = await generateEasyRead(blocks, easyReadConfig, model, {
        references: captureOutputReferences(storage, "easy-read", easyReadConfig.language),
        previous: retainedEasyRead(storage, blocks),
        concurrency: effectiveConcurrency,
        onProgress: (completed, total) => {
          p.emit({
            type: "step-progress",
            step: "easy-read",
            message: `${completed}/${total}`,
            page: completed,
            totalPages: total,
          })
        },
      })
      storage.putNodeData("easy-read", "book", output)
      p.emit({
        type: "step-progress",
        step: "easy-read",
        message: `${totalEntries} entries`,
      })
    })

    executors.set("catalog-translation", async (p) => {
      const language = getLanguage(storage, config)
      const outputLanguages = getOutputLanguages(config, language)
      const targetLanguages = getTargetLanguages(outputLanguages, language)
      if (targetLanguages.length === 0) return
      const translationEntries = buildOutputSources(storage, config).entries
      if (translationEntries.length === 0) return
      const translationConfig = buildCatalogTranslationConfig(config, language)
      const model = getModel(translationConfig.modelId, config.translation?.reasoning_effort ?? config.default_reasoning_effort)
      const slots = createSemaphore(effectiveConcurrency)
      const translationModel: LLMModel = {
        ...model,
        generateObject: request => slots.run(() => model.generateObject(request), options.signal),
      }
      const batchProgress = new Map<string, { completed: number; total: number }>()
      translationConfig.promptSignature = promptEngine.fingerprint(translationConfig.promptName, { modelId: translationConfig.modelId })
      await processItems(targetLanguages, targetLanguages.length, async (lang) => {
        const previous = storage.getLatestNodeData("text-catalog-translation", lang)?.data as TextCatalogOutput | undefined
        const output = await translateCatalog({ entries: translationEntries, language: lang, config: translationConfig, llmModel: translationModel, previous, references: captureOutputReferences(storage, "translation", lang),
          concurrency: effectiveConcurrency, signal: options.signal,
          onProgress(completed, total) {
            batchProgress.set(lang, { completed, total })
            if (batchProgress.size !== targetLanguages.length) return
            const counts = [...batchProgress.values()]
            const done = counts.reduce((sum, count) => sum + count.completed, 0)
            const all = counts.reduce((sum, count) => sum + count.total, 0)
            p.emit({ type: "step-progress", step: "catalog-translation", message: `${done}/${all}`, page: done, totalPages: all })
          },
        })
        options.signal?.throwIfAborted()
        if (output !== previous) storage.putNodeData("text-catalog-translation", lang, output)
      })
    })

    executors.set("core-tts-catalog", async (p) => {
      const language = getLanguage(storage, config)
      const outputLanguages = getOutputLanguages(config, language)
      const sourceDisplayEntries = buildOutputSources(storage, config).entries
      if (sourceDisplayEntries.length === 0) return
      const authoredElementAudioIds = collectElementAudioTextIds(storage)

      const preparationConfig = buildCoreTtsPreparationConfig(config)
      preparationConfig.promptSignature = promptEngine.fingerprint(preparationConfig.promptName, { modelId: preparationConfig.modelId })
      const model = getModel(preparationConfig.modelId, config.core_tts?.reasoning_effort ?? config.default_reasoning_effort)
      const profiles = loadCoreTtsProfiles(
        options.configDir ?? path.resolve(process.cwd(), "config"), booksRoot,
      )
      const sourceCatalog = await prepareCoreTtsCatalog({
        entries: sourceDisplayEntries,
        language,
        config: preparationConfig,
        references: captureOutputReferences(storage, "preparation", language),
        profile: resolveCoreTtsProfile(language, profiles),
        llmModel: model,
        previous: getCoreTtsCatalog(storage, language),
        authoredElementAudioIds,
      })
      if (inputSignature(getCoreTtsCatalog(storage, language)?.entries) !== inputSignature(sourceCatalog.entries)) storage.putNodeData("core-tts-catalog", language, sourceCatalog)
      const sourceContext = buildCoreTtsSourceContext(
        sourceDisplayEntries,
        sourceCatalog,
      )

      const preparationLocales = getCoreTtsPreparationLocales(
        outputLanguages,
        language,
      )
      let completed = 1
      for (const locale of preparationLocales) {
        const lang = locale.language
        let displayEntries = sourceDisplayEntries
        if (!locale.usesSourceDisplayText) {
          displayEntries = translatedDisplayEntries(storage, lang, sourceDisplayEntries)
        }
        const targetCatalog = await prepareCoreTtsCatalog({
          entries: displayEntries,
          language: lang,
          config: preparationConfig,
          references: captureOutputReferences(storage, "preparation", lang),
          profile: resolveCoreTtsProfile(lang, profiles),
          llmModel: model,
          previous: getCoreTtsCatalog(storage, lang),
          sourceContext,
          authoredElementAudioIds,
        })
        if (inputSignature(getCoreTtsCatalog(storage, lang)?.entries) !== inputSignature(targetCatalog.entries)) storage.putNodeData("core-tts-catalog", lang, targetCatalog)
        completed++
        p.emit({
          type: "step-progress",
          step: "core-tts-catalog",
          message: `${completed}/${outputLanguages.length} languages`,
          page: completed,
          totalPages: outputLanguages.length,
        })
      }
    })

    executors.set("tts", async (p) => {
      const language = getLanguage(storage, config)
      const outputLanguages = getOutputLanguages(config, language)
      reconcileSpeechInputs({ storage, config, sourceLanguage: language, languages: outputLanguages,
        profiles: loadCoreTtsProfiles(options.configDir ?? path.resolve("config"), booksRoot), promptsDir, bookDir: path.join(path.resolve(booksRoot), label) })
      if (!outputLanguages.some((lang) => getReadyCoreTtsEntries(storage, lang).length > 0)) return

      const configDir = options.configDir ?? path.resolve(process.cwd(), "config")
      const azureConfig = options.azureSpeechKey && options.azureSpeechRegion
        ? { subscriptionKey: options.azureSpeechKey, region: options.azureSpeechRegion }
        : undefined
      const geminiConfig = options.geminiApiKey
        ? { apiKey: options.geminiApiKey }
        : undefined
      const elevenLabsConfig = options.elevenLabsApiKey
        ? { apiKey: options.elevenLabsApiKey }
        : undefined
      const voiceMaps = loadVoicesConfig(configDir, booksRoot)
      const instructionsMap = loadSpeechInstructions(configDir, booksRoot)
      const speechModel =
        config.speech?.model ?? config.default_speech_generation_model

      const synthesizers = new Map<string, TTSSynthesizer>()
      function getSynthesizer(providerName: string): TTSSynthesizer {
        if (synthesizers.has(providerName)) return synthesizers.get(providerName)!
        if (providerName === "azure") {
          if (!azureConfig) throw new Error("Azure Speech key and region are required for Azure TTS provider")
          const synth = createAzureTTSSynthesizer(azureConfig, { sampleRate: config.speech?.sample_rate, bitRate: config.speech?.bit_rate })
          synthesizers.set("azure", synth)
          return synth
        }
        if (providerName === "gemini") {
          if (!geminiConfig && !process.env.GEMINI_API_KEY) {
            throw new Error("GEMINI_API_KEY is required for Gemini TTS provider")
          }
          const synth = createGeminiTTSSynthesizer(geminiConfig)
          synthesizers.set("gemini", synth)
          return synth
        }
        if (providerName === "elevenlabs") {
          if (!elevenLabsConfig && !process.env.ELEVENLABS_API_KEY) {
            throw new Error("ELEVENLABS_API_KEY is required for ElevenLabs TTS provider")
          }
          const synth = createElevenLabsTTSSynthesizer(elevenLabsConfig, {
            sampleRate: config.speech?.sample_rate,
            bitRate: config.speech?.bit_rate,
          })
          synthesizers.set("elevenlabs", synth)
          return synth
        }
        const synth = createTTSSynthesizer()
        synthesizers.set(providerName, synth)
        return synth
      }

      interface TTSWorkItem {
        textId: string
        text: string
        language: string
        previousText?: string
        nextText?: string
        voiceSlot: VoiceSlot
        provider: string
        model: string
        voice: string
        voiceLabel?: string
      }
      const workItems: TTSWorkItem[] = []
      const resultsByLang = new Map<string, SpeechFileEntry[]>()
      for (const lang of outputLanguages) resultsByLang.set(lang, [])
      const authoredElementAudioIds = collectElementAudioTextIds(storage)
      for (const lang of outputLanguages) {
        const entries = getReadyCoreTtsEntries(storage, lang)
        const legacyLang = lang.replace("-", "_")
        const existingRow =
          storage.getLatestNodeData("tts", lang) ??
          storage.getLatestNodeData("tts", legacyLang)
        // Keyed by the slot-qualified id so primary/secondary variants of the
        // same textId are independently reusable/retryable.
        const existingById = new Map(
          ((existingRow?.data as TTSOutput | undefined)?.entries ?? []).map(
            (entry) => [voiceSlotEntryId(entry.textId, entry.voiceSlot), entry],
          ),
        )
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
        for (let entryIndex = 0; entryIndex < entries.length; entryIndex++) {
          const entry = entries[entryIndex]
          if (isTtsExcluded(entry.id, config.speech, authoredElementAudioIds)) continue

          for (const { slot, profile } of configuredVoices) {
            const {
              provider,
              model,
              voice,
              label: voiceLabel,
            } = profile
            const slotEntryId = voiceSlotEntryId(entry.id, slot)
            const existing = existingById.get(slotEntryId)
            if (existing?.provider === "manual") {
              const normalizedPath = path.join(
                path.resolve(booksRoot),
                label,
                "audio",
                lang,
                existing.fileName,
              )
              const legacyPath = path.join(
                path.resolve(booksRoot),
                label,
                "audio",
                legacyLang,
                existing.fileName,
              )
              if (fs.existsSync(normalizedPath) || fs.existsSync(legacyPath)) {
                resultsByLang.get(lang)!.push(existing)
                continue
              }
            }
            // ElevenLabs-only: adjacent-entry context, opt-in via
            // elevenlabs_use_context. Must resolve identically to stage-runner.ts
            // so the shared cache key (computeSpeechCacheKey) stays in sync.
            const previousText =
              provider === "elevenlabs" && config.speech?.elevenlabs_use_context
                ? findAdjacentSpeechText(entries, entryIndex, -1, config.speech, authoredElementAudioIds)
                : undefined
            const nextText =
              provider === "elevenlabs" && config.speech?.elevenlabs_use_context
                ? findAdjacentSpeechText(entries, entryIndex, 1, config.speech, authoredElementAudioIds)
                : undefined
            workItems.push({
              textId: entry.id,
              text: entry.text,
              language: lang,
              previousText,
              nextText,
              voiceSlot: slot,
              provider,
              model,
              voice,
              voiceLabel,
            })
          }
        }
      }

      const totalItems = workItems.length
      let completedItems = 0

      // Fail fast: build every synthesizer this run needs before admitting any
      // item, so a missing credential surfaces as one clear stage error instead
      // of one logged per-item failure for every entry that was in flight when
      // the key turned out to be absent. getSynthesizer is memoized, so
      // runTtsItem below reuses these instances. Derived from the resolved
      // work items, so a secondary narrator on its own provider is covered and
      // a run whose entries are all reused builds nothing.
      for (const provider of new Set(workItems.map((item) => item.provider))) {
        getSynthesizer(provider)
      }

      const elevenLabsVoiceSettings = elevenLabsVoiceSettingsFromConfig(config.speech)

      const runTtsItem = async (item: TTSWorkItem) => {
        const startedAt = Date.now()
        // Resolved per item rather than per language: a secondary narrator may
        // use a different provider and model than the language's primary.
        const provider = item.provider
        const providerModel = item.model
        const outputFormat = resolveSpeechFormat(provider, config.speech?.format)
        const voice = item.voice
        // OpenAI + Gemini both receive resolved instructions (Gemini embeds them in
        // the prompt text); Azure has no instruction channel. Must match stage-runner.ts
        // and tts.ts so the shared TTS cache key (computeSpeechCacheKey) stays consistent.
        const instructions =
          provider === "openai" || provider === "gemini"
            ? resolveInstructions(item.language, instructionsMap)
            : ""
        const logParams = provider === "elevenlabs"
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
        const generate = () => {
          attemptCount++
          const ttsSynthesizer = getSynthesizer(provider)
          options.signal?.throwIfAborted()
          return generateSpeechFile({
            signal: options.signal,
          sampleRate: config.speech?.sample_rate, bitRate: config.speech?.bit_rate,
            textId: item.textId,
            text: item.text,
            language: item.language,
            model: providerModel,
            voice,
            instructions,
            format: outputFormat,
            bookDir: path.join(path.resolve(booksRoot), label),
            cacheDir,
            ttsSynthesizer,
            provider,
            voiceSlot: item.voiceSlot,
            voiceLabel: item.voiceLabel,
            geminiTemperature: config.speech?.temperature,
            geminiSeed: config.speech?.seed,
            elevenLabsPreviousText: item.previousText,
            elevenLabsNextText: item.nextText,
            elevenLabsApplyTextNormalization: config.speech?.elevenlabs_apply_text_normalization,
            ...elevenLabsVoiceSettings,
          })
        }

        // ElevenLabs throttles on concurrent requests, so a burst returns 429s
        // that would otherwise fail the entry outright. OpenAI drops every
        // in-flight request at once on a network blip (#1067). Retry 429/5xx and
        // transport errors with the same backoff the API stage-runner uses.
        const retryPolicy =
          provider === "elevenlabs"
            ? { name: "ElevenLabs", maxRetries: ELEVENLABS_TTS_MAX_RATE_LIMIT_RETRIES, delayMs: elevenLabsTtsRetryDelayMs }
            : provider === "openai"
              ? { name: "OpenAI", maxRetries: OPENAI_TTS_MAX_RETRIES, delayMs: (attempt: number) => openAiTtsRetryDelayMs(attempt) }
              : null
        let entry: Awaited<ReturnType<typeof generateSpeechFile>>
        try {
          if (retryPolicy) {
            for (let retryCount = 1; ; retryCount++) {
              try {
                entry = await generate()
                break
              } catch (err) {
                options.signal?.throwIfAborted()
                const message = err instanceof Error ? err.message : String(err)
                if (
                  classifyTtsError(message) === "permanent" ||
                  retryCount > retryPolicy.maxRetries
                ) throw err
                const delayMs = retryPolicy.delayMs(retryCount)
                console.warn(
                  `[pipeline] ${retryPolicy.name} TTS failed for ${item.textId} (${item.language}); retrying ${retryCount + 1}/${retryPolicy.maxRetries + 1} in ${delayMs}ms: ${message}`
                )
                await sleep(delayMs, undefined, { signal: options.signal })
              }
            }
          } else {
            entry = await generate()
          }
        } catch (cause) {
          const error = cause instanceof Error ? cause.message : String(cause)
          onLlmLog(buildTtsLogEntry({
            textId: item.textId, language: item.language, voice, model: providerModel,
            provider, text: item.text, durationMs: Date.now() - startedAt,
            success: false, cached: false, attempt: attemptCount, error, params: logParams,
          }))
          throw cause
        }

        onLlmLog(buildTtsLogEntry({
          textId: item.textId, language: item.language, voice, model: providerModel,
          provider, text: item.text, durationMs: Date.now() - startedAt,
          success: true, cached: entry?.cached ?? false, attempt: attemptCount, params: logParams,
          // No entry means generateSpeechFile found nothing speakable (e.g. an
          // "—" entry) and never called the provider.
          ...(entry ? {} : { skippedReason: NO_SPEAKABLE_TEXT_REASON }),
        }))
        options.signal?.throwIfAborted()
        if (entry) {
          resultsByLang.get(item.language)!.push(entry)
        }
        completedItems++
        p.emit({
          type: "step-progress",
          step: "tts",
          message: `${completedItems}/${totalItems}`,
          page: completedItems,
          totalPages: totalItems,
        })
      }

      // ElevenLabs plans cap *concurrent* requests (Free ~4, Starter ~5), far
      // below the default concurrency of 32, so its items run in their own
      // capped pass. Everything else keeps full concurrency — the two passes run
      // together so a mixed book doesn't throttle its non-ElevenLabs languages.
      const elevenLabsItems = workItems.filter(
        (item) => item.provider === "elevenlabs"
      )
      const otherItems = workItems.filter(
        (item) => item.provider !== "elevenlabs"
      )
      await Promise.all([
        processItems(otherItems, effectiveConcurrency, runTtsItem),
        processItems(
          elevenLabsItems,
          Math.min(ELEVENLABS_TTS_MAX_CONCURRENCY, effectiveConcurrency),
          runTtsItem
        ),
      ])

      options.signal?.throwIfAborted()
      for (const lang of outputLanguages) {
        const entries = resultsByLang.get(lang)!
        const output: TTSOutput = { entries, generatedAt: new Date().toISOString() }
        publishSpeechOutput(storage, lang, output)
      }
    })

    // ── Package stage ───────────────────────────────────────────

    executors.set("package-web", async (p) => {
      if (!options.webAssetsDir) return
      const language = getLanguage(storage, config)
      const outputLanguages = getOutputLanguages(config, language)
      const metadataRow = storage.getLatestNodeData("metadata", "book")
      const bookMetadata = metadataRow?.data as { title?: string | null } | null
      const bookTitle = bookMetadata?.title ?? label
      await packageAdtWeb(storage, {
        signal: options.signal,
        promptsDir, configDir: options.configDir ?? path.resolve("config"), booksRoot,
        bookDir: path.join(path.resolve(booksRoot), label),
        label,
        language,
        outputLanguages,
        title: bookTitle,
        webAssetsDir: options.webAssetsDir,
        applyBodyBackground: config.apply_body_background,
        config,
      speechConfig: config.speech,
        fixedLayout: isFixedLayoutBook(config),
        reflowableFont: config.reflowable_font,
        quizMatchBookStyle: config.quiz_generation?.match_book_style ?? true,
      }, progressOnly(p))
    })

    executors.set("accessibility-assessment", async (p) => {
      if (!options.webAssetsDir) return
      const output = await runAccessibilityAssessment({
        signal: options.signal,
        bookDir: path.join(path.resolve(booksRoot), label),
        config: config.accessibility_assessment,
      }, progressOnly(p))
      options.signal?.throwIfAborted()
      storage.putNodeData("accessibility-assessment", "book", output)
    })

    return await runPipelineDAG(executors, persistingProgress(storage, progress), undefined, options.signal)
  } finally {
    storage.close()
  }
}

// ── Helpers ─────────────────────────────────────────────────────

/**
 * The progress a CLI run reports through, which also records each step in
 * `step_runs`: its start, its completion and its error. A completion goes
 * through `persistStepCompletion`, so the warnings an executor returns are
 * stored typed (SPEC-0021, §Step warnings).
 */
export function persistingProgress(
  storage: Pick<Storage, "markStepStarted" | "markStepCompleted" | "recordStepError">,
  progress: Progress,
): Progress {
  return {
    emit(event) {
      if (event.type === "step-start" && event.step !== "extract") storage.markStepStarted(event.step)
      if (event.type === "step-complete") persistStepCompletion(storage, event)
      if (event.type === "step-error") storage.recordStepError(event.step, event.error)
      progress.emit(event)
    },
  }
}

function getLanguage(
  storage: Storage,
  config: ReturnType<typeof loadBookConfig>,
): string {
  const metadataRow = storage.getLatestNodeData("metadata", "book")
  const metadata = metadataRow?.data as { language_code?: string | null } | null
  return normalizeLocale(config.editing_language ?? metadata?.language_code ?? "en")
}

function getOutputLanguages(
  config: ReturnType<typeof loadBookConfig>,
  language: string,
): string[] {
  return Array.from(
    new Set(
      [language, ...(config.output_languages ?? [])].map((code) => normalizeLocale(code))
    )
  )
}
