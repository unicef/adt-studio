import type { Storage } from "@adt/storage"
import { SourceAssessment, type SourcePageSignals } from "@adt/types"
import { assessSource, pageInputFromStorage, withEvidenceHashes } from "@adt/pipeline"

/** What the extractor records on a plain digital page: every signal-fed kind is
 * evaluated and none of them fires. */
export const CLEAN_SIGNALS: SourcePageSignals = {
  inkFraction: 0.2, unmappedGlyphs: 0, totalGlyphs: 0, invisibleGlyphs: 0, replacementChars: 0,
  imageDecodeFailed: 0, figureRenderFailed: 0, orientationNotApplied: 0, rotate: 0,
  cropBoxDiffers: false, trimBoxDiffers: false, occludedRasters: [], rasters: [], annotations: 0, truncated: [],
}

export const sourcePageId = (pageNumber: number): string => `pg${String(pageNumber).padStart(3, "0")}`

/** A page as Extract stores it. The default text is long enough to count as a text layer. */
export function extractedPage(pageNumber: number, text = "A page whose text layer is long enough to count as one.") {
  const pageId = sourcePageId(pageNumber)
  return {
    pageId, pageNumber, text,
    pageImage: { imageId: `${pageId}_page`, pageId, buffer: Buffer.from(`render-${pageId}`), format: "png" as const, hash: `render-${pageId}`, width: 1200, height: 1600 },
    images: [],
    positionedText: { drawItems: [], pageWidth: 600, pageHeight: 800, renderWidth: 1200, renderHeight: 1600 },
  }
}

/**
 * Stores a page as an Extract run does: the page row, and its placement record, which a
 * run writes as a node of its own. Without that record a page has no size.
 */
export function putSourcePage(storage: Storage, page: ReturnType<typeof extractedPage>): void {
  storage.putExtractedPage(page)
  storage.putNodeData("positioned-text", page.pageId, page.positionedText)
}

/**
 * Appends an assessment of the pages now in storage, built as a writer builds it:
 * the page inputs and their fingerprints come from storage. `signals: null` is a
 * book assessed without the extractor's signals.
 */
export function writeAssessment(
  storage: Storage, options: { signals?: SourcePageSignals | null; generatedAt?: string } = {},
): { version: number; assessment: SourceAssessment } {
  const signals = options.signals === undefined ? CLEAN_SIGNALS : options.signals
  const pages = storage.getPages().map((page) => ({
    ...pageInputFromStorage(storage, page.pageId, null, { removeWatermarks: false }),
    signals,
    watermark: { textSignatures: 0, cleanedImages: 0 },
  }))
  const assessment = SourceAssessment.parse(assessSource({
    generatedAt: options.generatedAt ?? "2026-12-09T12:00:00.000Z",
    trigger: "reassess",
    assessedExtraction: null,
    pdf: {
      producer: null, creator: null, format: "PDF 1.7", encryption: null, totalPagesInPdf: pages.length, bytes: 1000,
      producerFamily: "other",
      permissions: { copy: true, accessibility: true, print: true },
      structure: {
        layers: 0, layersOffByDefault: 0, xfa: false, needsRendering: false, portfolio: false, embeddedFiles: 0,
        tagged: false, repaired: false, layerNames: [],
      },
    },
    settings: {
      figureExtractionMode: "auto", removeWatermarks: false, spreadMode: false, spreadPairs: [],
      startPage: null, endPage: null, editingLanguage: null, segmentationEnabled: false,
    },
    spreadSuggestions: [],
    pages: withEvidenceHashes(storage, pages),
  }))
  return { version: storage.putNodeData("source-assessment", "book", assessment), assessment }
}
