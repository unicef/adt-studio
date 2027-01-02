import { storyboardInputSources } from "../services/storyboard-input-sources.js"
import { readStoryboardProtection, assertStoryboardConsent, markStoryboardMerge, stampStoryboardRendering, storyboardContentEqual, assertStoryboardRestorable, storyboardGeneratedRevert } from "@adt/pipeline"
import { classifyStoryboardRendering } from "@adt/pipeline"
import type { StoryboardMergeState, StoryboardClassification } from "@adt/types"
import { StoryboardRenderOrigin, StoryboardConsent, StoryboardRenderRequest } from "@adt/types"
import type { ReviewApplicationContext } from "@adt/pipeline"
import { SourceGeneratorStep } from "@adt/types"
import { putSourceNodeData, preserveRenderedOwnership, withSourceGenerationTracking, markSourceGenerationNeedsUpdate } from "@adt/pipeline"
import { captureStoryboardSource, publishSynchronizedStoryboardText, constructStoryboardSourceTextMirror, SectioningSafetyError } from "@adt/pipeline"
import { cloneRenderedIdentities, stampRenderedOwner } from "@adt/pipeline"
import { stampManualEdits } from "@adt/pipeline"
import { AuthoredSaveGuard } from "@adt/types"
import { RenderingSave, StoryboardSave, StoryboardSaveResult, AiSectionEdit } from "@adt/types"
import { invalidPublicOutputIdentity } from "@adt/pipeline"
import { assertAuthoredIdle } from "../services/authored-output-service.js"
import { captureOutputReferences } from "@adt/pipeline"
import { scopeLegacyActivityIds, getRenderSectioning, resolveRenderedSection, renderedSectionId, withLegacyRenderingOwnership, renderingOwnershipSynchronization } from "@adt/pipeline"
import { currentStoryboardCoverageByPage } from "../services/storyboard-read-model.js"
import { catalogOutputs, editSourceSignature, assertEditSource, assertEditVersion } from "../services/catalog-output-service.js"
import { OutputEditGuard } from "@adt/types"
import { outputEvidence } from "@adt/pipeline"
import { restoreSpeechOutput } from "@adt/storage"
import { reconcileTextCatalog, assignActivityIds, buildTextCatalogSnapshot, findIntroducedCatalogConflict, buildImageInventory, inputSignature } from "@adt/pipeline"
import { randomUUID } from "node:crypto"
import { bookWriterMiddleware } from "../middleware/book-writer.js"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { z } from "zod"
import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"
import {
  parseBookLabel,
  imageFileExtension,
  ImageClassificationOutput,
  PageSectioningOutput,
  WebRenderingOutput,
  ImageCaptioningOutput,
  ImageSegmentRegion,
  DEFAULT_IMAGE_GENERATION_MODEL_ID,
  DEFAULT_LLM_MAX_RETRIES,
  DEFAULT_LLM_MODEL_ID,
  primaryFontFamily,
  reflowableFontChain,
  BookFontRegistry,
  bookBodyFont,
  bookFontFamilyChain,
  splitNodesBefore,
  PIPELINE,
  EDITABLE_ACTIVITY_NODE,
  formatSectionId,
  CoreTtsCatalogOutput,
  TextCatalogOutput,
  type TTSOutput,
  type WordTimestampOutput,
} from "@adt/types"
import type { ContentNodeData, ExtractionWarning } from "@adt/types"
import { classifyExtractionWarning, flattenVisibleSectioningText } from "../services/extraction-warning.js"
import { openBookDb } from "@adt/storage"
import { createBookStorage } from "@adt/storage"
import { storeImmutableAsset } from "@adt/storage"
import { readCurrentNodeRow, readCurrentNodeRows } from "@adt/storage"
import { projectPageRenderOwners, projectPageRenderTree } from "./page-render-owners.js"
import type { Storage } from "@adt/storage"
import {
  detectSpreads,
  type SpreadEdgeSample,
  classifyPageImages,
  buildImageClassifyConfig,
  deduplicateAutoFigureCandidates,
  figureExtractionFlags,
  readEditableActivities,
  remapEditableActivities,
  resolveFigureExtractionMode,
  createSectionIdFactory,
  collectSpentSectionIds,
  collectSpentContentIds,
  sourceTextIds,
  sourceContentIds,
  findIntroducedBlankContentId,
  findIntroducedDerivedIdCollision,
  findIntroducedImageAudioCollision,
  retireSectionIds,
  SectionIdExhaustedError,
  pagesSkippedWarning,
  persistStepCompletion,
} from "@adt/pipeline"
import { samplePageEdges, extractPages, computeGroups, countPdfPages, renderImageThumbnailJpeg } from "@adt/pdf"
import { reRenderPage, reRenderPages, prepareStoryboardRenderRequests, aiEditSection } from "../services/page-edit-service.js"
import { pageImageThumbnailTag, renderPageImageThumbnail } from "../services/page-image-thumbnails.js"
import { readSkippedPageIds } from "../services/page-skips.js"
import {
  getBookStyleguidesDir,
  getGeneratedStyleguideName,
  StyleguideWriteError,
  writeStyleguideFiles,
} from "../services/styleguide.js"
import type { TaskService } from "../services/task-service.js"
import {
  segmentPageImages,
  getSegmentedImageId,
  segmentBoundsOnPage,
  loadBookConfig,
  resolveBookLanguage,
  applyCrop,
  generateStyleguide,
  buildBookFontsPromptContext,
  readTypography,
  resolveTypographyCss,
  buildStyleguideGenerationConfig,
  buildScreenshotHtml,
  createScreenshotRenderer,
  SCREENSHOT_VIEWPORTS,
  isFixedLayoutBook,
  type ScreenshotRenderer,
} from "@adt/pipeline"
import { AiProviderError, assertModelCredentials, capturePromptSources, createLLMModel, createPromptEngine, generateImageWithCache } from "@adt/llm"
import type { CapturedPromptSources, ResolvedCredentials } from "@adt/llm"
import { captureTaskPromptInput, PromptInputRequestError, PromptInputUnavailableError } from "@adt/llm"
import { deriveAdmittedPromptInput } from "@adt/llm"
import { EDITED_IMAGE_PROVENANCE_NODE, GENERATED_IMAGE_PROVENANCE_NODE, type CapturedPromptInput, type EditedImageProvenance } from "@adt/types"
import { DEFAULT_BASE_PROMPT_MODEL_ID, resolveTaskModel } from "@adt/types"
import { LEGACY_PROMPT_PRECEDENCE } from "@adt/pipeline"
import { readProviderCredentials } from "../middleware/provider-credentials.js"
import { retireWithPreservedRecordings, DETACHED_AUDIO_DIR } from "../services/detached-audio.js"
import { getImportedAdtPresentationAssets } from "../services/adt-import/presentation.js"
import { isImportedAdtProject } from "../services/adt-import/source.js"

/**
 * Lazily-initialized shared Playwright renderer for section screenshots.
 * Launching Chromium is slow (~500ms-1s) so we keep one instance alive for
 * the API process lifetime. Concurrent requests share the same browser; each
 * screenshot call opens its own browser context inside it.
 */
let sharedScreenshotRendererPromise: Promise<ScreenshotRenderer> | null = null

/** Where the screenshot browser loads an imported ADT's presentation assets.
 * The request's Host header is client-controlled and also feeds the page's
 * CSP, so the origin is always this server's own loopback listener. */
function importedAdtBaseHref(requestUrl: string, label: string, localPort?: number): string {
  const url = new URL(requestUrl)
  url.protocol = "http:"
  url.hostname = "127.0.0.1"
  if (localPort) url.port = String(localPort)
  const booksSegment = "/books/"
  const booksIndex = url.pathname.indexOf(booksSegment)
  const routePrefix = booksIndex >= 0 ? url.pathname.slice(0, booksIndex) : ""
  url.pathname = `${routePrefix}/books/${encodeURIComponent(label)}/adt/`
  url.search = ""
  url.hash = ""
  return url.href
}

function getSharedScreenshotRenderer(): Promise<ScreenshotRenderer> {
  if (!sharedScreenshotRendererPromise) {
    sharedScreenshotRendererPromise = createScreenshotRenderer().catch((err) => {
      // Reset on failure so the next request can retry.
      sharedScreenshotRendererPromise = null
      throw err
    })
  }
  return sharedScreenshotRendererPromise
}

interface FilteringCounts {
  keptImageCount: number
  filteredImageCount: number
  htmlImageCount: number
}

export function countFiltering(images: unknown, pageImageId: string): FilteringCounts {
  const counts: FilteringCounts = { keptImageCount: 0, filteredImageCount: 0, htmlImageCount: 0 }
  if (!Array.isArray(images)) return counts
  for (const entry of images as Array<{ imageId?: unknown; isPruned?: unknown; reason?: unknown }>) {
    if (!entry || entry.imageId === pageImageId) continue
    if (!entry.isPruned) {
      counts.keptImageCount++
      continue
    }
    counts.filteredImageCount++
    if (typeof entry.reason === "string" && /^auto figure filter\b/i.test(entry.reason.trim())) counts.htmlImageCount++
  }
  return counts
}

interface PageSummarySection {
  sectionId: string
  sectionIndex: number
  sectionType: string
  isActivity: boolean
  isPruned: boolean
  textPreview: string
}

interface PageSummary {
  pageId: string
  pageNumber: number
  hasRendering: boolean
  hasCaptioning: boolean
  textPreview: string
  imageCount: number
  keptImageCount?: number
  filteredImageCount?: number
  htmlImageCount?: number
  captionCount: number
  decorativeCount: number
  uncaptionedCount: number
  /** Pictures whose description or decorative mark a person changed (`source: "manual"`). */
  editedCaptionCount: number
  wordCount: number
  sectionCount: number
  prunedSections: number[]
  renderingVersion: number | null
  sectioningVersion: number | null
  sections: PageSummarySection[]
  /** Canonical classification of the selected web-rendering row; `unknown` when
   *  absent, null or unreadable. A read-only view, never replacement authority. */
  storyboardClassification: StoryboardClassification
  /** `text-layer-missing` when the page's embedded text layer was empty but the
   *  Sectioning step (vision) recovered text from the page image (a scanned /
   *  image-only page); null otherwise. */
  extractionWarning: ExtractionWarning | null
  /** Pixel size of the rendered full-page image, so the UI can show each page in its real orientation. */
  pageWidth: number | null
  pageHeight: number | null
  /** Positioned render owners (fixed layout); null when the page renders from
   *  `sections`. Additive: `sections` stays the semantic Sectioning tree. */
  renderOwners: import("@adt/types").PageRenderOwners | null
}

interface PageDetail {
  sectioningSynchronization: import("@adt/types").SectioningSynchronization | null
  /** Positioned tree the page is rendered from (fixed layout), read-only;
   *  null when it renders from `sectioningTree`. */
  renderTree: import("@adt/types").PageRenderTree | null
  pageId: string
  pageNumber: number
  text: string
  sectioningTree: unknown | null
  imageClassification: unknown | null
  imageCropping: unknown | null
  rendering: unknown | null
  captionSourceSignature: string
  imageCaptioning: unknown | null
  /** Per-image metadata for this page (dimensions, optional PDF-point placement bounds). */
  imagesMeta: Array<{
    imageId: string
    width: number
    height: number
    bounds?: { x: number; y: number; width: number; height: number }
  }>
  /** Distinct fonts the extractor found on this page (from positioned text),
   *  each with the rounded sizes (px) it appears at. Empty for reflowable
   *  books, which don't extract positioned text. */
  fonts: Array<{ family: string; sizes: number[] }>
  /** Book-level detected font category (serif vs sans, char-weighted) used to
   *  pick the reflowable base font. Same for every page; null when the book has
   *  no extractable text. */
  fontProfile: { category: "serif" | "sans" | null; serifChars: number; sansChars: number } | null
  /** Resolved reflowable base-font CSS chain (e.g. `'Atkinson
   *  Hyperlegible','Merriweather',sans-serif`), already gated: null for
   *  fixed-layout books and for the Merriweather default (no override needed).
   *  Mirrors what packaging/preview inject, so the storyboard preview can match. */
  reflowableFontFamily: string | null
  /** `text-layer-missing` when the page's embedded text layer was empty but the
   *  Sectioning step (vision) recovered text from the page image (a scanned /
   *  image-only page); null otherwise. */
  extractionWarning: ExtractionWarning | null
  versions: {
    sectioning: number | null
    imageClassification: number | null
    imageCropping: number | null
    rendering: number | null
    imageCaptioning: number | null
  }
}

/**
 * Summarize the fonts used on a page from its stored positioned-text node:
 * the distinct primary families, each with the rounded px sizes it appears
 * at. Defensive against shape drift (older/missing data) — returns [] rather
 * than throwing. Sorted by family for stable display.
 */
function derivePageFonts(data: unknown): PageDetail["fonts"] {
  const drawItems = (data as { drawItems?: unknown } | null)?.drawItems
  if (!Array.isArray(drawItems)) return []
  const sizesByFamily = new Map<string, Set<number>>()
  for (const item of drawItems) {
    const segments = (item as { segments?: unknown })?.segments
    if (!Array.isArray(segments)) continue
    for (const seg of segments) {
      const style = (seg as { style?: Record<string, string> })?.style
      if (!style) continue
      const family = primaryFontFamily(style["font-family"] ?? "")
      if (!family) continue
      const size = parseFloat(style["font-size"] ?? "")
      const sizes = sizesByFamily.get(family) ?? new Set<number>()
      if (Number.isFinite(size)) sizes.add(Math.round(size))
      sizesByFamily.set(family, sizes)
    }
  }
  return [...sizesByFamily.entries()]
    .map(([family, sizes]) => ({ family, sizes: [...sizes].sort((a, b) => a - b) }))
    .sort((a, b) => a.family.localeCompare(b.family))
}

interface CaptionCounts {
  captionCount: number
  decorativeCount: number
  uncaptionedCount: number
  editedCaptionCount: number
}

const NO_CAPTIONS: CaptionCounts = { captionCount: 0, decorativeCount: 0, uncaptionedCount: 0, editedCaptionCount: 0 }

export function countCaptions(data: unknown): CaptionCounts {
  const captions = (data as { captions?: Array<{ caption?: unknown; decorative?: unknown; source?: unknown }> } | null)?.captions
  if (!Array.isArray(captions)) return NO_CAPTIONS
  let decorativeCount = 0
  let uncaptionedCount = 0
  let editedCaptionCount = 0
  for (const entry of captions) {
    if (entry?.source === "manual") editedCaptionCount += 1
    if (entry?.decorative === true) decorativeCount += 1
    else if (typeof entry?.caption !== "string" || entry.caption.trim() === "") uncaptionedCount += 1
  }
  return { captionCount: captions.length, decorativeCount, uncaptionedCount, editedCaptionCount }
}

const SCREENSHOT_THUMB_WIDTHS = [96, 192, 384] as const

export function parseScreenshotThumbWidth(raw: string | undefined): number | null {
  if (raw === undefined || raw === "") return null
  const requested = Number(raw)
  if (!Number.isFinite(requested) || requested < 1) {
    throw new HTTPException(400, { message: "Invalid screenshot width" })
  }
  return SCREENSHOT_THUMB_WIDTHS.find((width) => width >= requested) ?? SCREENSHOT_THUMB_WIDTHS[SCREENSHOT_THUMB_WIDTHS.length - 1]
}

const PageThumbnailQuery = z.object({
  pageId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
  width: z.coerce
    .number()
    .int()
    .min(64)
    .max(1600)
    .default(300)
    .transform((width) => Math.ceil(width / 50) * 50),
})

function getDbPath(label: string, booksDir: string): string {
  const safeLabel = parseBookLabel(label)
  return path.join(path.resolve(booksDir), safeLabel, `${safeLabel}.db`)
}

/** Validate that an image/page ID is filesystem-safe (no path traversal). */
function validateImageId(id: string): string {
  if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id)) {
    throw new HTTPException(400, { message: `Invalid image ID: ${id}` })
  }
  return id
}

interface AiImageGenParams {
  safeLabel: string
  bookDir: string
  dbPath: string
  credentials: ResolvedCredentials
  pageId: string
  prompt: string
  referenceImageId?: string
  targetImageId?: string
  style?: string
  imageType?: string
  styleImageId?: string
  promptsDir: string
  /** The selected image prompt's sources captured at admission; absent when no template is installed. */
  admittedPrompt?: CapturedPromptSources
  /** SPEC-0011 AC-12: the record of the edit or "Generate new" prompt input,
   *  derived from that admission capture; absent without a template, or when the
   *  producer does not certify the capture (e.g. dynamic). */
  admittedRecord?: CapturedPromptInput
  /** Section index for auto-saving updated sectioning/rendering */
  sectionIndex?: number
  /** "swap" replaces targetImageId, "add" appends to section */
  mode?: "swap" | "add"
  sectionTarget?: ReturnType<typeof readImageSectionTarget>
  booksDir: string
  modelId: string
}

/** Capture ownership before asynchronous provider work. Positions are selection
 * addresses only; publication must still target the same unchanged snapshot. */
function readImageSectionTarget(safeLabel: string, booksDir: string, pageId: string, sectionIndex: number) {
  const storage = createBookStorage(safeLabel, booksDir)
  try {
    const row = storage.getLatestNodeData("web-rendering", pageId)
    const parsed = WebRenderingOutput.safeParse(row?.data)
    const source = getRenderSectioning(storage, pageId)
    const projected = parsed.success && withLegacyRenderingOwnership(storage, pageId, parsed.data, true)
    const entry = projected && projected.sections.find(section => section.sectionIndex === sectionIndex)
    const owner = entry && projected && resolveRenderedSection(entry, source?.sections, projected.sections)
    if (!owner) throw new HTTPException(409, { message: "Section ownership is unresolved. The existing content has been preserved." })
    return { sectionId: owner.sectionId, renderingVersion: row!.version,
      sectioningVersion: storage.getLatestNodeData("page-sectioning", pageId)?.version,
      fixedVersion: storage.getLatestNodeData("fixed-layout-sectioning", pageId)?.version }
  } finally { storage.close() }
}

function assertImageSectionTarget(params: AiImageGenParams): void {
  if (!params.sectionTarget || params.sectionIndex === undefined) return
  const current = readImageSectionTarget(params.safeLabel, params.booksDir, params.pageId, params.sectionIndex)
  if (JSON.stringify(current) !== JSON.stringify(params.sectionTarget)) {
    throw new HTTPException(409, { message: "Page changed during image generation. The existing rendering has been preserved." })
  }
}

/** The image prompt a request uses: an edit (reference image) or "Generate new". */
function imagePromptName(referenceImageId: string | undefined): "ai_image_edit" | "ai_image_generation" {
  return referenceImageId ? "ai_image_edit" : "ai_image_generation"
}

/**
 * SPEC-0011: an image generation or edit renders the prompt captured at
 * admission, never the disk. As before, the selected template's source is trimmed
 * before it is parsed (rendered variables are not trimmed). An empty file is
 * null, as before: the caller then sends the user's prompt as written.
 */
async function renderAdmittedImagePrompt(captured: CapturedPromptSources, promptName: string, modelId: string, context: Record<string, unknown>): Promise<string | null> {
  const engine = createPromptEngine(captured)
  const source = captured.files.get(engine.resolvePrompt(promptName, { modelId }).filePath)
  if (source === undefined) throw new PromptInputUnavailableError(promptName, "unreadable")
  if (source === "") return null
  return engine.renderText(promptName, context, { modelId, trimSource: true })
}

async function executeAiImageGeneration(params: AiImageGenParams): Promise<{
  imageId: string; width: number; height: number; originalWidth: number; originalHeight: number
}> {
  const {
    bookDir, dbPath, credentials, pageId, prompt,
    referenceImageId, targetImageId, style, imageType, styleImageId,
    modelId,
  } = params

  assertImageSectionTarget(params)

  // The prompt template for edit vs generate, captured at admission
  const isEditMode = !!referenceImageId
  const finalPrompt = (params.admittedPrompt
    && await renderAdmittedImagePrompt(params.admittedPrompt, imagePromptName(referenceImageId), modelId, { user_prompt: prompt, style: style || null, image_type: imageType || null }))
    ?? prompt

  // Look up target image dimensions
  let originalWidth = 0
  let originalHeight = 0
  let referenceImagePath: string | undefined
  let styleImagePath: string | undefined
  if (targetImageId || referenceImageId || styleImageId) {
    const db0 = openBookDb(dbPath)
    try {
      if (targetImageId) {
        const row = db0.get(
          "SELECT width, height FROM images WHERE image_id = ?",
          [targetImageId]
        ) as { width: number; height: number } | undefined
        if (row) {
          originalWidth = row.width
          originalHeight = row.height
        }
      }
      if (referenceImageId) {
        const row = db0.get(
          "SELECT path FROM images WHERE image_id = ?",
          [referenceImageId]
        ) as { path: string } | undefined
        if (row) referenceImagePath = path.join(bookDir, row.path)
      }
      if (styleImageId) {
        const row = db0.get(
          "SELECT path FROM images WHERE image_id = ?",
          [styleImageId]
        ) as { path: string } | undefined
        if (row) styleImagePath = path.join(bookDir, row.path)
      }
    } finally {
      db0.close()
    }
  }

  // Legacy size fallback for adapters without flexible ratio support.
  let size = "1024x1024"
  if (originalWidth > 0 && originalHeight > 0) {
    const ratio = originalWidth / originalHeight
    if (ratio > 1.2) size = "1536x1024"
    else if (ratio < 0.8) size = "1024x1536"
  }

  const referenceImages: Array<{ data: Buffer; name: string }> = []
  let referenceData: Buffer | undefined
  let styleData: Buffer | undefined
  if (referenceImagePath && fs.existsSync(referenceImagePath)) {
    referenceData = fs.readFileSync(referenceImagePath)
    referenceImages.push({ data: referenceData, name: path.basename(referenceImagePath) })
  }
  if (styleImagePath && fs.existsSync(styleImagePath)) {
    styleData = fs.readFileSync(styleImagePath)
    referenceImages.push({ data: styleData, name: path.basename(styleImagePath) })
  }
  // SPEC-0011 AC-12: an edit's record names the input images by the bytes this
  // call sends, hashed from the buffers just read. An edit that could not read
  // a requested reference or style image is sent without it, as before, and
  // gets no record.
  const sentDigest = (data: Buffer) => crypto.createHash("sha256").update(data).digest("hex")
  const editInputs: EditedImageProvenance["inputs"] | undefined =
    isEditMode && referenceData && (!styleImageId || styleData)
      ? { reference: { imageId: referenceImageId!, sha256: sentDigest(referenceData) },
          ...(styleImageId && styleData ? { style: { imageId: styleImageId, sha256: sentDigest(styleData) } } : {}) }
      : undefined

  const logStorage = createBookStorage(params.safeLabel, params.booksDir)
  let generated: Awaited<ReturnType<typeof generateImageWithCache>>
  try {
    generated = await generateImageWithCache({
      providerCredentials: credentials,
      modelId,
      prompt: finalPrompt,
      // Source edits preserve reference proportions. A style reference alone
      // still needs the target ratio rather than the style image's proportions.
      ...(!isEditMode ? {
        size: size as `${number}x${number}`,
        ...(originalWidth > 0 && originalHeight > 0
          ? { aspectRatio: originalWidth / originalHeight } : {}),
      } : {}),
      referenceImages,
      cacheDir: path.join(bookDir, ".cache"),
      timeoutMs: 180_000,
      log: {
        taskType: "image-generation",
        pageId,
        promptName: referenceImageId ? "ai-image-edit" : "ai-image-generate",
      },
      onLog: (entry) => logStorage.appendLlmLog(entry),
    })
  } finally {
    logStorage.close()
  }

  assertImageSectionTarget(params)
  const buffer = Buffer.from(generated.base64, "base64")
  const hash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 16)

  const { width, height } = generated

  if (originalWidth === 0) originalWidth = width
  if (originalHeight === 0) originalHeight = height

  const db = openBookDb(dbPath)
  try {
    const prefix = referenceImageId ?? pageId
    // Ids with generation- or edit-record history are never minted again, even
    // after their image row was removed (page deletion), so a record keeps its bytes.
    const existing = db.all(
      "SELECT image_id FROM images WHERE image_id LIKE ? UNION SELECT item_id FROM node_data WHERE node IN (?, ?) AND item_id LIKE ?",
      [`${prefix}_ai%`, GENERATED_IMAGE_PROVENANCE_NODE, EDITED_IMAGE_PROVENANCE_NODE, `${prefix}_ai%`]
    ) as Array<{ image_id: string }>
    let maxN = 0
    for (const row of existing) {
      const m = row.image_id.match(/_ai(\d+)$/)
      if (m) maxN = Math.max(maxN, parseInt(m[1], 10))
    }
    const newImageId = `${prefix}_ai${maxN + 1}`

    const extension = imageFileExtension(generated.mimeType)
    // A certified image is published under its content name
    // (`<id>--<sha256>.<ext>`), never replacing an existing file; identical
    // bytes left by a failed publication are reused by a retry. Other images
    // keep their existing `<id>.<ext>` name.
    const certified = params.admittedRecord && (!isEditMode || editInputs) ? params.admittedRecord : undefined
    const stored = certified ? storeImmutableAsset(bookDir, ["images"], newImageId, extension, buffer) : undefined
    const filename = stored?.fileName ?? `${newImageId}.${extension}`
    const imagesDir = path.join(bookDir, "images")
    fs.mkdirSync(imagesDir, { recursive: true })
    if (!stored) fs.writeFileSync(path.join(imagesDir, filename), buffer)

    if (stored && certified) {
      // The image row, which reserves the id, and its generation or edit record
      // publish in one transaction; a failure leaves neither (the content-named
      // file remains, unreferenced).
      const recordStorage = createBookStorage(params.safeLabel, params.booksDir)
      try {
        const asset = { relativePath: `images/${filename}`, sha256: stored.contentHash, width, height, mimeType: generated.mimeType }
        if (editInputs) recordStorage.putEditedImage({ format: 1, imageId: newImageId, pageId, asset, inputs: editInputs, promptInput: certified })
        else recordStorage.putGeneratedImage({ format: 1, imageId: newImageId, pageId, asset, promptInput: certified })
      } finally { recordStorage.close() }
    } else db.run(
      `INSERT INTO images (image_id, page_id, path, hash, width, height, source)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (image_id) DO UPDATE SET
         page_id = excluded.page_id,
         path = excluded.path,
         hash = excluded.hash,
         width = excluded.width,
         height = excluded.height,
         source = excluded.source`,
      [newImageId, pageId, `images/${filename}`, hash, width, height, "crop"]
    )

    // Auto-save: update rendering HTML with the new image
    if (params.sectionIndex !== undefined && params.mode) {
      try {
        const storage = createBookStorage(params.safeLabel, params.booksDir)
        try {
          const renderingRow = storage.getLatestNodeData("web-rendering", pageId)
          if (renderingRow) {
            const parsed = WebRenderingOutput.safeParse(renderingRow.data)
            if (parsed.success) {
              const rendering = withLegacyRenderingOwnership(storage, pageId, parsed.data, true)
              const si = params.sectionIndex
              const urlPrefix = `/api/books/${params.safeLabel}/images`
              rendering.sections = rendering.sections.map((s) => {
                if (s.sectionIndex !== si || renderedSectionId(s) !== params.sectionTarget?.sectionId) return s
                let html = s.html
                if (params.mode === "swap" && params.targetImageId) {
                  const tid = params.targetImageId
                  html = html.replace(new RegExp(`data-id="${tid}"`, "g"), `data-id="${newImageId}"`)
                  html = html.replace(new RegExp(`${urlPrefix}/${tid}`, "g"), `${urlPrefix}/${newImageId}`)
                  const escaped = newImageId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
                  html = html.replace(
                    new RegExp(`(<img[^>]*data-id="${escaped}"[^>]*?)(/?>)`, "g"),
                    (_, before, close) => {
                      let tag = before as string
                      tag = tag.replace(/\s+width="[^"]*"/, "")
                      tag = tag.replace(/\s+height="[^"]*"/, "")
                      // Keep the existing layout box, but contain the output
                      // inside it instead of stretching/cropping textbook content.
                      tag = tag.replace(/\s+style=(["'])(.*?)\1/i, (_, quote: string, css: string) => {
                        const retained = css.replace(/(?:^|;)\s*object-fit\s*:[^;]*/gi, "")
                        return ` style=${quote}${retained};object-fit:contain!important${quote}`
                      })
                      if (!/\sstyle=/i.test(tag)) tag += ' style="object-fit:contain!important"'
                      return `${tag} width="${originalWidth}" height="${originalHeight}"${close}`
                    }
                  )
                } else if (params.mode === "add") {
                  const imgTag = `<img data-id="${newImageId}" src="${urlPrefix}/${newImageId}" width="${width}" height="${height}" alt="${newImageId}" class="w-full" />`
                  const closingIdx = html.lastIndexOf("</section>")
                  html = closingIdx >= 0
                    ? html.slice(0, closingIdx) + imgTag + html.slice(closingIdx)
                    : html + imgTag
                }
                return { ...s, html }
              })
              saveStoryboardNode(storage, "web-rendering", pageId, rendering, { renderingOrigin: "authored-edit" })
            }
          }
        } finally {
          storage.close()
        }
      } catch (err) {
        throw err
      }
    }

    return { imageId: newImageId, width, height, originalWidth, originalHeight }
  } finally {
    db.close()
  }
}

/** Clear storyboard-dependent data when page text, rendering, or images change. */
function clearCaptionData(storage: Storage): void {
  // Catalog outputs and attempt history survive edits. Their current input
  // signatures, not cleared completion rows, determine freshness.
  storage.clearNodesByType(["accessibility-assessment"])
}

/** The page's current image-filtering list; 409 when Extract hasn't made one. */
function readPageImageList(storage: Storage, pageId: string): { version: number; data: ImageClassificationOutput } {
  const row = storage.getLatestNodeData("image-filtering", pageId)
  const parsed = ImageClassificationOutput.safeParse(row?.data)
  if (!row || !parsed.success) {
    throw new HTTPException(409, { message: `Page ${pageId} has no extracted image list yet. Run Extract first.` })
  }
  return { version: row.version, data: parsed.data }
}

/** Append an image, unpruned, to the page's current image-filtering list as a
 *  new version. Returns that version (or the current one if already listed). */
function addImageToPageList(storage: Storage, pageId: string, imageId: string): number {
  return storage.transaction(() => {
    const current = readPageImageList(storage, pageId)
    if (current.data.images.some((img) => img.imageId === imageId)) return current.version
    return storage.putNodeData("image-filtering", pageId, {
      ...current.data,
      images: [...current.data.images, { imageId, isPruned: false }],
    })
  })
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** `addToPage` on the crop/upload routes is checked before anything is
 *  written, so a refused add leaves no image behind. */
function assertPageImageList(safeLabel: string, booksDir: string, pageId: string): void {
  const storage = createBookStorage(safeLabel, booksDir)
  try {
    readPageImageList(storage, pageId)
  } finally {
    storage.close()
  }
}

/** Add an image created earlier in this request to its page's image list. If
 *  that fails, remove the image again (row + file) so the failed add leaves
 *  nothing unreferenced behind and a retry starts clean. */
function addCreatedImageToPage(
  storage: Storage,
  db: ReturnType<typeof openBookDb>,
  bookDir: string,
  image: { imageId: string; pageId: string; relativePath: string; createdHere: boolean },
): number {
  try {
    return addImageToPageList(storage, image.pageId, image.imageId)
  } catch (err) {
    if (image.createdHere) {
      try {
        db.run("DELETE FROM images WHERE image_id = ?", [image.imageId])
        fs.rmSync(path.join(bookDir, image.relativePath), { force: true })
      } catch {
        // Best effort — report the original failure.
      }
    }
    throw err
  }
}

const RestorableNode = z.enum([
  "tts",
  "image-translation",
  "toc-generation",
  "glossary",
  "quiz-generation",
  "text-catalog-translation",
  "core-tts-catalog",
  "easy-read",
  "image-filtering",
  "image-captioning",
  "page-sectioning",
  "web-rendering",
  "element-audio",
])
type RestorableNode = z.infer<typeof RestorableNode>

/**
 * Invalidate outputs derived from a restored entity. A pointer move is still a
 * data mutation: keeping outputs generated from the abandoned version would
 * leave the book in a mixed state. The policies follow each node's actual
 * catalog, translation, speech, and packaging dependencies.
 */
function clearRestoredNodeDependents(
  storage: Storage,
  node: RestorableNode,
  itemId: string,
  previousVersion?: number,
): void {
  if (SourceGeneratorStep.safeParse(node).success && previousVersion !== storage.getLatestNodeData(node, itemId)?.version) {
    markSourceGenerationNeedsUpdate(storage, SourceGeneratorStep.parse(node))
  }
  // Speech preparation freshness is derived from current display text on read;
  // a restored translation needs no explicit invalidation.
  clearCaptionData(storage)
}

/** Sectioning may make its rendering obsolete. Catalog freshness is derived
 * independently and must not erase downstream run/error history. */
function markStoryboardChainStale(
  storage: Storage,
  { includeStoryboard = true }: { includeStoryboard?: boolean } = {}
): void {
  if (includeStoryboard) storage.clearStepRuns(PIPELINE.find((stage) => stage.name === "storyboard")!.steps.map((step) => step.name))
}

/**
 * A running pipeline step can commit node data and mark itself complete after a
 * manual Sectioning mutation. Refuse the mutation instead of letting that stale
 * completion resurrect the downstream chain as "done".
 */
function assertNoActivePipelineRun(storage: Storage): void {
  const runningSteps = storage
    .getStepRuns()
    .filter((run) => run.status === "running")
    .map((run) => run.step)
  if (runningSteps.length === 0) return

  throw new HTTPException(409, {
    message: `Cannot change sectioning while pipeline steps are running: ${runningSteps.join(", ")}. Wait for the run to finish or cancel it first.`,
  })
}

/**
 * Save storyboard (web-rendering) node data and clear stale downstream data.
 * Use for all user-initiated storyboard saves (NOT pipeline stage runs).
 */
function saveStoryboardNode(
  storage: Storage,
  node: "page-sectioning" | "web-rendering",
  itemId: string,
  data: unknown,
  { renderingInSync = false, renderingChanged = false, movedIds, movedContentIds, mergeState, renderingOrigin }: { renderingInSync?: boolean; renderingChanged?: boolean; movedIds?: ReadonlySet<string>; movedContentIds?: ReadonlySet<string>; mergeState?: StoryboardMergeState; renderingOrigin?: "authored-edit" | "source-carryover" } = {}
): number {
  if (node === "page-sectioning") assertNoActivePipelineRun(storage)
  return storage.transaction(() => {
    const beforeCatalog = buildTextCatalogSnapshot(storage, storage.getPages())
    const conflictsBefore = beforeCatalog.conflicts ?? []
    const localIds = sourceTextIds([
      storage.getLatestNodeData("page-sectioning", itemId)?.data,
      storage.getLatestNodeData("web-rendering", itemId)?.data,
    ])
    const localContentIds = sourceContentIds([
      storage.getLatestNodeData("page-sectioning", itemId)?.data,
      storage.getLatestNodeData("web-rendering", itemId)?.data,
    ])
    // Extracted images are pre-existing even before a section references them:
    // a legacy id ending `_audio` must not be rejected as newly introduced.
    const extractedImageIds = storage.getPageImages(itemId).map((image) => image.imageId)
    const parsed = node === "web-rendering" ? WebRenderingOutput.safeParse(data) : null
    const priorSectioning = node === "page-sectioning" ? PageSectioningOutput.safeParse(storage.getLatestNodeData(node, itemId)?.data) : null
    let unchangedVersion: number | undefined
    let saved = parsed?.success ? {
      ...parsed.data,
      sections: withLegacyRenderingOwnership(storage, itemId, parsed.data).sections.map((section) => {
        const owner = renderedSectionId(section)
        return owner ? { ...scopeLegacyActivityIds(section, owner), sectionId: owner } : section
      }),
    } : node === "page-sectioning" ? stampManualEdits(
      priorSectioning?.success ? [priorSectioning.data] : [],
      [PageSectioningOutput.parse(data)], () => itemId,
      (before, after) => !renderingChanged && inputSignature(before.sections) === inputSignature(after.sections),
    )[0] : data
    if (node === "web-rendering") {
      const previous = WebRenderingOutput.safeParse(storage.getLatestNodeData(node, itemId)?.data)
      if (mergeState) {
        // Only the guarded structural transaction supplies this internal option.
        saved = markStoryboardMerge({ ...(previous.success ? previous.data : {}), ...WebRenderingOutput.parse(saved) }, mergeState)
      } else {
        const { mergeState: _suppliedMarker, ...content } = WebRenderingOutput.parse(saved)
        const normalized = previous.success ? { ...previous.data, sections: withLegacyRenderingOwnership(storage, itemId, previous.data).sections.map(section => {
          const owner = renderedSectionId(section)
          return owner ? { ...scopeLegacyActivityIds(section, owner), sectionId: owner } : section
        }) } : undefined
        // A no-op keeps the selected server metadata and version, rather than
        // persisting the editor's content-only transport as a new authorship.
        if (previous.success && storyboardContentEqual(normalized, content)) {
          unchangedVersion = storage.getSelectedNodeVersion(node, itemId) ?? undefined
        }
        saved = content
        if (unchangedVersion === undefined) {
          if (!renderingOrigin) throw new Error("Rendering saves require an internal origin")
          const stamped = stampStoryboardRendering(previous.success ? previous.data : undefined, content,
            { kind: renderingOrigin === "authored-edit" ? "editor" : "automatic", scope: "page" })
          const { mergeState: _endedMarker, ...withoutMarker } = stamped
          saved = withoutMarker
        }
      }
    }
    const identities = node === "page-sectioning" ? PageSectioningOutput.parse(saved).sections.map(section => section.sectionId)
      : WebRenderingOutput.parse(saved).sections.flatMap(section => renderedSectionId(section) ?? section.sectionId ?? [])
    if (invalidPublicOutputIdentity(storage, itemId, identities) !== undefined) {
      throw new HTTPException(409, { message: "STORYBOARD_INPUT_CHANGED: Section identities must be safe, unique and owned by this page." })
    }
    // A changed rendering only re-stamps the owning page's authorship. Once the
    // page is already manual, the stamped tree is the selected row: keep it.
    if (node === "page-sectioning" && !mergeState && priorSectioning?.success
      && inputSignature(priorSectioning.data.sections) === inputSignature(PageSectioningOutput.parse(saved).sections)
      && (!renderingChanged || priorSectioning.data.source === PageSectioningOutput.parse(saved).source)) {
      unchangedVersion = storage.getSelectedNodeVersion(node, itemId) ?? undefined
    }
    if (unchangedVersion !== undefined) return unchangedVersion
    if (node === "page-sectioning") {
      const before = PageSectioningOutput.safeParse(storage.getLatestNodeData(node, itemId)?.data)
      const after = PageSectioningOutput.parse(saved)
      const active = new Set(after.sections.map((section) => section.sectionId))
      if (before.success) retireSectionIds(storage, before.data.sections.filter((section) => !active.has(section.sectionId)).map((section) => section.sectionId))
    }
    const proposedIds = sourceTextIds(saved)
    const proposedContentIds = sourceContentIds(saved)
    const blankId = findIntroducedBlankContentId(proposedIds, [...localIds, ...(movedIds ?? [])])
    if (blankId !== undefined) throw new HTTPException(409, { message: "New content requires a nonblank data ID. Use distinct unused IDs." })
    const derivedCollision = findIntroducedDerivedIdCollision(proposedIds, [...localIds, ...(movedIds ?? [])])
    if (derivedCollision) throw new HTTPException(409, { message: `New content conflicts with derived data ID: ${derivedCollision}. Use distinct unused IDs.` })
    const imageAudioCollision = findIntroducedImageAudioCollision(proposedContentIds, [...localContentIds, ...extractedImageIds, ...(movedContentIds ?? [])])
    if (imageAudioCollision) throw new HTTPException(409, { message: `New content conflicts with the reserved element-audio ID: ${imageAudioCollision}. Use distinct unused IDs.` })
    const introducedIds = [...proposedIds].filter(id => !localIds.has(id) && !movedIds?.has(id))
    // Cosmetic and same-ID edits need no book-history scan. Read reservations
    // before writing, and only when this save actually introduces identities.
    const spent = introducedIds.length ? collectSpentContentIds(storage) : new Set<string>()
    const nextVersion = putSourceNodeData(storage, node, itemId, saved)
    if (node === "page-sectioning" && !mergeState
      && inputSignature(priorSectioning?.success ? priorSectioning.data.sections : null) !== inputSignature(PageSectioningOutput.parse(saved).sections)) {
      const rendering = WebRenderingOutput.safeParse(storage.getLatestNodeData("web-rendering", itemId)?.data)
      if (rendering.success && rendering.data.mergeState) {
        const { mergeState: _endedOperation, ...retained } = rendering.data
        putSourceNodeData(storage, "web-rendering", itemId, retained)
      }
    }
    const afterCatalog = buildTextCatalogSnapshot(storage, storage.getPages())
    const conflictsAfter = afterCatalog.conflicts ?? []
    const introduced = findIntroducedCatalogConflict(conflictsBefore, conflictsAfter)
    if (introduced) throw new HTTPException(409, { message: `Conflicting catalog data ID: ${introduced.id}. Give different content distinct IDs before saving.` })
    // A raw editor may add a reference to active, identical shared text. It
    // cannot revive an unrelated retired ID and inherit its retained output;
    // explicit history restore remains the deliberate reactivation path.
    const reused = introducedIds.find(id => spent.has(id)
      && !beforeCatalog.entries.some(previous => previous.id === id && afterCatalog.entries.some(next => next.id === id && next.text === previous.text)))
    if (reused) throw new HTTPException(409, { message: `New content cannot reuse historical data ID: ${reused}. Use an unused ID or restore the original version.` })
    reconcileTextCatalog(storage)
    clearCaptionData(storage)
    // A sectioning change invalidates the storyboard's rendered HTML — and the
    // structural ops go further: a split drops both halves' HTML and a cross-page
    // merge empties both pages, so those sections would silently vanish from the
    // packaged book while the stage still read "done". A `web-rendering` save is
    // itself the storyboard's output, so it must NOT mark storyboard stale.
    //
    // `renderingInSync` is the Storyboard editor saving a per-section edit whose
    // HTML it has already mirrored, or has queued a targeted re-render for. The
    // storyboard is current (or seconds from it) and only its dependents are
    // behind, so resetting the stage would take the editor away for nothing.
    if (node === "page-sectioning" && inputSignature(priorSectioning?.success ? priorSectioning.data.sections : undefined) !== inputSignature(PageSectioningOutput.parse(saved).sections)) {
      markStoryboardChainStale(storage, { includeStoryboard: !renderingInSync })
    }
    return nextVersion
  })
}

/** Continuation is tied to the just-committed structural operation and exact
 * resulting versions. A later edit cannot spend this merge exception. */
function mergeContinuations(storage: Storage, label: string, booksDir: string, pageIds: string[], configPath?: string, promptsDir?: string): StoryboardRenderRequest[] {
  const snapshot = readStoryboardProtection(storage, label, booksDir, configPath, storyboardInputSources(promptsDir, configPath, booksDir, label))
  return pageIds.map(pageId => {
    const page = snapshot.pages.find(p => p.pageId === pageId)
    const data = WebRenderingOutput.parse(storage.getLatestNodeData("web-rendering", pageId)?.data)
    if (!page || !data.mergeState) throw new HTTPException(409, { message: "STORYBOARD_INPUT_CHANGED: Merge state is unavailable." })
    return { pageId, origin: { kind: "merge-render", scope: data.mergeState.scope }, sectionIds: data.mergeState.sectionIds,
      consent: { action: "merge-render", inputReceipt: snapshot.inputReceipt, pages: [page], sectionIds: data.mergeState.sectionIds, operationId: data.mergeState.operationId } }
  })
}

/**
 * Editable (step-by-step) activities are keyed by sectionIndex, so every
 * operation that renumbers sections must remap that map in lockstep — a stale
 * key would attach one section's steps to whatever section occupies the index
 * afterwards. `mapIndex` mirrors the operation's index shift (null = drop the
 * entry: its section was removed or its content changed). `cloneIndex`
 * additionally copies the entry at that original index to `cloneIndex + 1`
 * (section clone). Writes a new version only when something actually changed.
 */
function migrateEditableActivities(
  storage: Storage,
  pageId: string,
  opts: { mapIndex: (index: number) => number | null; cloneIndex?: number }
): number | null {
  const row = readEditableActivities(storage, pageId)
  if (!row) return null
  const remapped = remapEditableActivities(row.activities, opts.mapIndex)
  let activities = remapped ?? row.activities
  let changed = remapped !== null
  if (opts.cloneIndex !== undefined) {
    const source = row.activities[String(opts.cloneIndex)]
    if (source) {
      activities = { ...activities, [String(opts.cloneIndex + 1)]: structuredClone(source) }
      changed = true
    }
  }
  if (!changed) return null
  return storage.putNodeData(EDITABLE_ACTIVITY_NODE, pageId, { activities })
}

/**
 * Index map for a sectioning save that may reorder or drop sections. Step-by-step
 * activities are keyed by section index, so the remap that clone, split, merge
 * and delete already run must run here too; otherwise a reorder in Sectioning
 * leaves a stepper attached to whatever section now occupies its old index.
 * Returns null when every section kept its position.
 */
function sectionReorderMap(
  previous: PageSectioningOutput | undefined,
  next: PageSectioningOutput,
): ((index: number) => number | null) | null {
  if (!previous) return null
  const positions = new Map(next.sections.map((section, index) => [section.sectionId, index]))
  const moves = previous.sections.map((section) => positions.get(section.sectionId) ?? null)
  if (moves.length === next.sections.length && moves.every((to, from) => to === from)) return null
  return (index) => (index < moves.length ? moves[index] : null)
}

/**
 * Allocate one section id, mapping the pipeline's exhaustion error onto a 400.
 *
 * The factory itself lives in `@adt/pipeline` so the agent activity tools mint
 * ids the same way these routes do — an id derived from `sections.length`
 * collides as soon as a delete leaves a gap.
 */
function mintSectionId(storage: Storage, pageId: string): string {
  try {
    return createSectionIdFactory(storage, pageId)()
  } catch (err) {
    if (err instanceof SectionIdExhaustedError) {
      throw new HTTPException(400, { message: err.message })
    }
    throw err
  }
}

/** Point each rendering entry's data-section-id at its (re)numbered section. */
function rewriteRenderingSectionIds(
  entries: WebRenderingOutput["sections"],
  sections: Array<{ sectionId: string }>
): void {
  for (const rs of entries) {
    if (rs.sectionIndex < 0 || rs.sectionIndex >= sections.length) {
      throw new HTTPException(400, { message: "Rendering contains invalid section indexes" })
    }
    const expectedId = sections[rs.sectionIndex]?.sectionId
    if (!expectedId) {
      throw new HTTPException(400, { message: "Unable to map rendering section to sectionId" })
    }
    const alreadyOwned = renderedSectionId(rs) === expectedId
    rs.sectionId = expectedId
    if (!alreadyOwned) rs.html = stampRenderedOwner(rs.html, expectedId)
  }
}

function createNodeIdFactory(
  storage: Storage,
  pageId: string,
  sections: Array<{ nodes: ContentNodeData[] }>
): () => string {
  const usedIds = collectSpentContentIds(storage)
  const collect = (nodes: ContentNodeData[]): void => {
    for (const node of nodes) {
      usedIds.add(node.nodeId)
      if (node.children) collect(node.children)
    }
  }
  for (const section of sections) collect(section.nodes)

  let counter = 1
  return () => {
    let nextId = `${pageId}_n${String(counter).padStart(4, "0")}`
    while (usedIds.has(nextId)) {
      counter += 1
      nextId = `${pageId}_n${String(counter).padStart(4, "0")}`
    }
    usedIds.add(nextId)
    counter += 1
    return nextId
  }
}

function cloneNodesWithFreshContainerIds(
  nodes: ContentNodeData[],
  createId: () => string,
  containerIdMap: Map<string, string>
): ContentNodeData[] {
  return nodes.map((node) => {
    // Image references share one asset/caption identity. Every cloned text
    // leaf and structural container receives a fresh data ID.
    if (node.role === "image") return { ...node }
    const nextId = createId()
    containerIdMap.set(node.nodeId, nextId)
    return {
      ...node,
      nodeId: nextId,
      children: cloneNodesWithFreshContainerIds(node.children ?? [], createId, containerIdMap),
    }
  })
}

/** Resolve the complete pre-edit snapshot before any leaf moves or removals.
 * Indices address the current source order; they never establish ownership. */
function loadEditableRendering(storage: Storage, pageId: string, sectioning: PageSectioningOutput): WebRenderingOutput | null {
  const row = storage.getLatestNodeData("web-rendering", pageId)
  if (row?.data == null) return null
  const parsed = WebRenderingOutput.safeParse(row.data)
  if (!parsed.success) throw new HTTPException(409, { message: "Rendering is invalid. Restore matching versions before editing sections." })
  const fixed = storage.getLatestNodeData("fixed-layout-sectioning", pageId)
  if (fixed?.data != null) {
    const positioned = PageSectioningOutput.safeParse(fixed.data)
    const projected = withLegacyRenderingOwnership(storage, pageId, parsed.data)
    if (!positioned.success || projected.sections.some(entry => !resolveRenderedSection(entry, positioned.data.sections, projected.sections))) {
      throw new HTTPException(409, { message: "Section ownership is ambiguous. The existing content has been preserved." })
    }
    // Fixed HTML belongs to the independently published positioned tree.
    // Semantic edits cannot clone/remap/drop that pair by semantic array index.
    return null
  }
  const seen = new Set<string>()
  const sections = withLegacyRenderingOwnership(storage, pageId, parsed.data).sections.map(entry => {
    const owner = renderedSectionId(entry)
    const matches = sectioning.sections.flatMap((section, index) => section.sectionId === owner ? [index] : [])
    if (!owner || seen.has(owner) || matches.length !== 1) {
      throw new HTTPException(409, { message: "Section ownership is ambiguous. The existing content has been preserved." })
    }
    seen.add(owner)
    return { ...entry, sectionIndex: matches[0] }
  })
  return { sections }
}

export function createPageRoutes(
  booksDir: string,
  promptsDir: string,
  webAssetsDir: string,
  configPath?: string,
  taskService?: TaskService,
  reviewApplicationContext?: ReviewApplicationContext
): Hono {
  const app = new Hono()
  app.use("/books/:label/*", bookWriterMiddleware(booksDir))
  app.use("/books/:label", bookWriterMiddleware(booksDir))

  // GET /books/:label/pages — List pages with pipeline status
  app.get("/books/:label/pages", (c) => {
    const { label } = c.req.param()
    const safeLabel = parseBookLabel(label)
    const dbPath = getDbPath(safeLabel, booksDir)

    if (!fs.existsSync(dbPath)) {
      // The wizard creates the PDF before Extract creates the database.
      if (fs.existsSync(path.join(path.dirname(dbPath), `${safeLabel}.pdf`))) return c.json([])
      throw new HTTPException(404, {
        message: `Book not found or not yet extracted: ${safeLabel}`,
      })
    }

    const db = openBookDb(dbPath)
    let inventoryStorage: Storage | undefined
    try {
      const pages = db.all(
        "SELECT page_id, page_number, text FROM pages ORDER BY page_number"
      ) as Array<{ page_id: string; page_number: number; text: string }>

      // Check which pages have web-rendering output, and load latest rendering
      // per page so we can compute per-section activity flags.
      const rendered = new Set<string>()
      const renderingByPage = new Map<string, { version: number; activityBySectionIndex: Map<number, boolean> }>()
      // Projected from the same selected rows; absent/null/malformed stay unknown.
      const classificationByPage = new Map<string, StoryboardClassification>()
      const renderRows = readCurrentNodeRows(db, "web-rendering")
      const seenRenderings = new Set<string>()
      for (const row of renderRows) {
        if (seenRenderings.has(row.item_id)) continue
        seenRenderings.add(row.item_id)
        // The selected NULL row invalidates output; history is not a fallback.
        if (row.data === null || row.data.trim() === "null") continue
        rendered.add(row.item_id)
        try {
          const parsed = JSON.parse(row.data) as {
            sections?: Array<{
              sectionIndex: number
              activityReasoning?: string
              activityAnswers?: Record<string, unknown>
            }>
          }
          classificationByPage.set(row.item_id, classifyStoryboardRendering(parsed, row.item_id))
          const activityBySectionIndex = new Map<number, boolean>()
          for (const s of parsed.sections ?? []) {
            const hasActivity =
              (typeof s.activityReasoning === "string" && s.activityReasoning.length > 0) ||
              (s.activityAnswers != null && Object.keys(s.activityAnswers).length > 0)
            if (hasActivity) activityBySectionIndex.set(s.sectionIndex, true)
          }
          renderingByPage.set(row.item_id, { version: row.version, activityBySectionIndex })
        } catch {
          // Ignore malformed rendering rows — page still flagged as rendered.
        }
      }

      // Check which pages have image-captioning output
      const captioned = new Set<string>()
      const captionRows = readCurrentNodeRows(db, "image-captioning")
      const seenCaptions = new Set<string>()
      for (const row of captionRows) {
        if (seenCaptions.has(row.item_id)) continue
        seenCaptions.add(row.item_id)
        if (row.data !== null && row.data.trim() !== "null") captioned.add(row.item_id)
      }

      // Per-page caption tallies (described, decorative, missing, edited by hand)
      // from the same current captioning rows.
      const captionCounts = new Map<string, CaptionCounts>()
      for (const row of captionRows) {
        if (captionCounts.has(row.item_id)) continue
        try {
          captionCounts.set(row.item_id, countCaptions(JSON.parse(row.data ?? "null")))
        } catch {
          captionCounts.set(row.item_id, NO_CAPTIONS)
        }
      }

      // Preserve extraction counts and include active assets introduced later
      // through Storyboard or Glossary. Captions must discover these before a
      // caption exists, even on pages with no retained extracted images.
      const imageIdsByPage = new Map<string, Set<string>>()
      const filteringCounts = new Map<string, FilteringCounts>()
      const imageRows = readCurrentNodeRows(db, "image-filtering")
      for (const row of imageRows) {
        if (!imageIdsByPage.has(row.item_id)) {
          try {
            const parsed = JSON.parse(row.data ?? "null")
            const images = parsed.images as Array<{ imageId: string }>
            // Exclude page image from count
            imageIdsByPage.set(row.item_id, new Set(images
              .filter((img) => img.imageId !== `${row.item_id}_page`)
              .map((img) => img.imageId)))
            filteringCounts.set(row.item_id, countFiltering(parsed.images, `${row.item_id}_page`))
          } catch {
            imageIdsByPage.set(row.item_id, new Set())
          }
        }
      }
      const storage = inventoryStorage = createBookStorage(safeLabel, booksDir)
      // This read-only list tolerates damaged page JSON just like coverage.
      // Keep the complete-inventory contract of catalog mutation callers intact.
      const inventoryView: Storage = { ...storage, getLatestNodeData(node, itemId) {
        try { return storage.getLatestNodeData(node, itemId) }
        catch (error) {
          if (error instanceof SyntaxError && node === "web-rendering") return null
          throw error
        }
      } }
      for (const image of storage.readSnapshot(() => buildImageInventory(inventoryView))) {
        if (!image.pageId || !image.available) continue
        const ids = imageIdsByPage.get(image.pageId) ?? new Set<string>()
        ids.add(image.id)
        imageIdsByPage.set(image.pageId, ids)
      }

      // Get section counts, pruned indices, sectionIds, and flattened text per page from page-sectioning node data
      const sectionCounts = new Map<string, number>()
      const prunedSections = new Map<string, number[]>()
      const sectionsByPage = new Map<string, PageSummarySection[]>()
      const sectioningVersions = new Map<string, number>()
      const structuredText = new Map<string, string>()
      const structuringRows = readCurrentNodeRows(db, "page-sectioning")
      for (const row of structuringRows) {
        if (sectionCounts.has(row.item_id)) continue
        sectioningVersions.set(row.item_id, row.version)
        try {
          const parsed = JSON.parse(row.data ?? "null")
          const rawSections = parsed.sections as Array<{
            sectionId?: string
            sectionType?: string
            isPruned?: boolean
            nodes?: unknown[]
          }>
          sectionCounts.set(row.item_id, rawSections?.length ?? 0)
          const pruned = (rawSections ?? []).reduce<number[]>((acc, s, i) => {
            if (s.isPruned) acc.push(i)
            return acc
          }, [])
          if (pruned.length > 0) prunedSections.set(row.item_id, pruned)

          const activityMap = renderingByPage.get(row.item_id)?.activityBySectionIndex

          // Walk a content tree, collecting visible text. Used both for the
          // whole-page preview and the per-section preview.
          const collectText = (
            nodes: unknown[] | undefined,
            { skipPruned }: { skipPruned: boolean }
          ): string => {
            const parts: string[] = []
            const walk = (node: { isPruned?: boolean; text?: string; children?: unknown[] }): void => {
              if (skipPruned && node.isPruned) return
              if (typeof node.text === "string" && node.text.length > 0) parts.push(node.text)
              if (Array.isArray(node.children)) {
                for (const c of node.children) walk(c as typeof node)
              }
            }
            for (const n of nodes ?? []) walk(n as { isPruned?: boolean; text?: string; children?: unknown[] })
            return parts.join("\n")
          }

          const sectionEntries: PageSummarySection[] = (rawSections ?? []).map((s, i) => {
            // A missing legacy identity has no feedback/edit destination. The
            // sidebar displays sectionIndex; never fabricate identity from it.
            const sectionId = s.sectionId ?? ""
            // Pruned sections keep their own text in the per-section preview so
            // they can be displayed in the storyboard sidebar even when grayed out.
            const sectionText = collectText(s.nodes, { skipPruned: false })
            return {
              sectionId,
              sectionIndex: i,
              sectionType: s.sectionType ?? "",
              // Flag activities by section type (covers types with no fixed
              // answers, e.g. open-ended) and fall back to rendered activity
              // metadata. Matches the storyboard banner detection.
              isActivity:
                (s.sectionType ?? "").startsWith("activity_") || activityMap?.get(i) === true,
              isPruned: !!s.isPruned,
              textPreview: sectionText.slice(0, 200),
            }
          })
          sectionsByPage.set(row.item_id, sectionEntries)

          // Page-level preview ignores pruned sections + pruned leaves.
          const pageParts: string[] = []
          for (const section of rawSections ?? []) {
            if (section.isPruned) continue
            pageParts.push(collectText(section.nodes, { skipPruned: true }))
          }
          structuredText.set(row.item_id, pageParts.join("\n"))
        } catch {
          sectionCounts.set(row.item_id, 0)
        }
      }

      const pageSizes = new Map<string, { width: number; height: number }>()
      const pageImageRows = db.all(
        "SELECT page_id, width, height FROM images WHERE image_id = page_id || '_page'",
      ) as Array<{ page_id: string; width: number; height: number }>
      for (const row of pageImageRows) pageSizes.set(row.page_id, { width: row.width, height: row.height })
      // One bounded read of the selected positioned rows; history is not read.
      const renderOwnersByPage = new Map(readCurrentNodeRows(db, "fixed-layout-sectioning")
        .map(row => [row.item_id, projectPageRenderOwners(row)] as const))

      const coverage = currentStoryboardCoverageByPage(storage, path.dirname(dbPath), pages.map(page => page.page_id))
      for (const page of pages) {
        if (coverage.get(page.page_id)!.rendered === 0) rendered.delete(page.page_id)
      }
      const result: PageSummary[] = pages.map((p) => ({
        pageId: p.page_id,
        pageNumber: p.page_number,
        hasRendering: rendered.has(p.page_id),
        hasCaptioning: captioned.has(p.page_id),
        textPreview: structuredText.get(p.page_id) ?? p.text.slice(0, 150),
        imageCount: imageIdsByPage.get(p.page_id)?.size ?? 0,
        ...filteringCounts.get(p.page_id),
        ...(captionCounts.get(p.page_id) ?? NO_CAPTIONS),
        wordCount: p.text.trim() ? p.text.trim().split(/\s+/).length : 0,
        sectionCount: sectionCounts.get(p.page_id) ?? 0,
        prunedSections: prunedSections.get(p.page_id) ?? [],
        renderingVersion: renderingByPage.get(p.page_id)?.version ?? null,
        sectioningVersion: sectioningVersions.get(p.page_id) ?? null,
        sections: sectionsByPage.get(p.page_id) ?? [],
        storyboardClassification: classificationByPage.get(p.page_id) ?? "unknown",
        // Cross-check: empty extracted text layer, but the Sectioning step
        // recovered text from the page image → the PDF isn't exposing this
        // page's text directly (scanned/image-only page).
        extractionWarning: classifyExtractionWarning(p.text, structuredText.get(p.page_id)),
        pageWidth: pageSizes.get(p.page_id)?.width ?? null,
        pageHeight: pageSizes.get(p.page_id)?.height ?? null,
        renderOwners: renderOwnersByPage.get(p.page_id) ?? null,
      }))

      return c.json(result)
    } finally {
      try { inventoryStorage?.close() } finally { db.close() }
    }
  })

  // GET /books/:label/pages/:pageId — Full page data with pipeline outputs
  app.get("/books/:label/pages/:pageId", (c) => {
    const { label, pageId } = c.req.param()
    const safeLabel = parseBookLabel(label)
    const dbPath = getDbPath(safeLabel, booksDir)

    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, {
        message: `Book not found: ${safeLabel}`,
      })
    }

    const db = openBookDb(dbPath)
    try {
      // Get page data
      const pageRows = db.all(
        "SELECT page_id, page_number, text FROM pages WHERE page_id = ?",
        [pageId]
      ) as Array<{ page_id: string; page_number: number; text: string }>

      if (pageRows.length === 0) {
        throw new HTTPException(404, {
          message: `Page not found: ${pageId}`,
        })
      }

      const page = pageRows[0]

      // Get pipeline outputs (data + version). Reads the *current* version
      // (node_current pointer), falling back to MAX(version) when unset — so
      // rolling back to an older version is reflected here.
      const getNodeData = (node: string): { data: unknown; version: number } | null => {
        const row = readCurrentNodeRow(db, node, pageId)
        return row ? { data: JSON.parse(row.data), version: row.version } : null
      }

      const sectioningNode = getNodeData("page-sectioning")
      const imageClassNode = getNodeData("image-filtering")
      const imageCroppingNode = getNodeData("image-cropping")
      const renderingNode = getNodeData("web-rendering")
      let sectioningSynchronization: PageDetail["sectioningSynchronization"] = null
      if (renderingNode) {
        const parsed = WebRenderingOutput.safeParse(renderingNode.data)
        if (parsed.success) {
          const storage = createBookStorage(safeLabel, booksDir)
          try {
            renderingNode.data = withLegacyRenderingOwnership(storage, pageId, parsed.data, true)
            sectioningSynchronization = renderingOwnershipSynchronization(storage, pageId)
          }
          finally { storage.close() }
        }
      }
      const imageCaptioningNode = getNodeData("image-captioning")
      const positionedTextNode = getNodeData("positioned-text")
      // Book-level font profile (item_id "book", not the page id).
      const fontProfileRows = db.all(
        "SELECT data FROM node_data WHERE node = 'font-profile' AND item_id = 'book' ORDER BY version DESC LIMIT 1",
        []
      ) as Array<{ data: string }>
      const fontProfile =
        fontProfileRows.length > 0
          ? (JSON.parse(fontProfileRows[0].data) as PageDetail["fontProfile"])
          : null
      // Resolve the reflowable base font (gated): null for fixed-layout books
      // and for the Merriweather default. Mirrors resolveReflowableFontChain so
      // the storyboard preview shell can apply the same font packaging does.
      let reflowableFontFamily: string | null = null
      try {
        const cfg = loadBookConfig(safeLabel, booksDir, configPath)
        const fixedLayout = isFixedLayoutBook(cfg)
        if (!fixedLayout) {
          const registryRows = db.all(
            "SELECT data FROM node_data WHERE node = 'font-registry' AND item_id = 'book' ORDER BY version DESC LIMIT 1",
            []
          ) as Array<{ data: string }>
          const registryParsed = registryRows.length > 0
            ? BookFontRegistry.safeParse(JSON.parse(registryRows[0].data))
            : null
          const bodyFont = registryParsed?.success ? bookBodyFont(registryParsed.data) : null
          if (bodyFont) reflowableFontFamily = bookFontFamilyChain(bodyFont)
        }
        // Same resolver packaging + preview use, so the Extract display and the
        // storyboard preview can't drift from the shipped output.
        if (!reflowableFontFamily) {
          reflowableFontFamily = reflowableFontChain(fontProfile?.category ?? null, {
            fixedLayout,
            reflowableFont: cfg.reflowable_font,
          })
        }
      } catch {
        // config unavailable → no override
      }

      // Validate the stored blob against the canonical tree schema; if it
      // doesn't match (older data or a failed run), return null so the
      // editor can offer a re-run instead of crashing.
      let sectioningTreeForUI: unknown = null
      if (sectioningNode) {
        const parsed = PageSectioningOutput.safeParse(sectioningNode.data)
        if (parsed.success) sectioningTreeForUI = parsed.data
      }

      // Cross-check the empty text layer against the Sectioning step's
      // vision-recovered text (see classifyExtractionWarning). Read from the raw
      // stored blob — the SAME source the pages-summary route uses — so the
      // warning stays consistent across the grid badge, banners, sidebar, and
      // this detail view even when the blob doesn't fully validate against the
      // canonical schema. Only walked when the text layer is empty, since
      // classifyExtractionWarning short-circuits on non-empty text.
      const recoveredSectioningText =
        page.text.trim().length === 0
          ? flattenVisibleSectioningText(
              (sectioningNode?.data as { sections?: Array<{ isPruned?: boolean; nodes?: unknown[] }> } | null)
                ?.sections
            )
          : ""

      // Per-image meta (width/height/bounds) — sourced directly from the
      // images table rather than node_data so it reflects the latest state.
      const imageMetaRows = db.all(
        "SELECT image_id, width, height, bounds_x, bounds_y, bounds_w, bounds_h FROM images WHERE page_id = ? ORDER BY image_id",
        [pageId]
      ) as Array<{
        image_id: string
        width: number
        height: number
        bounds_x: number | null
        bounds_y: number | null
        bounds_w: number | null
        bounds_h: number | null
      }>
      const imagesMeta: PageDetail["imagesMeta"] = imageMetaRows.map((r) => {
        const meta: PageDetail["imagesMeta"][number] = {
          imageId: r.image_id,
          width: r.width,
          height: r.height,
        }
        if (r.bounds_x !== null && r.bounds_y !== null && r.bounds_w !== null && r.bounds_h !== null) {
          meta.bounds = { x: r.bounds_x, y: r.bounds_y, width: r.bounds_w, height: r.bounds_h }
        }
        return meta
      })

      const catalogStorage = createBookStorage(safeLabel, booksDir)
      let captionSourceSignature: string
      try { captionSourceSignature = editSourceSignature(catalogOutputs(catalogStorage, safeLabel, booksDir, promptsDir, configPath, { kinds: ["caption"] }), "caption", undefined, pageId) }
      finally { catalogStorage.close() }
      const result: PageDetail = {
        sectioningSynchronization,
        renderTree: projectPageRenderTree(readCurrentNodeRow(db, "fixed-layout-sectioning", pageId)),
        captionSourceSignature,
        pageId: page.page_id,
        pageNumber: page.page_number,
        text: page.text,
        sectioningTree: sectioningTreeForUI,
        imageClassification: imageClassNode?.data ?? null,
        imageCropping: imageCroppingNode?.data ?? null,
        rendering: renderingNode?.data ?? null,
        imageCaptioning: imageCaptioningNode?.data ?? null,
        imagesMeta,
        fonts: derivePageFonts(positionedTextNode?.data),
        fontProfile,
        reflowableFontFamily,
        extractionWarning: classifyExtractionWarning(page.text, recoveredSectioningText),
        versions: {
          sectioning: sectioningNode?.version ?? null,
          imageClassification: imageClassNode?.version ?? null,
          imageCropping: imageCroppingNode?.version ?? null,
          rendering: renderingNode?.version ?? null,
          imageCaptioning: imageCaptioningNode?.version ?? null,
        },
      }

      return c.json(result)
    } finally {
      db.close()
    }
  })

  // GET /books/:label/pages/:pageId/thumbnail?width= — The page image as a
  // JPEG no wider than `width`, so lists and previews never ship the full PNG.
  app.get("/books/:label/pages/:pageId/thumbnail", (c) => {
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(c.req.param("label"))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }
    const parsed = PageThumbnailQuery.safeParse({ pageId: c.req.param("pageId"), width: c.req.query("width") })
    if (!parsed.success) {
      throw new HTTPException(400, { message: "Invalid page or width" })
    }
    const { pageId, width } = parsed.data
    const bookDir = path.join(path.resolve(booksDir), safeLabel)
    const dbPath = path.join(bookDir, `${safeLabel}.db`)
    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, { message: `Book not found: ${safeLabel}` })
    }
    const db = openBookDb(dbPath)
    let row: { path: string; hash: string } | undefined
    try {
      row = (db.all("SELECT path, hash FROM images WHERE image_id = ?", [`${pageId}_page`]) as Array<{ path: string; hash: string }>)[0]
    } finally {
      db.close()
    }
    if (!row) {
      throw new HTTPException(404, { message: `Page image not found: ${pageId}` })
    }
    const imagePath = path.resolve(bookDir, row.path)
    if (!imagePath.startsWith(bookDir + path.sep)) {
      throw new HTTPException(400, { message: "Invalid image path" })
    }
    if (!fs.existsSync(imagePath)) {
      throw new HTTPException(404, { message: `Page image not found: ${pageId}` })
    }
    const tag = pageImageThumbnailTag(imagePath, row.hash, width)
    c.header("ETag", tag.etag)
    c.header("Cache-Control", "private, max-age=3600")
    const ifNoneMatch = c.req.header("If-None-Match")
    if (ifNoneMatch && ifNoneMatch.split(",").some((value) => value.trim().replace(/^W\//, "") === tag.etag)) {
      return c.body(null, 304)
    }
    try {
      const { jpeg } = renderPageImageThumbnail(imagePath, width, tag)
      c.header("Content-Type", "image/jpeg")
      return c.body(new Uint8Array(jpeg))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(500, { message: `Failed to render page thumbnail: ${message}` })
    }
  })

  // GET /books/:label/pages/:pageId/image — Page image as base64
  app.get("/books/:label/pages/:pageId/image", (c) => {
    const { label, pageId } = c.req.param()
    const safeLabel = parseBookLabel(label)
    const resolvedDir = path.resolve(booksDir)
    const bookDir = path.join(resolvedDir, safeLabel)
    const dbPath = path.join(bookDir, `${safeLabel}.db`)

    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, {
        message: `Book not found: ${safeLabel}`,
      })
    }

    const db = openBookDb(dbPath)
    try {
      // Look up the page image path
      const imageId = `${pageId}_page`
      const rows = db.all(
        "SELECT path FROM images WHERE image_id = ?",
        [imageId]
      ) as Array<{ path: string }>

      if (rows.length === 0) {
        throw new HTTPException(404, {
          message: `Page image not found: ${pageId}`,
        })
      }

      const imagePath = path.resolve(bookDir, rows[0].path)
      // Verify path doesn't escape book directory
      if (!imagePath.startsWith(bookDir + path.sep) && imagePath !== bookDir) {
        throw new HTTPException(400, { message: "Invalid image path" })
      }

      const image = fs.readFileSync(imagePath)
      if (c.req.query("raw") === "1") {
        const extension = path.extname(imagePath).toLowerCase()
        const contentType = extension === ".jpg" || extension === ".jpeg" ? "image/jpeg" : "image/png"
        return c.body(image, 200, { "Content-Type": contentType })
      }

      return c.json({ imageBase64: image.toString("base64") })
    } finally {
      db.close()
    }
  })

  // GET /books/:label/spread-suggestions — Detect likely two-page spreads by
  // seam continuity across the extracted page renders.
  app.get("/books/:label/spread-suggestions", (c) => {
    const { label } = c.req.param()
    const safeLabel = parseBookLabel(label)
    const dbPath = getDbPath(safeLabel, booksDir)

    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, {
        message: `Book not found or not yet extracted: ${safeLabel}`,
      })
    }

    const storage = createBookStorage(safeLabel, booksDir)

    // Prefer suggestions computed inline during extraction.
    const stored = storage.getLatestNodeData("spread-suggestions", "book")
    const storedSuggestions = (stored?.data as { suggestions?: unknown } | undefined)?.suggestions
    if (Array.isArray(storedSuggestions)) {
      return c.json({ suggestions: storedSuggestions })
    }

    // Fallback for books extracted before inline detection: compute on the fly.
    const samples: SpreadEdgeSample[] = []
    for (const page of storage.getPages()) {
      let base64: string
      try {
        base64 = storage.getPageImageBase64(page.pageId)
      } catch {
        continue
      }
      const { leftEdge, rightEdge } = samplePageEdges(Buffer.from(base64, "base64"))
      samples.push({
        pageNumber: page.pageNumber,
        leftEdge,
        rightEdge,
        textLength: page.text?.length ?? 0,
      })
    }

    return c.json({ suggestions: detectSpreads(samples) })
  })

  // POST /books/:label/spreads/apply — Reconcile the extracted pages to the
  // given spread pairs by (re)extracting only the affected pairs and splicing
  // them in, instead of re-running the whole extraction.
  app.post("/books/:label/spreads/apply", async (c) => {
    const { label } = c.req.param()
    const safeLabel = parseBookLabel(label)
    const dbPath = getDbPath(safeLabel, booksDir)

    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, {
        message: `Book not found or not yet extracted: ${safeLabel}`,
      })
    }

    const body = await c.req.json().catch(() => ({}))
    const parsed = z
      .object({ spreadPairs: z.array(z.number().int().min(1)).default([]) })
      .safeParse(body)
    if (!parsed.success) {
      throw new HTTPException(400, { message: "Invalid spreadPairs" })
    }
    const spreadPairs = parsed.data.spreadPairs

    const pdfPath = path.join(path.resolve(booksDir), safeLabel, `${safeLabel}.pdf`)
    if (!fs.existsSync(pdfPath)) {
      throw new HTTPException(404, { message: `Source PDF not found: ${safeLabel}` })
    }

    const config = loadBookConfig(safeLabel, booksDir, configPath)
    const pdfBuffer = fs.readFileSync(pdfPath)
    const total = countPdfPages(pdfBuffer)
    const start = (config.start_page ?? 1) - 1
    const end = Math.min(config.end_page ?? total, total)

    const idOf = (g: number[]) =>
      g.length === 2
        ? "pg" + String(g[0] + 1).padStart(3, "0") + String(g[1] + 1).padStart(3, "0")
        : "pg" + String(g[0] + 1).padStart(3, "0")

    const desiredGroups = computeGroups(start, end, { spreadMode: false, spreadPairs })
    const desiredIds = new Set(desiredGroups.map(idOf))

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      const currentIds = new Set(storage.getPages().map((p) => p.pageId))

      const toAdd = desiredGroups.filter((g) => !currentIds.has(idOf(g)))
      const toRemove = [...currentIds].filter((id) => !desiredIds.has(id))

      if (toAdd.length > 0) {
        const autoFigureMode = resolveFigureExtractionMode(config) === "auto"
        const newPages = await extractPages({
          pdfBuffer,
          groups: toAdd,
          ...figureExtractionFlags(config),
          removeWatermarks: config.remove_watermarks === true,
          fixedLayout: isFixedLayoutBook(config),
        })
        const imageClassifyConfig = {
          ...buildImageClassifyConfig(config),
          getImageBytes: (imageId: string) =>
            Buffer.from(storage.getImageBase64(imageId), "base64"),
        }
        for (const page of newPages) {
          withSourceGenerationTracking(storage, () => {
            storage.putExtractedPage(page)
            storage.putNodeData("positioned-text", page.pageId, page.positionedText)
            if (page.extractionDebug) {
              storage.putNodeData("extraction-debug", page.pageId, page.extractionDebug)
            }
            const classified = classifyPageImages(
              page.pageId,
              storage.getPageImages(page.pageId),
              imageClassifyConfig,
            )
            storage.putNodeData(
              "image-filtering",
              page.pageId,
              autoFigureMode
                ? deduplicateAutoFigureCandidates(classified, page.extractionDebug)
                : classified,
            )
          })
        }
      }
      // Retire before deleting, and in one pass so the whole reconcile costs a
      // single `toc-generation` version. `deletePage` drops the page's entire
      // node_data history, including the sectioning the id factory reads its
      // high-water mark from — so a page later re-created under the same id
      // restarts at `_sec001`. Any `toc-generation` entry, sign-language video or
      // speech manifest entry still pointing at an id that page spent would then
      // silently reattach to unrelated content, which is exactly what id
      // immutability prevents everywhere else. The speech manifests are the ones
      // `deletePage` cannot reach on its own: they are keyed by language, not by
      // page.
      const spentOnRemovedPages = toRemove.flatMap((id) => [
        ...collectSpentSectionIds(storage, id),
      ])
      const { retired, preserved } = retireWithPreservedRecordings(
        storage,
        path.join(path.resolve(booksDir), safeLabel),
        () => retireSectionIds(storage, spentOnRemovedPages)
      )
      // Preserve before `deletePage`, for the same reason retirement runs before it.
      // Un-applying the spread re-creates these pages under their old ids with no
      // history to allocate past, so they re-mint `_sec001` and Speech regenerates
      // straight over any recording left at `audio/<lang>/${sectionId}_ans_*`. The
      // manifest entry is gone by then, so nothing downstream could rescue it.
      if (retired.detachedRecordings.length > 0) {
        console.warn(
          `[pages] ${safeLabel}: detached ${retired.detachedRecordings.length} uploaded audio recording(s) from removed page(s); ${preserved.length} file(s) backed up to ${DETACHED_AUDIO_DIR}/ so a later re-section cannot overwrite the backups.`
        )
      }
      // A later extraction/retirement failure may leave an earlier page published.
      // Reset with each committed membership change, never only on HTTP success.
      for (const id of toRemove) withSourceGenerationTracking(storage, () => {
        storage.deletePage(id)
      })

      return c.json({
        merged: toAdd.length,
        removed: toRemove.length,
        pageCount: storage.getPages().length,
      })
    } finally { storage.close() }
  })

  // GET /books/:label/pages/:pageId/sections/:sectionIndex/screenshot — Rendered section as PNG
  // Lazily generates a Playwright screenshot of the section's rendered HTML and
  // caches it on disk keyed by HTML hash + viewport, so subsequent requests are
  // fast and the cache invalidates automatically when rendering changes.
  app.get(
    "/books/:label/pages/:pageId/sections/:sectionIndex/screenshot",
    async (c) => {
      const { label, pageId, sectionIndex } = c.req.param()
      const safeLabel = parseBookLabel(label)
      const idx = parseInt(sectionIndex, 10)
      if (isNaN(idx) || idx < 0) {
        throw new HTTPException(400, { message: "Invalid section index" })
      }
      const viewportLabel = c.req.query("viewport") ?? "desktop"
      const viewport = SCREENSHOT_VIEWPORTS.find((v) => v.label === viewportLabel)
      if (!viewport) {
        throw new HTTPException(400, { message: `Unknown viewport: ${viewportLabel}` })
      }

      const resolvedDir = path.resolve(booksDir)
      const bookDir = path.join(resolvedDir, safeLabel)
      const dbPath = path.join(bookDir, `${safeLabel}.db`)
      if (!fs.existsSync(dbPath)) {
        throw new HTTPException(404, { message: `Book not found: ${safeLabel}` })
      }

      // Look up the section's rendered HTML.
      const db = openBookDb(dbPath)
      let sectionHtml: string
      try {
        // Read the *current* rendering (pointer-aware) so screenshots/exports
        // match a rolled-back version, not MAX.
        const row = readCurrentNodeRow(db, "web-rendering", pageId)
        if (!row) {
          throw new HTTPException(404, { message: `No rendering for page: ${pageId}` })
        }
        const parsed = WebRenderingOutput.safeParse(JSON.parse(row.data))
        if (!parsed.success) {
          throw new HTTPException(500, { message: `Rendering data malformed for ${pageId}` })
        }
        const storage = createBookStorage(safeLabel, booksDir)
        let projected: WebRenderingOutput
        try { projected = withLegacyRenderingOwnership(storage, pageId, parsed.data, true) }
        finally { storage.close() }
        const section = projected.sections.find((s) => s.sectionIndex === idx)
        if (!section) {
          throw new HTTPException(404, { message: `Section ${idx} has no rendering` })
        }
        sectionHtml = section.html
      } finally {
        db.close()
      }

      // Resolve images referenced by the section HTML so screenshots show real pixels.
      const referencedImageIds = new Set<string>()
      const imgDataIdRegex = /<img\s[^>]*data-id="([^"]+)"/g
      let m: RegExpExecArray | null
      while ((m = imgDataIdRegex.exec(sectionHtml)) !== null) {
        referencedImageIds.add(m[1])
      }
      const storage = createBookStorage(safeLabel, booksDir)
      const images = new Map<string, { base64: string }>()
      let typographyCss = ""
      let language: string
      try {
        for (const id of referencedImageIds) {
          try {
            images.set(id, { base64: storage.getImageBase64(id) })
          } catch {
            // Image missing — screenshot will show a broken image.
          }
        }
        typographyCss = resolveTypographyCss(storage)
        language = resolveBookLanguage(storage, loadBookConfig(safeLabel, booksDir, configPath))
      } finally {
        storage.close()
      }

      const importedPresentation = isImportedAdtProject(bookDir)
        ? getImportedAdtPresentationAssets(safeLabel, booksDir)
        : null
      const screenshotHtml = await buildScreenshotHtml({
        sectionHtml,
        images,
        webAssetsDir,
        typographyCss,
        language,
        ...(importedPresentation
          ? {
              baseHref: importedAdtBaseHref(
                c.req.url,
                safeLabel,
                (c.env as { incoming?: { socket?: { localPort?: number } } } | undefined)?.incoming?.socket?.localPort,
              ),
              stylesheets: [...new Set([
                "content/tailwind_output.css",
                "assets/libs/fontawesome/css/all.min.css",
                "assets/fonts.css",
                ...importedPresentation.stylesheets,
              ])],
              contentClassName: importedPresentation.contentClasses.join(" "),
            }
          : {}),
      })

      // Cache key incorporates HTML + viewport so cache invalidates whenever
      // either changes. Stored under .section-renders/ inside the book dir.
      const cacheDir = path.join(bookDir, ".section-renders")
      fs.mkdirSync(cacheDir, { recursive: true })
      const hash = crypto
        .createHash("sha256")
        .update(`${viewport.label}:${viewport.width}x${viewport.height}\n${screenshotHtml}`)
        .digest("hex")
        .slice(0, 16)
      const cachePath = path.join(cacheDir, `${hash}.png`)

      if (!fs.existsSync(cachePath)) {
        const renderer = await getSharedScreenshotRenderer()
        const base64 = await renderer.screenshot(screenshotHtml, {
          width: viewport.width,
          height: viewport.height,
        })
        fs.writeFileSync(cachePath, Buffer.from(base64, "base64"))
      }

      const thumbWidth = parseScreenshotThumbWidth(c.req.query("width"))
      if (thumbWidth !== null) {
        const thumbPath = path.join(cacheDir, `${hash}-w${thumbWidth}.jpg`)
        if (!fs.existsSync(thumbPath)) {
          const { jpeg } = renderImageThumbnailJpeg(fs.readFileSync(cachePath), thumbWidth)
          fs.writeFileSync(thumbPath, jpeg)
        }
        c.header("Cache-Control", "private, max-age=300")
        c.header("Content-Type", "image/jpeg")
        return c.body(new Uint8Array(fs.readFileSync(thumbPath)))
      }

      const buffer = fs.readFileSync(cachePath)
      c.header("Cache-Control", "private, max-age=300")
      c.header("Content-Type", "image/png")
      return c.body(buffer)
    }
  )

  // PUT /books/:label/pages/:pageId/sectioning — Update sectioning with canonical tree data
  app.put("/books/:label/pages/:pageId/sectioning", async (c) => {
    const { label, pageId } = c.req.param()
    const safeLabel = parseBookLabel(label)

    const body = await c.req.json()
    // Authorship is server-owned, not an editable field in the request body.
    const parsed = PageSectioningOutput.omit({ source: true }).extend(AuthoredSaveGuard.shape).safeParse(body)
    if (!parsed.success) {
      throw new HTTPException(400, {
        message: `Invalid page-sectioning data: ${parsed.error.message}`,
      })
    }

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      const pages = storage.getPages()
      const page = pages.find((p) => p.pageId === pageId)
      if (!page) {
        throw new HTTPException(404, { message: `Page not found: ${pageId}` })
      }

      assertEditVersion(storage.getLatestNodeData("page-sectioning", pageId)?.version, parsed.data.baseVersion)
      const previous = PageSectioningOutput.safeParse(storage.getLatestNodeData("page-sectioning", pageId)?.data)
      const version = withSourceGenerationTracking(storage, () => {
        assertNoActivePipelineRun(storage)
        const before = previous.success ? previous.data : undefined
        // An ordinary text edit is mirrored into the selected Storyboard by the
        // same exact server construction as the Storyboard source-tree command,
        // retaining its classification. Anything the mirror refuses (structure,
        // role, prune, fixed layout, missing or ambiguous targets, text the
        // rendering no longer shows) saves the source only and stays visibly
        // out of sync. No generation starts here.
        const selected = storage.getLatestNodeData("web-rendering", pageId)
        const oldRendering = selected ? WebRenderingOutput.safeParse(selected.data) : undefined
        const priorRendering = oldRendering?.success ? withLegacyRenderingOwnership(storage, pageId, oldRendering.data) : undefined
        const mirror = before && priorRendering ? constructStoryboardSourceTextMirror(before, parsed.data, priorRendering) : undefined
        const mirrored = mirror?.ok && mirror.changed ? mirror.rendering : undefined
        const priorSource = mirrored ? captureStoryboardSource(storage, pageId) : undefined
        if (mirrored) saveStoryboardNode(storage, "web-rendering", pageId, mirrored, { renderingOrigin: "source-carryover" })
        const saved = saveStoryboardNode(storage, "page-sectioning", pageId, parsed.data, { renderingInSync: !!mirrored })
        const remap = sectionReorderMap(before, parsed.data)
        if (remap) migrateEditableActivities(storage, pageId, { mapIndex: remap })
        if (mirrored) publishSynchronizedStoryboardText(storage, pageId, priorSource, before, priorRendering)
        return saved
      }, [pageId])
      return c.json({ version })
    } finally {
      storage.close()
    }
  })

  // PUT /books/:label/pages/:pageId/image-filtering — Update image classification
  app.put("/books/:label/pages/:pageId/image-filtering", async (c) => {
    const { label, pageId } = c.req.param()
    const safeLabel = parseBookLabel(label)

    const body = await c.req.json()
    const parsed = ImageClassificationOutput.safeParse(body)
    if (!parsed.success) {
      throw new HTTPException(400, {
        message: `Invalid image-filtering data: ${parsed.error.message}`,
      })
    }

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      const pages = storage.getPages()
      const page = pages.find((p) => p.pageId === pageId)
      if (!page) {
        throw new HTTPException(404, { message: `Page not found: ${pageId}` })
      }

      const version = storage.putNodeData("image-filtering", pageId, parsed.data)
      clearCaptionData(storage)
      return c.json({ version })
    } finally {
      storage.close()
    }
  })

  // PUT /books/:label/pages/:pageId/rendering — Update web rendering
  app.put("/books/:label/pages/:pageId/rendering", async (c) => {
    const { label, pageId } = c.req.param()
    const safeLabel = parseBookLabel(label)

    const body = await c.req.json()
    const parsed = RenderingSave.safeParse(body)
    if (!parsed.success) {
      return c.json({ code: "STORYBOARD_REQUEST_INVALID", error: "STORYBOARD_REQUEST_INVALID: Invalid edit request" }, 400)
    }

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      const pages = storage.getPages()
      const page = pages.find((p) => p.pageId === pageId)
      if (!page) {
        throw new HTTPException(404, { message: `Page not found: ${pageId}` })
      }

      const version = storage.transaction(() => {
        assertNoActivePipelineRun(storage)
        assertEditVersion(storage.getSelectedNodeVersion("web-rendering", pageId) ?? undefined, parsed.data.baseVersion)
        return saveStoryboardNode(storage, "web-rendering", pageId, WebRenderingOutput.parse(parsed.data), { renderingOrigin: "authored-edit" })
      })
      return c.json({ version })
    } finally {
      storage.close()
    }
  })

  // PUT /books/:label/pages/:pageId/storyboard — one Storyboard editor save.
  //
  // Sectioning and rendering are two nodes but one user action, and splitting
  // them across two requests is what made the editor fragile: the second PUT can
  // fail (or be rejected by the pipeline-run guard) after the first has already
  // landed, leaving the HTML and the tree disagreeing with no way back. Writing
  // both here means the guard runs once, up front, and the pair moves together.
  //
  // `renderingInSync` says the stored HTML reflects this sectioning, or will
  // shortly: the caller either mirrored the edit into the rendering it is
  // sending, needed no HTML change at all, or has queued a re-render of the one
  // section it touched. Storyboard editing is incremental by design, so a
  // per-section edit must not reset the stage for the whole book. It is false
  // only when the HTML cannot be brought back in sync — no API key, or a custom
  // activity a re-render would flatten — and false is also the default, so the
  // Sectioning stage and the structural ops that drop HTML without re-rendering
  // (split, cross-page merge) keep marking the chain stale.
  //
  // Edit direction is never inferred from a paired payload: a direct preview
  // edit and a source-tree edit can submit identical JSON. Any submitted
  // rendering is an authored edit. `sourceTextMirror` is the explicit
  // source-tree command: the client sends only the tree, and the server builds
  // the mirrored rendering from the selected originals, retaining its
  // classification, or refuses with nothing written.
  app.put("/books/:label/pages/:pageId/storyboard", async (c) => {
    const { label, pageId } = c.req.param()
    const safeLabel = parseBookLabel(label)

    const body = await c.req.json()
    const parsed = StoryboardSave.safeParse(body)
    if (!parsed.success) {
      return c.json({ code: "STORYBOARD_REQUEST_INVALID", error: "STORYBOARD_REQUEST_INVALID: Invalid edit request" }, 400)
    }
    const { sectioning, rendering, sourceTextMirror } = parsed.data
    // A server-constructed mirror is in sync by construction.
    const renderingInSync = parsed.data.renderingInSync || !!sourceTextMirror
    if (!sectioning && !rendering) {
      throw new HTTPException(400, {
        message: "Storyboard save must include sectioning, rendering, or both",
      })
    }
    // The flag only describes a sectioning write; on its own it would silently
    // do nothing, which is worth a 400 rather than a puzzling no-op.
    if (renderingInSync && !sectioning) {
      throw new HTTPException(400, {
        message: "renderingInSync requires sectioning",
      })
    }

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      const pages = storage.getPages()
      const page = pages.find((p) => p.pageId === pageId)
      if (!page) {
        throw new HTTPException(404, { message: `Page not found: ${pageId}` })
      }

      // Guard before either write, so a rejected save changes nothing at all.
      if (sectioning) {
        const guard = AuthoredSaveGuard.safeParse(parsed.data)
        if (!guard.success) throw new HTTPException(400, { message: "baseVersion is required for sectioning saves" })
        assertNoActivePipelineRun(storage)
        assertEditVersion(storage.getLatestNodeData("page-sectioning", pageId)?.version, guard.data.baseVersion)
      }

      // Rendering, sectioning, downstream invalidations, and step status are a
      // single editor save. If any statement fails, none of them may survive.
      const saved = withSourceGenerationTracking(storage, () => {
        assertNoActivePipelineRun(storage)
        // Both originals are read and validated before any write.
        const originalSource = sectioning ? storage.getLatestNodeData("page-sectioning", pageId) : null
        const originalRendering = rendering || sourceTextMirror ? storage.getLatestNodeData("web-rendering", pageId) : null
        if (sectioning) assertEditVersion(originalSource?.version, parsed.data.baseVersion!)
        if (rendering) assertEditVersion(storage.getSelectedNodeVersion("web-rendering", pageId) ?? undefined, parsed.data.renderingBaseVersion!)
        if (sourceTextMirror) assertEditVersion(originalRendering?.version, parsed.data.renderingBaseVersion!)
        const previousSectioning = sectioning ? PageSectioningOutput.safeParse(originalSource?.data) : null
        const oldRendering = originalRendering ? WebRenderingOutput.safeParse(originalRendering.data) : undefined
        const priorRendering = oldRendering?.success ? withLegacyRenderingOwnership(storage, pageId, oldRendering.data) : undefined
        let renderingWrite: { data: unknown; origin: "authored-edit" | "source-carryover" } | undefined
        let sourceWrite = !!sectioning
        if (sourceTextMirror) {
          const mirror = priorRendering && previousSectioning?.success
            ? constructStoryboardSourceTextMirror(previousSectioning.data, sectioning, priorRendering)
            : { ok: false as const }
          if (!mirror.ok) {
            // Fixed safe message: never the helper's reason or a raw cause.
            throw new SectioningSafetyError("STORYBOARD_TEXT_MIRROR_UNSUPPORTED", "This source text change cannot be mirrored exactly into the selected Storyboard. Nothing was saved.")
          }
          // An exact no-op keeps both versions, history and freshness.
          if (mirror.changed) renderingWrite = { data: mirror.rendering, origin: "source-carryover" }
          else sourceWrite = false
        } else if (rendering) {
          renderingWrite = { data: rendering, origin: "authored-edit" }
        }
        const synchronized = sectioning && renderingWrite && renderingInSync
        const priorSource = synchronized ? captureStoryboardSource(storage, pageId) : undefined
        if (renderingWrite) saveStoryboardNode(storage, "web-rendering", pageId, renderingWrite.data, { renderingOrigin: renderingWrite.origin })
        if (sectioning && sourceWrite) {
          saveStoryboardNode(storage, "page-sectioning", pageId, sectioning, { renderingInSync })
          const remap = sectionReorderMap(previousSectioning?.success ? previousSectioning.data : undefined, sectioning)
          if (remap) migrateEditableActivities(storage, pageId, { mapIndex: remap })
        }
        if (synchronized) publishSynchronizedStoryboardText(storage, pageId, priorSource,
          previousSectioning?.success ? previousSectioning.data : undefined, priorRendering)
        const sourceRow = storage.getLatestNodeData("page-sectioning", pageId)
        const renderingRow = storage.getLatestNodeData("web-rendering", pageId)
        const canonicalSource = PageSectioningOutput.safeParse(sourceRow?.data)
        const canonicalRendering = WebRenderingOutput.safeParse(renderingRow?.data)
        return StoryboardSaveResult.parse({
          sectioningVersion: sourceRow?.version ?? null,
          renderingVersion: renderingRow?.version ?? null,
          sectioning: canonicalSource.success ? canonicalSource.data : null,
          rendering: canonicalRendering.success ? canonicalRendering.data : null,
        })
      }, [pageId])

      return c.json(saved)
    } finally {
      storage.close()
    }
  })

  // Availability does not mint a replacement receipt. The version menu opts
  // into one fresh page-local restore snapshot only on deliberate interaction.
  app.get("/books/:label/pages/:pageId/storyboard-revert", c => {
    const label = parseBookLabel(c.req.param("label")), pageId = c.req.param("pageId")
    if (!fs.existsSync(path.join(path.resolve(booksDir), label, `${label}.db`))) throw new HTTPException(404, { message: "Book not found" })
    const storage = createBookStorage(label, booksDir)
    try {
      if (!storage.getPages().some(page => page.pageId === pageId)) throw new HTTPException(404, { message: "Page not found" })
      const targetLayout = isFixedLayoutBook(loadBookConfig(label, booksDir, configPath)) ? "fixed" : "reflowable"
      const protection = c.req.query("storyboardProtection") === "true"
        ? readStoryboardProtection(storage, label, booksDir, configPath, storyboardInputSources(promptsDir, configPath, booksDir, label), undefined, [pageId]) : undefined
      return c.json({ ...storyboardGeneratedRevert(storage, pageId, targetLayout), ...(protection ? { protection } : {}) })
    } finally { storage.close() }
  })

  // POST /books/:label/versions/:node/:itemId/restore — roll an entity back to
  // an existing version by moving its current-version pointer. Source restores
  // may first version inferred rendering ownership against the pre-edit source.
  // Supports the nodes exposed by the shared version picker
  // (itemId = page id / "book" / language code).
  app.post("/books/:label/versions/:node/:itemId/restore", async (c) => {
    const { label, itemId } = c.req.param()
    const safeLabel = parseBookLabel(label)

    const parsedNode = RestorableNode.safeParse(c.req.param("node"))
    if (!parsedNode.success) {
      throw new HTTPException(400, { message: "Unsupported versioned node" })
    }
    const node = parsedNode.data

    const parsed = z
      .object({ version: z.number().int().positive(), ...AuthoredSaveGuard.shape, storyboardConsent: StoryboardConsent.optional() })
      .safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) {
      throw new HTTPException(400, {
        message: `Invalid restore request: ${parsed.error.message}`,
      })
    }
    const { version } = parsed.data

    // Don't materialize a book directory for a label that doesn't exist.
    const dbPath = path.join(path.resolve(booksDir), safeLabel, `${safeLabel}.db`)
    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, { message: `Book not found: ${safeLabel}` })
    }

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      return storage.transaction(() => {
        assertAuthoredIdle(storage)
        assertEditVersion(storage.getCurrentNodeVersion(node, itemId) ?? undefined, parsed.data.baseVersion)
        return withSourceGenerationTracking(storage, () => {
          if (node === "web-rendering") {
            const consent = parsed.data.storyboardConsent
            if (!consent || consent.pages.length !== 1 || consent.pages[0].pageId !== itemId || consent.sectionIds.length) throw new HTTPException(409, { message: "STORYBOARD_INPUT_CHANGED: Review the current page before restoring it." })
            const snapshot = assertStoryboardConsent(storage, safeLabel, booksDir, consent, "restore", configPath, storyboardInputSources(promptsDir, configPath, booksDir, safeLabel))
            if (!storage.getAllNodeVersionsRaw(node, itemId).some(row => row.version === version)) throw new HTTPException(404, { message: `Version ${version} not found for ${node}/${itemId}` })
            const pair = assertStoryboardRestorable(storage, itemId, version, snapshot.targetLayout)
            if (pair.treeVersion && !storage.setCurrentNodeVersion("fixed-layout-sectioning", itemId, pair.treeVersion)) throw new HTTPException(409, { message: "STORYBOARD_RESTORE_UNSAFE: The matching layout is unavailable." })
          }
          const previousVersion = storage.getLatestNodeData(node, itemId)?.version
          if (node === "page-sectioning") preserveRenderedOwnership(storage, itemId)
          const ok = node === "tts" ? restoreSpeechOutput(storage, path.join(path.resolve(booksDir), safeLabel), itemId, version) : storage.setCurrentNodeVersion(node, itemId, version)
          if (!ok) {
            throw new HTTPException(404, {
              message: `Version ${version} not found for ${node}/${itemId}`,
            })
          }
          clearRestoredNodeDependents(storage, node, itemId, previousVersion)
          return c.json({ node, itemId, version: storage.getCurrentNodeVersion(node, itemId) ?? version })
        }, ["page-sectioning", "web-rendering", "image-filtering", "image-captioning"].includes(node) ? [itemId] : undefined)
      })
    } finally {
      storage.close()
    }
  })

  // PUT /books/:label/pages/:pageId/image-captioning — Update image captioning
  app.put("/books/:label/pages/:pageId/image-captioning", async (c) => {
    const { label, pageId } = c.req.param()
    const safeLabel = parseBookLabel(label)

    const body = await c.req.json()
    const parsed = ImageCaptioningOutput.extend(OutputEditGuard.shape).safeParse(body)
    if (!parsed.success) {
      throw new HTTPException(400, {
        message: `Invalid image-captioning data: ${parsed.error.message}`,
      })
    }

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      const pages = storage.getPages()
      const page = pages.find((p) => p.pageId === pageId)
      if (!page) {
        throw new HTTPException(404, { message: `Page not found: ${pageId}` })
      }

      const previous = storage.getLatestNodeData("image-captioning", pageId)
      assertEditVersion(previous?.version, parsed.data.baseVersion)
      const outputs = catalogOutputs(storage, safeLabel, booksDir, promptsDir, configPath, { kinds: ["caption"] })
      assertEditSource(editSourceSignature(outputs, "caption", undefined, pageId), parsed.data.sourceSignature)
      const oldEntries = new Map((ImageCaptioningOutput.safeParse(previous?.data).data?.captions ?? []).map((entry) => [entry.imageId, entry]))
      const captions = parsed.data.captions.map((entry) => {
        const old = oldEntries.get(entry.imageId)
        if (old?.caption === entry.caption && !!old.decorative === !!entry.decorative) return old
        const owner = storage.getImageMeta(entry.imageId)?.pageId
        if (owner && owner !== pageId) throw new HTTPException(409, { message: "Edit this shared caption on its owning page." })
        const status = outputs.find((item) => item.identity.kind === "caption" && item.identity.id === entry.imageId)
        const content = { caption: entry.caption, decorative: entry.decorative === true }
        return { ...old, ...entry, source: "manual" as const, review: undefined, input: status ? outputEvidence(status.signature, content, captureOutputReferences(storage, status.identity.kind, status.identity.language)) : undefined }
      })
      const version = storage.transaction(() => {
        const next = storage.putNodeData("image-captioning", pageId, { captions })
        reconcileTextCatalog(storage)
        return next
      })
      clearCaptionData(storage)
      return c.json({ version })
    } finally {
      storage.close()
    }
  })

  // POST /books/:label/pages/re-render — Re-render a set of pages as one task.
  // This is used by cross-page edits: the Storyboard step stays running until
  // requested pages settle; successful ordinary pages remain published on failure.
  app.post("/books/:label/pages/re-render", async (c) => {
    const requestSignal = c.req.raw.signal
    const safeLabel = parseBookLabel(c.req.param("label"))
    const credentials = readProviderCredentials(c)
    // Validate credentials once, before submitting work. Per-page missing input
    // is isolated by the admitted renderer so runnable neighbors can publish.
    const config = loadBookConfig(safeLabel, booksDir, configPath)
    if (!isFixedLayoutBook(config)) {
      assertModelCredentials("structured-text", config.default_model ?? DEFAULT_LLM_MODEL_ID, credentials)
    }

    const parsed = z
      .object({ pageIds: z.array(z.string().min(1)).min(1).max(100), requests: z.array(StoryboardRenderRequest.strict()).max(100).optional(), consent: StoryboardConsent.optional() }).strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) {
      throw new HTTPException(400, {
        message: `Invalid re-render request: ${parsed.error.message}`,
      })
    }
    const pageIds = [...new Set(parsed.data.pageIds)]
    if (pageIds.length !== parsed.data.pageIds.length) throw new HTTPException(400, { message: "STORYBOARD_REQUEST_INVALID: Duplicate rendering scope" })
    if (parsed.data.requests && (parsed.data.requests.length !== pageIds.length || parsed.data.requests.some(r => !pageIds.includes(r.pageId) || r.origin.scope !== "page" || r.sectionIds.length > 0) || new Set(parsed.data.requests.map(r => r.pageId)).size !== pageIds.length)) throw new HTTPException(400, { message: "STORYBOARD_REQUEST_INVALID: Invalid rendering scope" })
    requestSignal.throwIfAborted()
    const renderOptions = pageIds.map(pageId => ({ signal: taskService ? undefined : requestSignal, label: safeLabel, pageId, booksDir, promptsDir, webAssetsDir, reviewApplicationContext, configPath, credentials, consent: parsed.data.consent, ...parsed.data.requests?.find(r => r.pageId === pageId) }))

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      const existingPageIds = new Set(storage.getPages().map((page) => page.pageId))
      for (const pageId of pageIds) {
        if (!existingPageIds.has(pageId)) {
          throw new HTTPException(404, { message: `Page not found: ${pageId}` })
        }

      }

      assertNoActivePipelineRun(storage)
      prepareStoryboardRenderRequests(storage, renderOptions)
      requestSignal.throwIfAborted()
      storage.markStepStarted("web-rendering")
    } finally {
      storage.close()
    }

    const markBatchFailed = () => {
      const failedStorage = createBookStorage(safeLabel, booksDir)
      try {
        markStoryboardChainStale(failedStorage)
      } finally {
        failedStorage.close()
      }
    }

    const runReRenders = async () => {
      try {
        const results = await reRenderPages(renderOptions)

        const completedStorage = createBookStorage(safeLabel, booksDir)
        try {
          // The batch renders a few pages but completes the step for the
          // whole book: keep naming the pages whose skip is still saved
          // (SPEC-0021, AC-30).
          const bookPageIds = new Set(completedStorage.getPages().map((page) => page.pageId))
          const stillSkipped = pagesSkippedWarning(readSkippedPageIds(completedStorage).filter((pageId) => bookPageIds.has(pageId)))
          persistStepCompletion(completedStorage, { step: "web-rendering", warnings: stillSkipped ? [stillSkipped] : undefined })
        } finally {
          completedStorage.close()
        }
        return { results }
      } catch (err) {
        markBatchFailed()
        throw err
      }
    }

    if (taskService) {
      try {
        const { taskId } = taskService.submitTask(
          safeLabel,
          "re-render",
          `Re-rendering ${pageIds.length} affected page(s)`,
          runReRenders,
          { pageId: pageIds[0], url: `/books/${safeLabel}/storyboard/${pageIds[0]}` }
        )
        return c.json({ taskId, status: "submitted" })
      } catch (err) {
        markBatchFailed()
        throw err
      }
    }

    return c.json(await runReRenders())
  })

  // POST /books/:label/pages/:pageId/re-render — Re-render page with current pipeline data
  app.post("/books/:label/pages/:pageId/re-render", async (c) => {
    const requestSignal = c.req.raw.signal
    const { label, pageId } = c.req.param()
    const safeLabel = parseBookLabel(label)
    const ReRenderQuery = z.object({
      sectionIndex: z.coerce.number().int().min(0).optional(),
    })
    const queryParsed = ReRenderQuery.safeParse({
      sectionIndex: c.req.query("sectionIndex"),
    })
    if (!queryParsed.success) {
      throw new HTTPException(400, {
        message: `Invalid query params: ${queryParsed.error.issues.map((i) => i.message).join(", ")}`,
      })
    }
    const { sectionIndex } = queryParsed.data

    const credentials = readProviderCredentials(c)

    const body = z.object({ prompt: z.string().optional(), origin: StoryboardRenderOrigin.optional(), consent: StoryboardConsent.optional(), targetSectionId: z.string().min(1).optional() }).strict().safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) throw new HTTPException(400, { message: "STORYBOARD_REQUEST_INVALID: Invalid rendering request" })
    requestSignal.throwIfAborted()
    const { prompt, origin, consent, targetSectionId } = body.data
    let admittedConsent = consent

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      const pages = storage.getPages()
      const page = pages.find((p) => p.pageId === pageId)
      if (!page) {
        throw new HTTPException(404, { message: `Page not found: ${pageId}` })
      }

      if (sectionIndex !== undefined) {
        const structuringRow = storage.getLatestNodeData("page-sectioning", pageId)
        if (!structuringRow) {
          throw new HTTPException(400, {
            message: "Page must have page-sectioning data before re-rendering",
          })
        }
        const structuringParsed = PageSectioningOutput.safeParse(structuringRow.data)
        if (!structuringParsed.success) {
          throw new HTTPException(400, { message: "Invalid page-sectioning data" })
        }
        if (sectionIndex >= structuringParsed.data.sections.length) {
          throw new HTTPException(400, {
            message: `Section index ${sectionIndex} out of range (page has ${structuringParsed.data.sections.length} sections)`,
          })
        }
      }
      assertNoActivePipelineRun(storage)
      admittedConsent = prepareStoryboardRenderRequests(storage, [{ label: safeLabel, pageId, sectionIndex, prompt, origin, consent, targetSectionId, booksDir, promptsDir, webAssetsDir, reviewApplicationContext, configPath, credentials }])[0].consent
      requestSignal.throwIfAborted()
    } finally {
      storage.close()
    }

    // An unprune keeps the storyboard marked complete on the promise that this
    // re-render will supply the section's HTML. When it dies that HTML never
    // arrives, so take the mark back here — the browser may be long gone by then,
    // and a stage claiming output it does not have is what #642 set out to fix.
    const runReRender = async () => {
      try {
        return await reRenderPage({
          // Submission connection lifetime does not own an accepted task.
          signal: taskService ? undefined : requestSignal,
          label: safeLabel,
          pageId,
          sectionIndex,
          prompt,
          origin,
          consent: admittedConsent,
          reviewApplicationContext,
          targetSectionId,
          booksDir,
          promptsDir,
          webAssetsDir,
          configPath,
          credentials,
        })
      } catch (err) {
        const storage = createBookStorage(safeLabel, booksDir)
        try {
          markStoryboardChainStale(storage)
        } finally {
          storage.close()
        }
        throw err
      }
    }

    // Submit as task if TaskService is available
    if (taskService) {
      const desc = sectionIndex !== undefined
        ? `Re-rendering section ${sectionIndex + 1} of ${pageId}`
        : `Re-rendering ${pageId}`
      const { taskId } = taskService.submitTask(
        safeLabel,
        "re-render",
        desc,
        runReRender,
        { pageId, url: `/books/${safeLabel}/storyboard/${pageId}` }
      )
      return c.json({ taskId, status: "submitted" })
    }

    // Fallback: run synchronously
    return c.json(await runReRender())
  })

  // POST /books/:label/pages/:pageId/sections/:sectionIndex/ai-edit — AI-edit a section's HTML
  app.post("/books/:label/pages/:pageId/sections/:sectionIndex/ai-edit", async (c) => {
    const { label, pageId, sectionIndex } = c.req.param()
    const safeLabel = parseBookLabel(label)
    const idx = parseInt(sectionIndex, 10)

    if (isNaN(idx) || idx < 0) {
      throw new HTTPException(400, { message: "Invalid section index" })
    }

    const credentials = readProviderCredentials(c)

    const body = await c.req.json()
    const guard = AiSectionEdit.safeParse(body)
    if (!guard.success) return c.json({ code: "STORYBOARD_REQUEST_INVALID", error: "STORYBOARD_REQUEST_INVALID: Invalid edit request" }, 400)
    const checkBase = () => {
      const storage = createBookStorage(safeLabel, booksDir)
      try {
        assertAuthoredIdle(storage)
        assertEditVersion(storage.getLatestNodeData("page-sectioning", pageId)?.version, guard.data.baseVersion)
        assertEditVersion(storage.getSelectedNodeVersion("web-rendering", pageId) ?? undefined, guard.data.renderingBaseVersion)
      } finally { storage.close() }
    }
    checkBase()
    const { instruction, currentHtml } = guard.data

    // Submit as task if TaskService is available
    if (taskService) {
      const desc = `AI editing section ${idx + 1} of ${pageId}`
      const { taskId } = taskService.submitTask(
        safeLabel,
        "ai-edit",
        desc,
        async () => {
          checkBase()
          const snapshot = (() => {
            const storage = createBookStorage(safeLabel, booksDir)
            try {
              const source = storage.getLatestNodeData("page-sectioning", pageId)
              const sectioning = PageSectioningOutput.safeParse(source?.data)
              if (!sectioning.success) throw new HTTPException(409, { message: "Sectioning is unavailable. Existing content has been preserved." })
              const rendering = loadEditableRendering(storage, pageId, sectioning.data)
              const target = rendering?.sections.find(entry => entry.sectionIndex === idx)
              const sectionId = target && renderedSectionId(target)
              if (!rendering || !sectionId) throw new HTTPException(409, { message: "Section ownership is ambiguous. Existing content has been preserved." })
              return { rendering, sectionId, sourceVersion: source!.version, renderingVersion: storage.getLatestNodeData("web-rendering", pageId)?.version }
            } finally { storage.close() }
          })()
          const result = await aiEditSection({
            label: safeLabel,
            pageId,
            sectionIndex: idx,
            instruction,
            currentHtml,
            booksDir,
            promptsDir,
            webAssetsDir,
            configPath,
            credentials,
          })

          if (result.status === "unsupported") {
            return { ...result, sectionIndex: idx }
          }

          // Save the edited HTML as a new rendering version
          const storage = createBookStorage(safeLabel, booksDir)
          try {
            checkBase()
            return storage.transaction(() => {
              if (storage.getLatestNodeData("web-rendering", pageId)?.version !== snapshot.renderingVersion ||
                  storage.getLatestNodeData("page-sectioning", pageId)?.version !== snapshot.sourceVersion) {
                throw new HTTPException(409, { message: "Page changed during AI editing. Existing content has been preserved." })
              }
              const updated = { sections: snapshot.rendering.sections.map(entry =>
                renderedSectionId(entry) === snapshot.sectionId ? {
                  ...entry, sectionId: snapshot.sectionId,
                  html: stampRenderedOwner(result.html, snapshot.sectionId),
                  ...(result.activityAnswers ? { activityAnswers: result.activityAnswers } : {}),
                } : entry,
              ) }
              const sectioning = storage.getLatestNodeData("page-sectioning", pageId)
              const renderingChanged = inputSignature(snapshot.rendering.sections.map(({ html, activityAnswers }) => ({ html, activityAnswers }))) !== inputSignature(updated.sections.map(({ html, activityAnswers }) => ({ html, activityAnswers })))
              if (sectioning) saveStoryboardNode(storage, "page-sectioning", pageId, sectioning.data, { renderingInSync: true, renderingChanged })
              saveStoryboardNode(storage, "web-rendering", pageId, updated, { renderingOrigin: "authored-edit" })
              return { ...result, sectionIndex: idx }
            })
          } finally {
            storage.close()
          }
        },
        { pageId, url: `/books/${safeLabel}/storyboard/${pageId}` }
      )
      return c.json({ taskId, status: "submitted" })
    }

    // Fallback: run synchronously
    const result = await aiEditSection({
      label: safeLabel,
      pageId,
      sectionIndex: idx,
      instruction,
      currentHtml,
      booksDir,
      promptsDir,
      webAssetsDir,
      configPath,
      credentials,
    })

    checkBase()
    return c.json(result)
  })

  // GET /books/:label/pages/:pageId/sections/:sectionIndex/ai-edit-history
  // Returns chat-shaped history for this section's AI edits.
  app.get(
    "/books/:label/pages/:pageId/sections/:sectionIndex/ai-edit-history",
    (c) => {
      const { label, pageId, sectionIndex } = c.req.param()
      const safeLabel = parseBookLabel(label)
      const idx = parseInt(sectionIndex, 10)
      if (isNaN(idx) || idx < 0) {
        throw new HTTPException(400, { message: "Invalid section index" })
      }

      const dbPath = getDbPath(safeLabel, booksDir)
      const db = openBookDb(dbPath)
      try {
        const rows = db.all(
          `SELECT id, timestamp, data FROM llm_log
           WHERE item_id = ?
             AND success = 1
             AND json_extract(data, '$.sectionIndex') = ?
             AND json_extract(data, '$.promptName') IN ('html_edit', 'html_edit_verify')
           ORDER BY id ASC`,
          [pageId, idx]
        ) as Array<{ id: number; timestamp: string; data: string }>

        type Turn = {
          correlationId: string
          timestamp: string
          instruction: string
          attempts: Array<{ reasoning: string; timestamp: string; cached: boolean }>
          verify?: { applied: boolean; reason: string }
          unsupported?: { reason: string }
        }
        const turns = new Map<string, Turn>()

        for (const row of rows) {
          const data = JSON.parse(row.data) as {
            correlationId?: string
            promptName: string
            cacheHit?: boolean
            messages: Array<{ role: string; content: Array<{ type: string; text?: string }> }>
          }
          if (!data.correlationId) continue

          const assistantText = [...data.messages]
            .reverse()
            .find((m) => m.role === "assistant")
            ?.content.find((p) => p.type === "text")?.text
          if (!assistantText) continue

          let parsed: Record<string, unknown>
          try {
            parsed = JSON.parse(assistantText) as Record<string, unknown>
          } catch {
            continue
          }

          if (data.promptName === "html_edit") {
            const userText = data.messages
              .find((m) => m.role === "user")
              ?.content.map((p) => (p.type === "text" ? p.text : ""))
              .join("\n") ?? ""
            const match = userText.match(/## Edit instruction\s*\n\s*([\s\S]*?)(?:\n\s*##|\n\s*$)/)
            const instruction = (match?.[1] ?? "").trim()

            let turn = turns.get(data.correlationId)
            if (!turn) {
              turn = {
                correlationId: data.correlationId,
                timestamp: row.timestamp,
                instruction,
                attempts: [],
              }
              turns.set(data.correlationId, turn)
            } else if (!turn.instruction && instruction) {
              turn.instruction = instruction
            }
            turn.attempts.push({
              reasoning: String(parsed.reasoning ?? ""),
              timestamp: row.timestamp,
              cached: Boolean(data.cacheHit),
            })
            if (parsed.feasible === false) {
              turn.unsupported = { reason: String(parsed.unsupported_reason ?? "") }
            }
          } else if (data.promptName === "html_edit_verify") {
            const turn = turns.get(data.correlationId)
            if (turn) {
              turn.verify = {
                applied: Boolean(parsed.applied),
                reason: String(parsed.reason ?? ""),
              }
            }
          }
        }

        const history = Array.from(turns.values())
          .filter((t) => t.attempts.length > 0)
          .sort((a, b) => a.timestamp.localeCompare(b.timestamp))

        return c.json({ history })
      } finally {
        db.close()
      }
    }
  )

  // POST /books/:label/pages/:pageId/sections/:sectionIndex/clone — Duplicate a section
  app.post("/books/:label/pages/:pageId/sections/:sectionIndex/clone", async (c) => {
    const CloneSectionParams = z.object({
      label: z.string().min(1),
      pageId: z.string().min(1),
      sectionIndex: z.coerce.number().int().min(0),
    })
    const parsedParams = CloneSectionParams.safeParse(c.req.param())
    if (!parsedParams.success) {
      throw new HTTPException(400, {
        message: `Invalid route params: ${parsedParams.error.issues.map((i) => i.message).join(", ")}`,
      })
    }
    const { label, pageId, sectionIndex: idx } = parsedParams.data
    const safeLabel = parseBookLabel(label)

    const guard = AuthoredSaveGuard.safeParse(await c.req.json().catch(() => ({})))
    if (!guard.success) throw new HTTPException(400, { message: "baseVersion is required for structural edits" })
    const storage = createBookStorage(safeLabel, booksDir)
    try {
      assertNoActivePipelineRun(storage)
      assertEditVersion(storage.getLatestNodeData("page-sectioning", pageId)?.version, guard.data.baseVersion)
      return storage.transaction(() => {
        const pages = storage.getPages()
        if (!pages.find((p) => p.pageId === pageId)) {
          throw new HTTPException(404, { message: `Page not found: ${pageId}` })
        }

        // Read latest sectioning
        const sectioningRow = storage.getLatestNodeData("page-sectioning", pageId)
        if (!sectioningRow) {
          throw new HTTPException(400, { message: "Page has no sectioning data" })
        }
        const sectioningParsed = PageSectioningOutput.safeParse(sectioningRow.data)
        if (!sectioningParsed.success) {
          throw new HTTPException(400, { message: "Invalid page-sectioning data" })
        }
        const sectioning = sectioningParsed.data
        const rendering = loadEditableRendering(storage, pageId, sectioning)

        if (idx >= sectioning.sections.length) {
          throw new HTTPException(400, { message: `Section index ${idx} out of range (page has ${sectioning.sections.length} sections)` })
        }

        // Clone the section and insert after the original. The original keeps its
        // sectionId — only the clone gets a new one.
        const containerIdMap = new Map<string, string>()
        const clonedSection = {
          ...sectioning.sections[idx],
          sectionId: mintSectionId(storage, pageId),
          nodes: cloneNodesWithFreshContainerIds(
            sectioning.sections[idx].nodes,
            () => `${pageId}_n${randomUUID().replaceAll("-", "")}`,
            containerIdMap
          ),
        }
        const newSections = [...sectioning.sections]
        newSections.splice(idx + 1, 0, clonedSection)

        const updatedSectioning = { ...sectioning, sections: newSections }

        // Clone rendering if present
        let updatedRendering: z.infer<typeof WebRenderingOutput> | null = null
        let renderingVersion: number | null = null
        if (rendering) {

          // Shift sectionIndex for entries after the cloned position
          const shifted = rendering.sections.map((s) =>
            s.sectionIndex > idx ? { ...s, sectionIndex: s.sectionIndex + 1 } : { ...s }
          )

          // Clone the rendering entry for the source section
          const sourceRendering = shifted.find((s) => s.sectionIndex === idx)
          if (sourceRendering) {
            const clonedRendering = structuredClone(sourceRendering)
            clonedRendering.sectionIndex = idx + 1
            clonedRendering.html = cloneRenderedIdentities(
              clonedRendering.html,
              containerIdMap,
              () => `${pageId}_n${randomUUID().replaceAll("-", "")}`
            )
            // Insert clone after the source in the array
            const insertPos = shifted.indexOf(sourceRendering) + 1
            shifted.splice(insertPos, 0, clonedRendering)
          }

          rewriteRenderingSectionIds(shifted, newSections)
          updatedRendering = { sections: shifted }
        }
        // Cloning rebuilds the rendering to match: indexes shift, the source's HTML
        // is copied for the clone, and container and section ids are rewritten. No
        // LLM is involved and nothing is left behind, so the storyboard stays
        // current — only the stages derived from it need a re-run.
        const sectioningVersion = saveStoryboardNode(
          storage,
          "page-sectioning",
          pageId,
          updatedSectioning,
          { renderingInSync: updatedRendering !== null }
        )
        if (updatedRendering) {
          renderingVersion = saveStoryboardNode(storage, "web-rendering", pageId, updatedRendering, { renderingOrigin: "source-carryover" })
        }
        migrateEditableActivities(storage, pageId, {
          mapIndex: (i) => (i > idx ? i + 1 : i),
          cloneIndex: idx,
        })

        return c.json({
          clonedSectionIndex: idx + 1,
          sectioningVersion,
          renderingVersion,
        })
      })
    } finally {
      storage.close()
    }
  })

  // POST /books/:label/pages/:pageId/sections/:sectionIndex/split — Split a section in two before a top-level node
  app.post("/books/:label/pages/:pageId/sections/:sectionIndex/split", async (c) => {
    const SplitSectionParams = z.object({
      label: z.string().min(1),
      pageId: z.string().min(1),
      sectionIndex: z.coerce.number().int().min(0),
    })
    const parsedParams = SplitSectionParams.safeParse(c.req.param())
    if (!parsedParams.success) {
      throw new HTTPException(400, {
        message: `Invalid route params: ${parsedParams.error.issues.map((i) => i.message).join(", ")}`,
      })
    }
    const { label, pageId, sectionIndex: idx } = parsedParams.data
    const safeLabel = parseBookLabel(label)

    const SplitSectionBody = z
      .object({
        ...AuthoredSaveGuard.shape,
        beforeNodeIndex: z.number().int().min(1).optional(),
        beforeNodeId: z.string().min(1).optional(),
      })
      .refine((b) => (b.beforeNodeIndex == null) !== (b.beforeNodeId == null), {
        message: "Provide exactly one of beforeNodeIndex or beforeNodeId",
      })
    const parsedBody = SplitSectionBody.safeParse(await c.req.json().catch(() => null))
    if (!parsedBody.success) {
      throw new HTTPException(400, {
        message: `Invalid body: ${parsedBody.error.issues.map((i) => i.message).join(", ")}`,
      })
    }
    const { beforeNodeIndex, beforeNodeId } = parsedBody.data

    const guard = AuthoredSaveGuard.safeParse(parsedBody.data)
    if (!guard.success) throw new HTTPException(400, { message: "baseVersion is required for structural edits" })
    const storage = createBookStorage(safeLabel, booksDir)
    try {
      assertNoActivePipelineRun(storage)
      assertEditVersion(storage.getLatestNodeData("page-sectioning", pageId)?.version, guard.data.baseVersion)
      return storage.transaction(() => {
        const pages = storage.getPages()
        if (!pages.find((p) => p.pageId === pageId)) {
          throw new HTTPException(404, { message: `Page not found: ${pageId}` })
        }

        // Read latest sectioning
        const sectioningRow = storage.getLatestNodeData("page-sectioning", pageId)
        if (!sectioningRow) {
          throw new HTTPException(400, { message: "Page has no sectioning data" })
        }
        const sectioningParsed = PageSectioningOutput.safeParse(sectioningRow.data)
        if (!sectioningParsed.success) {
          throw new HTTPException(400, { message: "Invalid page-sectioning data" })
        }
        const sectioning = sectioningParsed.data
        const rendering = loadEditableRendering(storage, pageId, sectioning)

        if (idx >= sectioning.sections.length) {
          throw new HTTPException(400, { message: `Section index ${idx} out of range (page has ${sectioning.sections.length} sections)` })
        }
        const section = sectioning.sections[idx]

        let keptNodes: ContentNodeData[]
        let movedNodes: ContentNodeData[]
        if (beforeNodeId != null) {
          // Split before a node at any depth: ancestor containers along the
          // path are split too, with the moved shells getting fresh ids.
          const result = splitNodesBefore(
            section.nodes,
            beforeNodeId,
            createNodeIdFactory(storage, pageId, sectioning.sections)
          )
          if (!result) {
            throw new HTTPException(400, { message: `Cannot split before node ${beforeNodeId}: node not found in section ${idx}, or nothing would remain in the first half` })
          }
          keptNodes = result.before
          movedNodes = result.after
        } else {
          if (beforeNodeIndex! >= section.nodes.length) {
            throw new HTTPException(400, { message: `Cannot split before node ${beforeNodeIndex}: section has ${section.nodes.length} top-level nodes and both halves need at least one` })
          }
          keptNodes = section.nodes.slice(0, beforeNodeIndex!)
          movedNodes = section.nodes.slice(beforeNodeIndex!)
        }

        // Partition the fixed-layout placement sidecar by subtree membership.
        // Entries for nodes in neither half (ancestor shells dropped by a
        // nested split) are discarded.
        let keptPlacement: typeof section.placement
        let movedPlacement: typeof section.placement
        if (section.placement) {
          const collectIds = (nodes: ContentNodeData[], into: Set<string>) => {
            for (const node of nodes) {
              into.add(node.nodeId)
              if (node.children) collectIds(node.children, into)
            }
          }
          const keptIds = new Set<string>()
          const movedIds = new Set<string>()
          collectIds(keptNodes, keptIds)
          collectIds(movedNodes, movedIds)
          keptPlacement = {}
          movedPlacement = {}
          for (const [nodeId, placement] of Object.entries(section.placement)) {
            if (movedIds.has(nodeId)) movedPlacement[nodeId] = placement
            else if (keptIds.has(nodeId)) keptPlacement[nodeId] = placement
          }
        }

        // Narrow cross-page provenance per half: a half keeps a source page
        // only while it still contains nodes originating from it (node ids
        // embed their source page as a `${pageId}_` prefix).
        const narrowSourcePageIds = (nodes: ContentNodeData[]): string[] | undefined => {
          const containsPrefix = (list: ContentNodeData[], prefix: string): boolean =>
            list.some(
              (node) =>
                node.nodeId.startsWith(prefix) ||
                (node.children ? containsPrefix(node.children, prefix) : false)
            )
          const kept = (section.sourcePageIds ?? []).filter((sourcePageId) =>
            containsPrefix(nodes, `${sourcePageId}_`)
          )
          return kept.length > 0 ? kept : undefined
        }

        const keptSection = {
          ...section,
          nodes: keptNodes,
          ...(keptPlacement ? { placement: keptPlacement } : {}),
        }
        // The first half keeps the original sectionId (it inherits it from
        // `section`); only the new second half gets a fresh one.
        const movedSection = {
          ...section,
          sectionId: mintSectionId(storage, pageId),
          nodes: movedNodes,
          ...(movedPlacement ? { placement: movedPlacement } : {}),
        }
        delete keptSection.sourcePageIds
        delete movedSection.sourcePageIds
        const keptProvenance = narrowSourcePageIds(keptNodes)
        const movedProvenance = narrowSourcePageIds(movedNodes)
        if (keptProvenance) keptSection.sourcePageIds = keptProvenance
        if (movedProvenance) movedSection.sourcePageIds = movedProvenance

        const newSections = [...sectioning.sections]
        newSections[idx] = keptSection
        newSections.splice(idx + 1, 0, movedSection)

        const updatedSectioning = { ...sectioning, sections: newSections }

        // Update rendering if present: the split section's HTML cannot be
        // partitioned mechanically, so drop its entry (both halves re-render);
        // other sections keep their HTML with shifted indexes.
        let updatedRendering: z.infer<typeof WebRenderingOutput> | null = null
        let renderingVersion: number | null = null
        if (rendering) {

          const shifted = rendering.sections
            .filter((s) => s.sectionIndex !== idx)
            .map((s) =>
              s.sectionIndex > idx ? { ...s, sectionIndex: s.sectionIndex + 1 } : { ...s }
            )

          rewriteRenderingSectionIds(shifted, newSections)
          updatedRendering = { sections: shifted }
        }

        const sectioningVersion = saveStoryboardNode(storage, "page-sectioning", pageId, updatedSectioning)
        if (updatedRendering) {
          renderingVersion = saveStoryboardNode(storage, "web-rendering", pageId, updatedRendering, { renderingOrigin: "source-carryover" })
        }
        // The split section's entry is dropped (like its rendering) — the stored
        // extraction covered the whole section and matches neither half.
        migrateEditableActivities(storage, pageId, {
          mapIndex: (i) => (i === idx ? null : i > idx ? i + 1 : i),
        })

        return c.json({
          splitSectionIndex: idx + 1,
          sectioningVersion,
          renderingVersion,
        })
      })
    } finally {
      storage.close()
    }
  })

  // POST /books/:label/pages/:pageId/sections/:sectionIndex/merge — Merge two adjacent sections
  app.post("/books/:label/pages/:pageId/sections/:sectionIndex/merge", async (c) => {
    const MergeSectionParams = z.object({
      label: z.string().min(1),
      pageId: z.string().min(1),
      sectionIndex: z.coerce.number().int().min(0),
    })
    const parsedParams = MergeSectionParams.safeParse(c.req.param())
    if (!parsedParams.success) {
      throw new HTTPException(400, {
        message: `Invalid route params: ${parsedParams.error.issues.map((i) => i.message).join(", ")}`,
      })
    }
    const { label, pageId, sectionIndex: idx } = parsedParams.data
    const safeLabel = parseBookLabel(label)

    const directionParam = c.req.query("direction") ?? "next"
    if (directionParam !== "next" && directionParam !== "prev") {
      throw new HTTPException(400, { message: `Invalid direction: ${directionParam}. Must be "next" or "prev"` })
    }
    const direction = directionParam as "next" | "prev"
    // The Storyboard editor re-renders the merged section straight after, so it
    // opts out of marking the stage stale. Off by default for every other caller.
    const renderingInSync = c.req.query("renderingInSync") === "1"

    const guard = AuthoredSaveGuard.extend({ storyboardConsent: StoryboardConsent }).safeParse(await c.req.json().catch(() => ({})))
    if (!guard.success) throw new HTTPException(400, { message: `Invalid merge request: ${guard.error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; ")}` })
    const storage = createBookStorage(safeLabel, booksDir)
    try {
      assertNoActivePipelineRun(storage)
      assertEditVersion(storage.getLatestNodeData("page-sectioning", pageId)?.version, guard.data.baseVersion)
      return storage.transaction(() => {
        const pages = storage.getPages()
        if (!pages.find((p) => p.pageId === pageId)) {
          throw new HTTPException(404, { message: `Page not found: ${pageId}` })
        }

        // Read latest sectioning
        const sectioningRow = storage.getLatestNodeData("page-sectioning", pageId)
        if (!sectioningRow) {
          throw new HTTPException(400, { message: "Page has no sectioning data" })
        }
        const sectioningParsed = PageSectioningOutput.safeParse(sectioningRow.data)
        if (!sectioningParsed.success) {
          throw new HTTPException(400, { message: "Invalid page-sectioning data" })
        }
        const sectioning = sectioningParsed.data
        const rendering = loadEditableRendering(storage, pageId, sectioning)

        if (idx >= sectioning.sections.length) {
          throw new HTTPException(400, { message: `Section index ${idx} out of range (page has ${sectioning.sections.length} sections)` })
        }

        // Determine which two sections to merge
        if (direction === "next" && idx >= sectioning.sections.length - 1) {
          throw new HTTPException(400, { message: `Cannot merge "next": section ${idx} is the last section` })
        }
        if (direction === "prev" && idx === 0) {
          throw new HTTPException(400, { message: `Cannot merge "prev": section ${idx} is the first section` })
        }

        const keepIdx = direction === "next" ? idx : idx - 1
        const removeIdx = direction === "next" ? idx + 1 : idx

        const mergeConsent = guard.data.storyboardConsent
        assertStoryboardConsent(storage, safeLabel, booksDir, mergeConsent, "merge", configPath, storyboardInputSources(promptsDir, configPath, booksDir, safeLabel))
        const owners = [sectioning.sections[keepIdx].sectionId, sectioning.sections[removeIdx].sectionId].sort()
        if (mergeConsent.pages.length !== 1 || mergeConsent.pages[0].pageId !== pageId || JSON.stringify([...mergeConsent.sectionIds].sort()) !== JSON.stringify(owners)) throw new HTTPException(409, { message: "STORYBOARD_INPUT_CHANGED: Merge scope changed." })

        // Combine: append remove section's nodes into keep section
        const newSections = [...sectioning.sections]
        const keepSection = newSections[keepIdx]
        const removeSection = newSections[removeIdx]
        newSections[keepIdx] = {
          ...keepSection,
          nodes: [...keepSection.nodes, ...removeSection.nodes],
        }
        // Carry over the fixed-layout sidecar from the removed section — its
        // nodes keep their placement, and keep's entries win on conflict.
        if (keepSection.placement || removeSection.placement) {
          newSections[keepIdx].placement = {
            ...removeSection.placement,
            ...keepSection.placement,
          }
        }
        if (!keepSection.viewport && removeSection.viewport) {
          newSections[keepIdx].viewport = removeSection.viewport
        }
        // Union cross-page provenance from both sections.
        if (keepSection.sourcePageIds || removeSection.sourcePageIds) {
          newSections[keepIdx].sourcePageIds = [
            ...new Set([
              ...(keepSection.sourcePageIds ?? []),
              ...(removeSection.sourcePageIds ?? []),
            ]),
          ]
        }
        newSections.splice(removeIdx, 1)

        // The surviving section keeps its sectionId (inherited from `keepSection`);
        // the removed section's id is retired, never reassigned to a survivor.
        const retiredSectionIds = [removeSection.sectionId]

        const updatedSectioning = { ...sectioning, sections: newSections }

        // Update rendering if present
        let updatedRendering: z.infer<typeof WebRenderingOutput> | null = null
        let renderingVersion: number | null = null
        if (rendering) {

          const shifted = [...rendering.sections]

          // Find rendering entries for keepIdx and removeIdx
          const keepEntry = shifted.find((s) => s.sectionIndex === keepIdx)
          const removeEntry = shifted.find((s) => s.sectionIndex === removeIdx)

          // Merge HTML if both entries exist
          if (keepEntry && removeEntry) {
            // Extract inner content from remove section's <section> tag and append into keep section's <section>
            const innerContentMatch = removeEntry.html.match(/<section[^>]*>([\s\S]*)<\/section>/)
            const innerContent = innerContentMatch ? innerContentMatch[1] : removeEntry.html
            keepEntry.html = keepEntry.html.replace(/<\/section>\s*$/, () => `${innerContent}</section>`)
          }

          // Remove the removeIdx rendering entry
          const removeEntryIndex = shifted.findIndex((s) => s.sectionIndex === removeIdx)
          if (removeEntryIndex !== -1) {
            shifted.splice(removeEntryIndex, 1)
          }

          // Shift sectionIndex for entries after removeIdx (subtract 1)
          for (const s of shifted) {
            if (s.sectionIndex > removeIdx) {
              s.sectionIndex = s.sectionIndex - 1
            }
          }

          rewriteRenderingSectionIds(shifted, newSections)
          updatedRendering = { sections: shifted }
        }

        // Merging concatenates the two sections' HTML into the kept entry, so no
        // section is left without one — the caller's re-render replaces the naive
        // join with properly combined markup rather than filling a gap.
        const mergeState: StoryboardMergeState | undefined = updatedRendering
          ? { operationId: randomUUID(), scope: "section", pageIds: [pageId], sectionIds: [keepSection.sectionId] } : undefined
        const sectioningVersion = saveStoryboardNode(
          storage,
          "page-sectioning",
          pageId,
          updatedSectioning,
          { renderingInSync: renderingInSync && updatedRendering !== null, mergeState }
        )
        if (updatedRendering) {
          renderingVersion = saveStoryboardNode(storage, "web-rendering", pageId, updatedRendering, {
            mergeState,
          })
        }
        // Both merged sections' entries are dropped: the kept section's content
        // changed (the stored extraction is stale) and the removed one is gone.
        migrateEditableActivities(storage, pageId, {
          mapIndex: (i) =>
            i === keepIdx || i === removeIdx ? null : i > removeIdx ? i - 1 : i,
        })
        retireSectionIds(storage, retiredSectionIds)

        return c.json({
          continuations: updatedRendering ? mergeContinuations(storage, safeLabel, booksDir, [pageId], configPath, promptsDir) : [],
          mergedSectionIndex: keepIdx,
          sectioningVersion,
          renderingVersion,
        })
      })
    } finally {
      storage.close()
    }
  })

  // POST /books/:label/pages/:pageId/sections/:sectionIndex/merge-cross-page — Merge a section into an adjacent page
  app.post("/books/:label/pages/:pageId/sections/:sectionIndex/merge-cross-page", async (c) => {
    const MergeCrossPageParams = z.object({
      label: z.string().min(1),
      pageId: z.string().min(1),
      sectionIndex: z.coerce.number().int().min(0),
    })
    const parsedParams = MergeCrossPageParams.safeParse(c.req.param())
    if (!parsedParams.success) {
      throw new HTTPException(400, {
        message: `Invalid route params: ${parsedParams.error.issues.map((i) => i.message).join(", ")}`,
      })
    }
    const { label, pageId, sectionIndex: idx } = parsedParams.data
    const safeLabel = parseBookLabel(label)

    const MergeCrossPageQuery = z.object({
      direction: z.enum(["next", "prev"]).default("next"),
    })
    const parsedQuery = MergeCrossPageQuery.safeParse({ direction: c.req.query("direction") })
    if (!parsedQuery.success) {
      throw new HTTPException(400, {
        message: `Invalid query params: ${parsedQuery.error.issues.map((i) => i.message).join(", ")}`,
      })
    }
    const { direction } = parsedQuery.data
    const guard = AuthoredSaveGuard.extend({ storyboardConsent: StoryboardConsent, targetBaseVersion: z.number().int().nonnegative().optional() }).safeParse(await c.req.raw.clone().json().catch(() => ({})))
    if (!guard.success) throw new HTTPException(400, { message: `Invalid merge request: ${guard.error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; ")}` })
    const storage = createBookStorage(safeLabel, booksDir)
    try {
      assertNoActivePipelineRun(storage)
      assertEditVersion(storage.getLatestNodeData("page-sectioning", pageId)?.version, guard.data.baseVersion)
      return storage.transaction(() => {
        const pages = storage.getPages()
        const pageIndex = pages.findIndex((p) => p.pageId === pageId)
        if (pageIndex === -1) {
          throw new HTTPException(404, { message: `Page not found: ${pageId}` })
        }

        // Determine the target page
        const targetPageIndex = direction === "next" ? pageIndex + 1 : pageIndex - 1
        if (targetPageIndex < 0 || targetPageIndex >= pages.length) {
          throw new HTTPException(400, { message: `No ${direction === "next" ? "next" : "previous"} page to merge into` })
        }
        const targetPageId = pages[targetPageIndex].pageId
        if (guard.data.targetBaseVersion === undefined) throw new HTTPException(400, { message: "targetBaseVersion is required for cross-page merge" })
        assertEditVersion(storage.getLatestNodeData("page-sectioning", targetPageId)?.version, guard.data.targetBaseVersion)

        // Load source sectioning
        const srcRow = storage.getLatestNodeData("page-sectioning", pageId)
        if (!srcRow) {
          throw new HTTPException(400, { message: "Source page has no sectioning data" })
        }
        const srcParsed = PageSectioningOutput.safeParse(srcRow.data)
        if (!srcParsed.success) {
          throw new HTTPException(400, { message: "Invalid source page-sectioning data" })
        }
        const srcSectioning = srcParsed.data
        loadEditableRendering(storage, pageId, srcSectioning)

        if (idx >= srcSectioning.sections.length) {
          throw new HTTPException(400, { message: `Section index ${idx} out of range (page has ${srcSectioning.sections.length} sections)` })
        }
        const movedSection = srcSectioning.sections[idx]

        // Load target sectioning
        const tgtRow = storage.getLatestNodeData("page-sectioning", targetPageId)
        if (!tgtRow) {
          throw new HTTPException(400, { message: "Target page has no sectioning data" })
        }
        const tgtParsed = PageSectioningOutput.safeParse(tgtRow.data)
        if (!tgtParsed.success) {
          throw new HTTPException(400, { message: "Invalid target page-sectioning data" })
        }
        const tgtSectioning = tgtParsed.data
        loadEditableRendering(storage, targetPageId, tgtSectioning)

        if (tgtSectioning.sections.length === 0) {
          throw new HTTPException(400, { message: "Target page has no sections to merge into" })
        }

        // Merge into the adjacent section on the target page:
        // "next" → prepend nodes into first section of next page
        // "prev" → append nodes into last section of previous page
        const tgtIdx = direction === "next" ? 0 : tgtSectioning.sections.length - 1
        const mergeConsent = guard.data.storyboardConsent
        assertStoryboardConsent(storage, safeLabel, booksDir, mergeConsent, "merge", configPath, storyboardInputSources(promptsDir, configPath, booksDir, safeLabel))
        if (mergeConsent.pages.length !== 2 || !mergeConsent.pages.some(p => p.pageId === pageId) || !mergeConsent.pages.some(p => p.pageId === targetPageId)
          || JSON.stringify([...mergeConsent.sectionIds].sort()) !== JSON.stringify([movedSection.sectionId, tgtSectioning.sections[tgtIdx].sectionId].sort())) throw new HTTPException(409, { message: "STORYBOARD_INPUT_CHANGED: Merge scope changed." })

        const newTgtSections = [...tgtSectioning.sections]
        if (direction === "next") {
          newTgtSections[tgtIdx] = {
            ...newTgtSections[tgtIdx],
            nodes: [...movedSection.nodes, ...newTgtSections[tgtIdx].nodes],
          }
        } else {
          newTgtSections[tgtIdx] = {
            ...newTgtSections[tgtIdx],
            nodes: [...newTgtSections[tgtIdx].nodes, ...movedSection.nodes],
          }
        }

        // Record provenance: the merged section now contains content from the
        // source page (and any pages already merged into either section), so
        // renderers can supply those page images as visual references.
        const provenance = new Set<string>([
          ...(newTgtSections[tgtIdx].sourcePageIds ?? []),
          ...(movedSection.sourcePageIds ?? []),
          pageId,
        ])
        provenance.delete(targetPageId)
        if (provenance.size > 0) {
          newTgtSections[tgtIdx].sourcePageIds = [...provenance]
        }

        // Remove from source
        const newSrcSections = [...srcSectioning.sections]
        newSrcSections.splice(idx, 1)

        // The target section keeps its sectionId; the moved section's id is
        // retired. Surviving sections on *either* page keep theirs — this op used
        // to renumber both pages wholesale, which silently reassigned every later
        // section's TOC entry, sign-language video and answer-text catalog keys.
        const retiredSectionIds = [movedSection.sectionId]

        // Save updated sectionings and continuation markers as one operation.
        const mergeState: StoryboardMergeState = { operationId: randomUUID(), scope: "page", pageIds: [pageId, targetPageId], sectionIds: [] }
        const srcVersion = saveStoryboardNode(
          storage,
          "page-sectioning",
          pageId,
          { ...srcSectioning, sections: newSrcSections },
          { mergeState }
        )
        const tgtVersion = saveStoryboardNode(
          storage,
          "page-sectioning",
          targetPageId,
          { ...tgtSectioning, sections: newTgtSections },
          { movedIds: sourceTextIds(movedSection), movedContentIds: sourceContentIds(movedSection), mergeState }
        )

        // The structural commit survives a later rendering failure. Both
        // placeholders carry operation evidence, never a generated baseline.
        const srcRenderVersion = saveStoryboardNode(storage, "web-rendering", pageId, { sections: [] }, { mergeState })
        const tgtRenderVersion = saveStoryboardNode(storage, "web-rendering", targetPageId, { sections: [] }, { mergeState })

        // Source: the moved section's entry goes away and later entries shift.
        // Target: the receiving section's content changed, so its entry is stale.
        migrateEditableActivities(storage, pageId, {
          mapIndex: (i) => (i === idx ? null : i > idx ? i - 1 : i),
        })
        migrateEditableActivities(storage, targetPageId, {
          mapIndex: (i) => (i === tgtIdx ? null : i),
        })
        retireSectionIds(storage, retiredSectionIds)

        return c.json({
          continuations: mergeContinuations(storage, safeLabel, booksDir, [pageId, targetPageId], configPath, promptsDir),
          sourcePageId: pageId,
          targetPageId,
          targetSectionIndex: tgtIdx,
          sourceSectioningVersion: srcVersion,
          targetSectioningVersion: tgtVersion,
          sourceRenderingVersion: srcRenderVersion,
          targetRenderingVersion: tgtRenderVersion,
        })
      })
    } finally {
      storage.close()
    }
  })

  // DELETE /books/:label/pages/:pageId/sections/:sectionIndex — Delete a section
  app.delete("/books/:label/pages/:pageId/sections/:sectionIndex", async (c) => {
    const DeleteSectionParams = z.object({
      label: z.string().min(1),
      pageId: z.string().min(1),
      sectionIndex: z.coerce.number().int().min(0),
    })
    const parsedParams = DeleteSectionParams.safeParse(c.req.param())
    if (!parsedParams.success) {
      throw new HTTPException(400, {
        message: `Invalid route params: ${parsedParams.error.issues.map((i) => i.message).join(", ")}`,
      })
    }
    const { label, pageId, sectionIndex: idx } = parsedParams.data
    const safeLabel = parseBookLabel(label)

    const guard = AuthoredSaveGuard.safeParse(await c.req.json().catch(() => ({})))
    if (!guard.success) throw new HTTPException(400, { message: "baseVersion is required for structural edits" })
    const storage = createBookStorage(safeLabel, booksDir)
    try {
      assertNoActivePipelineRun(storage)
      assertEditVersion(storage.getLatestNodeData("page-sectioning", pageId)?.version, guard.data.baseVersion)
      return storage.transaction(() => {
        const pages = storage.getPages()
        if (!pages.find((p) => p.pageId === pageId)) {
          throw new HTTPException(404, { message: `Page not found: ${pageId}` })
        }

        // Read latest sectioning
        const sectioningRow = storage.getLatestNodeData("page-sectioning", pageId)
        if (!sectioningRow) {
          throw new HTTPException(400, { message: "Page has no sectioning data" })
        }
        const sectioningParsed = PageSectioningOutput.safeParse(sectioningRow.data)
        if (!sectioningParsed.success) {
          throw new HTTPException(400, { message: "Invalid page-sectioning data" })
        }
        const sectioning = sectioningParsed.data
        const rendering = loadEditableRendering(storage, pageId, sectioning)

        if (idx >= sectioning.sections.length) {
          throw new HTTPException(400, { message: `Section index ${idx} out of range (page has ${sectioning.sections.length} sections)` })
        }

        // Remove section at idx. Survivors keep their sectionIds; only the
        // deleted section's id is retired.
        const newSections = [...sectioning.sections]
        const [deletedSection] = newSections.splice(idx, 1)

        const updatedSectioning = { ...sectioning, sections: newSections }

        // Update rendering if present
        let updatedRendering: z.infer<typeof WebRenderingOutput> | null = null
        let renderingVersion: number | null = null
        if (rendering) {

          const shifted = [...rendering.sections]

          // Remove the rendering entry for idx
          const removeEntryIndex = shifted.findIndex((s) => s.sectionIndex === idx)
          if (removeEntryIndex !== -1) {
            shifted.splice(removeEntryIndex, 1)
          }

          // Shift sectionIndex for entries after idx (subtract 1)
          for (const s of shifted) {
            if (s.sectionIndex > idx) {
              s.sectionIndex = s.sectionIndex - 1
            }
          }

          rewriteRenderingSectionIds(shifted, newSections)
          updatedRendering = { sections: shifted }
        }

        // Deleting rebuilds the rendering to match: the section's HTML entry is
        // dropped and later indexes shift down. The surviving sections keep both
        // their sectionIds and the HTML they already had, so nothing needs
        // re-rendering and the storyboard stays current.
        const sectioningVersion = saveStoryboardNode(
          storage,
          "page-sectioning",
          pageId,
          updatedSectioning,
          { renderingInSync: updatedRendering !== null }
        )
        if (updatedRendering) {
          renderingVersion = saveStoryboardNode(storage, "web-rendering", pageId, updatedRendering, { renderingOrigin: "source-carryover" })
        }
        migrateEditableActivities(storage, pageId, {
          mapIndex: (i) => (i === idx ? null : i > idx ? i - 1 : i),
        })
        retireSectionIds(storage, [deletedSection.sectionId])

        return c.json({
          sectioningVersion,
          renderingVersion,
          remainingSections: newSections.length,
        })
      })
    } finally {
      storage.close()
    }
  })

  // POST /books/:label/images/ai-generate — Generate or edit an image.
  app.post("/books/:label/images/ai-generate", async (c) => {
    try {
      const { label } = c.req.param()
      const safeLabel = parseBookLabel(label)
      const resolvedDir = path.resolve(booksDir)
      const bookDir = path.join(resolvedDir, safeLabel)
      const dbPath = path.join(bookDir, `${safeLabel}.db`)

      if (!fs.existsSync(dbPath)) {
        return c.json({ error: `Book not found: ${safeLabel}` }, 404)
      }

      const credentials = readProviderCredentials(c)

      const pageId = c.req.query("pageId")
      if (!pageId) {
        return c.json({ error: "Missing pageId query parameter" }, 400)
      }
      validateImageId(pageId)

      const body = await c.req.json()
      const prompt = body?.prompt
      if (!prompt || typeof prompt !== "string") {
        return c.json({ error: "Missing prompt in request body" }, 400)
      }

      const referenceImageId =
        typeof body.referenceImageId === "string" ? validateImageId(body.referenceImageId) : undefined
      const targetImageId =
        typeof body.targetImageId === "string" ? validateImageId(body.targetImageId) : referenceImageId

      // Optional style and image type parameters
      const style = typeof body.style === "string" ? body.style : undefined
      const imageType = typeof body.imageType === "string" ? body.imageType : undefined
      // Optional style reference image — sent alongside the reference image for edit mode
      const styleImageId =
        typeof body.styleImageId === "string" ? validateImageId(body.styleImageId) : undefined
      // Section index and mode for auto-saving sectioning/rendering after generation
      if (body.sectionIndex !== undefined && (!Number.isInteger(body.sectionIndex) || body.sectionIndex < 0)) {
        return c.json({ error: "Invalid section index" }, 400)
      }
      const sectionIndex = body.sectionIndex as number | undefined
      const mode = body.mode === "swap" || body.mode === "add" ? body.mode : undefined
      const sectionTarget = sectionIndex !== undefined && mode
        ? readImageSectionTarget(safeLabel, booksDir, pageId, sectionIndex) : undefined

      // Validate reference images exist before submitting task
      if (referenceImageId) {
        const db0 = openBookDb(dbPath)
        try {
          const row = db0.get("SELECT path FROM images WHERE image_id = ?", [referenceImageId]) as { path: string } | undefined
          if (!row || !fs.existsSync(path.join(bookDir, row.path))) {
            return c.json({ error: `Reference image not found: ${referenceImageId}` }, 404)
          }
        } finally {
          db0.close()
        }
      }

      // Build description for task indicator
      const desc = referenceImageId
        ? `Editing image ${referenceImageId}`
        : `Generating image for ${pageId}`
      const bookConfig = configPath ? loadBookConfig(safeLabel, booksDir, configPath) : undefined
      const modelId = bookConfig?.default_image_generation_model ?? DEFAULT_IMAGE_GENERATION_MODEL_ID
      // SPEC-0011: the image prompt (edit or "Generate new") is captured once, here at
      // admission, with the shared resolver as image translation renders its prompt:
      // the image model's variant across the book then prompts roots, else the base
      // prompt across the book then prompts roots; in each, a saved version
      // (`.current`) before the file.
      const promptName = imagePromptName(referenceImageId)
      let admittedPrompt: CapturedPromptSources | undefined
      let captured: CapturedPromptSources
      try {
        captured = capturePromptSources([path.join(bookDir, "prompts"), promptsDir], { requests: [{ name: promptName, modelId }], basePromptModelId: bookConfig?.base_prompt_model })
      } catch (cause) {
        throw new PromptInputUnavailableError(promptName, "unreadable", { cause })
      }
      const [request] = captured.requests
      // No installed template keeps the existing behaviour: the user's prompt is sent as written.
      if (request.resolved) {
        if (request.missing.length > 0) throw new PromptInputUnavailableError(request.missing[0], "missing")
        admittedPrompt = captured
      }
      // SPEC-0011 AC-12: the edit or "Generate new" record, from this admission
      // capture alone (no read). Both are the "image-generation" task with the
      // image model as default; the name tells them apart. A capture the
      // producer does not certify keeps the existing execution without a
      // record; any other fault fails here, before the provider and before any write.
      let admittedRecord: CapturedPromptInput | undefined
      if (admittedPrompt) {
        try {
          admittedRecord = deriveAdmittedPromptInput(admittedPrompt, { name: promptName, task: "image-generation",
            model: { effective: modelId, source: { kind: "default" } }, roots: { book: path.join(bookDir, "prompts"), prompts: promptsDir } })
        } catch (error) {
          if (!(error instanceof PromptInputRequestError)) throw error
        }
      }

      // Submit as task if TaskService is available
      if (taskService) {
        const { taskId } = taskService.submitTask(
          safeLabel,
          "image-generate",
          desc,
          async () => {
            return await executeAiImageGeneration({
              safeLabel, bookDir, dbPath, credentials, pageId,
              prompt, referenceImageId, targetImageId,
              style, imageType, styleImageId, promptsDir,
              sectionIndex, mode, sectionTarget, booksDir,
              modelId, admittedPrompt, admittedRecord,
            })
          },
          { pageId, url: `/books/${safeLabel}/storyboard/${pageId}` }
        )
        return c.json({ taskId, status: "submitted" })
      }

      // Fallback: run synchronously
      const result = await executeAiImageGeneration({
        safeLabel, bookDir, dbPath, credentials, pageId,
        prompt, referenceImageId, targetImageId,
        style, imageType, styleImageId, promptsDir,
        sectionIndex, mode, sectionTarget, booksDir,
        modelId, admittedPrompt, admittedRecord,
      })
      return c.json(result)
    } catch (err) {
      if (err instanceof HTTPException) {
        return c.json({ error: err.message }, err.status)
      }
      if (AiProviderError.is(err) || err instanceof PromptInputUnavailableError) throw err
      console.error("[ai-generate] UNHANDLED ERROR:", err)
      return c.json({ error: err instanceof Error ? err.message : "Internal server error" }, 500)
    }
  })

  // POST /books/:label/images — Upload a cropped image
  app.post("/books/:label/images", async (c) => {
    const { label } = c.req.param()
    const safeLabel = parseBookLabel(label)
    const resolvedDir = path.resolve(booksDir)
    const bookDir = path.join(resolvedDir, safeLabel)
    const dbPath = path.join(bookDir, `${safeLabel}.db`)

    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, { message: `Book not found: ${safeLabel}` })
    }

    const formData = await c.req.formData()
    const imageFile = formData.get("image")
    const pageId = formData.get("pageId")
    const sourceImageId = formData.get("sourceImageId")

    if (!imageFile || !(imageFile instanceof File)) {
      throw new HTTPException(400, { message: "Missing image file" })
    }
    if (!pageId || typeof pageId !== "string") {
      throw new HTTPException(400, { message: "Missing pageId" })
    }
    if (!sourceImageId || typeof sourceImageId !== "string") {
      throw new HTTPException(400, { message: "Missing sourceImageId" })
    }
    validateImageId(pageId)
    validateImageId(sourceImageId)
    // `addToPage`: also add the crop to the page's image list in this request.
    const addToPage = formData.get("addToPage") === "true"
    if (addToPage) assertPageImageList(safeLabel, booksDir, pageId)

    const buffer = Buffer.from(await imageFile.arrayBuffer())
    const hash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 16)

    // Generate new imageId: {sourceImageId}_crop{N}
    const db = openBookDb(dbPath)
    try {
      // Find the highest existing _crop{N} suffix to avoid collisions
      const existing = db.all(
        "SELECT image_id FROM images WHERE image_id LIKE ? AND source = 'crop'",
        [`${sourceImageId}_crop%`]
      ) as Array<{ image_id: string }>
      let maxN = 0
      for (const row of existing) {
        const m = row.image_id.match(/_crop(\d+)$/)
        if (m) maxN = Math.max(maxN, parseInt(m[1], 10))
      }
      const newImageId = `${sourceImageId}_crop${maxN + 1}`

      // Detect format from file type
      const isPng = imageFile.type === "image/png"
      const ext = isPng ? "png" : "jpg"
      const filename = `${newImageId}.${ext}`

      // Ensure images directory exists
      const imagesDir = path.join(bookDir, "images")
      fs.mkdirSync(imagesDir, { recursive: true })
      fs.writeFileSync(path.join(imagesDir, filename), buffer)

      // Get dimensions from the image (basic approach: read from the buffer)
      // For PNG: width at bytes 16-19, height at 20-23
      // For JPEG: more complex, use a simpler approach
      let width = 0
      let height = 0
      if (isPng && buffer.length > 24) {
        width = buffer.readUInt32BE(16)
        height = buffer.readUInt32BE(20)
      }

      // A failed add only removes a row this request created, never one the
      // upsert below overwrote.
      const createdHere = db.all("SELECT 1 FROM images WHERE image_id = ?", [newImageId]).length === 0
      db.run(
        `INSERT INTO images (image_id, page_id, path, hash, width, height, source)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (image_id) DO UPDATE SET
           page_id = excluded.page_id,
           path = excluded.path,
           hash = excluded.hash,
           width = excluded.width,
           height = excluded.height,
           source = excluded.source`,
        [newImageId, pageId, `images/${filename}`, hash, width, height, "crop"]
      )

      // Clear caption data since the image content changed
      const storage = createBookStorage(safeLabel, booksDir)
      let imageFilteringVersion: number | undefined
      try {
        if (addToPage) {
          imageFilteringVersion = addCreatedImageToPage(storage, db, bookDir, {
            imageId: newImageId, pageId, relativePath: `images/${filename}`, createdHere,
          })
        }
        clearCaptionData(storage)
      } finally {
        storage.close()
      }

      return c.json({ imageId: newImageId, width, height, ...(imageFilteringVersion !== undefined && { imageFilteringVersion }) })
    } finally {
      db.close()
    }
  })

  // POST /books/:label/images/upload — Upload a new standalone image (not a crop)
  app.post("/books/:label/images/upload", async (c) => {
    const { label } = c.req.param()
    const safeLabel = parseBookLabel(label)
    const resolvedDir = path.resolve(booksDir)
    const bookDir = path.join(resolvedDir, safeLabel)
    const dbPath = path.join(bookDir, `${safeLabel}.db`)

    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, { message: `Book not found: ${safeLabel}` })
    }

    const formData = await c.req.formData()
    const imageFile = formData.get("image")
    const pageId = formData.get("pageId")

    if (!imageFile || !(imageFile instanceof File)) {
      throw new HTTPException(400, { message: "Missing image file" })
    }
    if (!pageId || typeof pageId !== "string") {
      throw new HTTPException(400, { message: "Missing pageId" })
    }
    validateImageId(pageId)
    // `addToPage`: also add the upload to the page's image list in this request.
    const addToPage = formData.get("addToPage") === "true"
    if (addToPage) assertPageImageList(safeLabel, booksDir, pageId)

    const buffer = Buffer.from(await imageFile.arrayBuffer())
    // Trust the bytes, not the declared type: only PNG and JPEG can be stored
    // with a correct extension and have their dimensions read.
    const isPng = buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)
    const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
    if (!isPng && !isJpeg) {
      return c.json({ code: "IMAGE_TYPE_UNSUPPORTED", error: "IMAGE_TYPE_UNSUPPORTED: Unsupported image type: upload a PNG or JPEG" }, 400)
    }
    // Read the dimensions before writing anything: a signature-only PNG or JPEG
    // would otherwise be stored with width and height 0.
    let width = 0
    let height = 0
    if (isPng) {
      if (buffer.length >= 24) {
        width = buffer.readUInt32BE(16)
        height = buffer.readUInt32BE(20)
      }
    } else {
      // JPEG: scan for SOF0/SOF2 marker (0xFF 0xC0 / 0xFF 0xC2)
      for (let i = 0; i < buffer.length - 9; i++) {
        if (buffer[i] === 0xff && (buffer[i + 1] === 0xc0 || buffer[i + 1] === 0xc2)) {
          height = buffer.readUInt16BE(i + 5)
          width = buffer.readUInt16BE(i + 7)
          break
        }
      }
    }
    if (width <= 0 || height <= 0) {
      return c.json({ code: "IMAGE_DIMENSIONS_UNREADABLE", error: "IMAGE_DIMENSIONS_UNREADABLE: Invalid image: cannot read image dimensions" }, 400)
    }

    const hash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 16)

    const db = openBookDb(dbPath)
    try {
      // Generate new imageId: {pageId}_upload{N}
      const existing = db.all(
        "SELECT image_id FROM images WHERE image_id LIKE ? AND source = 'upload'",
        [`${pageId}_upload%`]
      ) as Array<{ image_id: string }>
      let maxN = 0
      for (const row of existing) {
        const m = row.image_id.match(/_upload(\d+)$/)
        if (m) maxN = Math.max(maxN, parseInt(m[1], 10))
      }
      const newImageId = `${pageId}_upload${maxN + 1}`

      const ext = isPng ? "png" : "jpg"
      const filename = `${newImageId}.${ext}`

      const imagesDir = path.join(bookDir, "images")
      fs.mkdirSync(imagesDir, { recursive: true })
      fs.writeFileSync(path.join(imagesDir, filename), buffer)

      db.run(
        `INSERT INTO images (image_id, page_id, path, hash, width, height, source)
         VALUES (?, ?, ?, ?, ?, ?, 'upload')`,
        [newImageId, pageId, `images/${filename}`, hash, width, height]
      )

      // Clear caption data since a new image was added
      const storage = createBookStorage(safeLabel, booksDir)
      let imageFilteringVersion: number | undefined
      try {
        if (addToPage) {
          // Plain INSERT above: the row is always this request's own.
          imageFilteringVersion = addCreatedImageToPage(storage, db, bookDir, {
            imageId: newImageId, pageId, relativePath: `images/${filename}`, createdHere: true,
          })
        }
        clearCaptionData(storage)
      } finally {
        storage.close()
      }

      return c.json({ imageId: newImageId, width, height, ...(imageFilteringVersion !== undefined && { imageFilteringVersion }) })
    } finally {
      db.close()
    }
  })

  // POST /books/:label/images/:imageId/segment — Analyze: run LLM segmentation, return bounding boxes only
  app.post("/books/:label/images/:imageId/segment", async (c) => {
    const { label, imageId } = c.req.param()
    const safeLabel = parseBookLabel(label)
    validateImageId(imageId)

    const pageId = c.req.query("pageId")
    if (!pageId) {
      return c.json({ error: "Missing pageId query parameter" }, 400)
    }
    validateImageId(pageId)

    const credentials = readProviderCredentials(c)

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      const images = storage.getPageImages(pageId)
      const imageMeta = images.find((img) => img.imageId === imageId)
      if (!imageMeta) {
        return c.json({ error: `Image not found: ${imageId}` }, 404)
      }

      // Build segmentation config — the task model, else the default model
      const config = loadBookConfig(safeLabel, booksDir, configPath)
      const modelId =
        config.image_segmentation?.model
        || config.default_model
        || DEFAULT_LLM_MODEL_ID
      const promptName = config.image_segmentation?.prompt ?? "image_segmentation"
      const maxRetries =
        config.image_segmentation?.max_retries ?? DEFAULT_LLM_MAX_RETRIES

      const bookPromptsDir = path.join(path.resolve(booksDir), safeLabel, "prompts")
      // SPEC-0011 C3: the prompt is captured once at admission through the
      // shared producer (legacy model-first precedence before D) for the model
      // this call runs with; an unreadable or missing prompt is reported
      // precisely before any provider call.
      const promptEngine = captureTaskPromptInput({
        name: promptName,
        task: "image_segmentation",
        model: { effective: modelId, source: resolveTaskModel(config, "image_segmentation", modelId).source },
        basePromptModelId: config.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
        roots: { book: bookPromptsDir, prompts: promptsDir },
        precedence: LEGACY_PROMPT_PRECEDENCE,
      }).engine
      const cacheDir = path.join(path.resolve(booksDir), safeLabel, ".cache")
      const llmModel = createLLMModel({
        modelId,
        cacheDir,
        promptEngine,
        onLog: (entry) => storage.appendLlmLog(entry),
        providerCredentials: credentials,
        reasoningEffort: config.image_segmentation?.reasoning_effort ?? config.default_reasoning_effort,
      })

      const imageBase64 = storage.getImageBase64(imageId)
      const pageImageBase64 = storage.getPageImageBase64(pageId)

      const segResult = await segmentPageImages(
        {
          pageId,
          pageImageBase64,
          images: [{
            imageId,
            imageBase64,
            width: imageMeta.width,
            height: imageMeta.height,
          }],
        },
        { promptName, modelId, maxRetries },
        llmModel
      )

      const imgResult = segResult.results[0]
      if (!imgResult || !imgResult.needsSegmentation || !imgResult.segments || imgResult.segments.length === 0) {
        // Still return dimensions so callers can offer a manual single-region
        // fallback (open the segment editor with one full-image box).
        return c.json({
          segmented: false,
          imageWidth: imageMeta.width,
          imageHeight: imageMeta.height,
        })
      }

      return c.json({
        segmented: true,
        imageWidth: imageMeta.width,
        imageHeight: imageMeta.height,
        regions: imgResult.segments.map((seg) => ({
          label: seg.label,
          cropLeft: seg.cropLeft,
          cropTop: seg.cropTop,
          cropRight: seg.cropRight,
          cropBottom: seg.cropBottom,
        })),
      })
    } catch (err) {
      if (AiProviderError.is(err) || err instanceof PromptInputUnavailableError || err instanceof PromptInputRequestError) throw err
      console.error(`[segment] Error analyzing ${imageId}:`, err)
      return c.json({ error: err instanceof Error ? err.message : "Segmentation failed" }, 500)
    } finally {
      storage.close()
    }
  })

  // POST /books/:label/images/:imageId/segment/apply — Apply confirmed bounding boxes, crop and save segments
  app.post("/books/:label/images/:imageId/segment/apply", async (c) => {
    const { label, imageId } = c.req.param()
    const safeLabel = parseBookLabel(label)
    validateImageId(imageId)

    const pageId = c.req.query("pageId")
    if (!pageId) {
      return c.json({ error: "Missing pageId query parameter" }, 400)
    }
    validateImageId(pageId)

    const body = await c.req.json()
    const regionsSchema = z.object({ regions: z.array(ImageSegmentRegion).min(1) })
    const parsed = regionsSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: "Invalid regions", details: parsed.error.flatten() }, 400)
    }
    const { regions } = parsed.data

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      const imageBase64 = storage.getImageBase64(imageId)
      const buffer = Buffer.from(imageBase64, "base64")

      // Source image's placement on the page, so each segment can record where
      // it was extracted from (for recrop-from-page overlay).
      const sourceMeta = storage.getPageImages(pageId).find((img) => img.imageId === imageId)

      const version = storage.putNodeData("image-segmentation", pageId, {
        results: [{
          imageId,
          reasoning: "User-confirmed segmentation",
          needsSegmentation: true,
          segments: regions,
        }],
      })

      const segments: Array<{ imageId: string; label: string; width: number; height: number }> = []

      for (let i = 0; i < regions.length; i++) {
        const region = regions[i]
        const width = region.cropRight - region.cropLeft
        const height = region.cropBottom - region.cropTop
        if (width <= 0 || height <= 0) continue

        const cropped = applyCrop(buffer, {
          cropLeft: region.cropLeft,
          cropTop: region.cropTop,
          cropRight: region.cropRight,
          cropBottom: region.cropBottom,
        })

        const bounds = sourceMeta?.bounds
          ? segmentBoundsOnPage(sourceMeta.bounds, sourceMeta.width, sourceMeta.height, region)
          : undefined

        const segIndex = i + 1
        storage.putSegmentedImage({
          sourceImageId: imageId,
          segmentIndex: segIndex,
          pageId,
          version,
          buffer: cropped,
          width,
          height,
          bounds,
        })
        segments.push({
          imageId: getSegmentedImageId(imageId, segIndex, version),
          label: region.label,
          width,
          height,
        })
      }

      clearCaptionData(storage)
      return c.json({ segments })
    } catch (err) {
      console.error(`[segment/apply] Error applying segmentation for ${imageId}:`, err)
      return c.json({ error: err instanceof Error ? err.message : "Segmentation apply failed" }, 500)
    } finally {
      storage.close()
    }
  })

  // POST /books/:label/generate-styleguide — Generate styleguide from page images
  app.post("/books/:label/generate-styleguide", async (c) => {
    const { label } = c.req.param()
    const safeLabel = parseBookLabel(label)

    const credentials = readProviderCredentials(c)

    const body = await c.req.json()
    const PageIdsSchema = z.object({
      pageIds: z.array(z.string().min(1)).min(1).max(5),
    })
    const parsed = PageIdsSchema.safeParse(body)
    if (!parsed.success) {
      throw new HTTPException(400, {
        message: `Invalid request: ${parsed.error.issues.map((i) => i.message).join(", ")}`,
      })
    }

    const { pageIds } = parsed.data
    const resolvedBooksDir = path.resolve(booksDir)
    const bookDir = path.join(resolvedBooksDir, safeLabel)
    const dbPath = path.join(bookDir, `${safeLabel}.db`)

    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, { message: `Book not found: ${safeLabel}` })
    }

    // Load page images
    const storage = createBookStorage(safeLabel, booksDir)
    const pageImages: Array<{ pageId: string; pageNumber: number; imageBase64: string }> = []
    let bookFonts: ReturnType<typeof buildBookFontsPromptContext> = []
    let typography: ReturnType<typeof readTypography> | undefined
    try {
      const pages = storage.getPages()
      for (const pageId of pageIds) {
        const page = pages.find((p) => p.pageId === pageId)
        if (!page) {
          throw new HTTPException(404, { message: `Page not found: ${pageId}` })
        }
        const imageBase64 = storage.getPageImageBase64(pageId)
        pageImages.push({
          pageId,
          pageNumber: page.pageNumber,
          imageBase64,
        })
      }
      bookFonts = buildBookFontsPromptContext(storage)
      typography = readTypography(storage)
    } finally {
      storage.close()
    }

    const bookPromptsDir = path.join(bookDir, "prompts")
    const appConfig = loadBookConfig(safeLabel, booksDir, configPath)
    const cacheDir = path.join(bookDir, ".cache")
    const config = buildStyleguideGenerationConfig(
      appConfig.styleguide_generation,
      appConfig.default_model,
    )
    // SPEC-0011: the prompt is captured once, at admission, through the shared
    // producer (legacy model-first precedence before D) for the model this call
    // runs with. A missing prompt or literal include, or an unreadable one, is
    // reported before any provider call or style guide write.
    const frozen = captureTaskPromptInput({
      name: config.promptName,
      task: "styleguide_generation",
      model: { effective: config.modelId, source: resolveTaskModel(appConfig, "styleguide_generation", config.modelId).source },
      basePromptModelId: appConfig.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
      roots: { book: bookPromptsDir, prompts: promptsDir },
      precedence: LEGACY_PROMPT_PRECEDENCE,
    })
    const unresolved = frozen.capture.requests.find((request) => !request.resolved || request.missing.length > 0)
    if (unresolved) throw new PromptInputUnavailableError(unresolved.missing[0] ?? unresolved.name, "missing")
    const promptEngine = frozen.engine
    const llmModel = createLLMModel({
      modelId: config.modelId,
      cacheDir,
      promptEngine,
      providerCredentials: credentials,
      reasoningEffort: appConfig.styleguide_generation?.reasoning_effort ?? appConfig.default_reasoning_effort,
    })

    const result = await generateStyleguide(
      { pageImages, bookFonts, typography },
      config,
      llmModel
    )

    // Generated style guides are book data, so keep them inside the project
    // directory where export/import and ordinary folder copies preserve them.
    const styleguidesDir = getBookStyleguidesDir(resolvedBooksDir, safeLabel)
    const sgName = getGeneratedStyleguideName(safeLabel)
    try {
      writeStyleguideFiles({
        dir: styleguidesDir,
        name: sgName,
        content: result.content,
        previewHtml: result.preview_html,
      })
    } catch (err) {
      if (err instanceof StyleguideWriteError) {
        throw new HTTPException(500, { message: err.message })
      }
      throw err
    }

    return c.json({
      name: sgName,
      content: result.content,
      reasoning: result.reasoning,
    })
  })

  return app
}
