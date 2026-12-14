import { z } from "zod"
import { FigureExtractionMode } from "./config.js"

/**
 * Source PDF assessment (SPEC-0021): what the extractor could and could not take
 * from the PDF, stored per book as node `source-assessment`, item `book`.
 *
 * Findings are carried as *data* (kind, severity, params), never as sentences:
 * the rules run in `packages/pipeline`, which has no access to the Studio's
 * Lingui catalogs, so the translated wording lives with the component that
 * renders it (the `packaging-warning.ts` pattern).
 *
 * The assessment is derived from the extraction inventory and is never part of
 * it: it references pages and images by id and no extraction manifest lists it.
 */

/** A page with fewer non-whitespace characters than this has no usable text layer. */
export const MIN_TEXT_LAYER_CHARS = 20

/** Share of pages without a text layer: ≥ 0.8 `image-only`, ≥ 0.3 `weak`, else `text-rich`. */
export const TextProfile = z.enum(["image-only", "weak", "text-rich"])
export type TextProfile = z.infer<typeof TextProfile>

export const SourceFindingKind = z.enum([
  // text layer
  "text-layer-empty", // page has < MIN_TEXT_LAYER_CHARS non-whitespace chars
  "ink-without-text", // page has visible ink (≥ 0.5 % of the render) and 0 chars
  "blank-page", // ink < 0.1 %, 0 chars, no raster ops
  "text-unmapped-glyphs", // glyphs dropped as ucs <= 0 in the recorder, plus U+FFFD in the text layer
  "script-mismatch", // dominant Unicode script of the text ≠ editing_language's script
  "hidden-text-layer", // invisible glyphs (render mode 3, reported via the device's ignoreText) ≥ 50 % of the page's glyphs
  "mixed-page-types", // the book has both digital and scanned pages (SourcePageRollup.pageType)
  // figures
  "raster-overlay-split", // raster B ≥ 80 % inside raster A, area(B) ≤ 50 % area(A), A < 85 % of page
  "raster-tiles", // ≥ 2 rasters whose bounds abut within 1 pt and whose union is a rectangle
  "raster-occluded", // later-painted opaque fills or rasters (not text) outside the raster's figure and overlay pair cover ≥ 10 % of its clipped bounds
  "figure-render-holes", // vector-rendered figure whose bounds overlap ≥ 50 % of a raster placement it does not contain
  "whole-page-figure", // raster bounds ≥ 85 % of the page area
  "low-resolution-raster", // nativeWidth / (bounds.width / 72) < 100 dpi, raster ≥ 1 in²
  "needs-convert-colorspace", // CMYK / Indexed / Separation / Lab sources converted on extraction
  "layered-artwork", // blend mode, alpha < 1 or a clip path on a raster placement
  "image-decode-failed", // an image, figure render or crop dropped during extraction
  "duplicate-images", // byte-identical hashes shared across pages ≥ 10 % of extracted images
  // document
  "page-geometry", // size or orientation deviates > 2 % from the modal page or /Rotate ≠ 0 (warning); CropBox ≠ MediaBox or TrimBox ≠ CropBox alone (info)
  "spreads-unmarked", // spread-suggestions non-empty while spread mode is off
  "watermark-detected", // removal off: text-layer signatures found (warning); removal on: what was removed (info, params.removedText / params.removedImage)
  "pdf-encrypted", // restricted permissions (copy / accessibility / print); a password requirement is a typed open error
  "optional-content", // /OCProperties in the catalog (layers: language versions, print-only, hidden)
  "pdf-container", // XFA form (/XFA in /AcroForm) or a portfolio (/Collection) / attachments (/EmbeddedFiles)
  "book-scale", // > 300 pages or > 500 Mpx of raster data
  "shape-flood", // > 1,500 vector shapes or > 60 rasters on one page
])
export type SourceFindingKind = z.infer<typeof SourceFindingKind>

/** Every finding kind, in the enum's order (text layer, figures, document). */
export const SOURCE_FINDING_KINDS: readonly SourceFindingKind[] = SourceFindingKind.options

/** i18n placeholders and recommendation params; lists are rendered with Intl.ListFormat.
 *  Scalars and flat lists only: a param never holds an object. */
export const SourceParam = z.union([
  z.number(),
  z.string(),
  z.boolean(),
  z.array(z.number()),
  z.array(z.string()).max(20),
])
export type SourceParam = z.infer<typeof SourceParam>

export const SourceSeverity = z.enum(["info", "warning", "critical"])
export type SourceSeverity = z.infer<typeof SourceSeverity>

/** Severities from least to most severe; a later entry outranks an earlier one. */
export const SOURCE_SEVERITY_ORDER: readonly SourceSeverity[] = SourceSeverity.options

/** Any critical → `poor`; any warning → `degraded`; otherwise `ready`. Grades the
 *  evaluated findings only; coverage is reported beside it and never changes it. */
export const SourceReadiness = z.enum(["ready", "degraded", "poor"])
export type SourceReadiness = z.infer<typeof SourceReadiness>

export const SourceRecommendation = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("setting"),
    key: z.enum([
      "figure_extraction_mode",
      "remove_watermarks",
      "image_filters.segmentation",
      "editing_language",
    ]),
    /** Absent = "check this setting" (editing_language). */
    value: z.union([z.string(), z.boolean()]).optional(),
  }),
  z.object({
    type: z.literal("action"),
    action: z.enum([
      "get-text-pdf",
      "figure-cleanup",
      "mark-spreads",
      "normalise-pages",
      "trim-page-range",
      "none",
    ]),
    /** mark-spreads: leads (number[]); trim-page-range: start, end. */
    params: z.record(SourceParam).optional(),
  }),
])
export type SourceRecommendation = z.infer<typeof SourceRecommendation>

/**
 * Per-page signals only the extractor can see (no table holds them); persisted in
 * the node so the assessment can be recomputed from storage without re-extracting.
 * A page rollup's `signals` is null until the extractor records them, or for a
 * page re-extracted without them.
 */
export const SourcePageSignals = z.object({
  /** Share of sampled render pixels darker than 240/255, 4 decimals. */
  inkFraction: z.number(),
  unmappedGlyphs: z.number().int(),
  totalGlyphs: z.number().int(),
  /** Glyphs the device reports through ignoreText (render mode 3); mupdf still returns them as text. */
  invisibleGlyphs: z.number().int(),
  /** U+FFFD in the text layer. */
  replacementChars: z.number().int(),
  imageDecodeFailed: z.number().int(),
  figureRenderFailed: z.number().int(),
  /** Images kept with their original pixels; evidence only, not a failure. */
  orientationNotApplied: z.number().int(),
  rotate: z.number().int(),
  cropBoxDiffers: z.boolean(),
  trimBoxDiffers: z.boolean(),
  occludedRasters: z.array(
    z.object({
      imageId: z.string(),
      coveredRatio: z.number(),
      byKind: z.enum(["fill", "image"]),
    }),
  ),
  /** No table stores these, so the storage builder needs them here. */
  rasters: z.array(
    z.object({
      imageId: z.string(),
      colorClass: z.enum(["rgb", "gray", "cmyk", "indexed", "separation", "lab", "other"]),
      imageMask: z.boolean(),
      softMask: z.boolean(),
    }),
  ),
  /** /Annots count; drawn into the render, recorded for the reserved annotations-present kind. */
  annotations: z.number().int(),
  /** Signal passes that hit their work budget on this page. */
  truncated: z.array(z.enum(["raster-occluded"])),
  /**
   * Text-layer stamp signatures found on this page. Written only when the
   * extraction ran with watermark removal off: with removal on, the page's
   * extraction debug record holds what was removed. Absent on a version written
   * before the extractor counted them.
   */
  textWatermarkSignatures: z.number().int().optional(),
})
export type SourcePageSignals = z.infer<typeof SourcePageSignals>

export const SourcePageType = z.enum(["digital", "scanned", "mixed", "blank"])
export type SourcePageType = z.infer<typeof SourcePageType>

export const SourceEvidenceRef = z.object({
  pageId: z.string(),
  imageId: z.string().optional(),
  groupIndex: z.number().int().optional(),
})
export type SourceEvidenceRef = z.infer<typeof SourceEvidenceRef>

export const SourceFinding = z.object({
  /** `${kind}` for a book-level finding, `${kind}:${pageId}` for a page-scoped one. */
  id: z.string(),
  kind: SourceFindingKind,
  severity: SourceSeverity,
  /** Sorted by page number. */
  pageIds: z.array(z.string()),
  /** count, total, ratio, dpi, mode, leads, layer names … */
  params: z.record(SourceParam),
  evidence: z.array(SourceEvidenceRef).max(50),
  recommendation: SourceRecommendation,
})
export type SourceFinding = z.infer<typeof SourceFinding>

export const SourcePageRollup = z.object({
  pageId: z.string(),
  pageNumber: z.number().int(),
  /**
   * Fingerprint of what extraction stored for this page when the version was
   * written: the page row, the image rows extraction wrote, and the page's
   * `positioned-text` and `extraction-debug` data. Later crops, uploads and
   * classification decisions are not part of it. Readers compare it with storage:
   * when a page's fingerprint differs, or the page set does, the version is out of
   * date and is not shown as current.
   */
  evidenceHash: z.string(),
  textChars: z.number().int(),
  imageCount: z.number().int(),
  pageType: SourcePageType,
  kinds: z.array(SourceFindingKind),
  severity: SourceSeverity.nullable(),
  /** Kinds not (fully) evaluated on this page: `summary.incomplete`, per page. */
  unevaluated: z.array(SourceFindingKind),
  signals: SourcePageSignals.nullable(),
})
export type SourcePageRollup = z.infer<typeof SourcePageRollup>

export const SourceAssessment = z.object({
  schemaVersion: z.literal(1),
  /** Passed in through the assessment input, never read from the clock inside the rules. */
  generatedAt: z.string(),
  /** The rules version when written; bumped by any rule, threshold or recommendation change. */
  rulesVersion: z.number().int(),
  trigger: z.enum(["extract", "spreads-reapply", "settings-change", "metadata", "reassess"]),
  /** The `attemptId` of the extraction manifest (`extraction.json`) the input was built from;
   *  null for a book without a manifest (extracted before the manifest existed, or assembled from parts). */
  assessedExtraction: z.string().nullable(),
  source: z.object({
    producer: z.string().nullable(),
    creator: z.string().nullable(),
    format: z.string().nullable(),
    encryption: z.string().nullable(),
    totalPagesInPdf: z.number().int(),
    bytes: z.number().int(),
    /** Derived from producer/creator. */
    producerFamily: z.enum(["indesign", "illustrator", "office", "web-design", "scanner", "inpage", "other"]),
    permissions: z
      .object({
        copy: z.boolean(),
        accessibility: z.boolean(),
        print: z.boolean(),
      })
      .nullable(),
    /** Null until the extractor reads the document structure. */
    structure: z
      .object({
        layers: z.number().int(),
        layersOffByDefault: z.number().int(),
        xfa: z.boolean(),
        needsRendering: z.boolean(),
        portfolio: z.boolean(),
        embeddedFiles: z.number().int(),
        tagged: z.boolean(),
        repaired: z.boolean(),
        layerNames: z.array(z.string()).max(20),
      })
      .nullable(),
  }),
  settings: z.object({
    figureExtractionMode: FigureExtractionMode,
    removeWatermarks: z.boolean(),
    spreadMode: z.boolean(),
    spreadPairs: z.array(z.number().int()),
    startPage: z.number().int().nullable(),
    endPage: z.number().int().nullable(),
    editingLanguage: z.string().nullable(),
    segmentationEnabled: z.boolean(),
  }),
  summary: z.object({
    readiness: SourceReadiness,
    pageCount: z.number().int(),
    pagesWithText: z.number().int(),
    pagesWithFindings: z.number().int(),
    counts: z.object({
      info: z.number().int(),
      warning: z.number().int(),
      critical: z.number().int(),
    }),
    textProfile: TextProfile,
    /**
     * Kinds that could not be fully evaluated, never read as "no findings": a pass
     * that hit its work budget (`reason: "budget"`), or kinds whose input is
     * missing (`reason: "no-signals"`): signal-fed kinds on pages whose `signals`
     * are null, and document kinds while `source.structure` or
     * `source.permissions` is null, whatever the trigger. A document kind's entry
     * has `pageIds: []` (book-scoped).
     */
    incomplete: z.array(
      z.object({
        kind: SourceFindingKind,
        reason: z.enum(["budget", "no-signals"]),
        pageIds: z.array(z.string()),
      }),
    ),
    /** "partial" exactly when `incomplete` is nonempty; independent of readiness. */
    coverage: z.enum(["complete", "partial"]),
    /** Distinct pages across `incomplete[].pageIds`; a book-scoped entry counts
     *  every page, so > 0 exactly when partial. */
    incompletePages: z.number().int(),
  }),
  findings: z.array(SourceFinding),
  pages: z.array(SourcePageRollup),
})
export type SourceAssessment = z.infer<typeof SourceAssessment>

/**
 * The Extract step's warning: the assessment found warnings or criticals, or could
 * not evaluate every check. Derived from the latest `source-assessment` node on
 * read and never written to `step_runs`. Present when warnings or criticals exist
 * or coverage is partial; `incompletePages > 0` marks partial coverage.
 */
export const SourceAssessmentStepWarning = z.object({
  kind: z.literal("source-assessment"),
  warning: z.number().int(),
  critical: z.number().int(),
  incompletePages: z.number().int(),
})
export type SourceAssessmentStepWarning = z.infer<typeof SourceAssessmentStepWarning>

/**
 * The Extract step's warning when the book's pages are no longer the pages the
 * latest assessment describes. Derived on read in place of
 * `SourceAssessmentStepWarning` and never written to `step_runs`. It carries no
 * counts, so an out-of-date grade cannot travel with it.
 */
export const SourceAssessmentOutdatedStepWarning = z.object({
  kind: z.literal("source-assessment-outdated"),
})
export type SourceAssessmentOutdatedStepWarning = z.infer<typeof SourceAssessmentOutdatedStepWarning>
