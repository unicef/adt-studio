import { createHash } from "node:crypto"
import { z } from "zod"
import {
  MIN_TEXT_LAYER_CHARS,
  RenderMethodEnum,
  SOURCE_FINDING_KINDS,
  SOURCE_SEVERITY_ORDER,
  type RenderMethodValue,
  type SourceAssessment,
  type SourceAssessmentStepWarning,
  type SourceEvidenceRef,
  type SourceFinding,
  type SourceFindingKind,
  type SourcePageRollup,
  type SourcePageSignals,
  type SourcePageType,
  type SourceReadiness,
  type SourceRecommendation,
  type SourceSeverity,
  type TextProfile,
} from "@adt/types"
import type { ExtractedPage } from "@adt/pdf"
import type { ImageData, Storage, StoredPageReads } from "@adt/storage"
import { MIN_PAGES_TO_SHARE } from "./image-meaningfulness.js"
import type { SpreadSuggestion } from "./spread-detection.js"

/**
 * Source PDF assessment (SPEC-0021): the rules that grade what extraction took
 * from a PDF. Everything here is pure: no provider, no clock, no storage write.
 * The caller builds a `SourceAssessmentInput` (from memory during extraction, or
 * from storage afterwards, with the builders at the end of this file) and
 * `assessSource` returns the node to store.
 */

/** Bumped by any rule, threshold or recommendation change. */
export const SOURCE_RULES_VERSION = 3

/** Every numeric threshold of the rules, in one place so that it can be tuned with evidence. */
export const SOURCE_THRESHOLDS = {
  /** Share of pages without a text layer: critical from here. Also the `image-only` profile. */
  textEmptyCriticalRatio: 0.8,
  /** Share of pages without a text layer: warning from here. Also the `weak` profile. */
  textEmptyWarningRatio: 0.3,
  /** Letters of the dominant script needed before the text is compared with the language. */
  scriptMinLetters: MIN_TEXT_LAYER_CHARS,
  /** Share of the page area a raster covers to count as a whole-page raster. */
  wholePageRasterShare: 0.85,
  /** Share of pages with a whole-page raster: warning from here. */
  wholePageFigureWarningRatio: 0.25,
  /** Share of a page's glyphs that are invisible to count as a hidden OCR layer. */
  hiddenTextGlyphRatio: 0.5,
  /** Share of image-and-no-text pages that makes the book itself a scan. */
  scannedBookRatio: 0.5,
  /** Share of pages the smaller of the two page types needs for a warning. */
  mixedPageTypesMinorityRatio: 0.05,
  /** A page with less ink than this, no text and no raster is blank. */
  blankInkFraction: 0.001,
  /** Share of extracted images that are copies: reported from here. */
  duplicateImagesRatio: 0.1,
  /** Share of extracted images that are copies: warning from here. */
  duplicateImagesWarningRatio: 0.2,
  /** More pages than this is a large book. */
  bookScalePages: 300,
  /** More megapixels of raster data than this is a large book. */
  bookScaleMegapixels: 500,
  /** More vector shapes than this on one page is a flood. */
  shapeFloodVectorShapes: 1500,
  /** More rasters than this on one page is a flood. */
  shapeFloodRasters: 60,
  /** Share of a raster that lies inside another raster to count as its overlay. */
  overlayInsideShare: 0.8,
  /** An overlay has at most this share of the area of the raster it lies on. */
  overlayMaxAreaShare: 0.5,
  /** A raster, or a group of tiles, thinner than this many points is a strip (a print colour bar or gradient band): decoration, not a split picture. */
  stripPoints: 20,
  /** Edges at most this many points apart abut. */
  tileGapPoints: 1,
  /** Two rasters within this share of each other's pixels per inch have one resolution. */
  ppiTolerance: 0.02,
  /** Share of a raster under a vector figure that does not contain it: a hole in the render. */
  renderHoleRasterShare: 0.5,
  /** More rasters than this on one page and the pairwise rules are skipped for it. */
  pairwiseMaxRasters: 200,
  /** A raster with fewer pixels per inch than this is low resolution. */
  lowResolutionDpi: 100,
  /** A raster smaller than this many square inches is not measured for resolution. */
  lowResolutionMinSquareInches: 1,
  /** A page with at least this much ink and no text has content the text layer misses. */
  inkWithoutTextFraction: 0.005,
  /** Share of a page's glyphs without a usable character: warning above this. */
  unmappedGlyphsWarningRatio: 0.02,
  /** Share of a raster that later opaque content covers: reported from here. */
  occludedCoveredRatio: 0.1,
  /** A page whose width or height differs from the usual page by more than this share deviates. */
  pageGeometryDeviation: 0.02,
} as const

/** A box on the page in PDF points, top-left origin. */
export interface AssessmentBounds {
  x: number
  y: number
  width: number
  height: number
}

/** An image extraction wrote for the page. The page render is not one of them. */
export interface AssessmentImage {
  imageId: string
  /** Content hash of the stored bytes; null when extraction recorded none. */
  hash: string | null
  nativeWidth: number
  nativeHeight: number
  /** Placement on the page; null when extraction could not place the image. */
  bounds: AssessmentBounds | null
  renderMethod: RenderMethodValue | null
  /** Position in the page's paint order, a lower number painted first; null when unknown. */
  paintOrder: number | null
  /** The blend mode the image is painted with; null for normal. */
  blendMode: string | null
  /** The opacity the image is painted with, 0 to 1; null for opaque. */
  opacity: number | null
  /** Whether a clip path cuts the placement. */
  clipped: boolean
  /**
   * The bounding box of that clip path, in the same page coordinates as `bounds`
   * (on a split spread, already moved to this page). Null when the raster is not
   * clipped, and also when it is clipped but the box could not be read: `clipped`
   * says which. A round or irregular clip paints less than its box.
   */
  clipBounds: AssessmentBounds | null
}

/** A figure group from the page's extraction debug, joined to its image by id. */
export interface AssessmentFigure {
  imageId: string
  groupIndex: number
  bounds: AssessmentBounds | null
  renderMethod: RenderMethodValue | null
  /** Standalone rasters whose artwork the figure contains. */
  coveredRasterImageIds: string[]
}

/** Where a paragraph of the text layer starts, and how many characters it holds. */
export interface AssessmentTextBlock {
  x: number
  y: number
  /** Non-whitespace characters. */
  chars: number
}

/** What the rules read about one page. Both builders produce this same shape. */
export interface PageAssessmentInput {
  pageId: string
  pageNumber: number
  /** The page's fingerprint, always read from storage with `pageEvidenceHashes`. */
  evidenceHash: string
  /** Non-whitespace characters of the page text. */
  textChars: number
  /** Letters of the page text by ISO 15924 script code (`scriptHistogram`). */
  scripts: Record<string, number>
  textBlocks: AssessmentTextBlock[]
  /** Page size in PDF points. */
  pageWidth: number
  pageHeight: number
  images: AssessmentImage[]
  figures: AssessmentFigure[]
  /** Counts of what the page's content stream draws. */
  counters: { vectorShapes: number; imageShapes: number }
  /** What only the extractor can see; null when it recorded nothing for the page. */
  signals: SourcePageSignals | null
  /**
   * The watermark record of the page's extraction: the text-layer stamps found on
   * the page, and the images a stamp was removed from (none with removal off).
   * Null when nothing recorded them for the page.
   */
  watermark: { textSignatures: number; cleanedImages: number } | null
}

export interface SourceAssessmentInput {
  /** Becomes the node's `generatedAt`. The rules never read the clock. */
  generatedAt: string
  trigger: SourceAssessment["trigger"]
  assessedExtraction: string | null
  pdf: SourceAssessment["source"]
  settings: SourceAssessment["settings"]
  spreadSuggestions: SpreadSuggestion[]
  pages: PageAssessmentInput[]
}

type IncompleteEntry = SourceAssessment["summary"]["incomplete"][number]

/** What every rule may read about a page, computed once. */
export interface SourcePageFacts {
  page: PageAssessmentInput
  /** Characters a reader sees: the text less the glyphs the PDF draws invisibly. */
  visibleChars: number
  /** The raster that covers the page, when one does. */
  wholePageRaster: AssessmentImage | null
  /** Visible characters whose paragraph starts on that raster. */
  charsOnWholePageRaster: number
  pageType: SourcePageType
}

export interface SourceRuleContext {
  input: SourceAssessmentInput
  /** In page-number order. */
  pages: SourcePageFacts[]
}

export interface SourceRuleResult {
  findings?: SourceFinding[]
  /** Pages on which the rule could not run in full. Never read as "no findings". */
  incomplete?: IncompleteEntry[]
}

/** One rule function per finding kind. */
export interface SourceRule {
  kind: SourceFindingKind
  evaluate(context: SourceRuleContext): SourceRuleResult
}

const NO_ACTION: SourceRecommendation = { type: "action", action: "none" }
const GET_TEXT_PDF: SourceRecommendation = { type: "action", action: "get-text-pdf" }
const MAX_EVIDENCE = 50

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

function pageEvidence(pages: SourcePageFacts[]): SourceEvidenceRef[] {
  return pages.slice(0, MAX_EVIDENCE).map((facts) => ({ pageId: facts.page.pageId }))
}

// ── Script histogram ─────────────────────────────────────────────────────────

/** ISO 15924 code → Unicode script name, for the scripts the histogram tells apart. */
const SCRIPTS: ReadonlyArray<readonly [string, string]> = [
  ["Latn", "Latin"], ["Cyrl", "Cyrillic"], ["Grek", "Greek"], ["Arab", "Arabic"], ["Hebr", "Hebrew"],
  ["Deva", "Devanagari"], ["Beng", "Bengali"], ["Guru", "Gurmukhi"], ["Gujr", "Gujarati"], ["Orya", "Oriya"],
  ["Taml", "Tamil"], ["Telu", "Telugu"], ["Knda", "Kannada"], ["Mlym", "Malayalam"], ["Sinh", "Sinhala"],
  ["Thai", "Thai"], ["Laoo", "Lao"], ["Tibt", "Tibetan"], ["Mymr", "Myanmar"], ["Khmr", "Khmer"],
  ["Geor", "Georgian"], ["Armn", "Armenian"], ["Ethi", "Ethiopic"], ["Hani", "Han"], ["Hira", "Hiragana"],
  ["Kana", "Katakana"], ["Hang", "Hangul"], ["Thaa", "Thaana"], ["Syrc", "Syriac"], ["Mong", "Mongolian"],
  ["Nkoo", "Nko"], ["Tfng", "Tifinagh"], ["Cher", "Cherokee"], ["Cans", "Canadian_Aboriginal"],
]
const SCRIPT_PATTERNS = SCRIPTS.map(([code, name]) => [code, new RegExp(`(?=\\p{L})\\p{Script=${name}}`, "gu")] as const)
const LETTER_PATTERN = /\p{L}/gu
/** Letters of a script the table above does not name. */
const UNKNOWN_SCRIPT = "Zzzz"

/**
 * Letters of a text by script, keyed by ISO 15924 code. Digits, punctuation and
 * spaces belong to no script and are not counted, so page numbers in a scanned
 * book never read as a Latin text layer.
 */
export function scriptHistogram(text: string): Record<string, number> {
  const histogram: Record<string, number> = {}
  let named = 0
  for (const [code, pattern] of SCRIPT_PATTERNS) {
    const count = text.match(pattern)?.length ?? 0
    if (count === 0) continue
    histogram[code] = count
    named += count
  }
  const other = (text.match(LETTER_PATTERN)?.length ?? 0) - named
  if (other > 0) histogram[UNKNOWN_SCRIPT] = other
  return histogram
}

/** A language written in more than one script lists each of them. */
const COMPOSITE_SCRIPTS: Record<string, string[]> = {
  Jpan: ["Hani", "Hira", "Kana"],
  Kore: ["Hang", "Hani"],
  Hans: ["Hani"],
  Hant: ["Hani"],
  Hanb: ["Hani"],
}

/**
 * Languages in everyday use in more than one script. A tag without a script subtag
 * (`sr`) accepts each of them; a tag that names its script (`sr-Cyrl`) accepts that one.
 */
const DIGRAPHIC_LANGUAGES: Record<string, string[]> = {
  sr: ["Cyrl", "Latn"],
  bs: ["Latn", "Cyrl"],
  cnr: ["Latn", "Cyrl"],
  uz: ["Latn", "Cyrl"],
  az: ["Latn", "Cyrl", "Arab"],
  kk: ["Cyrl", "Latn"],
  mn: ["Cyrl", "Mong"],
  pa: ["Guru", "Arab"],
  ks: ["Arab", "Deva"],
  sd: ["Arab", "Deva"],
  ku: ["Latn", "Arab"],
  ms: ["Latn", "Arab"],
}

/** The script a language is normally written in, or null when the tag names no known language. */
function languageScript(language: string): { script: string; accepts: string[] } | null {
  try {
    const locale = new Intl.Locale(language)
    // An undetermined language has no script to compare, and `maximize()` would complete it
    // to English. Its language subtag reads as "und" or as undefined, depending on the ICU version.
    if (!locale.language || locale.language === "und") return null
    const script = locale.maximize().script
    if (!script) return null
    const digraphic = locale.script ? undefined : DIGRAPHIC_LANGUAGES[locale.language]
    return { script, accepts: digraphic ?? COMPOSITE_SCRIPTS[script] ?? [script] }
  } catch {
    return null
  }
}

// ── Page facts ───────────────────────────────────────────────────────────────

function clippedArea(bounds: AssessmentBounds, page: PageAssessmentInput): number {
  const width = Math.min(bounds.x + bounds.width, page.pageWidth) - Math.max(bounds.x, 0)
  const height = Math.min(bounds.y + bounds.height, page.pageHeight) - Math.max(bounds.y, 0)
  return width > 0 && height > 0 ? width * height : 0
}

function isRaster(image: AssessmentImage): boolean {
  return image.renderMethod === "raster"
}

/** The largest raster that covers the page, when one covers enough of it. */
function findWholePageRaster(page: PageAssessmentInput): AssessmentImage | null {
  const pageArea = page.pageWidth * page.pageHeight
  if (pageArea <= 0) return null
  let best: AssessmentImage | null = null
  let bestShare = 0
  for (const image of page.images) {
    if (!isRaster(image) || !image.bounds) continue
    const share = clippedArea(image.bounds, page) / pageArea
    if (share >= SOURCE_THRESHOLDS.wholePageRasterShare && share > bestShare) {
      best = image
      bestShare = share
    }
  }
  return best
}

function contains(bounds: AssessmentBounds, block: AssessmentTextBlock): boolean {
  return block.x >= bounds.x && block.x <= bounds.x + bounds.width && block.y >= bounds.y && block.y <= bounds.y + bounds.height
}

/** A hidden OCR layer: most of the page's glyphs are drawn invisibly. */
function hasHiddenTextLayer(signals: SourcePageSignals | null): boolean {
  return signals !== null && signals.totalGlyphs > 0
    && signals.invisibleGlyphs / signals.totalGlyphs >= SOURCE_THRESHOLDS.hiddenTextGlyphRatio
}

/** No text and nothing painted: blank, unless the page has ink from something else. */
function hasNoTextOrRaster(page: PageAssessmentInput): boolean {
  return page.textChars === 0 && page.counters.imageShapes === 0 && !page.images.some(isRaster)
}

/** No ink, no text and nothing painted. Needs the extractor's ink measure. */
function isBlankPage(page: PageAssessmentInput): boolean {
  return page.signals !== null
    && page.signals.inkFraction < SOURCE_THRESHOLDS.blankInkFraction
    && hasNoTextOrRaster(page)
}

/** A page that reads as digital only because nothing measured its ink: it may be blank. */
function mayBeBlank(page: PageAssessmentInput): boolean {
  return page.signals === null && hasNoTextOrRaster(page)
}

function buildPageFacts(input: SourceAssessmentInput): SourcePageFacts[] {
  const ordered = [...input.pages].sort((a, b) => a.pageNumber - b.pageNumber || (a.pageId < b.pageId ? -1 : a.pageId > b.pageId ? 1 : 0))
  const partial = ordered.map((page) => {
    const visibleChars = page.signals ? Math.max(0, page.textChars - page.signals.invisibleGlyphs) : page.textChars
    const wholePageRaster = findWholePageRaster(page)
    const onRaster = wholePageRaster?.bounds
      ? page.textBlocks.reduce((sum, block) => (contains(wholePageRaster.bounds as AssessmentBounds, block) ? sum + block.chars : sum), 0)
      : 0
    return {
      page, visibleChars, wholePageRaster,
      charsOnWholePageRaster: Math.min(visibleChars, onRaster),
      // An image and no text: a scan, once something else corroborates it.
      imageAndNoText: wholePageRaster !== null && visibleChars < MIN_TEXT_LAYER_CHARS,
    }
  })
  const imageAndNoTextPages = partial.filter((facts) => facts.imageAndNoText).length
  const scannedBook = partial.length > 0 && imageAndNoTextPages / partial.length >= SOURCE_THRESHOLDS.scannedBookRatio
  const scannerProducer = input.pdf.producerFamily === "scanner"

  return partial.map(({ imageAndNoText, ...facts }) => {
    let pageType: SourcePageType = "digital"
    if (isBlankPage(facts.page)) pageType = "blank"
    else if (imageAndNoText && (hasHiddenTextLayer(facts.page.signals) || scannerProducer || scannedBook)) pageType = "scanned"
    else if (facts.wholePageRaster && facts.charsOnWholePageRaster >= MIN_TEXT_LAYER_CHARS) pageType = "mixed"
    return { ...facts, pageType }
  })
}

// ── Rules ────────────────────────────────────────────────────────────────────

function isEmptyTextPage(facts: SourcePageFacts): boolean {
  return facts.visibleChars < MIN_TEXT_LAYER_CHARS
}

function emptyTextRatio(pages: SourcePageFacts[]): number {
  return pages.length ? pages.filter(isEmptyTextPage).length / pages.length : 0
}

const textLayerEmpty: SourceRule = {
  kind: "text-layer-empty",
  evaluate({ pages }) {
    const empty = pages.filter(isEmptyTextPage)
    if (empty.length === 0) return {}
    const ratio = empty.length / pages.length
    const severity: SourceSeverity = ratio >= SOURCE_THRESHOLDS.textEmptyCriticalRatio
      ? "critical"
      : ratio >= SOURCE_THRESHOLDS.textEmptyWarningRatio ? "warning" : "info"
    return {
      findings: [{
        id: "text-layer-empty", kind: "text-layer-empty", severity,
        pageIds: empty.map((facts) => facts.page.pageId),
        params: { count: empty.length, total: pages.length, ratio: round(ratio, 4) },
        evidence: pageEvidence(empty),
        recommendation: GET_TEXT_PDF,
      }],
    }
  },
}

const scriptMismatch: SourceRule = {
  kind: "script-mismatch",
  evaluate({ input, pages }) {
    const language = input.settings.editingLanguage
    const expected = language ? languageScript(language) : null
    if (!language || !expected) return {}

    const letters: Record<string, number> = {}
    for (const { page } of pages) {
      for (const [script, count] of Object.entries(page.scripts)) letters[script] = (letters[script] ?? 0) + count
    }
    // The scripts the language is written in count together: Japanese text is in three of them,
    // and each alone can be smaller than the Latin of an English course.
    const accepted = expected.accepts.reduce((sum, script) => sum + (letters[script] ?? 0), 0)
    // The most frequent other script; code order breaks a tie so the result never depends on input order.
    const [dominant, count] = Object.entries(letters)
      .filter(([script]) => !expected.accepts.includes(script))
      .sort(([a, countA], [b, countB]) => countB - countA || (a < b ? -1 : a > b ? 1 : 0))[0] ?? ["", 0]
    // No mismatch unless that script outnumbers the language's own: a tie is not one.
    if (count < SOURCE_THRESHOLDS.scriptMinLetters || dominant === UNKNOWN_SCRIPT || count <= accepted) return {}

    return {
      findings: [{
        id: "script-mismatch", kind: "script-mismatch", severity: "warning",
        pageIds: [],
        params: { language, languageScript: expected.script, textScript: dominant },
        evidence: [],
        // A script does not identify a language, so the finding names the setting and no value.
        recommendation: { type: "setting", key: "editing_language" },
      }],
    }
  },
}

const mixedPageTypes: SourceRule = {
  kind: "mixed-page-types",
  evaluate({ pages }) {
    // Without the extractor's signals a blank page cannot be told from a digital one,
    // and a hidden OCR layer cannot corroborate a scan.
    const withoutSignals = pages.filter((facts) => facts.page.signals === null)
    const incomplete: IncompleteEntry[] = withoutSignals.length
      ? [{ kind: "mixed-page-types", reason: "no-signals", pageIds: withoutSignals.map((facts) => facts.page.pageId) }]
      : []

    const scanned = pages.filter((facts) => facts.pageType === "scanned")
    // A page that may be blank is not evidence of a digital page: counting it would report
    // a scanned book with one empty page as mixed. This can leave out a real digital page whose
    // ink was not measured (a page of vector art); the incomplete entry reports those pages.
    const digital = pages.filter((facts) => facts.pageType === "digital" && !mayBeBlank(facts.page)).length
    if (scanned.length === 0 || digital === 0) return { incomplete }

    const minority = Math.min(scanned.length, digital) / pages.length
    return {
      incomplete,
      findings: [{
        id: "mixed-page-types", kind: "mixed-page-types",
        severity: minority >= SOURCE_THRESHOLDS.mixedPageTypesMinorityRatio ? "warning" : "info",
        pageIds: scanned.map((facts) => facts.page.pageId),
        params: { digital, scanned: scanned.length },
        evidence: pageEvidence(scanned),
        recommendation: GET_TEXT_PDF,
      }],
    }
  },
}

const wholePageFigure: SourceRule = {
  kind: "whole-page-figure",
  evaluate({ input, pages }) {
    const plates = pages.filter((facts) => facts.wholePageRaster !== null)
    if (plates.length === 0) return {}
    const ratio = plates.length / pages.length
    const liveTextOverlap = plates.filter((facts) => facts.charsOnWholePageRaster >= MIN_TEXT_LAYER_CHARS).length
    // Plates without text on them can be segmented into their figures. Art that carries
    // live text (a picture book) would be cut apart, so it goes to figure cleanup, as
    // does every book that already runs segmentation.
    const mostlyArtWithText = liveTextOverlap * 2 > plates.length
    const recommendation: SourceRecommendation = !mostlyArtWithText && !input.settings.segmentationEnabled
      ? { type: "setting", key: "image_filters.segmentation", value: true }
      : { type: "action", action: "figure-cleanup" }
    return {
      findings: [{
        id: "whole-page-figure", kind: "whole-page-figure",
        severity: ratio >= SOURCE_THRESHOLDS.wholePageFigureWarningRatio ? "warning" : "info",
        pageIds: plates.map((facts) => facts.page.pageId),
        params: { count: plates.length, total: pages.length, ratio: round(ratio, 4), liveTextOverlap },
        evidence: plates.slice(0, MAX_EVIDENCE).map((facts) => ({ pageId: facts.page.pageId, imageId: facts.wholePageRaster?.imageId })),
        recommendation,
      }],
    }
  },
}

const duplicateImages: SourceRule = {
  kind: "duplicate-images",
  evaluate({ pages }) {
    // Extraction evidence only: hashes and the figure ids of the extraction debug.
    // No image classification is read, so a later pass that prunes a copy changes nothing here.
    const copiesByHash = new Map<string, Array<{ pageId: string; imageId: string }>>()
    let extracted = 0
    for (const { page } of pages) {
      const inFigure = new Set(page.figures.flatMap((figure) => [figure.imageId, ...figure.coveredRasterImageIds]))
      const images = [...page.images].sort((a, b) => (a.imageId < b.imageId ? -1 : a.imageId > b.imageId ? 1 : 0))
      extracted += images.length
      for (const image of images) {
        if (!image.hash || inFigure.has(image.imageId)) continue
        const copies = copiesByHash.get(image.hash) ?? []
        copies.push({ pageId: page.pageId, imageId: image.imageId })
        copiesByHash.set(image.hash, copies)
      }
    }

    let duplicates = 0
    const sharedPages = new Set<string>()
    const evidence: SourceEvidenceRef[] = []
    for (const copies of copiesByHash.values()) {
      if (new Set(copies.map((copy) => copy.pageId)).size < MIN_PAGES_TO_SHARE) continue
      // The first copy is the original; the others repeat it.
      duplicates += copies.length - 1
      for (const copy of copies) {
        sharedPages.add(copy.pageId)
        if (evidence.length < MAX_EVIDENCE) evidence.push(copy)
      }
    }
    const ratio = extracted ? duplicates / extracted : 0
    if (duplicates === 0 || ratio < SOURCE_THRESHOLDS.duplicateImagesRatio) return {}

    return {
      findings: [{
        id: "duplicate-images", kind: "duplicate-images",
        severity: ratio >= SOURCE_THRESHOLDS.duplicateImagesWarningRatio ? "warning" : "info",
        pageIds: pages.filter((facts) => sharedPages.has(facts.page.pageId)).map((facts) => facts.page.pageId),
        params: { duplicates, extracted, ratio: round(ratio, 4) },
        evidence,
        recommendation: NO_ACTION,
      }],
    }
  },
}

const spreadsUnmarked: SourceRule = {
  kind: "spreads-unmarked",
  evaluate({ input, pages }) {
    if (input.settings.spreadMode || input.spreadSuggestions.length === 0) return {}
    const leads = [...new Set(input.spreadSuggestions.map((suggestion) => suggestion.lead))].sort((a, b) => a - b)
    const facing = new Set(leads.flatMap((lead) => [lead, lead + 1]))
    const spreadPages = pages.filter((facts) => facing.has(facts.page.pageNumber))
    return {
      findings: [{
        id: "spreads-unmarked", kind: "spreads-unmarked", severity: "info",
        pageIds: spreadPages.map((facts) => facts.page.pageId),
        params: { leads },
        evidence: pageEvidence(spreadPages),
        // Marking the pairs re-extracts only those pages; the spread setting would mean the whole book.
        recommendation: { type: "action", action: "mark-spreads", params: { leads } },
      }],
    }
  },
}

const bookScale: SourceRule = {
  kind: "book-scale",
  evaluate({ pages }) {
    const pixels = pages.reduce((sum, { page }) =>
      sum + page.images.filter(isRaster).reduce((pageSum, image) => pageSum + image.nativeWidth * image.nativeHeight, 0), 0)
    const megapixels = pixels / 1_000_000
    if (pages.length <= SOURCE_THRESHOLDS.bookScalePages && megapixels <= SOURCE_THRESHOLDS.bookScaleMegapixels) return {}
    return {
      findings: [{
        id: "book-scale", kind: "book-scale", severity: "warning",
        pageIds: [],
        params: { pages: pages.length, megapixels: round(megapixels, 1) },
        evidence: [],
        recommendation: NO_ACTION,
      }],
    }
  },
}

const shapeFlood: SourceRule = {
  kind: "shape-flood",
  evaluate({ pages }) {
    const flooded = pages.filter(({ page }) =>
      page.counters.vectorShapes > SOURCE_THRESHOLDS.shapeFloodVectorShapes || page.counters.imageShapes > SOURCE_THRESHOLDS.shapeFloodRasters)
    return {
      findings: flooded.map(({ page }): SourceFinding => ({
        id: `shape-flood:${page.pageId}`, kind: "shape-flood", severity: "info",
        pageIds: [page.pageId],
        params: { shapes: page.counters.vectorShapes, rasters: page.counters.imageShapes },
        evidence: [{ pageId: page.pageId }],
        recommendation: NO_ACTION,
      })),
    }
  },
}

/**
 * The rule registry. A kind is evaluated only once its rule is listed here, or in
 * `FIGURE_GEOMETRY_RULES` or `SIGNAL_AND_DOCUMENT_RULES` below.
 */
const SOURCE_RULES: readonly SourceRule[] = [
  textLayerEmpty,
  scriptMismatch,
  mixedPageTypes,
  wholePageFigure,
  duplicateImages,
  spreadsUnmarked,
  bookScale,
  shapeFlood,
]

// ── Figure-geometry rules ────────────────────────────────────────────────────

const POINTS_PER_INCH = 72

/** A raster with a place on the page. */
type PlacedRaster = AssessmentImage & { bounds: AssessmentBounds }

function area(bounds: AssessmentBounds): number {
  return bounds.width * bounds.height
}

function intersectionArea(a: AssessmentBounds, b: AssessmentBounds): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}

function intersection(a: AssessmentBounds, b: AssessmentBounds): AssessmentBounds | null {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const width = Math.min(a.x + a.width, b.x + b.width) - x
  const height = Math.min(a.y + a.height, b.y + b.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : null
}

/**
 * The bounding box of a clip path as extraction stores it: an SVG path of absolute
 * `M`, `L`, `C` and `Z` commands in page points. A curve counts with its control
 * points, so the box can be wider than the curve, which is the safe side for a box
 * that says where a raster may show. A path whose points all lie on one horizontal
 * or vertical line, or on one point (extraction does store such paths), gives a box
 * with zero width or height: that clip shows nothing. A diagonal line gives a box
 * with area and is not read as empty. Null for anything this cannot read: such a
 * path must stay "clipped, box unknown", never become "not clipped".
 */
export function clipPathBounds(d: string): AssessmentBounds | null {
  const commands = d.match(/[A-Za-z][^A-Za-z]*/g)
  if (!commands || commands.join("") !== d) return null
  const xs: number[] = []
  const ys: number[] = []
  for (const command of commands) {
    const values = command.slice(1).trim()
    const numbers = values === "" ? [] : values.split(/[\s,]+/).map(Number)
    const expected = { M: 2, L: 2, C: 6, Z: 0 }[command[0]]
    if (expected === undefined || numbers.length !== expected || !numbers.every(Number.isFinite)) return null
    numbers.forEach((value, index) => (index % 2 === 0 ? xs : ys).push(value))
  }
  if (xs.length === 0) return null
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

/**
 * A clip box that can be measured: finite, with no negative side. One without
 * width or without height is an empty clip: whatever a path fills lies inside its
 * box. That is the only proof of an empty clip the rule accepts. It does not work
 * out what a path fills, so a diagonal line, a path that crosses itself and a
 * sliver with a positive area keep their box.
 */
function usableClipBounds(raster: AssessmentImage): AssessmentBounds | null {
  const clip = raster.clipped ? raster.clipBounds : null
  if (!clip || ![clip.x, clip.y, clip.width, clip.height].every(Number.isFinite)) return null
  return clip.width >= 0 && clip.height >= 0 ? clip : null
}

/**
 * The box in which a raster can show: its placement, cut to the page and to the
 * bounding box of its clip. Null when nothing of it shows. The box is approximate:
 * a round or irregular clip paints less than its bounding box, so it says where a
 * raster may show, never that it covers what lies there. A clipped raster whose
 * clip box is missing or unusable is measured by its placement intersected with
 * the page, the widest reading there is; the usual tests then decide whether it
 * pairs. `clipped` stays true and it is never said to hide anything. Only
 * raster-overlay-split reads this box.
 */
function visibleBounds(raster: PlacedRaster, page: PageAssessmentInput): AssessmentBounds | null {
  const onPage = page.pageWidth > 0 && page.pageHeight > 0
    ? intersection(raster.bounds, { x: 0, y: 0, width: page.pageWidth, height: page.pageHeight })
    : raster.bounds
  const clip = usableClipBounds(raster)
  return onPage && clip ? intersection(onPage, clip) : onPage
}

/** The page's placed rasters in image-id order, so no result depends on the input order. */
function placedRasters(page: PageAssessmentInput): PlacedRaster[] {
  return page.images
    .filter((image): image is PlacedRaster => isRaster(image) && image.bounds !== null && area(image.bounds) > 0)
    .sort((a, b) => (a.imageId < b.imageId ? -1 : a.imageId > b.imageId ? 1 : 0))
}

/** Rasters that figure grouping already merged into a figure. */
function groupedRasterIds(page: PageAssessmentInput): Set<string> {
  return new Set(page.figures.flatMap((figure) => figure.coveredRasterImageIds))
}

/** Pixels per inch of the raster as placed, measured across its width. */
function placedPpi(raster: PlacedRaster): number {
  return raster.nativeWidth / (raster.bounds.width / POINTS_PER_INCH)
}

function samePpi(a: number, b: number): boolean {
  return Math.abs(a - b) <= SOURCE_THRESHOLDS.ppiTolerance * Math.max(a, b)
}

/** What a pairwise rule found on one page. */
interface PairwisePageResult {
  severity: SourceSeverity
  params: SourceFinding["params"]
  /** Image ids, with a group index for a figure, in the order to show them. */
  evidence: Array<{ imageId: string; groupIndex?: number }>
}

/**
 * A rule that compares the rasters of a page with each other: one finding per page.
 * A page with more rasters than the work budget allows is skipped and reported as
 * such. The fix is the same for every such finding: let figure extraction group
 * the pieces, or clean the figure up by hand when it already runs.
 */
function pairwiseRule(kind: SourceFindingKind, evaluatePage: (page: PageAssessmentInput) => PairwisePageResult | null): SourceRule {
  return {
    kind,
    evaluate({ input, pages }) {
      const mode = input.settings.figureExtractionMode
      const recommendation: SourceRecommendation = mode === "off"
        ? { type: "setting", key: "figure_extraction_mode", value: "auto" }
        : { type: "action", action: "figure-cleanup" }
      const findings: SourceFinding[] = []
      const overBudget: string[] = []
      for (const { page } of pages) {
        if (overPairwiseBudget(page)) {
          overBudget.push(page.pageId)
          continue
        }
        const found = evaluatePage(page)
        if (!found) continue
        findings.push({
          id: `${kind}:${page.pageId}`, kind, severity: found.severity,
          pageIds: [page.pageId],
          params: { ...found.params, mode },
          evidence: found.evidence.slice(0, MAX_EVIDENCE).map((ref) => ({ pageId: page.pageId, ...ref })),
          recommendation,
        })
      }
      return { findings, incomplete: overBudget.length ? [{ kind, reason: "budget", pageIds: overBudget }] : [] }
    },
  }
}

/**
 * Whether the overlay is painted before a body that lets nothing show through.
 * A pair without a paint order, or a body whose masks the extractor did not
 * record, is never said to hide anything.
 */
function isHiddenUnder(overlay: PlacedRaster, body: PlacedRaster, signals: SourcePageSignals | null): boolean {
  if (overlay.paintOrder === null || body.paintOrder === null || overlay.paintOrder >= body.paintOrder) return false
  // A clip can leave the overlay visible: its placement extends beyond the clip,
  // and the clip's bounding box is wider than what a round or irregular clip
  // paints. Neither box proves coverage, so the pair stays a warning.
  if (body.clipped) return false
  if (body.opacity !== null && body.opacity < 1) return false
  if (body.blendMode !== null && body.blendMode.toLowerCase() !== "normal") return false
  const masks = signals?.rasters.find((raster) => raster.imageId === body.imageId)
  return masks !== undefined && !masks.softMask && !masks.imageMask
}

/** A raster that covers the page: a plate, which whole-page-figure reports. */
function isPlate(raster: PlacedRaster, page: PageAssessmentInput): boolean {
  const pageArea = page.pageWidth * page.pageHeight
  return pageArea > 0 && clippedArea(raster.bounds, page) / pageArea >= SOURCE_THRESHOLDS.wholePageRasterShare
}

interface OverlayPair {
  body: PlacedRaster
  overlay: PlacedRaster
  hidden: boolean
}

/** Every raster that lies inside a larger one, with the raster it lies on. */
function overlayPairs(page: PageAssessmentInput): OverlayPair[] {
  const grouped = groupedRasterIds(page)
  // Every test below reads the box in which a raster can show, not its placement:
  // a photo placed larger than its frame is as big as the frame lets it show.
  // A raster of which nothing shows takes no part.
  const rasters = placedRasters(page)
    .filter((raster) => !grouped.has(raster.imageId))
    .flatMap((raster) => {
      const visible = visibleBounds(raster, page)
      return visible ? [{ raster, visible }] : []
    })
  const pageArea = page.pageWidth * page.pageHeight
  const pairs: OverlayPair[] = []
  for (const { raster: body, visible: bodyBox } of rasters) {
    // A raster that covers the page is a plate: whole-page-figure reports it.
    // Measured on the visible box here; `isPlate` keeps the placement for the other rules.
    if (pageArea > 0 && area(bodyBox) / pageArea >= SOURCE_THRESHOLDS.wholePageRasterShare) continue
    // A strip (a print colour bar or gradient band) is decoration: what lies inside it is more decoration.
    if (isStrip(bodyBox)) continue
    for (const { raster: overlay, visible: overlayBox } of rasters) {
      if (overlay === body) continue
      if (area(overlayBox) > SOURCE_THRESHOLDS.overlayMaxAreaShare * area(bodyBox)) continue
      if (intersectionArea(bodyBox, overlayBox) < SOURCE_THRESHOLDS.overlayInsideShare * area(overlayBox)) continue
      pairs.push({ body, overlay, hidden: isHiddenUnder(overlay, body, page.signals) })
    }
  }
  return pairs
}

/** Whether the page has more rasters than the pairwise rules compare. */
function overPairwiseBudget(page: PageAssessmentInput): boolean {
  return page.images.filter(isRaster).length > SOURCE_THRESHOLDS.pairwiseMaxRasters
}

const rasterOverlaySplit = pairwiseRule("raster-overlay-split", (page) => {
  const pairs = overlayPairs(page)
  if (pairs.length === 0) return null
  // The hidden pairs first, so the evidence limit never drops the worst of them.
  pairs.sort((a, b) => Number(b.hidden) - Number(a.hidden))
  const hidden = pairs.filter((pair) => pair.hidden).length
  // Body, then overlay, pair after pair; an image two pairs share is listed once.
  const evidence = [...new Set(pairs.flatMap((pair) => [pair.body.imageId, pair.overlay.imageId]))].map((imageId) => ({ imageId }))
  return { severity: hidden > 0 ? "critical" : "warning", params: { pairs: pairs.length, hidden }, evidence }
})

/** Whether a box is thinner than a picture on its shorter side. */
function isStrip(box: { width: number; height: number }): boolean {
  return Math.min(box.width, box.height) < SOURCE_THRESHOLDS.stripPoints
}

/** Two rasters of one resolution that share a whole edge, at most a gap apart. */
function abut(a: PlacedRaster, b: PlacedRaster): boolean {
  if (!samePpi(placedPpi(a), placedPpi(b))) return false
  const near = (p: number, q: number) => Math.abs(p - q) <= SOURCE_THRESHOLDS.tileGapPoints
  const [boxA, boxB] = [a.bounds, b.bounds]
  const sideBySide = near(boxA.y, boxB.y) && near(boxA.height, boxB.height)
    && (near(boxA.x + boxA.width, boxB.x) || near(boxB.x + boxB.width, boxA.x))
  const stacked = near(boxA.x, boxB.x) && near(boxA.width, boxB.width)
    && (near(boxA.y + boxA.height, boxB.y) || near(boxB.y + boxB.height, boxA.y))
  return sideBySide || stacked
}

/** The box around the tiles. */
function tilesBox(tiles: PlacedRaster[]): AssessmentBounds {
  const x = Math.min(...tiles.map((tile) => tile.bounds.x))
  const y = Math.min(...tiles.map((tile) => tile.bounds.y))
  const width = Math.max(...tiles.map((tile) => tile.bounds.x + tile.bounds.width)) - x
  const height = Math.max(...tiles.map((tile) => tile.bounds.y + tile.bounds.height)) - y
  return { x, y, width, height }
}

/**
 * Whether the tiles fill their bounding box, but for the gaps between them, and
 * do not lie on each other.
 * Every tile is grown by the widest gap two tiles may have, which closes the seams,
 * and the box is shrunk by as much, which forgives an edge that is that uneven.
 * Any part of the box still uncovered is a hole. Comparing areas instead would add
 * an allowance per seam, and in a large group the seams add up to a whole tile.
 */
function unionIsRectangle(tiles: PlacedRaster[]): boolean {
  const gap = SOURCE_THRESHOLDS.tileGapPoints
  // Pieces of one picture lie beside each other, not on each other: two tiles may
  // share a strip along a seam, as wide as the gap they may leave, and no more.
  // Checked pair by pair, so that it does not add up over the seams either.
  for (let first = 0; first < tiles.length; first++) {
    for (let second = first + 1; second < tiles.length; second++) {
      const [a, b] = [(tiles[first] as PlacedRaster).bounds, (tiles[second] as PlacedRaster).bounds]
      const sharedWidth = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
      const sharedHeight = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
      if (sharedWidth > gap && sharedHeight > gap) return false
    }
  }
  const box = tilesBox(tiles)
  const [left, right, top, bottom] = [box.x + gap, box.x + box.width - gap, box.y + gap, box.y + box.height - gap]
  // A box no wider than its own margin has no inside to leave uncovered.
  if (right <= left || bottom <= top) return true
  const grown = tiles.map(({ bounds }) => ({
    left: bounds.x - gap, right: bounds.x + bounds.width + gap, top: bounds.y - gap, bottom: bounds.y + bounds.height + gap,
  }))
  // Between two neighbouring tile edges the same tiles span the whole column, so one sweep
  // down the column says whether they cover it.
  const edges = [...new Set([left, right, ...grown.flatMap((tile) => [tile.left, tile.right]).filter((x) => x > left && x < right)])].sort((a, b) => a - b)
  for (let column = 0; column + 1 < edges.length; column++) {
    const [from, to] = [edges[column] as number, edges[column + 1] as number]
    let covered = top
    for (const tile of grown.filter((tile) => tile.left <= from && tile.right >= to).sort((a, b) => a.top - b.top)) {
      if (tile.top > covered) break
      covered = Math.max(covered, tile.bottom)
    }
    if (covered < bottom) return false
  }
  return true
}

const rasterTiles = pairwiseRule("raster-tiles", (page) => {
  const grouped = groupedRasterIds(page)
  const rasters = placedRasters(page).filter((raster) => !grouped.has(raster.imageId))
  // Rasters that abut, directly or through others, are one candidate figure.
  const group = rasters.map((_, index) => index)
  const groupOf = (index: number): number => (group[index] === index ? index : (group[index] = groupOf(group[index] as number)))
  for (let i = 0; i < rasters.length; i++) {
    for (let j = i + 1; j < rasters.length; j++) {
      if (abut(rasters[i] as PlacedRaster, rasters[j] as PlacedRaster)) group[groupOf(j)] = groupOf(i)
    }
  }
  const members = new Map<number, PlacedRaster[]>()
  rasters.forEach((raster, index) => members.set(groupOf(index), [...(members.get(groupOf(index)) ?? []), raster]))
  // Tiles that together are a strip are a print colour bar or gradient band, not a picture.
  const tiled = [...members.values()].filter((tiles) => tiles.length >= 2 && unionIsRectangle(tiles) && !isStrip(tilesBox(tiles)))
  if (tiled.length === 0) return null
  const tiles = tiled.flat()
  return { severity: "warning", params: { tiles: tiles.length, groups: tiled.length }, evidence: tiles.map((tile) => ({ imageId: tile.imageId })) }
})

const figureRenderHoles = pairwiseRule("figure-render-holes", (page) => {
  const rasters = placedRasters(page)
  const figures = [...page.figures].sort((a, b) => a.groupIndex - b.groupIndex || (a.imageId < b.imageId ? -1 : a.imageId > b.imageId ? 1 : 0))
  const holed: Array<{ figure: AssessmentFigure; uncovered: PlacedRaster[] }> = []
  for (const figure of figures) {
    // Only a vector render leaves rasters out. The figure's bounds are the ones
    // of its image, joined by id (the group's own box lacks the spread offset).
    const bounds = figure.bounds
    if (figure.renderMethod !== "vector" || !bounds) continue
    const contained = new Set([figure.imageId, ...figure.coveredRasterImageIds])
    const uncovered = rasters.filter((raster) => !contained.has(raster.imageId)
      && intersectionArea(bounds, raster.bounds) >= SOURCE_THRESHOLDS.renderHoleRasterShare * area(raster.bounds))
    if (uncovered.length > 0) holed.push({ figure, uncovered })
  }
  if (holed.length === 0) return null
  return {
    severity: "warning",
    params: { figures: holed.length, rasters: new Set(holed.flatMap(({ uncovered }) => uncovered.map((raster) => raster.imageId))).size },
    // Each figure, then the rasters its render leaves out.
    evidence: holed.flatMap(({ figure, uncovered }) => [
      { imageId: figure.imageId, groupIndex: figure.groupIndex },
      ...uncovered.map((raster) => ({ imageId: raster.imageId })),
    ]),
  }
})

const lowResolutionRaster: SourceRule = {
  kind: "low-resolution-raster",
  evaluate({ pages }) {
    const minArea = SOURCE_THRESHOLDS.lowResolutionMinSquareInches * POINTS_PER_INCH * POINTS_PER_INCH
    const measured = pages.flatMap(({ page }) => placedRasters(page)
      .filter((raster) => area(raster.bounds) >= minArea)
      .map((raster) => ({ pageId: page.pageId, imageId: raster.imageId, ppi: placedPpi(raster) })))
    const low = measured.filter((raster) => raster.ppi < SOURCE_THRESHOLDS.lowResolutionDpi)
    if (low.length === 0) return {}
    const lowest = measured.reduce((min, raster) => Math.min(min, raster.ppi), Infinity)
    const highest = measured.reduce((max, raster) => Math.max(max, raster.ppi), 0)
    return {
      findings: [{
        id: "low-resolution-raster", kind: "low-resolution-raster", severity: "info",
        pageIds: [...new Set(low.map((raster) => raster.pageId))],
        params: {
          count: low.length, total: measured.length, minDpi: round(lowest, 1),
          // Every raster in the book at one resolution: an optimiser downsampled the file.
          uniform: measured.length > 1 && samePpi(lowest, highest),
        },
        evidence: low.slice(0, MAX_EVIDENCE).map(({ pageId, imageId }) => ({ pageId, imageId })),
        recommendation: NO_ACTION,
      }],
    }
  },
}

const layeredArtwork: SourceRule = {
  kind: "layered-artwork",
  evaluate({ pages }) {
    // Blend mode, opacity and clip come with the placement. Whether a raster is a
    // stencil or carries a soft mask is known only from the extractor's signals.
    const withoutSignals = pages.filter((facts) => facts.page.signals === null)
    const incomplete: IncompleteEntry[] = withoutSignals.length
      ? [{ kind: "layered-artwork", reason: "no-signals", pageIds: withoutSignals.map((facts) => facts.page.pageId) }]
      : []

    const counts = { blend: 0, opacity: 0, clip: 0, stencil: 0, softMask: 0 }
    const layered: Array<{ pageId: string; imageId: string }> = []
    for (const { page } of pages) {
      const masks = new Map((page.signals?.rasters ?? []).map((raster) => [raster.imageId, raster]))
      const rasters = page.images.filter(isRaster).sort((a, b) => (a.imageId < b.imageId ? -1 : a.imageId > b.imageId ? 1 : 0))
      for (const raster of rasters) {
        const mask = masks.get(raster.imageId)
        const has = {
          blend: raster.blendMode !== null && raster.blendMode.toLowerCase() !== "normal",
          opacity: raster.opacity !== null && raster.opacity < 1,
          clip: raster.clipped,
          stencil: mask?.imageMask === true,
          softMask: mask?.softMask === true,
        }
        for (const key of Object.keys(counts) as Array<keyof typeof counts>) if (has[key]) counts[key]++
        if (Object.values(has).some(Boolean)) layered.push({ pageId: page.pageId, imageId: raster.imageId })
      }
    }
    if (layered.length === 0) return { incomplete }

    const { stencil, softMask, ...placement } = counts
    return {
      incomplete,
      findings: [{
        id: "layered-artwork", kind: "layered-artwork", severity: "info",
        pageIds: [...new Set(layered.map((raster) => raster.pageId))],
        // No page with signals: the mask counts are unknown, and a zero would say otherwise.
        params: { count: layered.length, ...placement, ...(withoutSignals.length < pages.length ? { stencil, softMask } : {}) },
        evidence: layered.slice(0, MAX_EVIDENCE),
        recommendation: NO_ACTION,
      }],
    }
  },
}

/** The rules that read where the rasters and figures of a page lie. */
const FIGURE_GEOMETRY_RULES: readonly SourceRule[] = [
  rasterOverlaySplit,
  rasterTiles,
  figureRenderHoles,
  lowResolutionRaster,
  layeredArtwork,
]

// ── Signal-fed and document rules ────────────────────────────────────────────

/** The entry for the pages whose signals the extractor did not record. */
function noSignals(kind: SourceFindingKind, pages: SourcePageFacts[]): IncompleteEntry[] {
  const pageIds = pages.filter((facts) => facts.page.signals === null).map((facts) => facts.page.pageId)
  return pageIds.length ? [{ kind, reason: "no-signals", pageIds }] : []
}

/** The entry for a document kind whose input nobody read: it names no page and stands for the book. */
function notRead(kind: SourceFindingKind): SourceRuleResult {
  return { incomplete: [{ kind, reason: "no-signals", pageIds: [] }] }
}

type PageFinding = Pick<SourceFinding, "severity" | "params" | "recommendation"> & { evidence?: SourceEvidenceRef[] }

/**
 * A rule that reads one page's signals: at most one finding per page. A page
 * without signals is not evaluated and is reported as such.
 */
function signalRule(kind: SourceFindingKind, evaluatePage: (facts: SourcePageFacts, signals: SourcePageSignals) => PageFinding | null): SourceRule {
  return {
    kind,
    evaluate({ pages }) {
      const findings: SourceFinding[] = []
      for (const facts of pages) {
        const found = facts.page.signals ? evaluatePage(facts, facts.page.signals) : null
        if (!found) continue
        const pageId = facts.page.pageId
        findings.push({ id: `${kind}:${pageId}`, kind, pageIds: [pageId], evidence: [{ pageId }], ...found })
      }
      return { findings, incomplete: noSignals(kind, pages) }
    },
  }
}

const inkWithoutText = signalRule("ink-without-text", ({ page }, signals) => (
  page.textChars === 0 && signals.inkFraction >= SOURCE_THRESHOLDS.inkWithoutTextFraction
    ? { severity: "info", params: { ink: round(signals.inkFraction, 4) }, recommendation: NO_ACTION }
    : null
))

const blankPage: SourceRule = {
  kind: "blank-page",
  evaluate({ input, pages }) {
    const blank = pages.map((facts) => facts.pageType === "blank")
    // Blank pages before the first page with content, or after the last, can be
    // left out of the page range. A cover is a picture and never blank.
    const first = blank.indexOf(false)
    const last = blank.lastIndexOf(false)
    // A spread stores its left page number. Stop just before the first
    // trailing blank, or keep the physical end of the extraction window.
    const firstKept = pages[first]?.page
    const lastKept = pages[last]?.page
    const trailing = pages[last + 1]?.page
    const keep = firstKept && lastKept ? {
      start: firstKept.pageNumber,
      end: trailing ? trailing.pageNumber - 1
        : Math.max(lastKept.pageNumber, input.settings.endPage ?? input.pdf.totalPagesInPdf),
    } : null
    const findings = pages.flatMap((facts, index): SourceFinding[] => {
      if (!blank[index]) return []
      const pageId = facts.page.pageId
      return [{
        id: `blank-page:${pageId}`, kind: "blank-page", severity: "info",
        pageIds: [pageId],
        params: { ink: round(facts.page.signals?.inkFraction ?? 0, 4) },
        evidence: [{ pageId }],
        recommendation: keep && (index < first || index > last) ? { type: "action", action: "trim-page-range", params: keep } : NO_ACTION,
      }]
    })
    return { findings, incomplete: noSignals("blank-page", pages) }
  },
}

const textUnmappedGlyphs = signalRule("text-unmapped-glyphs", (_facts, signals) => {
  // Glyphs the PDF maps to no character, and characters it maps to U+FFFD.
  const unusable = signals.unmappedGlyphs + signals.replacementChars
  if (unusable === 0) return null
  const ratio = unusable / Math.max(signals.totalGlyphs, unusable)
  return {
    severity: ratio > SOURCE_THRESHOLDS.unmappedGlyphsWarningRatio ? "warning" : "info",
    params: { unmapped: signals.unmappedGlyphs, replacement: signals.replacementChars, total: signals.totalGlyphs, ratio: round(ratio, 4) },
    recommendation: GET_TEXT_PDF,
  }
})

const hiddenTextLayer = signalRule("hidden-text-layer", (facts, signals) => {
  if (!hasHiddenTextLayer(signals)) return null
  const pageId = facts.page.pageId
  return {
    // Under a scan the hidden text is OCR output, and it is what gets read aloud.
    severity: facts.wholePageRaster ? "warning" : "info",
    params: { invisible: signals.invisibleGlyphs, total: signals.totalGlyphs, ratio: round(signals.invisibleGlyphs / signals.totalGlyphs, 4) },
    evidence: [facts.wholePageRaster ? { pageId, imageId: facts.wholePageRaster.imageId } : { pageId }],
    recommendation: GET_TEXT_PDF,
  }
})

const rasterOccluded: SourceRule = {
  kind: "raster-occluded",
  evaluate({ pages }) {
    const findings: SourceFinding[] = []
    const overBudget: string[] = []
    for (const { page } of pages) {
      const signals = page.signals
      if (!signals) continue
      // The extractor's pass stopped early on this page: what it found stands, the rest is unknown.
      if (signals.truncated.includes("raster-occluded")) overBudget.push(page.pageId)
      if (signals.occludedRasters.length === 0) continue

      const rasters = new Map(placedRasters(page).map((raster) => [raster.imageId, raster]))
      let paired: Set<string> | undefined
      const inOverlayPair = (imageId: string): boolean => {
        paired ??= new Set(overPairwiseBudget(page) ? [] : overlayPairs(page).flatMap((pair) => [pair.body.imageId, pair.overlay.imageId]))
        return paired.has(imageId)
      }
      const occluded = signals.occludedRasters
        .filter((entry) => {
          const raster = rasters.get(entry.imageId)
          if (!raster || entry.coveredRatio < SOURCE_THRESHOLDS.occludedCoveredRatio) return false
          // A plate under a panel is a page background. A raster over its own body
          // or overlay is the pair raster-overlay-split reports.
          return !isPlate(raster, page) && !(entry.byKind === "image" && inOverlayPair(entry.imageId))
        })
        .sort((a, b) => b.coveredRatio - a.coveredRatio || (a.imageId < b.imageId ? -1 : a.imageId > b.imageId ? 1 : 0))
      const most = occluded[0]
      if (!most) continue
      findings.push({
        id: `raster-occluded:${page.pageId}`, kind: "raster-occluded", severity: "info",
        pageIds: [page.pageId],
        params: { rasters: occluded.length, coveredRatio: round(most.coveredRatio, 4), byKind: most.byKind },
        evidence: occluded.slice(0, MAX_EVIDENCE).map((entry) => ({ pageId: page.pageId, imageId: entry.imageId })),
        recommendation: { type: "action", action: "figure-cleanup" },
      })
    }
    const budget: IncompleteEntry[] = overBudget.length ? [{ kind: "raster-occluded", reason: "budget", pageIds: overBudget }] : []
    return { findings, incomplete: [...noSignals("raster-occluded", pages), ...budget] }
  },
}

const imageDecodeFailed = signalRule("image-decode-failed", (_facts, signals) => (
  // The sites that drop content. An orientation that was not applied keeps the pixels and is no failure.
  signals.imageDecodeFailed + signals.figureRenderFailed > 0
    ? { severity: "warning", params: { images: signals.imageDecodeFailed, figures: signals.figureRenderFailed }, recommendation: NO_ACTION }
    : null
))

/** The colour spaces extraction converts to RGB. */
const CONVERTED_COLOR_CLASSES = ["cmyk", "indexed", "separation", "lab"] as const

const needsConvertColorspace: SourceRule = {
  kind: "needs-convert-colorspace",
  evaluate({ pages }) {
    const counts = { cmyk: 0, indexed: 0, separation: 0, lab: 0 }
    const converted: Array<{ pageId: string; imageId: string }> = []
    for (const { page } of pages) {
      const classes = new Map((page.signals?.rasters ?? []).map((raster) => [raster.imageId, raster.colorClass]))
      const rasters = page.images.filter(isRaster).sort((a, b) => (a.imageId < b.imageId ? -1 : a.imageId > b.imageId ? 1 : 0))
      for (const raster of rasters) {
        const colorClass = CONVERTED_COLOR_CLASSES.find((name) => name === classes.get(raster.imageId))
        if (!colorClass) continue
        counts[colorClass]++
        converted.push({ pageId: page.pageId, imageId: raster.imageId })
      }
    }
    const incomplete = noSignals("needs-convert-colorspace", pages)
    if (converted.length === 0) return { incomplete }
    return {
      incomplete,
      findings: [{
        id: "needs-convert-colorspace", kind: "needs-convert-colorspace", severity: "info",
        pageIds: [...new Set(converted.map((raster) => raster.pageId))],
        params: { count: converted.length, ...counts },
        evidence: converted.slice(0, MAX_EVIDENCE),
        recommendation: NO_ACTION,
      }],
    }
  },
}

const pageGeometry: SourceRule = {
  kind: "page-geometry",
  evaluate({ input, pages }) {
    // The size is compared on every page that has one. Rotation and the page boxes need the
    // signals. A page stored without its placement record has no size: it is not measured,
    // and is listed with the pages whose signals are missing.
    const sizeless = (page: PageAssessmentInput) => !(page.pageWidth > 0 && page.pageHeight > 0)
    const unmeasured = pages.filter((facts) => facts.page.signals === null || sizeless(facts.page)).map((facts) => facts.page.pageId)
    const incomplete: IncompleteEntry[] = unmeasured.length ? [{ kind: "page-geometry", reason: "no-signals", pageIds: unmeasured }] : []
    // The usual page: the most frequent size to the point, the earliest on a tie. Null when no
    // page has a size: then only the size comparison is skipped, not the rotation or the boxes.
    const sizes = new Map<string, { width: number; height: number; count: number }>()
    for (const { page } of pages) {
      if (sizeless(page)) continue
      const key = `${Math.round(page.pageWidth)}x${Math.round(page.pageHeight)}`
      const size = sizes.get(key) ?? { width: page.pageWidth, height: page.pageHeight, count: 0 }
      size.count++
      sizes.set(key, size)
    }
    const usual = [...sizes.values()].reduce<{ width: number; height: number; count: number } | null>(
      (most, size) => (most === null || size.count > most.count ? size : most), null)

    const near = (value: number, target: number) => Math.abs(value - target) <= SOURCE_THRESHOLDS.pageGeometryDeviation * target
    // Once spreads are in use, a merged pair is twice a single page wide, and that is no deviation.
    const spreads = input.settings.spreadMode || input.settings.spreadPairs.length > 0
    const fits = (page: PageAssessmentInput, usual: { width: number; height: number }) => near(page.pageHeight, usual.height) && (
      near(page.pageWidth, usual.width)
      || (spreads && (near(page.pageWidth, usual.width * 2) || near(page.pageWidth * 2, usual.width))))
    const sized = usual === null ? [] : pages.filter((facts) => !sizeless(facts.page) && !fits(facts.page, usual))
    const rotated = pages.filter((facts) => facts.page.signals !== null && facts.page.signals.rotate !== 0)
    const boxed = pages.filter((facts) => facts.page.signals?.cropBoxDiffers || facts.page.signals?.trimBoxDiffers)
    const deviating = pages.filter((facts) => sized.includes(facts) || rotated.includes(facts))
    // Bleed and slug alone are the normal state of a print export: named only when nothing else deviates.
    const listed = deviating.length > 0 ? deviating : boxed
    if (listed.length === 0) return { incomplete }
    return {
      incomplete,
      findings: [{
        id: "page-geometry", kind: "page-geometry",
        severity: deviating.length > 0 ? "warning" : "info",
        pageIds: listed.map((facts) => facts.page.pageId),
        params: {
          size: sized.length, rotated: rotated.length, boxes: boxed.length,
          ...(usual === null ? {} : { width: round(usual.width, 1), height: round(usual.height, 1) }),
        },
        evidence: pageEvidence(listed),
        recommendation: { type: "action", action: "normalise-pages" },
      }],
    }
  },
}

const watermarkDetected: SourceRule = {
  kind: "watermark-detected",
  evaluate({ input, pages }) {
    const unread = pages.filter((facts) => facts.page.watermark === null).map((facts) => facts.page.pageId)
    const incomplete: IncompleteEntry[] = unread.length ? [{ kind: "watermark-detected", reason: "no-signals", pageIds: unread }] : []
    const withText = pages.filter((facts) => (facts.page.watermark?.textSignatures ?? 0) > 0)
    const withImage = pages.filter((facts) => (facts.page.watermark?.cleanedImages ?? 0) > 0)

    if (!input.settings.removeWatermarks) {
      // Removal is off: only stamps in the text layer are looked for. A stamp baked
      // into the page images is not learned for an assessment.
      if (withText.length === 0) return { incomplete }
      return {
        incomplete,
        findings: [{
          id: "watermark-detected", kind: "watermark-detected", severity: "warning",
          pageIds: withText.map((facts) => facts.page.pageId),
          params: { pages: withText.length },
          evidence: pageEvidence(withText),
          recommendation: { type: "setting", key: "remove_watermarks", value: true },
        }],
      }
    }
    // Removal is on: say what was taken out, because it can also take out faint decorations.
    const cleaned = pages.filter((facts) => withText.includes(facts) || withImage.includes(facts))
    if (cleaned.length === 0) return { incomplete }
    return {
      incomplete,
      findings: [{
        id: "watermark-detected", kind: "watermark-detected", severity: "info",
        pageIds: cleaned.map((facts) => facts.page.pageId),
        params: { removedText: withText.length, removedImage: withImage.length },
        evidence: pageEvidence(cleaned),
        recommendation: NO_ACTION,
      }],
    }
  },
}

const pdfEncrypted: SourceRule = {
  kind: "pdf-encrypted",
  evaluate({ input }) {
    const permissions = input.pdf.permissions
    if (!permissions) return notRead("pdf-encrypted")
    if (permissions.copy && permissions.accessibility && permissions.print) return {}
    return {
      findings: [{
        id: "pdf-encrypted", kind: "pdf-encrypted", severity: "info",
        pageIds: [],
        params: { copy: permissions.copy, accessibility: permissions.accessibility, print: permissions.print },
        evidence: [],
        recommendation: NO_ACTION,
      }],
    }
  },
}

const optionalContent: SourceRule = {
  kind: "optional-content",
  evaluate({ input }) {
    const structure = input.pdf.structure
    if (!structure) return notRead("optional-content")
    if (structure.layers === 0) return {}
    return {
      findings: [{
        // Only the layers shown by default are rendered and extracted.
        id: "optional-content", kind: "optional-content", severity: "warning",
        pageIds: [],
        params: { layers: structure.layers, off: structure.layersOffByDefault, names: structure.layerNames },
        evidence: [],
        recommendation: NO_ACTION,
      }],
    }
  },
}

const pdfContainer: SourceRule = {
  kind: "pdf-container",
  evaluate({ input }) {
    const structure = input.pdf.structure
    if (!structure) return notRead("pdf-container")
    // A dynamic form renders a "please wait" page in place of the book.
    const form = !structure.xfa ? "none" : structure.needsRendering ? "dynamic" : "static"
    if (form === "none" && !structure.portfolio && structure.embeddedFiles === 0) return {}
    return {
      findings: [{
        id: "pdf-container", kind: "pdf-container",
        severity: structure.portfolio || form === "dynamic" ? "critical" : form === "static" ? "warning" : "info",
        pageIds: [],
        params: { form, portfolio: structure.portfolio, attachments: structure.embeddedFiles },
        evidence: [],
        recommendation: GET_TEXT_PDF,
      }],
    }
  },
}

/** The rules that read the extractor's signals, the watermark record or the document itself. */
const SIGNAL_AND_DOCUMENT_RULES: readonly SourceRule[] = [
  inkWithoutText,
  blankPage,
  textUnmappedGlyphs,
  hiddenTextLayer,
  rasterOccluded,
  imageDecodeFailed,
  needsConvertColorspace,
  pageGeometry,
  watermarkDetected,
  pdfEncrypted,
  optionalContent,
  pdfContainer,
]

// ── Aggregation ──────────────────────────────────────────────────────────────

const KIND_ORDER = new Map(SOURCE_FINDING_KINDS.map((kind, index) => [kind, index]))
const SEVERITY_RANK = new Map(SOURCE_SEVERITY_ORDER.map((severity, index) => [severity, index]))

function kindRank(kind: SourceFindingKind): number {
  return KIND_ORDER.get(kind) ?? 0
}

function worstSeverity(severities: SourceSeverity[]): SourceSeverity | null {
  return severities.reduce<SourceSeverity | null>(
    (worst, severity) => (worst === null || (SEVERITY_RANK.get(severity) ?? 0) > (SEVERITY_RANK.get(worst) ?? 0) ? severity : worst),
    null,
  )
}

/** One entry per kind and reason, its pages in page order. */
function mergeIncomplete(entries: IncompleteEntry[], pageNumbers: Map<string, number>): IncompleteEntry[] {
  const merged = new Map<string, IncompleteEntry & { pages: Set<string> }>()
  for (const entry of entries) {
    const key = `${entry.kind}\n${entry.reason}`
    const existing = merged.get(key) ?? { ...entry, pages: new Set<string>() }
    for (const pageId of entry.pageIds) existing.pages.add(pageId)
    merged.set(key, existing)
  }
  return [...merged.values()]
    .sort((a, b) => kindRank(a.kind) - kindRank(b.kind) || (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0))
    .map(({ kind, reason, pages }) => ({
      kind, reason,
      pageIds: [...pages].sort((a, b) => (pageNumbers.get(a) ?? 0) - (pageNumbers.get(b) ?? 0)),
    }))
}

/**
 * Grades a source PDF from what extraction recorded about it. Pure: the same input,
 * `generatedAt` included, always gives a deep-equal node.
 */
export function assessSource(input: SourceAssessmentInput): SourceAssessment {
  const pages = buildPageFacts(input)
  const pageNumbers = new Map(pages.map((facts) => [facts.page.pageId, facts.page.pageNumber]))
  const context: SourceRuleContext = { input, pages }

  const findings: SourceFinding[] = []
  const incompleteEntries: IncompleteEntry[] = []
  for (const rule of [...SOURCE_RULES, ...FIGURE_GEOMETRY_RULES, ...SIGNAL_AND_DOCUMENT_RULES]) {
    const result = rule.evaluate(context)
    findings.push(...(result.findings ?? []))
    incompleteEntries.push(...(result.incomplete ?? []))
  }
  // Kinds in the contract's order, page-scoped findings in page order.
  findings.sort((a, b) =>
    kindRank(a.kind) - kindRank(b.kind) || (pageNumbers.get(a.pageIds[0] ?? "") ?? 0) - (pageNumbers.get(b.pageIds[0] ?? "") ?? 0))
  const incomplete = mergeIncomplete(incompleteEntries, pageNumbers)

  const rollups: SourcePageRollup[] = pages.map((facts) => {
    const pageId = facts.page.pageId
    const onPage = findings.filter((finding) => finding.pageIds.includes(pageId))
    return {
      pageId,
      pageNumber: facts.page.pageNumber,
      evidenceHash: facts.page.evidenceHash,
      textChars: facts.page.textChars,
      imageCount: facts.page.images.length,
      pageType: facts.pageType,
      kinds: [...new Set(onPage.map((finding) => finding.kind))],
      severity: worstSeverity(onPage.map((finding) => finding.severity)),
      unevaluated: incomplete.filter((entry) => entry.pageIds.includes(pageId)).map((entry) => entry.kind),
      signals: facts.page.signals,
    }
  })

  const counts = { info: 0, warning: 0, critical: 0 }
  for (const finding of findings) counts[finding.severity]++
  const readiness: SourceReadiness = counts.critical > 0 ? "poor" : counts.warning > 0 ? "degraded" : "ready"
  const emptyRatio = emptyTextRatio(pages)
  const textProfile: TextProfile = emptyRatio >= SOURCE_THRESHOLDS.textEmptyCriticalRatio
    ? "image-only"
    : emptyRatio >= SOURCE_THRESHOLDS.textEmptyWarningRatio ? "weak" : "text-rich"
  // A book-scoped entry names no page and stands for every page.
  const incompletePages = incomplete.some((entry) => entry.pageIds.length === 0)
    ? pages.length
    : new Set(incomplete.flatMap((entry) => entry.pageIds)).size

  return {
    schemaVersion: 1,
    generatedAt: input.generatedAt,
    rulesVersion: SOURCE_RULES_VERSION,
    trigger: input.trigger,
    assessedExtraction: input.assessedExtraction,
    source: input.pdf,
    settings: input.settings,
    summary: {
      readiness,
      pageCount: pages.length,
      pagesWithText: pages.filter((facts) => !isEmptyTextPage(facts)).length,
      pagesWithFindings: rollups.filter((rollup) => rollup.kinds.length > 0).length,
      counts,
      textProfile,
      incomplete,
      coverage: incomplete.length > 0 ? "partial" : "complete",
      incompletePages,
    },
    findings,
    pages: rollups,
  }
}

/**
 * How many problems of each severity the findings name: findings of one kind, one
 * severity and one recommendation are one problem, as Studio shows them in one row.
 * The page rules report one finding per page, so the same problem on most pages
 * would otherwise count once for every page.
 */
export function sourceProblemCounts(findings: readonly SourceFinding[]): Record<SourceSeverity, number> {
  const problems = new Set(findings.map((finding) => [finding.kind, finding.severity, JSON.stringify(finding.recommendation)].join("|")))
  const counts: Record<SourceSeverity, number> = { info: 0, warning: 0, critical: 0 }
  for (const key of problems) counts[key.split("|")[1] as SourceSeverity] += 1
  return counts
}

/**
 * The Extract step's warning for an assessment: present when it found warnings or
 * criticals, or could not evaluate every check. Its counts are problems, not
 * findings (sourceProblemCounts). Derived on read, never stored.
 */
export function sourceAssessmentWarning(assessment: SourceAssessment): SourceAssessmentStepWarning | undefined {
  const { coverage, incompletePages } = assessment.summary
  const problems = sourceProblemCounts(assessment.findings)
  if (problems.warning + problems.critical === 0 && coverage !== "partial") return undefined
  return { kind: "source-assessment", warning: problems.warning, critical: problems.critical, incompletePages }
}

// ── Freshness ────────────────────────────────────────────────────────────────

/** A page id with the fingerprint of what extraction stored for it. */
export interface PageEvidenceHash {
  pageId: string
  evidenceHash: string
}

export type SourceAssessmentFreshness = "current" | "pages-changed"

/** The image rows extraction writes. Crops, segments, uploads and translated images come later. */
const EXTRACTION_IMAGE_SOURCES: ReadonlySet<string> = new Set(["page", "extract"])
const FINGERPRINTED_NODES = ["positioned-text", "extraction-debug"] as const

/**
 * The fingerprint of every stored page, in page order: the page row, the image rows
 * extraction wrote, and the page's current `positioned-text` and `extraction-debug`
 * data. These are the stored inputs an assessment is built from and nothing else, so
 * a later crop, upload, translated image or classification leaves a fingerprint as
 * it was. The one function for writers and readers: the value a version records and
 * the value a reader compares come from the same code.
 *
 * Four reads for the whole book, and the two nodes are hashed as the text storage
 * holds, never parsed (SPEC-0021, open question 11): every reader of an assessment
 * pays this before it may call the assessment current. Extraction writes one key
 * order, so equal data is equal text.
 */
export function pageEvidenceHashes(storage: StoredPageReads): PageEvidenceHash[] {
  return storage.readSnapshot(() => {
    const images = new Map<string, unknown[]>()
    for (const image of storage.getImagesBySource([...EXTRACTION_IMAGE_SOURCES])) {
      const rows = images.get(image.pageId) ?? []
      if (rows.length === 0) images.set(image.pageId, rows)
      rows.push([
        image.imageId,
        image.storedAsset?.source ?? "",
        image.storedAsset?.hash ?? "",
        image.width,
        image.height,
        image.renderMethod ?? null,
        image.bounds ? [image.bounds.x, image.bounds.y, image.bounds.width, image.bounds.height] : null,
      ])
    }
    const nodes = FINGERPRINTED_NODES.map((node) => storage.getCurrentNodeTexts(node))
    return storage.getPages().map((page) => {
      const hash = createHash("sha256").update(JSON.stringify([page.pageNumber, page.text, images.get(page.pageId) ?? []]))
      for (const texts of nodes) {
        const text = texts.get(page.pageId)
        // Each part is announced with its length, so that no stored text can read as
        // "this page has no such node" or as the start of the next part.
        hash.update(text === undefined ? "\nabsent\n" : `\ndata ${text.length}\n${text}`)
      }
      return { pageId: page.pageId, evidenceHash: hash.digest("hex") }
    })
  })
}

/**
 * Whether an assessment still describes the stored pages. `current` when the pairs
 * of page id and fingerprint the version recorded equal the pairs in storage, as
 * sets. A page added, a page removed and a page with another fingerprint under the
 * same id all give `pages-changed`.
 */
export function sourceAssessmentFreshness(
  assessed: ReadonlyArray<PageEvidenceHash>,
  stored: ReadonlyArray<PageEvidenceHash>,
): SourceAssessmentFreshness {
  if (assessed.length !== stored.length) return "pages-changed"
  const recorded = new Map(assessed.map((page) => [page.pageId, page.evidenceHash]))
  if (recorded.size !== assessed.length) return "pages-changed"
  return stored.every((page) => recorded.get(page.pageId) === page.evidenceHash) ? "current" : "pages-changed"
}

// ── Building the input ───────────────────────────────────────────────────────

type ProducerFamily = SourceAssessment["source"]["producerFamily"]

/** The families, each with the names that tell it. Whole words only, so that
 *  "Scandinavian" is no scanner and "Canvas" is not Canva. */
const PRODUCER_FAMILIES: ReadonlyArray<readonly [ProducerFamily, RegExp]> = [
  ["indesign", /\bindesign\b/i],
  ["illustrator", /\billustrator\b/i],
  ["inpage", /\binpage\b/i],
  ["office", /\b(microsoft|word|powerpoint|excel|libreoffice|openoffice|keynote)\b/i],
  ["web-design", /\b(canva|figma)\b/i],
  // Scanning and OCR software, and the copiers and scanners that write a PDF themselves.
  ["scanner", /\b(scan|scanner|scanned|scansnap|camscanner|twain|paper capture|finereader|ocrmypdf|tesseract|naps2|readiris|omnipage|canon|epson|xerox|ricoh|kyocera|konica|fujitsu)\b/i],
]

/**
 * The kind of tool the PDF came from, read from its `creator` (the application
 * the document was made in) and, when that names none, its `producer` (the
 * library that wrote the file). `"other"` when neither names a known one.
 */
export function producerFamilyOf(producer: string | null, creator: string | null): ProducerFamily {
  for (const name of [creator, producer]) {
    if (!name) continue
    const match = PRODUCER_FAMILIES.find(([, pattern]) => pattern.test(name))
    if (match) return match[0]
  }
  return "other"
}

/** A page's input before its fingerprint is added. Neither builder computes the
 *  fingerprint: `withEvidenceHashes` reads it from storage, for every writer. */
export type PageInputWithoutFingerprint = Omit<PageAssessmentInput, "evidenceHash">

/** What the page's extraction ran with and no page row or node records. */
export interface PageExtractionSettings {
  /** With removal on, the page's watermark record is its extraction debug record; with it off, the count in its signals. */
  removeWatermarks: boolean
}

/** Non-whitespace characters of a text. */
export function nonWhitespaceChars(text: string): number {
  return text.replace(/\s+/g, "").length
}

/** The part of a page's `positioned-text` data the rules read. A page stored without the node has none of it. */
const PlacementRecord = z.object({
  pageWidth: z.number().default(0),
  pageHeight: z.number().default(0),
  drawItems: z.array(z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("image"), imageId: z.string(), clipPath: z.string().optional(), blendMode: z.string().optional(), opacity: z.number().optional() }),
    z.object({ kind: z.literal("paragraph"), left: z.number(), top: z.number(), text: z.string() }),
  ])).default([]),
})

/** The part of a page's `extraction-debug` data the rules read. */
const DebugRecord = z.object({
  totalVectorShapes: z.number().default(0),
  totalImageShapes: z.number().default(0),
  groups: z.array(z.object({
    imageId: z.string(),
    groupIndex: z.number().int(),
    renderMethod: RenderMethodEnum.nullish(),
    coveredRasterImageIds: z.array(z.string()).optional(),
  })).default([]),
  watermarks: z.array(z.unknown()).optional(),
  rasterWatermark: z.object({ cleanedImageStrengths: z.array(z.unknown()) }).optional(),
})

/** A page as extraction stores it. Both builders reduce their source to this shape
 *  and share everything after it, so an Extract write and a Reassess cannot disagree. */
interface StoredPage {
  pageId: string
  pageNumber: number
  text: string
  /** The images extraction wrote for the page, without the page render. */
  images: ReadonlyArray<Pick<ImageData, "imageId" | "hash" | "width" | "height" | "renderMethod" | "bounds">>
  /** The data of the page's `positioned-text` and `extraction-debug` nodes; null for a page without the node. */
  positionedText: unknown
  extractionDebug: unknown
}

function buildPageInput(stored: StoredPage, signals: SourcePageSignals | null, extraction: PageExtractionSettings): PageInputWithoutFingerprint {
  const placement = PlacementRecord.parse(stored.positionedText ?? {})
  const debug = DebugRecord.parse(stored.extractionDebug ?? {})

  // The draw items are in paint order: an item's index is its place in it.
  type PaintedImage = Extract<(typeof placement.drawItems)[number], { kind: "image" }>
  const painted = new Map<string, { order: number; item: PaintedImage }>()
  placement.drawItems.forEach((item, order) => {
    if (item.kind === "image") painted.set(item.imageId, { order, item })
  })

  const images = [...stored.images]
    .sort((a, b) => (a.imageId < b.imageId ? -1 : a.imageId > b.imageId ? 1 : 0))
    .map((image): AssessmentImage => {
      const paint = painted.get(image.imageId)
      return {
        imageId: image.imageId,
        hash: image.hash || null,
        nativeWidth: image.width,
        nativeHeight: image.height,
        bounds: image.bounds ?? null,
        renderMethod: image.renderMethod ?? null,
        paintOrder: paint?.order ?? null,
        blendMode: paint?.item.blendMode ?? null,
        opacity: paint?.item.opacity ?? null,
        clipped: Boolean(paint?.item.clipPath),
        // Extraction stores the path in the placement's coordinates, spread offset included.
        clipBounds: paint?.item.clipPath ? clipPathBounds(paint.item.clipPath) : null,
      }
    })
  // A figure's placement is its image's: unlike the group's own box it has the spread offset.
  const bounds = new Map(images.map((image) => [image.imageId, image.bounds]))

  return {
    pageId: stored.pageId,
    pageNumber: stored.pageNumber,
    textChars: nonWhitespaceChars(stored.text),
    scripts: scriptHistogram(stored.text),
    textBlocks: placement.drawItems.flatMap((item) => (
      item.kind === "paragraph" ? [{ x: item.left, y: item.top, chars: nonWhitespaceChars(item.text) }] : []
    )),
    pageWidth: placement.pageWidth,
    pageHeight: placement.pageHeight,
    images,
    figures: debug.groups.map((group) => ({
      imageId: group.imageId,
      groupIndex: group.groupIndex,
      bounds: bounds.get(group.imageId) ?? null,
      renderMethod: group.renderMethod ?? null,
      coveredRasterImageIds: group.coveredRasterImageIds ?? [],
    })),
    counters: { vectorShapes: debug.totalVectorShapes, imageShapes: debug.totalImageShapes },
    signals,
    watermark: extraction.removeWatermarks
      ? { textSignatures: debug.watermarks?.length ?? 0, cleanedImages: debug.rasterWatermark?.cleanedImageStrengths.length ?? 0 }
      // Removal off: the extractor counted the text-layer stamps into the page's signals
      // (decision 37). Signals written before it did have no count.
      : signals?.textWatermarkSignatures !== undefined
        ? { textSignatures: signals.textWatermarkSignatures, cleanedImages: 0 }
        : null,
  }
}

/**
 * A page's input from memory, while extraction holds the page. It reads what
 * `pageInputFromStorage` reads once the page is stored, and the signals the
 * extractor read from the PDF, which no table holds: null when its signal pass
 * failed on the page.
 */
export function pageInputFromExtractedPage(page: ExtractedPage, extraction: PageExtractionSettings): PageInputWithoutFingerprint {
  return buildPageInput({
    pageId: page.pageId,
    pageNumber: page.pageNumber,
    text: page.text,
    images: page.images,
    positionedText: page.positionedText,
    extractionDebug: page.extractionDebug ?? null,
  }, page.sourceSignals ?? null, extraction)
}

/**
 * A page's input from storage: the page row, the image rows extraction wrote (the
 * table also holds crops, segments, uploads and translated images added later),
 * and the page's `positioned-text` and `extraction-debug` data. These are the
 * inputs `pageEvidenceHashes` fingerprints. `previousSignals` are the page's
 * signals from an earlier version, when `reusableSignals` allows them.
 */
export function pageInputFromStorage(
  storage: Storage, pageId: string, previousSignals: SourcePageSignals | null, extraction: PageExtractionSettings,
): PageInputWithoutFingerprint {
  return storage.readSnapshot(() => {
    const page = storage.getPages().find((item) => item.pageId === pageId)
    if (!page) throw new Error(`Source assessment: the book has no page ${pageId}`)
    const render = `${pageId}_page`
    return buildPageInput({
      ...page,
      images: storage.getPageImages(pageId, true)
        .filter((image) => EXTRACTION_IMAGE_SOURCES.has(image.storedAsset?.source ?? "") && image.imageId !== render),
      positionedText: storage.getLatestNodeData("positioned-text", pageId)?.data ?? null,
      extractionDebug: storage.getLatestNodeData("extraction-debug", pageId)?.data ?? null,
    }, previousSignals, extraction)
  })
}

/**
 * Every stored page's input, in page order, as `pageInputFromStorage` builds one:
 * the whole book in four reads, for a writer that assesses all of it. `signals`
 * holds, by page id, the signals a page may carry over (`reusableSignals`); a page
 * without an entry has none.
 */
export function pageInputsFromStorage(
  storage: Storage, signals: ReadonlyMap<string, SourcePageSignals>, extraction: PageExtractionSettings,
): PageInputWithoutFingerprint[] {
  return storage.readSnapshot(() => {
    const images = new Map<string, ImageData[]>()
    for (const image of storage.getImagesBySource([...EXTRACTION_IMAGE_SOURCES])) {
      if (image.imageId === `${image.pageId}_page`) continue
      const list = images.get(image.pageId)
      if (list) list.push(image)
      else images.set(image.pageId, [image])
    }
    const positionedText = storage.getCurrentNodeTexts("positioned-text")
    const extractionDebug = storage.getCurrentNodeTexts("extraction-debug")
    const data = (text: string | undefined): unknown => (text === undefined ? null : JSON.parse(text))
    return storage.getPages().map((page) => buildPageInput({
      ...page,
      images: images.get(page.pageId) ?? [],
      positionedText: data(positionedText.get(page.pageId)),
      extractionDebug: data(extractionDebug.get(page.pageId)),
    }, signals.get(page.pageId) ?? null, extraction))
  })
}

/** The page inputs with the fingerprint storage gives each page now. A page that
 *  is not stored cannot be assessed, so it is refused. */
export function withEvidenceHashes(storage: Storage, pages: ReadonlyArray<PageInputWithoutFingerprint>): PageAssessmentInput[] {
  const stored = new Map(pageEvidenceHashes(storage).map((page) => [page.pageId, page.evidenceHash]))
  return pages.map((page) => {
    const evidenceHash = stored.get(page.pageId)
    if (evidenceHash === undefined) throw new Error(`Source assessment: the book has no page ${page.pageId}`)
    return { ...page, evidenceHash }
  })
}

/**
 * The signals a writer that builds from storage may carry over from the latest
 * version, by page id: only those of a page whose fingerprint in storage is the
 * one that version recorded. A page that changed, a page that version did not
 * assess and a page it assessed without signals have none, and their signal-fed
 * kinds are then reported as not evaluated.
 */
export function reusableSignals(latest: Pick<SourceAssessment, "pages"> | null, storage: Storage): Map<string, SourcePageSignals> {
  const reusable = new Map<string, SourcePageSignals>()
  if (!latest) return reusable
  const stored = new Map(pageEvidenceHashes(storage).map((page) => [page.pageId, page.evidenceHash]))
  for (const page of latest.pages) {
    if (page.signals !== null && stored.get(page.pageId) === page.evidenceHash) reusable.set(page.pageId, page.signals)
  }
  return reusable
}
