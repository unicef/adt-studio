import type {
  ImageClassificationResult,
  AppConfig,
  FigureExtractionMode,
  ImageClassificationOutput,
  RenderMethodValue,
} from "@adt/types"
import {
  imageMeaningfulnessLLMSchema,
  DEFAULT_LLM_MAX_RETRIES,
} from "@adt/types"
import type { LLMModel, ValidationResult } from "@adt/llm"
import type { ExtractionDebugOutput } from "@adt/pdf"
import type { ImageData, Storage } from "@adt/storage"
import { resolveFigureExtractionMode } from "./figure-extraction-config.js"

export interface FigureExtractionContext {
  /** Selectable PDF text participated in this crop and remains available as page text. */
  hasSelectableText: boolean
  /** The group contains embedded raster artwork, not only vector shapes and text. */
  hasRasterContent: boolean
  shapeCount: number
  textShapeCount: number
  vectorShapeCount: number
  /**
   * imageIds of standalone raster extractions whose artwork this composite
   * contains. Only ids that are also present in the current meaningfulness
   * input are listed, so the LLM is never pointed at an image it cannot see.
   */
  coveredImageIds?: string[]
}

export interface MeaningfulnessImageInput {
  imageId: string
  imageBase64: string
  width: number
  height: number
  renderMethod?: RenderMethodValue
  figureContext?: FigureExtractionContext
  /**
   * Set on a standalone raster whose artwork also appears inside the listed
   * composite candidate (the reverse link of `figureContext.coveredImageIds`).
   */
  containedInFigureId?: string
}

export interface MeaningfulnessPageInput {
  pageId: string
  pageImageBase64: string
  /** Structured text extracted from the PDF; used as evidence that HTML can preserve content. */
  pageText?: string
  images: MeaningfulnessImageInput[]
}

export interface MeaningfulnessConfig {
  promptName: string
  modelId: string
  maxRetries: number
  figureExtractionMode: FigureExtractionMode
}

/** Shared prune reason so both dedup paths stay greppable as one rule. */
function duplicateArtworkReason(compositeId: string): string {
  return `duplicate artwork: kept composite ${compositeId}`
}

/**
 * Resolve extraction-level duplicates when Auto kept both a figure composite
 * and the standalone raster artwork covered by that composite. This local,
 * deterministic pass also runs when the optional LLM meaningfulness filter is
 * disabled or has no configured model.
 */
export function deduplicateAutoFigureCandidates(
  existingClassification: ImageClassificationOutput,
  debug?: ExtractionDebugOutput,
): ImageClassificationOutput {
  if (!debug) return existingClassification

  const entries = existingClassification.images.map((image) => ({ ...image }))
  const byId = new Map(entries.map((image) => [image.imageId, image]))
  let changed = false

  for (const group of debug.groups) {
    const composite = byId.get(group.imageId)
    if (!composite || composite.isPruned) continue

    for (const coveredId of group.coveredRasterImageIds ?? []) {
      const standalone = byId.get(coveredId)
      if (!standalone || standalone.isPruned) continue
      standalone.isPruned = true
      standalone.reason = duplicateArtworkReason(group.imageId)
      changed = true
    }
  }

  return changed ? { ...existingClassification, images: entries } : existingClassification
}

function getExtractionDebug(storage: Storage, pageId: string): ExtractionDebugOutput | undefined {
  return storage.getLatestNodeData("extraction-debug", pageId)?.data as
    | ExtractionDebugOutput
    | undefined
}

/**
 * Run the deterministic auto dedup against the stored extraction debug and
 * persist any change. Returns the (possibly unchanged) classification so
 * callers can keep their own copies in sync.
 */
export function dedupAutoFigureCandidatesInStorage(
  storage: Storage,
  pageId: string,
  existing: ImageClassificationOutput,
): ImageClassificationOutput {
  const updated = deduplicateAutoFigureCandidates(existing, getExtractionDebug(storage, pageId))
  if (updated !== existing) storage.putNodeData("image-filtering", pageId, updated)
  return updated
}

/**
 * Assemble the per-page LLM inputs: unpruned images with their base64
 * payloads, cross-referenced with figure-extraction evidence from the stored
 * extraction debug. `include` narrows the images sent (see sentInFirstRound).
 */
export function buildMeaningfulnessImages(
  storage: Storage,
  pageId: string,
  classification: ImageClassificationOutput,
  include?: (imageId: string) => boolean,
): MeaningfulnessImageInput[] {
  const unprunedIds = new Set(
    classification.images.filter((img) => !img.isPruned).map((img) => img.imageId)
  )
  // Excluded images leave before the figure cross-references are built, so
  // the model is never pointed at an image it cannot see.
  const raw = storage
    .getPageImages(pageId)
    .filter((img) => unprunedIds.has(img.imageId) && (include?.(img.imageId) ?? true))
    .map((img) => ({
      imageId: img.imageId,
      imageBase64: storage.getImageBase64(img.imageId),
      width: img.width,
      height: img.height,
      renderMethod: img.renderMethod,
    }))
  return addFigureExtractionContext(raw, getExtractionDebug(storage, pageId))
}

/** Attach transparent PDF-grouping evidence to the images sent to the LLM. */
export function addFigureExtractionContext(
  images: MeaningfulnessImageInput[],
  debug?: ExtractionDebugOutput,
): MeaningfulnessImageInput[] {
  if (!debug) return images

  const inputIds = new Set(images.map((image) => image.imageId))
  const groupByImageId = new Map(debug.groups.map((group) => [group.imageId, group]))

  // Reverse link: standalone raster id → the composite candidate containing
  // its artwork. Only cross-reference pairs where both sides are in the input,
  // so the LLM is never pointed at an image it cannot see.
  const compositeByCoveredId = new Map<string, string>()
  for (const group of debug.groups) {
    if (!inputIds.has(group.imageId)) continue
    for (const coveredId of group.coveredRasterImageIds ?? []) {
      if (inputIds.has(coveredId)) compositeByCoveredId.set(coveredId, group.imageId)
    }
  }

  return images.map((image) => {
    const group = groupByImageId.get(image.imageId)
    if (!group) {
      const compositeId = compositeByCoveredId.get(image.imageId)
      return compositeId ? { ...image, containedInFigureId: compositeId } : image
    }

    const textShapeCount = group.shapes.filter((shape) => shape.type === "text").length
    const vectorShapeCount = group.shapes.filter((shape) => shape.type === "vector").length
    const coveredImageIds = (group.coveredRasterImageIds ?? []).filter((id) => inputIds.has(id))
    return {
      ...image,
      figureContext: {
        hasSelectableText: group.hasText,
        hasRasterContent: group.hasImages,
        shapeCount: group.shapeCount,
        textShapeCount,
        vectorShapeCount,
        ...(coveredImageIds.length > 0 ? { coveredImageIds } : {}),
      },
    }
  })
}

/**
 * Build meaningfulness config from AppConfig.
 * Returns null when disabled via image_filters.meaningfulness === false or no model set.
 */
export function buildMeaningfulnessConfig(
  appConfig: AppConfig
): MeaningfulnessConfig | null {
  if (appConfig.image_filters?.meaningfulness === false) return null

  const model = appConfig.image_meaningfulness?.model ?? appConfig.default_model
  if (!model) return null

  return {
    promptName: appConfig.image_meaningfulness?.prompt ?? "image_meaningfulness",
    modelId: model,
    figureExtractionMode: resolveFigureExtractionMode(appConfig),
    maxRetries:
      appConfig.image_meaningfulness?.max_retries ?? DEFAULT_LLM_MAX_RETRIES,
  }
}

/**
 * Filter non-meaningful images on a page via LLM.
 * Takes the programmatic classification output and the unpruned images,
 * returns updated classification with non-meaningful images marked as pruned.
 *
 * Pure function — no side effects.
 */
export async function filterPageImageMeaningfulness(
  input: MeaningfulnessPageInput,
  existingClassification: ImageClassificationOutput,
  config: MeaningfulnessConfig,
  llmModel: LLMModel
): Promise<ImageClassificationOutput> {
  if (input.images.length === 0) {
    return existingClassification
  }

  const inputImageIds = input.images.map((img) => img.imageId)

  // Auto's long prompt branch (and the page text it cites as evidence) only
  // pays off when the page has composite candidates to arbitrate. On
  // candidate-free pages render the generic branch instead: the auto guard
  // and dedup below key off per-image figure evidence, so they no-op there
  // and only the rendered prompt changes. `page_text` is still passed for
  // custom templates that reference it unconditionally.
  const hasFigureEvidence = input.images.some(
    (img) => img.figureContext || img.containedInFigureId
  )
  const promptMode: FigureExtractionMode =
    config.figureExtractionMode === "auto" && !hasFigureEvidence
      ? "all"
      : config.figureExtractionMode

  const result = await llmModel.generateObject<{
    images: Array<{ image_id: string; reasoning: string; is_meaningful: boolean }>
  }>({
    schema: imageMeaningfulnessLLMSchema,
    prompt: config.promptName,
    context: {
      page_image_base64: input.pageImageBase64,
      page_text: input.pageText ?? "",
      figure_extraction_mode: promptMode,
      images: input.images,
    },
    validate: (raw: unknown): ValidationResult => {
      const r = raw as {
        images: Array<{ image_id: string; reasoning: string; is_meaningful: boolean }>
      }
      const returnedIds = r.images.map((i) => i.image_id)
      const missing = inputImageIds.filter((id) => !returnedIds.includes(id))
      const extra = returnedIds.filter((id) => !inputImageIds.includes(id))
      const errors: string[] = []
      if (missing.length > 0) {
        errors.push(
          `Missing results for image IDs: ${missing.join(", ")}. You must evaluate every image.`
        )
      }
      if (extra.length > 0) {
        errors.push(
          `Unexpected image IDs: ${extra.join(", ")}. Only evaluate the images provided.`
        )
      }
      return { valid: errors.length === 0, errors }
    },
    maxRetries: config.maxRetries,
    maxTokens: 4096,
    log: {
      taskType: "image-meaningfulness",
      pageId: input.pageId,
      promptName: config.promptName,
    },
  })

  // Build lookup maps from LLM results
  const llmRejectedIds = new Set(
    result.object.images.filter((i) => !i.is_meaningful).map((i) => i.image_id)
  )
  const reasoningMap = new Map(
    result.object.images.map((i) => [i.image_id, i.reasoning])
  )
  const inputById = new Map(input.images.map((image) => [image.imageId, image]))

  const pruneReasons = new Map<string, string>()
  const keepReasons = new Map<string, string>()

  for (const id of llmRejectedIds) {
    const reasoning = reasoningMap.get(id) ?? "LLM filter"
    const figureContext = inputById.get(id)?.figureContext
    if (config.figureExtractionMode !== "auto" || !figureContext) {
      pruneReasons.set(id, `not meaningful: ${reasoning}`)
      continue
    }

    // Auto only vetoes a prune that would lose raster artwork outright:
    // selectable text survives as page text, pure-vector fragments carry no
    // pixel-only content, and a covered standalone that survives this pass
    // keeps the artwork available even when its composite is rejected.
    const hasSurvivingCoveredCopy = (figureContext.coveredImageIds ?? []).some(
      (coveredId) => !llmRejectedIds.has(coveredId)
    )
    if (
      figureContext.hasSelectableText ||
      !figureContext.hasRasterContent ||
      hasSurvivingCoveredCopy
    ) {
      pruneReasons.set(id, `auto figure filter: ${reasoning}`)
    } else {
      keepReasons.set(
        id,
        `auto guard kept: raster artwork with no selectable-text copy and no surviving standalone duplicate (LLM: ${reasoning})`
      )
    }
  }

  // Deterministic dedup: extraction in auto mode keeps standalone rasters
  // whose artwork also lives inside a composite candidate. When both copies
  // survive the verdicts above, keep the richer composite and prune the
  // standalone so the artwork is not placed twice.
  if (config.figureExtractionMode === "auto") {
    for (const image of input.images) {
      const compositeId = image.containedInFigureId
      if (!compositeId) continue
      if (pruneReasons.has(image.imageId) || pruneReasons.has(compositeId)) continue
      pruneReasons.set(image.imageId, duplicateArtworkReason(compositeId))
    }
  }

  return {
    images: existingClassification.images.map((img) => {
      if (img.isPruned) return img

      const pruneReason = pruneReasons.get(img.imageId)
      if (pruneReason) {
        return { imageId: img.imageId, isPruned: true, reason: pruneReason }
      }

      // Record vetoed prunes on the kept entry so the guard's intervention
      // stays inspectable instead of silently discarding the LLM's verdict.
      const keepReason = keepReasons.get(img.imageId)
      if (keepReason) {
        return { ...img, reason: keepReason }
      }

      return img
    }),
  }
}

/**
 * Cross-page exact-duplicate dedup for the meaningfulness pass.
 *
 * Extraction stores the same bytes once per page they appear on (a logo, a
 * running header, a repeated icon), and every copy would otherwise be sent to
 * the model and judged again. The plan maps each unpruned copy to its owner,
 * the first unpruned image with the same hash in page order, so only owners
 * are sent; after the pass the owner's verdict is copied onto its duplicates
 * with a reason that names the owner, so the decision stays inspectable.
 *
 * Only images with copies on at least MIN_PAGES_TO_SHARE pages join the plan.
 * The model judges an image with its page as context, so a verdict is shared
 * only for true repeats (branding, running headers); an image on two pages (a
 * cover illustration reused on a story page) is judged on each, however many
 * copies those pages hold.
 *
 * Only images that take no part in figure arbitration on their page join the
 * plan: a composite candidate or a raster covered by one is judged with its
 * page-local evidence as before, because the auto guard and the artwork dedup
 * reason about images that must all be in the same model call. So the only
 * verdict an owner can carry is the model's own.
 */
export interface HashDedupPlan {
  /** Duplicate image id → owner image id. */
  ownerByImageId: Map<string, string>
  /** Page of every owner and duplicate in the plan. */
  pageByImageId: Map<string, string>
}

export interface HashDedupPage {
  pageId: string
  images: ImageData[]
  classification: ImageClassificationOutput
  /** Image ids the page's figure extraction groups or covers; never deduplicated. */
  figureInvolvedIds?: Iterable<string>
}

export const MIN_PAGES_TO_SHARE = 3

/** Prefix of every propagated reason, so a shared verdict reads as one. */
export const DUPLICATE_OF_PREFIX = "duplicate of "

/** Every image id a page's extraction debug ties to a figure candidate. */
export function figureInvolvedImageIds(debug: ExtractionDebugOutput | undefined): Set<string> {
  const ids = new Set<string>()
  for (const group of debug?.groups ?? []) {
    ids.add(group.imageId)
    for (const coveredId of group.coveredRasterImageIds ?? []) ids.add(coveredId)
  }
  return ids
}

export function planHashDedup(pages: HashDedupPage[]): HashDedupPlan {
  // Copies of each hash in page order, then image id order (code units, as SQLite sorts them).
  const copiesByHash = new Map<string, Array<{ imageId: string; pageId: string }>>()
  for (const page of pages) {
    const unpruned = new Set(page.classification.images.filter((img) => !img.isPruned).map((img) => img.imageId))
    const figureInvolved = new Set(page.figureInvolvedIds ?? [])
    const images = [...page.images].sort((a, b) => (a.imageId < b.imageId ? -1 : a.imageId > b.imageId ? 1 : 0))
    for (const image of images) {
      if (!image.hash || !unpruned.has(image.imageId) || figureInvolved.has(image.imageId)) continue
      const copies = copiesByHash.get(image.hash) ?? []
      copies.push({ imageId: image.imageId, pageId: page.pageId })
      copiesByHash.set(image.hash, copies)
    }
  }
  const plan: HashDedupPlan = { ownerByImageId: new Map(), pageByImageId: new Map() }
  for (const [owner, ...duplicates] of copiesByHash.values()) {
    if (new Set([owner, ...duplicates].map((copy) => copy.pageId)).size < MIN_PAGES_TO_SHARE) continue
    plan.pageByImageId.set(owner.imageId, owner.pageId)
    for (const duplicate of duplicates) {
      plan.ownerByImageId.set(duplicate.imageId, owner.imageId)
      plan.pageByImageId.set(duplicate.imageId, duplicate.pageId)
    }
  }
  return plan
}

/** Build the plan for a book from storage: one read of images and debug per page. */
export function buildHashDedupPlan(
  storage: Storage,
  pages: Array<{ pageId: string }>,
  classificationOf: (pageId: string) => ImageClassificationOutput | undefined,
  /** When given, only images stored with one of these sources are planned. */
  sources?: ReadonlySet<string>,
): HashDedupPlan {
  return planHashDedup(
    pages.flatMap((page) => {
      const classification = classificationOf(page.pageId)
      if (!classification) return []
      return [{
        pageId: page.pageId,
        images: sources
          ? storage.getPageImages(page.pageId, true).filter((image) => sources.has(image.storedAsset?.source ?? ""))
          : storage.getPageImages(page.pageId),
        classification,
        figureInvolvedIds: figureInvolvedImageIds(getExtractionDebug(storage, page.pageId)),
      }]
    }),
  )
}

/** The images a page sends in the first round: owners and unplanned images, never duplicates. */
export function sentInFirstRound(plan: HashDedupPlan): (imageId: string) => boolean {
  return (imageId) => !plan.ownerByImageId.has(imageId)
}

/**
 * Copy owner verdicts onto a page's duplicates: an owner the model rejected
 * prunes its duplicates with the same reasoning, an owner it accepted keeps
 * them. An owner on a page that did not complete the pass has no verdict to
 * share; its duplicates stay unpruned and say why, so nothing is pruned on
 * missing evidence and the gap is visible. Returns the same object when
 * nothing changed.
 */
export function propagateDuplicateVerdicts(
  classification: ImageClassificationOutput,
  plan: HashDedupPlan,
  verdictOf: (ownerId: string) => ImageClassificationResult | undefined,
): ImageClassificationOutput {
  let changed = false
  const images = classification.images.map((img) => {
    if (img.isPruned) return img
    const ownerId = plan.ownerByImageId.get(img.imageId)
    if (!ownerId) return img
    const owner = verdictOf(ownerId)
    changed = true
    if (!owner) return { imageId: img.imageId, isPruned: false, reason: `${DUPLICATE_OF_PREFIX}${ownerId}: owner was not judged, kept` }
    if (owner.isPruned) return { imageId: img.imageId, isPruned: true, reason: `${DUPLICATE_OF_PREFIX}${ownerId}: ${owner.reason}` }
    return { imageId: img.imageId, isPruned: false, reason: `${DUPLICATE_OF_PREFIX}${ownerId}: kept with it` }
  })
  return changed ? { images } : classification
}

/**
 * Apply the plan to every page with duplicates after the pass. `judgedPages`
 * are the pages whose model call completed; an owner on any other page has no
 * verdict. Returns the pages whose classification changed, for the caller to
 * persist.
 */
export function applyHashDedupVerdicts(
  plan: HashDedupPlan,
  getClassification: (pageId: string) => ImageClassificationOutput | undefined,
  judgedPages: ReadonlySet<string>,
): Map<string, ImageClassificationOutput> {
  const loaded = new Map<string, ImageClassificationOutput | undefined>()
  const classificationOf = (pageId: string) => {
    if (!loaded.has(pageId)) loaded.set(pageId, getClassification(pageId))
    return loaded.get(pageId)
  }
  const verdictOf = (ownerId: string): ImageClassificationResult | undefined => {
    const pageId = plan.pageByImageId.get(ownerId)
    if (!pageId || !judgedPages.has(pageId)) return undefined
    return classificationOf(pageId)?.images.find((img) => img.imageId === ownerId)
  }
  const updated = new Map<string, ImageClassificationOutput>()
  const pagesWithDuplicates = new Set<string>()
  for (const duplicateId of plan.ownerByImageId.keys()) {
    const pageId = plan.pageByImageId.get(duplicateId)
    if (pageId) pagesWithDuplicates.add(pageId)
  }
  for (const pageId of pagesWithDuplicates) {
    const current = classificationOf(pageId)
    if (!current) continue
    const next = propagateDuplicateVerdicts(current, plan, verdictOf)
    if (next !== current) updated.set(pageId, next)
  }
  return updated
}

/**
 * Finish the pass once every page had its first round. Duplicates whose
 * owner's page did not complete are judged on their own page instead (one
 * call per page, through `judgeOrphans`, which persists the result and
 * resolves true when the call completed), so one failed page cannot leave an
 * image unjudged book-wide. Then every remaining duplicate takes its owner's
 * verdict. A stopped pass settles nothing. Under the `stop` page-error
 * policy a failed page doesn't stop the pass, so the API runner settles it
 * like any other page before the stage fails; the CLI fails the step on the
 * first page error, so it never settles. Returns the pages whose
 * classification changed, for the caller to persist.
 */
export async function settleHashDedup(
  plan: HashDedupPlan,
  judgedPages: ReadonlySet<string>,
  judgeOrphans: (pageId: string, imageIds: ReadonlySet<string>) => Promise<boolean>,
  getClassification: (pageId: string) => ImageClassificationOutput | undefined,
): Promise<Map<string, ImageClassificationOutput>> {
  const orphansByPage = new Map<string, Set<string>>()
  for (const [duplicateId, ownerId] of plan.ownerByImageId) {
    const ownerPage = plan.pageByImageId.get(ownerId)
    const pageId = plan.pageByImageId.get(duplicateId)
    if (!pageId || !judgedPages.has(pageId) || (ownerPage && judgedPages.has(ownerPage))) continue
    const orphans = orphansByPage.get(pageId) ?? new Set<string>()
    orphans.add(duplicateId)
    orphansByPage.set(pageId, orphans)
  }
  const judgedOnOwnPage = new Set<string>()
  for (const [pageId, imageIds] of orphansByPage) {
    if (await judgeOrphans(pageId, imageIds)) for (const id of imageIds) judgedOnOwnPage.add(id)
  }
  const remaining: HashDedupPlan = {
    ownerByImageId: new Map([...plan.ownerByImageId].filter(([duplicateId]) => !judgedOnOwnPage.has(duplicateId))),
    pageByImageId: plan.pageByImageId,
  }
  return applyHashDedupVerdicts(remaining, getClassification, judgedPages)
}
