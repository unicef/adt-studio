import fs from "node:fs"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { extractPdfStream, samplePageEdges, type PdfMetadata, type SourceDocumentRead } from "@adt/pdf"
import type { Storage } from "@adt/storage"
import { getStorageBookDir, withBookWriter, extractionHash, readExtractionManifest, writeExtractionManifest, hashExtractionAsset, flushExtractionAsset, syncDirectory, verifyExtractionInventory, ExtractionAdmissionError } from "@adt/storage"
import { SourceAssessment, type AppConfig, type ExtractionManifest } from "@adt/types"
import { prepareExtractionAdmission, prepareExtractionReset } from "./extraction-admission.js"
import { admitExtractReset, assertExtractResetComplete, type ExtractResetBinding } from "./extraction-rerun.js"
import { assertFirstExtraction } from "./sectioning-lifecycle.js"
import type { Progress } from "./progress.js"
import { toBookMetadata } from "./metadata-model.js"
import { ensureBookGoogleFontsCached } from "./fonts-bundle.js"
import {
  tallyFontSizes,
  mergeTallies,
  deriveTypeScaleFromHistogram,
  TYPE_SCALE_NODE,
  TYPE_SCALE_ITEM,
} from "./type-scale.js"
import { detectSpreads, type SpreadEdgeSample, type SpreadSuggestion } from "./spread-detection.js"
import { figureExtractionModeFromFlags } from "./figure-extraction-config.js"
import { assessSource, pageInputFromExtractedPage, producerFamilyOf, sourceAssessmentWarning, withEvidenceHashes, type PageInputWithoutFingerprint } from "./source-assessment.js"
import { formatStepWarnings } from "./step-warnings.js"

export { resolveFigureExtractionMode, figureExtractionFlags } from "./figure-extraction-config.js"

/** The settings the source assessment records that extraction itself never reads. */
export type AssessmentSettings = Pick<SourceAssessment["settings"], "editingLanguage" | "segmentationEnabled">

export interface ExtractOptions {
  pdfPath: string
  startPage?: number
  endPage?: number
  spreadMode?: boolean
  spreadPairs?: number[]
  vectorTextGrouping?: boolean
  /** Keep standalone rasters whose artwork a composite figure absorbed
   *  (figure-extraction "auto"); meaningfulness dedups downstream. */
  keepCoveredRasters?: boolean
  /** Detect and remove a watermark repeated across the document: a text
   *  stamp (from page renders, figure crops, and extracted text) or a stamp
   *  baked into page images (from page renders and extracted images). */
  removeWatermarks?: boolean
  /** Whether the book renders fixed-layout. Gates the entire positioned-text
   *  extraction pipeline (stream-order recorder + paragraph parsing), which is
   *  consumed only by fixed-layout rendering, and enables the metric-based
   *  spacing cleanup. Reflowable books skip all of it. */
  fixedLayout?: boolean
  fontsCacheDir?: string
  /** Recorded in the source assessment (SPEC-0021) and read by nothing else here:
   *  not an extraction input, so it cannot change what is extracted or reused. */
  assessmentSettings?: AssessmentSettings
  signal?: AbortSignal
}

export async function extractPDF(
  options: ExtractOptions,
  storage: Storage,
  progress: Progress
): Promise<"extracted" | "reused"> {
  const bookDir = getStorageBookDir(storage)
  return withBookWriter(bookDir, async () => {
    const admission = prepareExtractionAdmission(bookDir, options)
    if (admission.outcome === "reused") return "reused"
    options.signal?.throwIfAborted()
    await runExtractionAttempt(bookDir, options, storage, progress, admission)
    return "extracted"
  })
}

/** SPEC-0003 RAC-22/23: discard the book's extraction and extract again with
 * the current settings (Studio/API retry and replace). `rerun.binding` ties
 * the reset to what the request was made for: the extraction (the record's
 * `attemptId`, or null when the book has no readable record) and the content
 * token step-status reported. `rerun.config` is the book configuration
 * `options` were resolved from; a part's merge identity is computed from it.
 * The source is the book's own PDF; `options.pdfPath` is ignored. `extractPDF`
 * never does this.
 *
 * One writer lease, in this order (the spec's "Reset order"):
 *  1. binding and Extract-only rule; 2. extraction inputs. A refusal in either
 *     leaves every byte of the book unchanged.
 *  3. the record is written as `failed`; 4. the Extract rows are deleted in one
 *     transaction, then the image files; 5. the post-reset check;
 *  6. a new attempt starts and extracts.
 * From step 3 until the new attempt completes the record is never `complete`
 * and never absent, so an interruption anywhere leaves a book a retry accepts. */
export async function reextractPDF(
  options: ExtractOptions,
  storage: Storage,
  progress: Progress,
  rerun: { binding: ExtractResetBinding; config: AppConfig },
): Promise<void> {
  const bookDir = getStorageBookDir(storage)
  return withBookWriter(bookDir, async () => {
    if (!admitExtractReset(storage, rerun.binding)) {
      assertFirstExtraction(bookDir, storage)
      throw new ExtractionAdmissionError("EXTRACTION_RERUN_STALE")
    }
    let previous: ExtractionManifest | null = null
    try { previous = readExtractionManifest(bookDir) } catch { /* unreadable: replaced below */ }
    const source = { ...options, pdfPath: path.join(bookDir, `${path.basename(bookDir)}.pdf`) }
    const admission = prepareExtractionReset(bookDir, source, previous, rerun.config)
    options.signal?.throwIfAborted()
    writeExtractionManifest(bookDir, previous
      ? { ...previous, status: "failed" }
      : newAttempt("failed", admission))
    try {
      if (!storage.resetExtractData) throw new Error("Extraction reset requires book-backed storage")
      storage.resetExtractData()
      assertExtractResetComplete(storage)
    } catch (error) {
      progress.emit({ type: "step-error", step: "extract", error: "EXTRACTION_INCOMPLETE: The previous extraction could not be discarded. Retry the extraction." })
      throw error
    }
    await runExtractionAttempt(bookDir, source, storage, progress, admission)
  })
}

type AttemptAdmission = Pick<ReturnType<typeof prepareExtractionAdmission>, "pdfBuffer" | "sourceHash" | "inputs" | "expectedPages" | "sourcePages">

/** What the source assessment (SPEC-0021) needs from an attempt, gathered while it runs. */
interface AssessmentCollector {
  pages: PageInputWithoutFingerprint[]
  pdfMetadata: PdfMetadata
  /** What the extractor read from the document itself; a part it could not read is null. */
  sourceDocument: SourceDocumentRead
  spreadSuggestions: SpreadSuggestion[]
  /** A page could not be collected: the attempt then writes no assessment. */
  failed: boolean
}

/** Gathering for the assessment must never cost the user an extraction: a failure
 * is logged and the attempt goes on without an assessment. */
function collectForAssessment(collector: AssessmentCollector, collect: () => void): void {
  if (collector.failed) return
  try {
    collect()
  } catch (error) {
    collector.failed = true
    console.warn(`[extract] source assessment: a page could not be read, so the book gets no assessment: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Write the book's first source assessment for a complete extraction. Guarded
 * like the collection: on a failure the extraction stays complete and the book
 * has no assessment, which reads as "Not assessed". The node is derived from the
 * extraction and is never part of its record, so it is written with a plain
 * `putNodeData` and verified reuse never depends on it. */
function writeSourceAssessment(
  storage: Storage, manifest: ExtractionManifest, admission: AttemptAdmission,
  settings: AssessmentSettings | undefined, collector: AssessmentCollector,
): SourceAssessment | null {
  if (collector.failed) return null
  try {
    const { inputs } = manifest
    const text = (value: string | undefined) => value?.trim() || null
    const producer = text(collector.pdfMetadata.producer)
    const creator = text(collector.pdfMetadata.creator)
    const assessment = assessSource({
      generatedAt: new Date().toISOString(),
      trigger: "extract",
      assessedExtraction: manifest.attemptId,
      pdf: {
        producer,
        creator,
        format: text(collector.pdfMetadata.format),
        // mupdf answers "None" for a PDF that is not encrypted.
        encryption: /^none$/i.test(collector.pdfMetadata.encryption?.trim() ?? "") ? null : text(collector.pdfMetadata.encryption),
        totalPagesInPdf: admission.sourcePages,
        bytes: admission.pdfBuffer.length,
        producerFamily: producerFamilyOf(producer, creator),
        // A part the extractor could not read is null, and its checks are
        // reported as not evaluated.
        permissions: collector.sourceDocument.permissions,
        structure: collector.sourceDocument.structure,
      },
      settings: {
        figureExtractionMode: figureExtractionModeFromFlags(inputs),
        removeWatermarks: inputs.removeWatermarks,
        spreadMode: inputs.spreadMode,
        spreadPairs: inputs.spreadPairs,
        startPage: inputs.startPage,
        endPage: inputs.endPage,
        editingLanguage: settings?.editingLanguage ?? null,
        segmentationEnabled: settings?.segmentationEnabled ?? false,
      },
      spreadSuggestions: collector.spreadSuggestions,
      pages: withEvidenceHashes(storage, collector.pages),
    })
    const written = SourceAssessment.parse(assessment)
    storage.putNodeData("source-assessment", "book", written)
    return written
  } catch (error) {
    console.warn(`[extract] source assessment: it could not be written, so the book has none: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

const newAttempt = (status: ExtractionManifest["status"], admission: AttemptAdmission): ExtractionManifest => ({
  schemaVersion: 1, attemptId: randomUUID(), status,
  sourceHash: admission.sourceHash, inputs: admission.inputs,
  inputFingerprint: extractionHash(JSON.stringify(admission.inputs)),
  pages: [], assets: [], nodes: [], images: [],
})

/** One extraction attempt under the caller's writer lease, shared by the first
 * extraction and the reset: record `extracting`, extract, verify the
 * inventory, record `complete`; any failure records `failed`. A complete
 * attempt then writes the book's source assessment (SPEC-0021), outside the
 * block whose failure marks the extraction as failed. */
async function runExtractionAttempt(
  bookDir: string, options: ExtractOptions, storage: Storage, progress: Progress, admission: AttemptAdmission,
): Promise<void> {
  const manifest = newAttempt("extracting", admission)
  writeExtractionManifest(bookDir, manifest)
  const assessment: AssessmentCollector = { pages: [], pdfMetadata: {}, sourceDocument: { permissions: null, structure: null }, spreadSuggestions: [], failed: false }
  try {
    const sourceName = `${path.basename(bookDir)}.pdf`
    const snapshotPath = path.join(bookDir, sourceName)
    if (!fs.existsSync(snapshotPath)) fs.writeFileSync(snapshotPath, admission.pdfBuffer, { flag: "wx" })
    const snapshot = fs.readFileSync(snapshotPath)
    if (extractionHash(snapshot) !== admission.sourceHash) throw new ExtractionAdmissionError("EXTRACTION_SOURCE_CHANGED")
    await extractInitialPDF({ ...options, ...admission.inputs, pdfPath: snapshotPath }, storage, progress, snapshot, manifest, assessment)
    options.signal?.throwIfAborted()
    if (manifest.pages.length !== admission.expectedPages || manifest.pages.length === 0) throw new ExtractionAdmissionError("EXTRACTION_INCOMPLETE")
    manifest.assets.push({ path: sourceName, hash: admission.sourceHash })
    for (const asset of manifest.assets) flushExtractionAsset(bookDir, asset.path)
    flushExtractionAsset(bookDir, `${path.basename(bookDir)}.db`)
    syncDirectory(path.join(bookDir, "images"))
    manifest.status = "complete"
    verifyExtractionInventory(bookDir, manifest)
    writeExtractionManifest(bookDir, manifest)
  } catch (error) {
    // Keep the attempt and all partial output. A failed diagnostics write must
    // never turn the existing extracting record into a reusable extraction.
    manifest.status = "failed"
    writeExtractionManifest(bookDir, manifest)
    progress.emit({ type: "step-error", step: "extract", error: "EXTRACTION_INCOMPLETE: Extraction did not complete; partial data was retained." })
    throw error
  }
  const written = writeSourceAssessment(storage, manifest, admission, options.assessmentSettings, assessment)
  // The step's warning comes from the version this attempt wrote. It travels on
  // the event only: no step record stores it, and a reader derives it again from
  // the latest version (SPEC-0021, §Step warnings).
  const warning = written ? sourceAssessmentWarning(written) : undefined
  progress.emit({ type: "step-complete", step: "extract", ...(warning ? { warnings: [warning], message: formatStepWarnings([warning]) } : {}) })
}

async function extractInitialPDF(
  options: ExtractOptions, storage: Storage, progress: Progress,
  pdfBuffer: Buffer, manifest: ExtractionManifest, assessment: AssessmentCollector,
): Promise<void> {
  const bookDir = getStorageBookDir(storage)
  const putExtractionNode = (node: string, itemId: string, data: unknown) => {
    const version = storage.putNodeData(node, itemId, data)
    manifest.nodes.push({ node, itemId, version, hash: extractionHash(JSON.stringify(data)) })
  }
  const { startPage, endPage, spreadMode, spreadPairs, vectorTextGrouping, keepCoveredRasters, removeWatermarks, fixedLayout, fontsCacheDir } =
    options

  progress.emit({ type: "step-start", step: "extract" })

  // Let the event loop turn once so `step-start` (already written to step_runs
  // and queued on the SSE stream) can reach the client before the synchronous
  // setup below — readFileSync of the whole PDF, then mupdf WASM open/metadata/
  // page-count — blocks it. setImmediate rather than setTimeout: resuming from
  // the check phase means the poll phase in between has serviced pending socket
  // reads. Measured on a 5.7MB book this cuts the first GET /step-status from
  // ~640ms to ~380ms (warm) and ~2.2s to ~1.9s (cold); it does not close the
  // gap on its own, since extraction keeps the loop busy afterwards. The
  // client-side optimistic "queued" state is what actually makes the UI
  // immediate — this just gets the authoritative status out sooner.
  await new Promise((resolve) => setImmediate(resolve))

  if (fontsCacheDir) {
    progress.emit({ type: "step-progress", step: "extract", message: "Caching book fonts..." })
    const { failed } = await ensureBookGoogleFontsCached(storage, fontsCacheDir)
    for (const f of failed) {
      progress.emit({
        type: "step-progress",
        step: "extract",
        message: `Font "${f.family}" could not be downloaded yet (${f.error}) — will retry at package time`,
      })
    }
  }

  const { pdfMetadata, sourceDocument, pages } = extractPdfStream(
    { pdfBuffer, startPage, endPage, spreadMode, spreadPairs, vectorTextGrouping, keepCoveredRasters, removeWatermarks, fixedLayout },
    (p) => {
      progress.emit({
        type: "step-progress",
        step: "extract",
        message: `page ${p.page}/${p.totalPages}`,
        page: p.page,
        totalPages: p.totalPages,
      })
    }
  )

  putExtractionNode("metadata", "book", toBookMetadata(pdfMetadata))
  assessment.pdfMetadata = pdfMetadata
  if (sourceDocument) assessment.sourceDocument = sourceDocument

  let serifChars = 0
  let sansChars = 0
  // Character-weighted font-size histogram across all pages, used to derive
  // the book-wide type scale (body + heading tiers) below.
  const sizeHist = new Map<number, number>()
  // In single-page mode, sample each page's inner edges as we go so we can
  // suggest likely spreads afterwards — the page render is already in hand,
  // so this is essentially free (no second pass over the images).
  const edgeSamples: SpreadEdgeSample[] = []
  for await (const page of pages) {
    options.signal?.throwIfAborted()
    storage.putExtractedPage(page)
    manifest.pages.push({ pageId: page.pageId, pageNumber: page.pageNumber, textHash: extractionHash(page.text) })
    for (const image of [page.pageImage, ...page.images]) {
      const relative = storage.getImageMeta(image.imageId)?.relativePath
      if (!relative) throw new ExtractionAdmissionError("EXTRACTION_ASSETS_INVALID")
      manifest.assets.push({ path: relative, hash: hashExtractionAsset(bookDir, relative) })
      manifest.images.push({ imageId: image.imageId, pageId: page.pageId, path: relative, width: image.width, height: image.height })
    }
    // Store positioned text (paragraphs + viewport dims). Always available so
    // fixed-layout rendering doesn't need a separate pre-extraction step.
    putExtractionNode("positioned-text", page.pageId, page.positionedText)
    // Store extraction debug info (grouping decisions, render method choices)
    if (page.extractionDebug) {
      putExtractionNode("extraction-debug", page.pageId, page.extractionDebug)
    }
    collectForAssessment(assessment, () => {
      assessment.pages.push(pageInputFromExtractedPage(page, { removeWatermarks: removeWatermarks === true }))
    })
    serifChars += page.fontStats?.serifChars ?? 0
    sansChars += page.fontStats?.sansChars ?? 0
    mergeTallies(sizeHist, tallyFontSizes(page.positionedText))

    if (!spreadMode) {
      try {
        // The extractor samples the edges while the render is still a pixmap
        // (SPEC-0021); decoding the PNG again is only the fallback.
        const { leftEdge, rightEdge } = page.pagePixels ?? samplePageEdges(page.pageImage.buffer)
        edgeSamples.push({
          pageNumber: page.pageNumber,
          leftEdge,
          rightEdge,
          textLength: page.text?.length ?? 0,
        })
      } catch {
        // Non-fatal — spread suggestions are best-effort.
      }
    }
  }

  // Store spread suggestions (single-page base only). Empty array clears any
  // stale suggestions from a previous run.
  const suggestions = !spreadMode && edgeSamples.length >= 2 ? detectSpreads(edgeSamples) : []
  putExtractionNode("spread-suggestions", "book", { suggestions })
  assessment.spreadSuggestions = suggestions

  // Book-level font profile: the dominant body-text category (serif vs sans)
  // across all pages, used to pick a reflowable base font. null when the book
  // has no extractable text.
  const category =
    serifChars === 0 && sansChars === 0 ? null : serifChars >= sansChars ? "serif" : "sans"
  putExtractionNode("font-profile", "book", { category, serifChars, sansChars })

  // Book-level type scale: baseline size per text role, derived from the
  // extracted font sizes. Shared as CSS tokens at render time so every page
  // renders paragraphs/headings at the same size. null when no text.
  const typeScale = deriveTypeScaleFromHistogram(sizeHist)
  if (typeScale) putExtractionNode(TYPE_SCALE_NODE, TYPE_SCALE_ITEM, typeScale)
}
