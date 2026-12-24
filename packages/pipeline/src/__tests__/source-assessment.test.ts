import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createBookStorage, openBookDb, type Storage } from "@adt/storage"
import { SourceAssessment, SourceAssessmentStepWarning, type SourcePageSignals } from "@adt/types"
import {
  SOURCE_RULES_VERSION,
  clipPathBounds,
  SOURCE_THRESHOLDS,
  assessSource,
  pageEvidenceHashes,
  pageInputFromExtractedPage,
  pageInputFromStorage,
  reusableSignals,
  scriptHistogram,
  sourceAssessmentFreshness,
  sourceAssessmentWarning,
  withEvidenceHashes,
  type AssessmentFigure,
  type AssessmentImage,
  type PageAssessmentInput,
  type SourceAssessmentInput,
} from "../source-assessment.js"

const PAGE_WIDTH = 600
const PAGE_HEIGHT = 800

const SIGNALS: SourcePageSignals = {
  inkFraction: 0.2, unmappedGlyphs: 0, totalGlyphs: 0, invisibleGlyphs: 0, replacementChars: 0,
  imageDecodeFailed: 0, figureRenderFailed: 0, orientationNotApplied: 0, rotate: 0,
  cropBoxDiffers: false, trimBoxDiffers: false, occludedRasters: [], rasters: [], annotations: 0, truncated: [],
}

/** The kinds that read the extractor's signals page by page, in the contract's order. */
const SIGNAL_FED_KINDS = [
  "ink-without-text", "blank-page", "text-unmapped-glyphs", "hidden-text-layer", "mixed-page-types",
  "raster-occluded", "needs-convert-colorspace", "layered-artwork", "image-decode-failed", "page-geometry",
]

/** A PDF anyone may copy, read aloud and print. */
const PERMISSIONS = { copy: true, accessibility: true, print: true }
/** A plain PDF: no layers, no form, no portfolio, no attachment. */
const STRUCTURE = {
  layers: 0, layersOffByDefault: 0, xfa: false, needsRendering: false, portfolio: false, embeddedFiles: 0,
  tagged: false, repaired: false, layerNames: [] as string[],
}
/** Watermark detection ran on the page and found nothing. */
const NO_WATERMARK = { textSignatures: 0, cleanedImages: 0 }

/** An image painted as it is: no paint order known, normal blend, opaque, no clip. */
const PLAIN = { paintOrder: null, blendMode: null, opacity: null, clipped: false, clipBounds: null } as const

function pageId(pageNumber: number): string {
  return `pg${String(pageNumber).padStart(3, "0")}`
}

/** A raster placed at the page origin that covers `share` of the page area. */
function raster(imageId: string, share: number, hash: string | null = null): AssessmentImage {
  return {
    imageId, hash, nativeWidth: 1200, nativeHeight: 1600, renderMethod: "raster",
    bounds: { x: 0, y: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT * share }, ...PLAIN,
  }
}

/** A small extracted image with a hash and no page-wide placement. */
function picture(imageId: string, hash: string): AssessmentImage {
  return { imageId, hash, nativeWidth: 200, nativeHeight: 200, renderMethod: "raster", bounds: { x: 10, y: 10, width: 50, height: 50 }, ...PLAIN }
}

/** A raster placed at a box in page points, at `ppi` pixels per inch. */
function placed(imageId: string, x: number, y: number, width: number, height: number, overrides: Partial<AssessmentImage> & { ppi?: number } = {}): AssessmentImage {
  const { ppi = 300, ...rest } = overrides
  return {
    imageId, hash: null, nativeWidth: Math.round((width / 72) * ppi), nativeHeight: Math.round((height / 72) * ppi), renderMethod: "raster",
    bounds: { x, y, width, height }, ...PLAIN, ...rest,
  }
}

/** What the extractor records about a raster's masks. */
function rasterSignal(imageId: string, masks: { imageMask?: boolean; softMask?: boolean } = {}): SourcePageSignals["rasters"][number] {
  return { imageId, colorClass: "rgb", imageMask: false, softMask: false, ...masks }
}

/** A page with a text layer and signals; `overrides` make it something else. */
function page(pageNumber: number, overrides: Partial<PageAssessmentInput> = {}): PageAssessmentInput {
  return {
    pageId: pageId(pageNumber), pageNumber, evidenceHash: `evidence-${pageNumber}`,
    textChars: 900, scripts: { Latn: 800 }, textBlocks: [{ x: 50, y: 60, chars: 900 }],
    pageWidth: PAGE_WIDTH, pageHeight: PAGE_HEIGHT,
    images: [], figures: [], counters: { vectorShapes: 0, imageShapes: 0 },
    signals: SIGNALS, watermark: NO_WATERMARK,
    ...overrides,
  }
}

/** A page without a usable text layer. */
const emptyPage = (pageNumber: number, overrides: Partial<PageAssessmentInput> = {}) =>
  page(pageNumber, { textChars: 0, scripts: {}, textBlocks: [], ...overrides })

/** A page that is one image and no text: a scan, when something corroborates it. */
const imageOnlyPage = (pageNumber: number, overrides: Partial<PageAssessmentInput> = {}) =>
  emptyPage(pageNumber, { images: [raster(`${pageId(pageNumber)}_im001`, 1)], ...overrides })

function input(pages: PageAssessmentInput[], overrides: Partial<SourceAssessmentInput> = {}): SourceAssessmentInput {
  return {
    generatedAt: "2026-12-08T12:00:00.000Z",
    trigger: "extract",
    assessedExtraction: "attempt-1",
    pdf: {
      producer: null, creator: null, format: "PDF 1.7", encryption: null, totalPagesInPdf: pages.length, bytes: 1000,
      producerFamily: "other", permissions: PERMISSIONS, structure: STRUCTURE,
    },
    settings: {
      figureExtractionMode: "auto", removeWatermarks: false, spreadMode: false, spreadPairs: [],
      startPage: null, endPage: null, editingLanguage: null, segmentationEnabled: false,
    },
    spreadSuggestions: [],
    pages,
    ...overrides,
  }
}

const pages = (count: number, build: (pageNumber: number) => PageAssessmentInput) =>
  Array.from({ length: count }, (_, index) => build(index + 1))

function finding(result: SourceAssessment, kind: string) {
  return result.findings.find((item) => item.kind === kind)
}

describe("assessSource: the skeleton", () => {
  it("AC-13: assessment is deterministic and provider-free", () => {
    const book = input([
      ...pages(4, (n) => imageOnlyPage(n, { images: [raster(`${pageId(n)}_im001`, 1, "shared")] })),
      ...pages(4, (n) => page(n + 4, { images: [picture(`${pageId(n + 4)}_im001`, "shared")] })),
    ], { spreadSuggestions: [{ lead: 2, confidence: 0.9 }] })

    const first = assessSource(book)
    expect(assessSource(structuredClone(book))).toEqual(first)
    expect(JSON.stringify(assessSource(book))).toBe(JSON.stringify(first))
    expect(first.generatedAt).toBe(book.generatedAt)
    expect(first.findings.length).toBeGreaterThan(2)

    const source = fs.readFileSync(fileURLToPath(new URL("../source-assessment.ts", import.meta.url)), "utf8")
    expect(source).not.toMatch(/from\s+["']@adt\/llm/)
    expect(source).not.toMatch(/Date\.now|new Date\(/)
  })

  it("returns a node that the contract accepts, with the input carried through", () => {
    const book = input(pages(3, (n) => page(n)), { trigger: "reassess", assessedExtraction: null })
    const result = assessSource(book)

    expect(SourceAssessment.parse(result)).toEqual(result)
    expect(result).toMatchObject({
      schemaVersion: 1, rulesVersion: SOURCE_RULES_VERSION, trigger: "reassess", assessedExtraction: null,
      source: book.pdf, settings: book.settings, findings: [],
      summary: {
        readiness: "ready", pageCount: 3, pagesWithText: 3, pagesWithFindings: 0,
        counts: { info: 0, warning: 0, critical: 0 }, textProfile: "text-rich",
        incomplete: [], coverage: "complete", incompletePages: 0,
      },
    })
    expect(result.pages).toEqual([1, 2, 3].map((n) => ({
      pageId: pageId(n), pageNumber: n, evidenceHash: `evidence-${n}`, textChars: 900, imageCount: 0,
      pageType: "digital", kinds: [], severity: null, unevaluated: [], signals: SIGNALS,
    })))
  })

  it("grades readiness from the worst finding and rolls findings up by page", () => {
    // 3 of 10 pages are empty: a warning. One page also floods with shapes: information only.
    const book = input(pages(10, (n) => (n <= 3
      ? emptyPage(n, n === 1 ? { counters: { vectorShapes: SOURCE_THRESHOLDS.shapeFloodVectorShapes + 1, imageShapes: 0 } } : {})
      : page(n))))
    const result = assessSource(book)

    expect(result.summary.readiness).toBe("degraded")
    // Each empty page has ink on it: an info finding of its own. The shape flood is information too.
    expect(result.summary.counts).toEqual({ info: 4, warning: 1, critical: 0 })
    expect(result.summary.pagesWithFindings).toBe(3)
    expect(result.findings.map((item) => item.id)).toEqual([
      "text-layer-empty", "ink-without-text:pg001", "ink-without-text:pg002", "ink-without-text:pg003", "shape-flood:pg001",
    ])
    expect(result.pages[0]).toMatchObject({ kinds: ["text-layer-empty", "ink-without-text", "shape-flood"], severity: "warning" })
    expect(result.pages[1]).toMatchObject({ kinds: ["text-layer-empty", "ink-without-text"], severity: "warning" })
    expect(result.pages[3]).toMatchObject({ kinds: [], severity: null })

    const poor = assessSource(input(pages(10, (n) => (n <= 8 ? emptyPage(n) : page(n)))))
    expect(poor.summary.readiness).toBe("poor")
  })

  it("gives a page the severity of its worst finding", () => {
    // 3 of 10 pages have no text (a warning); page 1 also floods with shapes (information).
    const flooded = (n: number) => (n <= 3
      ? emptyPage(n, n === 1 ? { counters: { vectorShapes: SOURCE_THRESHOLDS.shapeFloodVectorShapes + 1, imageShapes: 0 } } : {})
      : page(n))
    const result = assessSource(input(pages(10, flooded)))
    expect(finding(result, "text-layer-empty")).toMatchObject({ severity: "warning", pageIds: [pageId(1), pageId(2), pageId(3)] })
    expect(finding(result, "shape-flood")).toMatchObject({ severity: "info", pageIds: [pageId(1)] })
    // Later rules may add kinds to this page; its severity is the worst of them all.
    expect(result.pages[0].kinds).toEqual(expect.arrayContaining(["text-layer-empty", "shape-flood"]))
    expect(result.pages[0].severity).toBe("warning")
  })

  describe("shape-flood is information: page complexity alone does not lower readiness", () => {
    const FLOOD = { counters: { vectorShapes: SOURCE_THRESHOLDS.shapeFloodVectorShapes + 1, imageShapes: 0 } }

    it("AC-18: a book whose only finding is shape-flood stays ready", () => {
      const result = assessSource(input(pages(10, (n) => page(n, n === 1 ? FLOOD : {}))))
      expect(result.findings.map((item) => item.id)).toEqual(["shape-flood:pg001"])
      expect(result.summary.readiness).toBe("ready")
      expect(result.summary.counts).toEqual({ info: 1, warning: 0, critical: 0 })
      expect(result.summary.coverage).toBe("complete")
      expect(result.pages[0]).toMatchObject({ kinds: ["shape-flood"], severity: "info" })
    })

    it("AC-18: a real warning beside shape-flood still lowers readiness, and both are reported", () => {
      const result = assessSource(input(pages(10, (n) => (n <= 3 ? emptyPage(n, n === 1 ? FLOOD : {}) : page(n)))))
      expect(result.summary.readiness).toBe("degraded")
      // Later rules add information findings to the empty pages; the one warning is the text layer's.
      expect(result.summary.counts).toMatchObject({ warning: 1, critical: 0 })
      expect(finding(result, "text-layer-empty")).toMatchObject({ severity: "warning" })
      expect(finding(result, "shape-flood")).toMatchObject({ severity: "info", params: { shapes: SOURCE_THRESHOLDS.shapeFloodVectorShapes + 1, rasters: 0 } })
    })

    it("AC-18: shape-flood does not hide an assessment that could not finish", () => {
      const result = assessSource(input(pages(4, (n) => page(n, { signals: null, ...(n === 1 ? FLOOD : {}) }))))
      expect(finding(result, "shape-flood")).toMatchObject({ severity: "info", pageIds: [pageId(1)] })
      expect(result.summary.coverage).toBe("partial")
      expect(result.summary.incompletePages).toBe(4)
      expect(result.summary.incomplete.length).toBeGreaterThan(0)
      expect(result.pages[0].unevaluated.length).toBeGreaterThan(0)
    })
  })

  it("reports a check it could not finish as incomplete, never as no findings", () => {
    // Without signals the ink-blank half of the page-type test cannot run (decision 20).
    const book = input(pages(4, (n) => page(n, { signals: n <= 3 ? null : SIGNALS })))
    const result = assessSource(book)

    expect(result.findings).toEqual([])
    expect(result.summary.readiness).toBe("ready")
    const unsignalled = ["pg001", "pg002", "pg003"]
    expect(result.summary.incomplete).toEqual(SIGNAL_FED_KINDS.map((kind) => ({ kind, reason: "no-signals", pageIds: unsignalled })))
    expect(result.summary.coverage).toBe("partial")
    expect(result.summary.incompletePages).toBe(3)
    expect(result.pages.map((item) => item.unevaluated)).toEqual([SIGNAL_FED_KINDS, SIGNAL_FED_KINDS, SIGNAL_FED_KINDS, []])
  })

  it("gives an empty book a clean, complete assessment", () => {
    const result = assessSource(input([]))
    expect(SourceAssessment.parse(result)).toEqual(result)
    expect(result.summary).toMatchObject({ readiness: "ready", pageCount: 0, textProfile: "text-rich", coverage: "complete" })
    expect(result.findings).toEqual([])
  })
})

describe("assessSource: text rules", () => {
  it.each([
    // The corpus ratios of AC-2: qa784, cuaderno4, Uruguay_Ceibal, prac_math_vol2.
    { empty: 100, total: 100, severity: "critical", profile: "image-only" },
    { empty: 31, total: 38, severity: "critical", profile: "image-only" },
    { empty: 5, total: 25, severity: "info", profile: "text-rich" },
    { empty: 0, total: 40, severity: null, profile: "text-rich" },
    // The two thresholds, at and just below.
    { empty: 8, total: 10, severity: "critical", profile: "image-only" },
    { empty: 79, total: 100, severity: "warning", profile: "weak" },
    { empty: 3, total: 10, severity: "warning", profile: "weak" },
    { empty: 29, total: 100, severity: "info", profile: "text-rich" },
  ])("AC-2: grades text-layer-empty by the empty-page ratio ($empty of $total)", ({ empty, total, severity, profile }) => {
    const result = assessSource(input(pages(total, (n) => (n <= empty ? emptyPage(n) : page(n)))))
    const found = finding(result, "text-layer-empty")

    expect(result.summary.textProfile).toBe(profile)
    expect(result.summary.pagesWithText).toBe(total - empty)
    if (severity === null) {
      expect(found).toBeUndefined()
      return
    }
    expect(found).toMatchObject({
      id: "text-layer-empty", severity,
      pageIds: pages(empty, (n) => n).map(pageId),
      params: { count: empty, total },
      recommendation: { type: "action", action: "get-text-pdf" },
    })
    expect(found?.evidence).toHaveLength(Math.min(empty, 50))
  })

  it("AC-2: counts a page as empty just below the text-layer minimum, and visible characters only", () => {
    const result = assessSource(input([
      page(1, { textChars: 19 }),
      page(2, { textChars: 20 }),
      // An OCR layer under a scan: mupdf returns the text, the reader never sees it.
      page(3, { textChars: 500, signals: { ...SIGNALS, totalGlyphs: 500, invisibleGlyphs: 500 } }),
      // Without signals the text counts as it is.
      page(4, { textChars: 500, signals: null }),
    ]))
    expect(finding(result, "text-layer-empty")?.pageIds).toEqual(["pg001", "pg003"])
  })

  it("counts letters by Unicode script and leaves digits and punctuation out", () => {
    expect(scriptHistogram("Hola, mundo 123! Привет")).toEqual({ Cyrl: 6, Latn: 9 })
    expect(scriptHistogram("مرحبا 漢字 かな カナ 한글")).toEqual({ Arab: 5, Hang: 2, Hani: 2, Hira: 2, Kana: 2 })
    expect(scriptHistogram("12 + 34 = 46.")).toEqual({})
  })

  it("reports script-mismatch when the text is in another script than the editing language", () => {
    const latin = (n: number) => page(n, { scripts: { Latn: 10 } })
    const mismatch = assessSource(input([latin(1), latin(2)], { settings: { ...input([]).settings, editingLanguage: "ar" } }))
    expect(finding(mismatch, "script-mismatch")).toMatchObject({
      id: "script-mismatch", severity: "warning", pageIds: [],
      params: { language: "ar", languageScript: "Arab", textScript: "Latn" },
      recommendation: { type: "setting", key: "editing_language" },
    })
    expect(finding(mismatch, "script-mismatch")?.recommendation).not.toHaveProperty("value")

    const settings = (editingLanguage: string | null) => ({ settings: { ...input([]).settings, editingLanguage } })
    // The same script, a language with a region, and a language that is not set.
    expect(finding(assessSource(input([latin(1), latin(2)], settings("es-UY"))), "script-mismatch")).toBeUndefined()
    expect(finding(assessSource(input([latin(1), latin(2)], settings(null))), "script-mismatch")).toBeUndefined()
    expect(finding(assessSource(input([latin(1), latin(2)], settings("not a language tag"))), "script-mismatch")).toBeUndefined()
    expect(finding(assessSource(input([latin(1), latin(2)], settings("und"))), "script-mismatch")).toBeUndefined()
    // An undetermined language has no script, whatever the text is written in. Arabic text
    // shows it: completed to its likeliest language, "und" would read as English.
    const arabic = [page(1, { scripts: { Arab: 800 } })]
    expect(finding(assessSource(input(arabic, settings("ar"))), "script-mismatch")).toBeUndefined()
    expect(finding(assessSource(input(arabic, settings("en"))), "script-mismatch")).toBeDefined()
    expect(finding(assessSource(input(arabic, settings("und"))), "script-mismatch")).toBeUndefined()
    expect(finding(assessSource(input(arabic, settings("UND"))), "script-mismatch")).toBeUndefined()
    expect(finding(assessSource(input(arabic, settings("und-Latn"))), "script-mismatch")).toBeUndefined()
    // Serbian is written in two scripts. A tag that names one of them accepts only that one.
    expect(finding(assessSource(input([latin(1), latin(2)], settings("sr"))), "script-mismatch")).toBeUndefined()
    expect(finding(assessSource(input([latin(1), latin(2)], settings("sr-Cyrl"))), "script-mismatch")).toMatchObject({ params: { languageScript: "Cyrl", textScript: "Latn" } })
    // Japanese is written in three scripts; none of them is a mismatch.
    const kana = [page(1, { scripts: { Hira: 300, Hani: 200, Kana: 50 } })]
    expect(finding(assessSource(input(kana, settings("ja"))), "script-mismatch")).toBeUndefined()
    // The scripts of one language count together: an English course for Japanese or Korean
    // pupils has more Latin letters than any single script of the language, and fewer than all of them.
    const japaneseCourse = [page(1, { scripts: { Hira: 300, Hani: 250, Kana: 50, Latn: 350 } })]
    expect(finding(assessSource(input(japaneseCourse, settings("ja"))), "script-mismatch")).toBeUndefined()
    const koreanCourse = [page(1, { scripts: { Hang: 300, Hani: 100, Latn: 320 } })]
    expect(finding(assessSource(input(koreanCourse, settings("ko"))), "script-mismatch")).toBeUndefined()
    // Still a mismatch when another script outnumbers them all together, and never on a tie.
    const mostlyLatin = [page(1, { scripts: { Hira: 100, Hani: 100, Kana: 50, Latn: 350 } })]
    expect(finding(assessSource(input(mostlyLatin, settings("ja"))), "script-mismatch")).toMatchObject({ params: { languageScript: "Jpan", textScript: "Latn" } })
    const tie = [page(1, { scripts: { Hira: 200, Hani: 150, Latn: 350 } })]
    expect(finding(assessSource(input(tie, settings("ja"))), "script-mismatch")).toBeUndefined()
    // The other script that is named is the largest one, whatever the page order.
    const twoOthers = [page(1, { scripts: { Cyrl: 300, Hira: 100 } }), page(2, { scripts: { Latn: 400 } })]
    expect(finding(assessSource(input(twoOthers, settings("ja"))), "script-mismatch")).toMatchObject({ params: { textScript: "Latn" } })
    expect(finding(assessSource(input([...twoOthers].reverse(), settings("ja"))), "script-mismatch")).toMatchObject({ params: { textScript: "Latn" } })
    // Text in a script the histogram does not name says nothing about the language: Ol Chiki with Santali.
    const unnamed = [page(1, { scripts: { Zzzz: 800 } })]
    expect(finding(assessSource(input(unnamed, settings("sat"))), "script-mismatch")).toBeUndefined()
    expect(finding(assessSource(input(unnamed, settings("en"))), "script-mismatch")).toBeUndefined()
    // Too few letters to name a dominant script: one short Latin line in a scanned Arabic book.
    const sparse = [emptyPage(1, { textChars: 19, scripts: { Latn: SOURCE_THRESHOLDS.scriptMinLetters - 1 } })]
    expect(finding(assessSource(input(sparse, settings("ar"))), "script-mismatch")).toBeUndefined()
    const enough = [emptyPage(1, { textChars: 20, scripts: { Latn: SOURCE_THRESHOLDS.scriptMinLetters } })]
    expect(finding(assessSource(input(enough, settings("ar"))), "script-mismatch")).toBeDefined()
  })
})

describe("assessSource: page types", () => {
  it("AC-23: reports mixed-page-types only when digital and scanned pages coexist", () => {
    // Half the book is image-only pages: the book itself corroborates the scans.
    const twoKinds = assessSource(input(pages(10, (n) => (n <= 5 ? page(n) : imageOnlyPage(n)))))
    expect(finding(twoKinds, "mixed-page-types")).toMatchObject({
      id: "mixed-page-types", severity: "warning",
      pageIds: ["pg006", "pg007", "pg008", "pg009", "pg010"],
      params: { digital: 5, scanned: 5 },
      recommendation: { type: "action", action: "get-text-pdf" },
    })
    expect(twoKinds.pages.map((item) => item.pageType)).toEqual([...Array(5).fill("digital"), ...Array(5).fill("scanned")])

    // All digital, all scanned.
    expect(finding(assessSource(input(pages(10, (n) => page(n)))), "mixed-page-types")).toBeUndefined()
    const allScanned = assessSource(input(pages(10, (n) => imageOnlyPage(n))))
    expect(finding(allScanned, "mixed-page-types")).toBeUndefined()
    expect(allScanned.pages.every((item) => item.pageType === "scanned")).toBe(true)

    // A digital book with 10 % full-bleed photo pages and no OCR layer: the photos stay digital.
    const photos = assessSource(input(pages(20, (n) => (n <= 2 ? imageOnlyPage(n) : page(n)))))
    expect(finding(photos, "mixed-page-types")).toBeUndefined()
    expect(photos.pages.every((item) => item.pageType === "digital")).toBe(true)
  })

  it("corroborates a scanned page by its hidden OCR layer or by a scanner producer", () => {
    // Half the glyphs are invisible, and what stays visible is under the text-layer minimum.
    const ocr = { ...SIGNALS, totalGlyphs: 400, invisibleGlyphs: 200 }
    const withOcr = assessSource(input(pages(20, (n) => (n <= 2 ? imageOnlyPage(n, { textChars: 210, signals: ocr }) : page(n)))))
    expect(withOcr.pages.slice(0, 3).map((item) => item.pageType)).toEqual(["scanned", "scanned", "digital"])
    expect(finding(withOcr, "mixed-page-types")).toMatchObject({ severity: "warning", params: { digital: 18, scanned: 2 } })

    // Just under half the glyphs invisible is not an OCR layer.
    const faint = { ...SIGNALS, totalGlyphs: 400, invisibleGlyphs: 199 }
    const withoutOcr = assessSource(input(pages(20, (n) => (n <= 2 ? imageOnlyPage(n, { textChars: 210, signals: faint }) : page(n)))))
    expect(withoutOcr.pages[0].pageType).toBe("digital")

    const scanner = input(pages(20, (n) => (n <= 2 ? imageOnlyPage(n) : page(n))))
    scanner.pdf.producerFamily = "scanner"
    expect(assessSource(scanner).pages.slice(0, 2).map((item) => item.pageType)).toEqual(["scanned", "scanned"])
  })

  it("grades a small scanned minority as info", () => {
    const ocr = { ...SIGNALS, totalGlyphs: 400, invisibleGlyphs: 400 }
    const book = (scanned: number) => assessSource(input(pages(100, (n) => (n <= scanned ? imageOnlyPage(n, { textChars: 400, signals: ocr }) : page(n)))))
    expect(finding(book(4), "mixed-page-types")).toMatchObject({ severity: "info", params: { digital: 96, scanned: 4 } })
    expect(finding(book(5), "mixed-page-types")).toMatchObject({ severity: "warning" })
  })

  it("grades a small digital minority as info: the smaller of the two counts decides", () => {
    const scannedBook = (digitalPages: number) => {
      const book = input(pages(100, (n) => (n <= digitalPages ? page(n) : imageOnlyPage(n))))
      book.pdf.producerFamily = "scanner"
      return finding(assessSource(book), "mixed-page-types")
    }
    expect(scannedBook(1)).toMatchObject({ severity: "info", params: { digital: 1, scanned: 99 } })
    expect(scannedBook(4)).toMatchObject({ severity: "info" })
    expect(scannedBook(5)).toMatchObject({ severity: "warning", params: { digital: 5, scanned: 95 } })
  })

  it("measures a raster by the part of it that is on the page", () => {
    const offPage = (x: number): AssessmentImage => ({ ...raster("pg001_im001", 1), bounds: { x, y: 0, width: PAGE_WIDTH * 1.2, height: PAGE_HEIGHT } })
    const typeOf = (image: AssessmentImage) => {
      const book = input([emptyPage(1, { images: [image] })])
      book.pdf.producerFamily = "scanner"
      return assessSource(book).pages[0].pageType
    }
    // Larger than the page and placed over it: a whole-page raster, so a scan.
    expect(typeOf(offPage(-PAGE_WIDTH * 0.1))).toBe("scanned")
    // The same raster with half the page width off the left edge covers 70 % of the page.
    expect(typeOf(offPage(-PAGE_WIDTH * 0.5))).toBe("digital")
  })

  it("types a picture-book page as mixed and an inkless page as blank", () => {
    const result = assessSource(input([
      // A whole-page raster with live text on it.
      page(1, { images: [raster("pg001_im001", 1)] }),
      // No ink, no text, no raster.
      emptyPage(2, { signals: { ...SIGNALS, inkFraction: 0.0009 } }),
      // The same page at the ink threshold, and with a raster on it.
      emptyPage(3, { signals: { ...SIGNALS, inkFraction: 0.001 } }),
      emptyPage(4, { signals: { ...SIGNALS, inkFraction: 0 }, images: [picture("pg004_im001", "a")] }),
      // Without signals a blank page reads as digital.
      emptyPage(5, { signals: null }),
    ]))
    expect(result.pages.map((item) => item.pageType)).toEqual(["mixed", "blank", "digital", "digital", "digital"])
  })

  it("does not count a page that may be blank as digital when the extractor recorded no signals", () => {
    // A scanned book extracted before the signals pass: nine scans and one empty page.
    const noSignals = (n: number) => (n <= 9 ? imageOnlyPage(n, { signals: null }) : emptyPage(n, { signals: null }))
    const scannedBook = input(pages(10, noSignals))
    scannedBook.pdf.producerFamily = "scanner"
    const result = assessSource(scannedBook)
    // The empty page still reads as digital, and it is not what makes the book mixed.
    expect(result.pages[9].pageType).toBe("digital")
    expect(finding(result, "mixed-page-types")).toBeUndefined()
    expect(result.summary.incomplete).toContainEqual({ kind: "mixed-page-types", reason: "no-signals", pageIds: pages(10, (n) => pageId(n)) })

    // With signals the same empty page has ink and is a digital page: the book is mixed.
    const withInk = input(pages(10, (n) => (n <= 9 ? imageOnlyPage(n) : emptyPage(n))))
    withInk.pdf.producerFamily = "scanner"
    expect(finding(assessSource(withInk), "mixed-page-types")).toMatchObject({ params: { digital: 1, scanned: 9 } })

    // Without signals a page with text is digital beyond doubt, and it alone is counted.
    const withText = input(pages(11, (n) => (n === 11 ? page(n, { signals: null }) : noSignals(n))))
    withText.pdf.producerFamily = "scanner"
    expect(finding(assessSource(withText), "mixed-page-types")).toMatchObject({ params: { digital: 1, scanned: 9 } })

    // An empty page that paints an image is not blank either.
    const withImage = input(pages(10, (n) => (n <= 9 ? noSignals(n) : emptyPage(n, { signals: null, counters: { vectorShapes: 0, imageShapes: 1 } }))))
    withImage.pdf.producerFamily = "scanner"
    expect(finding(assessSource(withImage), "mixed-page-types")).toMatchObject({ params: { digital: 1, scanned: 9 } })
  })
})

describe("assessSource: figure and document rules", () => {
  it("AC-5: reports whole-page-figure at 85 % page coverage", () => {
    const withPlate = (n: number, share: number) => page(n, { images: [raster(`${pageId(n)}_im001`, share)], textBlocks: [] })
    const book = (platePages: number, total: number, share = 0.85) =>
      assessSource(input(pages(total, (n) => (n <= platePages ? withPlate(n, share) : page(n)))))

    // 25 % of the pages: a warning. Below that: info. None: no finding.
    expect(finding(book(5, 20), "whole-page-figure")).toMatchObject({
      id: "whole-page-figure", severity: "warning",
      pageIds: ["pg001", "pg002", "pg003", "pg004", "pg005"],
      params: { count: 5, total: 20, liveTextOverlap: 0 },
    })
    expect(finding(book(4, 20), "whole-page-figure")).toMatchObject({ severity: "info", params: { count: 4 } })
    expect(finding(book(0, 20), "whole-page-figure")).toBeUndefined()
    // Just under 85 % of the page is not a whole-page figure.
    expect(finding(book(5, 20, 0.849), "whole-page-figure")).toBeUndefined()
    // A vector render of the same size is not a raster placement.
    const vector = input([page(1, { images: [{ ...raster("pg001_im001", 1), renderMethod: "vector" }] })])
    expect(finding(assessSource(vector), "whole-page-figure")).toBeUndefined()
  })

  it("AC-5: recommends segmentation for plates and figure cleanup for art with live text", () => {
    const plate = (n: number) => emptyPage(n, { images: [raster(`${pageId(n)}_im001`, 1)] })
    const art = (n: number) => page(n, { images: [raster(`${pageId(n)}_im001`, 1)] })
    const settings = (segmentationEnabled: boolean) => ({ settings: { ...input([]).settings, segmentationEnabled } })

    const plates = assessSource(input([plate(1), plate(2), page(3)]))
    expect(finding(plates, "whole-page-figure")).toMatchObject({
      params: { liveTextOverlap: 0 },
      recommendation: { type: "setting", key: "image_filters.segmentation", value: true },
    })
    // Segmentation is already on: nothing left to switch.
    expect(finding(assessSource(input([plate(1), plate(2), page(3)], settings(true))), "whole-page-figure")?.recommendation)
      .toEqual({ type: "action", action: "figure-cleanup" })
    // A picture book: live text sits on the art.
    const pictureBook = assessSource(input([art(1), art(2), plate(3)]))
    expect(finding(pictureBook, "whole-page-figure")).toMatchObject({
      params: { count: 3, liveTextOverlap: 2 },
      recommendation: { type: "action", action: "figure-cleanup" },
    })
    // Text beside the raster does not sit on it.
    const beside = page(1, { images: [raster("pg001_im001", 0.9)], textBlocks: [{ x: 50, y: 790, chars: 900 }] })
    expect(finding(assessSource(input([beside])), "whole-page-figure")).toMatchObject({ params: { liveTextOverlap: 0 } })
  })

  /** `total` images in the book, `copies` of them one hash on as many pages. */
  function bookWithCopies(total: number, copies: number): SourceAssessmentInput {
    return input(pages(total, (n) => page(n, { images: [picture(`${pageId(n)}_im001`, n <= copies ? "shared" : `unique-${n}`)] })))
  }

  it("AC-6: reports duplicate-images at 10 % shared hashes", () => {
    // One hash on three pages: two copies beyond the first, of 20 images.
    expect(finding(assessSource(bookWithCopies(20, 3)), "duplicate-images")).toMatchObject({
      id: "duplicate-images", severity: "info",
      pageIds: ["pg001", "pg002", "pg003"],
      params: { duplicates: 2, extracted: 20 },
      recommendation: { type: "action", action: "none" },
    })
    expect(finding(assessSource(bookWithCopies(21, 3)), "duplicate-images")).toBeUndefined()
    // 20 % and above is a warning.
    expect(finding(assessSource(bookWithCopies(10, 3)), "duplicate-images")).toMatchObject({ severity: "warning", params: { duplicates: 2, extracted: 10 } })
    expect(finding(assessSource(bookWithCopies(11, 3)), "duplicate-images")).toMatchObject({ severity: "info" })
    // A hash on two pages only is not shared widely enough to count.
    expect(finding(assessSource(bookWithCopies(4, 2)), "duplicate-images")).toBeUndefined()
    // Three copies on one page are not shared across pages.
    const samePage = input([page(1, { images: [picture("pg001_im001", "a"), picture("pg001_im002", "a"), picture("pg001_im003", "a")] })])
    expect(finding(assessSource(samePage), "duplicate-images")).toBeUndefined()
    // Images without a hash are extracted images, never copies.
    const noHash = input(pages(3, (n) => page(n, { images: [{ ...picture(`${pageId(n)}_im001`, ""), hash: null }] })))
    expect(finding(assessSource(noHash), "duplicate-images")).toBeUndefined()
  })

  it("AC-37: duplicate-images membership ignores later pruning", () => {
    // One hash on three pages and no figure ids: the two later copies are counted. The input
    // holds extraction evidence only and no classification, so a later pass that prunes a
    // copy has nothing here to change.
    const plain = assessSource(bookWithCopies(3, 3))
    expect(finding(plain, "duplicate-images")).toMatchObject({ severity: "warning", params: { duplicates: 2, extracted: 3 }, pageIds: ["pg001", "pg002", "pg003"] })

    // An image the extraction debug ties to a figure is left out: as the figure's own
    // image, and as a raster the figure covers.
    const figure = (imageId: string, covered: string[] = []) =>
      [{ imageId, groupIndex: 0, bounds: null, renderMethod: "page-crop" as const, coveredRasterImageIds: covered }]
    const book = bookWithCopies(4, 4)
    book.pages[0].figures = figure("pg001_im001")
    book.pages[1].figures = figure("pg002_gr001", ["pg002_im001"])
    const result = assessSource(book)
    // Two of the four copies are left: one hash on two pages is no longer shared widely enough.
    expect(finding(result, "duplicate-images")).toBeUndefined()

    const five = bookWithCopies(5, 5)
    five.pages[0].figures = figure("pg001_im001")
    expect(finding(assessSource(five), "duplicate-images")).toMatchObject({
      params: { duplicates: 3, extracted: 5 }, pageIds: ["pg002", "pg003", "pg004", "pg005"],
    })
  })

  it("AC-8: reports spreads-unmarked only with suggestions and spread mode off", () => {
    const suggestions = [{ lead: 4, confidence: 0.8 }, { lead: 2, confidence: 0.9 }]
    const book = (spreadMode: boolean, spreadSuggestions = suggestions) =>
      assessSource(input(pages(6, (n) => page(n)), { spreadSuggestions, settings: { ...input([]).settings, spreadMode } }))

    expect(finding(book(false), "spreads-unmarked")).toMatchObject({
      id: "spreads-unmarked", severity: "info",
      pageIds: ["pg002", "pg003", "pg004", "pg005"],
      params: { leads: [2, 4] },
      recommendation: { type: "action", action: "mark-spreads", params: { leads: [2, 4] } },
    })
    expect(finding(book(true), "spreads-unmarked")).toBeUndefined()
    expect(finding(book(false, []), "spreads-unmarked")).toBeUndefined()
    expect(finding(book(true, []), "spreads-unmarked")).toBeUndefined()
  })

  it("reports book-scale above 300 pages or 500 megapixels of raster data", () => {
    const small = (n: number) => page(n, { textBlocks: [] })
    expect(finding(assessSource(input(pages(300, small))), "book-scale")).toBeUndefined()
    expect(finding(assessSource(input(pages(301, small))), "book-scale")).toMatchObject({
      id: "book-scale", severity: "warning", pageIds: [], params: { pages: 301, megapixels: 0 },
      recommendation: { type: "action", action: "none" },
    })

    // 25 megapixels per raster.
    const big = (imageId: string): AssessmentImage => ({ ...picture(imageId, imageId), nativeWidth: 5000, nativeHeight: 5000 })
    const heavy = (count: number) => input([page(1, { images: Array.from({ length: count }, (_, index) => big(`pg001_im${index}`)) })])
    expect(finding(assessSource(heavy(20)), "book-scale")).toBeUndefined()
    expect(finding(assessSource(heavy(21)), "book-scale")).toMatchObject({ params: { pages: 1, megapixels: 525 } })
  })

  it("reports shape-flood per page above 1,500 vector shapes or 60 rasters", () => {
    const flood = (vectorShapes: number, imageShapes: number) =>
      assessSource(input([page(1), page(2, { counters: { vectorShapes, imageShapes } })]))

    expect(finding(flood(1500, 60), "shape-flood")).toBeUndefined()
    expect(finding(flood(1501, 0), "shape-flood")).toMatchObject({
      id: "shape-flood:pg002", severity: "info", pageIds: ["pg002"], params: { shapes: 1501, rasters: 0 },
      evidence: [{ pageId: "pg002" }], recommendation: { type: "action", action: "none" },
    })
    expect(finding(flood(0, 61), "shape-flood")).toMatchObject({ params: { shapes: 0, rasters: 61 } })
  })
})

describe("assessSource: figure-geometry rules", () => {
  const BODY = "pg001_im001"
  const OVERLAY = "pg001_im002"
  /** A picture with a smaller raster inside it: one overlay pair. */
  const body = (overrides: Partial<AssessmentImage> = {}) => placed(BODY, 100, 100, 300, 300, overrides)
  const overlay = (overrides: Partial<AssessmentImage> = {}) => placed(OVERLAY, 150, 150, 100, 100, overrides)
  const withMode = (figureExtractionMode: "off" | "auto" | "all"): Partial<SourceAssessmentInput> =>
    ({ settings: { ...input([]).settings, figureExtractionMode } })
  const figure = (imageId: string, groupIndex: number, overrides: Partial<AssessmentFigure> = {}): AssessmentFigure =>
    ({ imageId, groupIndex, bounds: { x: 100, y: 100, width: 300, height: 300 }, renderMethod: "vector", coveredRasterImageIds: [], ...overrides })
  const TURN_ON = { type: "setting", key: "figure_extraction_mode", value: "auto" }
  const CLEAN_UP = { type: "action", action: "figure-cleanup" }

  it("AC-3: reports raster-overlay-split for nested rasters with mode-aware severity", () => {
    const assess = (mode: "off" | "auto" | "all", overrides: Partial<PageAssessmentInput> = {}) =>
      finding(assessSource(input([page(1, { images: [body(), overlay()], ...overrides })], withMode(mode))), "raster-overlay-split")

    // Figure extraction off: the fix is to turn it on.
    expect(assess("off")).toEqual({
      id: "raster-overlay-split:pg001", kind: "raster-overlay-split", severity: "warning", pageIds: ["pg001"],
      params: { pairs: 1, hidden: 0, mode: "off" },
      evidence: [{ pageId: "pg001", imageId: BODY }, { pageId: "pg001", imageId: OVERLAY }],
      recommendation: TURN_ON,
    })
    // On: a pair that grouping merged is no finding, whichever raster the group holds.
    for (const covered of [BODY, OVERLAY]) {
      const merged = { figures: [figure("pg001_im003", 0, { renderMethod: "raster", coveredRasterImageIds: [covered] })] }
      expect(assess("auto", merged)).toBeUndefined()
    }
    // On: a pair left apart is still a warning, and the fix is figure cleanup.
    expect(assess("auto")).toMatchObject({ severity: "warning", params: { pairs: 1, mode: "auto" }, recommendation: CLEAN_UP })
    expect(assess("all")).toMatchObject({ severity: "warning", params: { mode: "all" }, recommendation: CLEAN_UP })

    // An overlay painted before an opaque body is hidden under it: critical.
    const opaque: SourcePageSignals = { ...SIGNALS, rasters: [rasterSignal(BODY), rasterSignal(OVERLAY)] }
    const stacked = (bodyOverrides: Partial<AssessmentImage> = {}, signals: SourcePageSignals | null = opaque, overlayOrder: number | null = 1) =>
      finding(assessSource(input([page(1, {
        signals, images: [body({ paintOrder: 2, ...bodyOverrides }), overlay({ paintOrder: overlayOrder })],
      })])), "raster-overlay-split")
    expect(stacked()).toMatchObject({ severity: "critical", params: { pairs: 1, hidden: 1 } })

    const warning = { severity: "warning", params: { pairs: 1, hidden: 0 } }
    // The overlay is painted after the body: it shows.
    expect(stacked({}, opaque, 3)).toMatchObject(warning)
    // The body lets what is under it show through.
    expect(stacked({ clipped: true })).toMatchObject(warning)
    expect(stacked({ opacity: 0.5 })).toMatchObject(warning)
    expect(stacked({ blendMode: "multiply" })).toMatchObject(warning)
    expect(stacked({}, { ...SIGNALS, rasters: [rasterSignal(BODY, { softMask: true }), rasterSignal(OVERLAY)] })).toMatchObject(warning)
    expect(stacked({}, { ...SIGNALS, rasters: [rasterSignal(BODY, { imageMask: true }), rasterSignal(OVERLAY)] })).toMatchObject(warning)
    // A pair without a paint order, or a body whose masks nobody recorded, is never critical.
    expect(stacked({ paintOrder: null })).toMatchObject(warning)
    expect(stacked({}, opaque, null)).toMatchObject(warning)
    expect(stacked({}, null)).toMatchObject(warning)
    expect(stacked({}, { ...SIGNALS, rasters: [rasterSignal(OVERLAY)] })).toMatchObject(warning)
  })

  it("reports raster-overlay-split at 80 % inside, half the area and a body under 85 % of the page", () => {
    const pair = (a: AssessmentImage, b: AssessmentImage) =>
      finding(assessSource(input([page(1, { images: [a, b] })])), "raster-overlay-split")

    // 80 of the overlay's 100 points lie inside the body; one point less is not enough.
    expect(pair(body(), placed(OVERLAY, 320, 150, 100, 100))).toBeDefined()
    expect(pair(body(), placed(OVERLAY, 321, 150, 100, 100))).toBeUndefined()
    // Half the body's area is still an overlay; more is two pictures that overlap.
    const wide = placed(BODY, 100, 100, 200, 100)
    expect(pair(wide, placed(OVERLAY, 100, 100, 100, 100))).toBeDefined()
    expect(pair(wide, placed(OVERLAY, 100, 100, 101, 100))).toBeUndefined()
    // A raster that covers the page is a plate (whole-page-figure), not a body.
    const small = placed(OVERLAY, 50, 50, 100, 100)
    expect(pair(placed(BODY, 0, 0, PAGE_WIDTH, PAGE_HEIGHT * 0.85 - 1), small)).toBeDefined()
    expect(pair(placed(BODY, 0, 0, PAGE_WIDTH, PAGE_HEIGHT * 0.85), small)).toBeUndefined()
    // A vector render and an image nobody placed are not raster placements.
    expect(pair(body({ renderMethod: "vector" }), overlay())).toBeUndefined()
    expect(pair(body(), overlay({ bounds: null }))).toBeUndefined()
  })

  it("skips a pair whose body is a strip thinner than 20 points, but not a thin overlay on a picture", () => {
    const opaque: SourcePageSignals = { ...SIGNALS, rasters: [rasterSignal(BODY), rasterSignal(OVERLAY)] }
    const pair = (a: AssessmentImage, b: AssessmentImage) =>
      finding(assessSource(input([page(1, { signals: opaque, images: [a, b] })])), "raster-overlay-split")
    const thin = (height: number) => placed(BODY, 100, 100, 400, height, { paintOrder: 2 })

    // A print colour bar or gradient band: a strip with a thinner strip under it is decoration.
    expect(pair(thin(19.9), placed(OVERLAY, 150, 100, 100, 9, { paintOrder: 1 }))).toBeUndefined()
    // A strip that is turned on its side is a strip too.
    expect(pair(placed(BODY, 100, 100, 19, 400, { paintOrder: 2 }), placed(OVERLAY, 100, 150, 9, 100, { paintOrder: 1 }))).toBeUndefined()
    // From 20 points the body is a picture, and the pair is reported as before.
    expect(pair(thin(20), placed(OVERLAY, 150, 100, 100, 9, { paintOrder: 1 }))).toMatchObject({ severity: "critical" })
    // A thin piece of a picture (a mascot's cap drawn under it) is still a split picture.
    expect(pair(body({ paintOrder: 2 }), placed(OVERLAY, 150, 150, 100, 9, { paintOrder: 1 }))).toMatchObject({ severity: "critical" })
  })

  describe("raster-overlay-split measures what a clip lets show", () => {
    const opaque: SourcePageSignals = { ...SIGNALS, rasters: [rasterSignal(BODY), rasterSignal(OVERLAY)] }
    const pair = (a: AssessmentImage, b: AssessmentImage, overrides: Partial<PageAssessmentInput> = {}) =>
      finding(assessSource(input([page(1, { signals: opaque, images: [a, b], ...overrides })])), "raster-overlay-split")
    const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })
    /** A photo placed larger than its frame: 470 × 332 points, of which the frame shows 140 × 127. */
    const framed = (overrides: Partial<AssessmentImage> = {}) =>
      placed(BODY, 100, 100, 470, 332, { clipped: true, clipBounds: box(100, 100, 140, 127), ...overrides })
    const warning = { severity: "warning", params: { pairs: 1, hidden: 0 } }

    it("AC-3: a raster outside the body's frame is a separate picture, one inside it is an overlay", () => {
      // Inside the placement box, outside what the frame shows: two pictures side by side.
      expect(pair(framed(), placed(OVERLAY, 400, 120, 80, 80))).toBeUndefined()
      // Inside the frame: an overlay.
      expect(pair(framed(), placed(OVERLAY, 120, 120, 50, 50))).toMatchObject(warning)
    })

    it("AC-3: a clipped body never hides its overlay, also when its clip box covers it", () => {
      // The clip box is the bounding box of the clip path. A round or irregular clip
      // paints less than its box, so the box does not prove the overlay is covered.
      const under = placed(OVERLAY, 120, 120, 50, 50, { paintOrder: 1 })
      expect(pair(framed({ paintOrder: 2 }), under)).toMatchObject(warning)
      // The same pair with an unclipped body is hidden: critical.
      expect(pair(placed(BODY, 100, 100, 140, 127, { paintOrder: 2 }), under)).toMatchObject({ severity: "critical", params: { pairs: 1, hidden: 1 } })
    })

    it("takes the 80 % and half-area tests from the visible boxes", () => {
      // The frame shows x 100 to 300 of a 300-point placement.
      const half = (overrides: Partial<AssessmentImage> = {}) =>
        placed(BODY, 100, 100, 300, 300, { clipped: true, clipBounds: box(100, 100, 200, 300), ...overrides })
      // 80 of the overlay's 100 points lie inside the frame; one point less is not enough.
      expect(pair(half(), placed(OVERLAY, 220, 150, 100, 100))).toBeDefined()
      expect(pair(half(), placed(OVERLAY, 221, 150, 100, 100))).toBeUndefined()
      // Half the visible area (200 × 100) is still an overlay; more is not.
      const band = placed(BODY, 100, 100, 400, 100, { clipped: true, clipBounds: box(100, 100, 200, 100) })
      expect(pair(band, placed(OVERLAY, 100, 100, 100, 100))).toBeDefined()
      expect(pair(band, placed(OVERLAY, 100, 100, 101, 100))).toBeUndefined()
    })

    it("measures a clipped overlay by what its own clip shows", () => {
      // Placed larger than half the body, but its frame shows a small part inside the body.
      const shown = placed(OVERLAY, 150, 150, 280, 280, { clipped: true, clipBounds: box(150, 150, 100, 100) })
      expect(pair(body(), shown)).toMatchObject(warning)
      // Placed inside the body, but its frame shows the part that lies outside it.
      const outside = placed(OVERLAY, 300, 150, 200, 100, { clipped: true, clipBounds: box(420, 150, 80, 100) })
      expect(pair(body(), outside)).toBeUndefined()
    })

    it("takes the strip and page-plate tests from the visible box of the body", () => {
      // A tall placement of which the frame shows a band under 20 points: a strip.
      const strip = placed(BODY, 100, 100, 400, 300, { clipped: true, clipBounds: box(100, 100, 400, 19.9) })
      expect(pair(strip, placed(OVERLAY, 150, 100, 100, 9))).toBeUndefined()
      // A placement that covers the page, of which the frame shows a picture: not a plate.
      const plate = placed(BODY, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { clipped: true, clipBounds: box(100, 100, 300, 300) })
      expect(pair(plate, overlay())).toMatchObject(warning)
    })

    it("skips a raster of which nothing shows", () => {
      // The clip lies beside the placement: the body paints nothing.
      const gone = placed(BODY, 100, 100, 300, 300, { clipped: true, clipBounds: box(500, 500, 50, 50) })
      expect(pair(gone, overlay())).toBeUndefined()
      // The same for the overlay.
      expect(pair(body(), overlay({ clipped: true, clipBounds: box(500, 500, 50, 50) }))).toBeUndefined()
      // A clip box with zero width or height, as extraction stores for a point or an axis-parallel line: the same.
      expect(pair(body({ clipped: true, clipBounds: box(100, 100, 0, 300) }), overlay())).toBeUndefined()
      expect(pair(body(), overlay({ clipped: true, clipBounds: box(160, 160, 0, 0) }))).toBeUndefined()
      // A raster that lies off the page shows nothing either.
      expect(pair(body(), placed(OVERLAY, -200, 150, 100, 100))).toBeUndefined()
    })

    it("takes a clip as empty only when its box has no width or no height", () => {
      const clippedBy = (d: string) => ({ clipped: true, clipBounds: clipPathBounds(d) })
      // Proof that nothing shows: every point of the path lies on one horizontal or
      // vertical line, or on one point. Whatever the path fills lies inside its box,
      // and that box has no area.
      for (const d of ["M160 160L160 160Z", "M160 150L160 250L160 200Z", "M150 160L250 160Z", "M150 160C180 160 220 160 250 160Z"]) {
        expect(pair(body(), overlay(clippedBy(d))), d).toBeUndefined()
        expect(pair(body(clippedBy(d)), overlay()), d).toBeUndefined()
      }
      // Not proof: a diagonal line encloses nothing, but its box has area. The rule
      // does not work out what a path fills, so this raster keeps its box and its pair.
      expect(clipPathBounds("M150 150L250 250Z")).toEqual({ x: 150, y: 150, width: 100, height: 100 })
      expect(pair(body(), overlay(clippedBy("M150 150L250 250Z")))).toMatchObject(warning)
      // The same for a path that crosses itself (a bow tie): its two halves cancel in
      // a signed area, and it still fills both of them.
      const bowTie = "M150 150L250 250L250 150L150 250Z"
      expect(pair(body(), overlay(clippedBy(bowTie)))).toMatchObject(warning)
      expect(pair(body(clippedBy("M100 100L400 400L400 100L100 400Z")), overlay())).toMatchObject(warning)
      // And for a sliver: thin is not empty.
      expect(pair(body(), overlay(clippedBy("M150 150L250 150L250 150.2L150 150.2Z")))).toMatchObject(warning)
      // A path that cannot be read is not an empty clip: the raster keeps its placement.
      expect(clipPathBounds("M150 150H250")).toBeNull()
      expect(pair(body(), overlay(clippedBy("M150 150H250")))).toMatchObject(warning)
    })

    it("counts only the part of a raster that is on the page", () => {
      // 50 of the overlay's 150 points are on the page, and all of them are on the body.
      const edge = placed(BODY, 0, 100, 300, 300)
      expect(pair(edge, placed(OVERLAY, -100, 150, 150, 100))).toMatchObject(warning)
    })

    it("falls back to the placement when a clip's box is missing or unusable, and never grades it critical", () => {
      const under = overlay({ paintOrder: 1 })
      const unusable = [null, box(100, 100, 300, -5), box(Number.NaN, 100, 300, 300), box(100, 100, Number.POSITIVE_INFINITY, 300)]
      for (const clipBounds of unusable) {
        // Still a clipped body: a warning from its placement, never a hidden pair.
        expect(pair(body({ paintOrder: 2, clipped: true, clipBounds }), under)).toMatchObject(warning)
      }
      // And still layered artwork.
      const result = assessSource(input([page(1, { signals: opaque, images: [body({ clipped: true, clipBounds: null }), overlay()] })]))
      expect(finding(result, "layered-artwork")).toMatchObject({ params: { clip: 1 } })
    })

    it("reads the box of a stored clip path, and nothing from a path it cannot read", () => {
      // A rectangle, as the extractor writes it.
      expect(clipPathBounds("M100 100L240 100L240 227L100 227Z")).toEqual({ x: 100, y: 100, width: 140, height: 127 })
      // A curve counts with its control points: the box may be wider than the curve, never narrower.
      expect(clipPathBounds("M10.5 20C10.5 5 40 5 40 20C40 35 10.5 35 10.5 20Z")).toEqual({ x: 10.5, y: 5, width: 29.5, height: 30 })
      // Two subpaths: one box around both.
      expect(clipPathBounds("M0 0L10 0L10 10ZM50 50L60 50L60 70Z")).toEqual({ x: 0, y: 0, width: 60, height: 70 })
      // Negative coordinates, for a clip that starts off the page.
      expect(clipPathBounds("M-5 -5L5 -5L5 5L-5 5Z")).toEqual({ x: -5, y: -5, width: 10, height: 10 })
      // Not a path this reads: empty, a relative or unknown command, a wrong number of values, text.
      for (const d of ["", "Z", "m0 0l10 0l0 10z", "M0 0H10V10Z", "M0 0L10", "M0 0L10 ten", "junk", "0 0L10 10", "M0 0A5 5 0 0 1 10 10Z"]) {
        expect(clipPathBounds(d), d).toBeNull()
      }
      // A path that encloses nothing is read, and its box has no area: that clip shows nothing.
      expect(clipPathBounds("M5 5L5 5Z")).toEqual({ x: 5, y: 5, width: 0, height: 0 })
      expect(clipPathBounds("M1142.67 487.01L1142.67 462.7L1142.67 462.7Z")).toMatchObject({ width: 0 })
    })

    it("reads a clip box only on a clipped raster", () => {
      // A box left on an unclipped raster changes nothing: the pair is hidden as before.
      const stray = body({ paintOrder: 2, clipped: false, clipBounds: box(500, 500, 50, 50) })
      expect(pair(stray, overlay({ paintOrder: 1 }))).toMatchObject({ severity: "critical" })
    })

    it("leaves the other figure rules on the placement", () => {
      // Two halves of one picture, each clipped to a small frame: still tiles by their placement.
      const left = placed("pg001_im001", 100, 100, 100, 100, { clipped: true, clipBounds: box(100, 100, 10, 10) })
      const right = placed("pg001_im002", 200, 100, 100, 100, { clipped: true, clipBounds: box(200, 100, 10, 10) })
      const result = assessSource(input([page(1, { images: [left, right] })]))
      expect(finding(result, "raster-tiles")).toMatchObject({ params: { tiles: 2 } })
    })
  })

  it("reports one raster-overlay-split finding per page, the hidden pairs first", () => {
    const second = placed("pg001_im003", 250, 250, 100, 100, { paintOrder: 1 })
    const signals: SourcePageSignals = { ...SIGNALS, rasters: [BODY, OVERLAY, "pg001_im003"].map((id) => rasterSignal(id)) }
    const images = [body({ paintOrder: 2 }), overlay({ paintOrder: 3 }), second]
    const result = assessSource(input([page(1, { signals, images }), page(2, { images: [placed("pg002_im001", 100, 100, 300, 300), placed("pg002_im002", 150, 150, 100, 100)] })]))

    const overlays = result.findings.filter((item) => item.kind === "raster-overlay-split")
    expect(overlays.map((item) => item.id)).toEqual(["raster-overlay-split:pg001", "raster-overlay-split:pg002"])
    expect(overlays[0]).toMatchObject({
      severity: "critical", params: { pairs: 2, hidden: 1 },
      evidence: [{ pageId: "pg001", imageId: BODY }, { pageId: "pg001", imageId: "pg001_im003" }, { pageId: "pg001", imageId: OVERLAY }],
    })
    expect(result.summary.readiness).toBe("poor")
    expect(result.pages[0]).toMatchObject({ kinds: ["raster-overlay-split"], severity: "critical" })
    // The order extraction listed the images in changes nothing.
    expect(assessSource(input([page(1, { signals, images: [...images].reverse() })])).findings[0]).toEqual(overlays[0])
  })

  it("AC-19: reports raster-tiles for abutting rasters that union to a rectangle", () => {
    const tiles = (images: AssessmentImage[], overrides: Partial<PageAssessmentInput> = {}, mode: "off" | "auto" | "all" = "auto") =>
      finding(assessSource(input([page(1, { images, ...overrides })], withMode(mode))), "raster-tiles")
    const tile = (n: number, x: number, y: number, overrides: Partial<AssessmentImage> & { ppi?: number } = {}) =>
      placed(`pg001_im00${n}`, x, y, 100, 100, overrides)
    // Two by two, half a point apart.
    const grid = [tile(1, 100, 100), tile(2, 200.5, 100), tile(3, 100, 200.5), tile(4, 200.5, 200.5)]

    expect(tiles(grid)).toEqual({
      id: "raster-tiles:pg001", kind: "raster-tiles", severity: "warning", pageIds: ["pg001"],
      params: { tiles: 4, groups: 1, mode: "auto" },
      evidence: [1, 2, 3, 4].map((n) => ({ pageId: "pg001", imageId: `pg001_im00${n}` })),
      recommendation: CLEAN_UP,
    })
    expect(tiles([...grid].reverse())).toEqual(tiles(grid))
    expect(tiles(grid, {}, "off")).toMatchObject({ params: { mode: "off" }, recommendation: TURN_ON })
    // Two tiles are enough; a gap of more than a point is two pictures.
    expect(tiles([tile(1, 100, 100), tile(2, 201, 100)])).toMatchObject({ params: { tiles: 2, groups: 1 } })
    expect(tiles([tile(1, 100, 100), tile(2, 201.5, 100)])).toBeUndefined()

    // Side by side, but the union is not a rectangle: another height, a shifted row, a missing corner.
    expect(tiles([tile(1, 100, 100), placed("pg001_im002", 200, 100, 100, 150)])).toBeUndefined()
    expect(tiles([tile(1, 100, 100), tile(2, 200, 130)])).toBeUndefined()
    expect(tiles(grid.slice(0, 3))).toBeUndefined()
    // Abutting, but 150 and 300 pixels per inch: two photos that happen to line up.
    expect(tiles([tile(1, 100, 100, { ppi: 150 }), tile(2, 200, 100, { ppi: 300 })])).toBeUndefined()
    // Within 2 % is the same resolution.
    expect(tiles([tile(1, 100, 100, { ppi: 300 }), tile(2, 200, 100, { ppi: 305 })])).toBeDefined()
    expect(tiles([tile(1, 100, 100, { ppi: 300 }), tile(2, 200, 100, { ppi: 308 })])).toBeUndefined()
    // Tiles that grouping merged into a figure are not reported.
    const merged = { figures: [figure("pg001_im009", 0, { renderMethod: "raster", coveredRasterImageIds: grid.map((image) => image.imageId) })] }
    expect(tiles(grid, merged)).toBeUndefined()

    // Two tiled figures on one page are one finding.
    const strip = [placed("pg001_im005", 100, 500, 300, 20), placed("pg001_im006", 100, 520, 300, 20), placed("pg001_im007", 100, 540, 300, 20)]
    expect(tiles([...strip, ...grid])).toMatchObject({
      params: { tiles: 7, groups: 2 },
      evidence: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ pageId: "pg001", imageId: `pg001_im00${n}` })),
    })
  })

  it("skips tiles that together are a strip thinner than 20 points, but not a picture cut into thin bands", () => {
    const tiles = (images: AssessmentImage[]) => finding(assessSource(input([page(1, { images })])), "raster-tiles")
    const row = (height: number) => [1, 2, 3].map((n) => placed(`pg001_im00${n}`, 100 * n, 100, 100, height))

    // A print colour bar or gradient band, drawn as abutting pieces, is decoration.
    expect(tiles(row(12))).toBeUndefined()
    expect(tiles(row(19.9))).toBeUndefined()
    // A band turned on its side is a strip too.
    expect(tiles([1, 2, 3].map((n) => placed(`pg001_im00${n}`, 100, 100 * n, 12, 100)))).toBeUndefined()
    // From 20 points the tiles are a picture, and they are reported as before.
    expect(tiles(row(20))).toMatchObject({ params: { tiles: 3, groups: 1 } })
    // A picture cut into thin bands is no strip: each band is thin, but together they are not.
    const bands = [1, 2, 3, 4, 5, 6].map((n) => placed(`pg001_im00${n}`, 100, 100 + 10 * n, 300, 10))
    expect(tiles(bands)).toMatchObject({ params: { tiles: 6, groups: 1 } })
    // A strip next to a tiled picture: only the picture is reported.
    const strip = [7, 8].map((n) => placed(`pg001_im00${n}`, 100 * (n - 6), 600, 100, 12))
    expect(tiles([...bands, ...strip])).toMatchObject({ params: { tiles: 6, groups: 1 } })
  })

  it("AC-4: reports figure-render-holes for a vector group over excluded rasters", () => {
    const FIGURE = "pg012_im012"
    const holes = (overrides: Partial<PageAssessmentInput>, mode: "off" | "auto" | "all" = "auto") =>
      finding(assessSource(input([page(12, overrides)], withMode(mode))), "figure-render-holes")
    const inside = placed("pg012_im001", 150, 150, 100, 100)
    const contained = placed("pg012_im002", 260, 260, 100, 100)
    // Half of this raster lies under the figure; one point less does not count.
    const half = placed("pg012_im003", 350, 100, 100, 100)
    const less = placed("pg012_im004", 351, 250, 100, 100)
    const render: AssessmentImage = { ...placed(FIGURE, 100, 100, 300, 300), renderMethod: "vector" }
    const group = figure(FIGURE, 3, { coveredRasterImageIds: [contained.imageId] })

    expect(holes({ images: [inside, contained, half, less, render], figures: [group] })).toEqual({
      id: "figure-render-holes:pg012", kind: "figure-render-holes", severity: "warning", pageIds: ["pg012"],
      params: { figures: 1, rasters: 2, mode: "auto" },
      evidence: [
        { pageId: "pg012", imageId: FIGURE, groupIndex: 3 },
        { pageId: "pg012", imageId: inside.imageId },
        { pageId: "pg012", imageId: half.imageId },
      ],
      recommendation: CLEAN_UP,
    })
    expect(holes({ images: [inside, render], figures: [group] }, "off")).toMatchObject({ recommendation: TURN_ON })
    // A figure that contains every raster under it has no hole.
    expect(holes({ images: [contained, less, render], figures: [group] })).toBeUndefined()
    // Only a vector render leaves rasters out, and only a placed figure can be compared.
    expect(holes({ images: [inside, render], figures: [{ ...group, renderMethod: "raster" }] })).toBeUndefined()
    expect(holes({ images: [inside, render], figures: [{ ...group, bounds: null }] })).toBeUndefined()

    // Two figures with holes on one page: one finding, each figure before its rasters.
    const other = figure("pg012_im013", 5, { bounds: { x: 100, y: 500, width: 200, height: 200 } })
    const under = placed("pg012_im005", 120, 520, 50, 50)
    expect(holes({ images: [under, inside, render], figures: [other, group] })).toMatchObject({
      params: { figures: 2, rasters: 2 },
      evidence: [
        { pageId: "pg012", imageId: FIGURE, groupIndex: 3 },
        { pageId: "pg012", imageId: inside.imageId },
        { pageId: "pg012", imageId: "pg012_im013", groupIndex: 5 },
        { pageId: "pg012", imageId: under.imageId },
      ],
    })
  })

  it("AC-29: geometry passes stay within budget and report truncation", () => {
    const PAIRWISE = ["raster-overlay-split", "raster-tiles", "figure-render-holes"]
    // Specks that touch nothing, beside one overlay pair.
    const speck = (index: number) =>
      placed(`pg001_sp${String(index).padStart(3, "0")}`, 5 + (index % 100) * 5, 500 + Math.floor(index / 100) * 5, 2, 2)
    const crowded = (rasters: number, pageNumber = 1) => page(pageNumber, {
      images: [
        placed(`${pageId(pageNumber)}_im001`, 100, 100, 300, 300), placed(`${pageId(pageNumber)}_im002`, 150, 150, 100, 100),
        ...Array.from({ length: rasters - 2 }, (_, index) => speck(index)),
      ],
    })
    expect(SOURCE_THRESHOLDS.pairwiseMaxRasters).toBe(200)

    // One raster over the cap: the three pairwise rules are skipped for that page, and say so.
    const over = assessSource(input([crowded(201), crowded(2, 2)]))
    expect(SourceAssessment.parse(over)).toEqual(over)
    expect(over.summary.incomplete).toEqual(PAIRWISE.map((kind) => ({ kind, reason: "budget", pageIds: ["pg001"] })))
    expect(over.summary).toMatchObject({ coverage: "partial", incompletePages: 1 })
    expect(over.pages[0]).toMatchObject({ kinds: [], severity: null, unevaluated: PAIRWISE })
    // The page under the cap is still assessed.
    expect(over.findings.map((item) => item.id)).toEqual(["raster-overlay-split:pg002"])
    expect(over.pages[1]).toMatchObject({ kinds: ["raster-overlay-split"], unevaluated: [] })

    // At the cap the rules run, and nothing is left out.
    const at = assessSource(input([crowded(200)]))
    expect(at.summary).toMatchObject({ incomplete: [], coverage: "complete", incompletePages: 0 })
    expect(at.findings.map((item) => item.id)).toEqual(["raster-overlay-split:pg001"])
  })

  it("AC-32: partial coverage with zero findings is amber everywhere and exits 0", () => {
    const book = (signals: SourcePageSignals | null) =>
      assessSource(input(pages(4, (n) => page(n, { signals, images: [placed(`${pageId(n)}_im001`, 100, 100, 200, 200)] }))))
    const everyPage = ["pg001", "pg002", "pg003", "pg004"]

    // A book assessed without the extractor's signals: nothing found, and not everything looked at.
    const legacy = book(null)
    expect(legacy.findings).toEqual([])
    expect(legacy.summary).toMatchObject({
      readiness: "ready", coverage: "partial", incompletePages: 4, counts: { info: 0, warning: 0, critical: 0 },
      incomplete: SIGNAL_FED_KINDS.map((kind) => ({ kind, reason: "no-signals", pageIds: everyPage })),
    })
    // The same book with signals is fully assessed.
    const assessed = book(SIGNALS)
    expect(assessed.findings).toEqual([])
    expect(assessed.summary).toMatchObject({ readiness: "ready", coverage: "complete", incompletePages: 0, incomplete: [] })
  })

  it("reports low-resolution-raster below 100 dpi for a raster of at least one square inch", () => {
    const low = (...bookPages: PageAssessmentInput[]) => finding(assessSource(input(bookPages)), "low-resolution-raster")
    // Two inches wide: 199 pixels is 99.5 dpi, 200 pixels is 100 dpi.
    const photo = (n: number, nativeWidth: number, size = 144) =>
      placed(`${pageId(n)}_im001`, 100, 100, size, size, { nativeWidth, nativeHeight: nativeWidth })

    expect(low(page(1, { images: [photo(1, 199)] }), page(2, { images: [photo(2, 600)] }), page(3))).toEqual({
      id: "low-resolution-raster", kind: "low-resolution-raster", severity: "info", pageIds: ["pg001"],
      params: { count: 1, total: 2, minDpi: 99.5, uniform: false },
      evidence: [{ pageId: "pg001", imageId: "pg001_im001" }],
      recommendation: { type: "action", action: "none" },
    })
    expect(low(page(1, { images: [photo(1, 200)] }))).toBeUndefined()
    // Under a square inch: an icon, not a picture.
    expect(low(page(1, { images: [photo(1, 40, 71)] }))).toBeUndefined()
    expect(low(page(1, { images: [photo(1, 40, 72)] }))).toMatchObject({ params: { count: 1, minDpi: 40 } })
    // A vector render and an unplaced image have no resolution on the page.
    expect(low(page(1, { images: [{ ...photo(1, 100), renderMethod: "vector" }] }))).toBeUndefined()
    expect(low(page(1, { images: [{ ...photo(1, 100), bounds: null }] }))).toBeUndefined()

    // Every raster in the book at one resolution: a file an optimiser downsampled.
    expect(low(page(1, { images: [photo(1, 192)] }), page(2, { images: [photo(2, 193)] }))).toMatchObject({
      pageIds: ["pg001", "pg002"], params: { count: 2, total: 2, minDpi: 96, uniform: true },
    })
    expect(low(page(1, { images: [photo(1, 192)] }), page(2, { images: [photo(2, 150)] }))).toMatchObject({
      params: { count: 2, total: 2, minDpi: 75, uniform: false },
    })
    // One raster shares its resolution with nothing.
    expect(low(page(1, { images: [photo(1, 192)] }))).toMatchObject({ params: { uniform: false } })
  })

  it("reports layered-artwork for blend, opacity, clip, stencil and soft mask", () => {
    const layered = (...bookPages: PageAssessmentInput[]) => assessSource(input(bookPages))
    const plain = (n: number, index: number, overrides: Partial<AssessmentImage> = {}) =>
      placed(`${pageId(n)}_im00${index}`, 100, 100 * index, 80, 80, overrides)

    // Nothing layered: normal blend, opaque, unclipped, no mask.
    const none = layered(page(1, {
      images: [plain(1, 1), plain(1, 2, { blendMode: "normal", opacity: 1 })],
      signals: { ...SIGNALS, rasters: [rasterSignal("pg001_im001"), rasterSignal("pg001_im002")] },
    }))
    expect(finding(none, "layered-artwork")).toBeUndefined()

    const signals: SourcePageSignals = {
      ...SIGNALS,
      rasters: [
        rasterSignal("pg002_im001", { imageMask: true }), rasterSignal("pg002_im002", { softMask: true }),
        // A signal for an image extraction kept no row of is not a placement.
        rasterSignal("pg002_im009", { imageMask: true }),
      ],
    }
    const result = layered(
      page(1, { images: [plain(1, 1, { blendMode: "multiply" }), plain(1, 2, { opacity: 0.5 }), plain(1, 3, { clipped: true }), plain(1, 4)] }),
      page(2, { images: [plain(2, 1), plain(2, 2), plain(2, 3, { blendMode: "screen", clipped: true })], signals }),
      page(3),
    )
    expect(SourceAssessment.parse(result)).toEqual(result)
    expect(finding(result, "layered-artwork")).toEqual({
      id: "layered-artwork", kind: "layered-artwork", severity: "info", pageIds: ["pg001", "pg002"],
      params: { count: 6, blend: 2, opacity: 1, clip: 2, stencil: 1, softMask: 1 },
      evidence: [
        { pageId: "pg001", imageId: "pg001_im001" }, { pageId: "pg001", imageId: "pg001_im002" }, { pageId: "pg001", imageId: "pg001_im003" },
        { pageId: "pg002", imageId: "pg002_im001" }, { pageId: "pg002", imageId: "pg002_im002" }, { pageId: "pg002", imageId: "pg002_im003" },
      ],
      recommendation: { type: "action", action: "none" },
    })
    expect(result.summary).toMatchObject({ readiness: "ready", coverage: "complete", incomplete: [] })
    // Each of the five alone is a finding.
    expect(finding(layered(page(1, { images: [plain(1, 1)], signals: { ...SIGNALS, rasters: [rasterSignal("pg001_im001", { softMask: true })] } })), "layered-artwork"))
      .toMatchObject({ params: { count: 1, blend: 0, opacity: 0, clip: 0, stencil: 0, softMask: 1 } })

    // Without signals the placement half still runs; the mask counts are left out and reported as such.
    const legacy = layered(page(1, { images: [plain(1, 1, { opacity: 0.4 })], signals: null }), page(2, { images: [plain(2, 1)], signals: null }))
    expect(finding(legacy, "layered-artwork")).toMatchObject({ pageIds: ["pg001"], params: { count: 1, blend: 0, opacity: 1, clip: 0 } })
    expect(finding(legacy, "layered-artwork")?.params).not.toHaveProperty("stencil")
    expect(finding(legacy, "layered-artwork")?.params).not.toHaveProperty("softMask")
    expect(legacy.summary.incomplete).toContainEqual({ kind: "layered-artwork", reason: "no-signals", pageIds: ["pg001", "pg002"] })
  })

  describe("raster-tiles: groups of any size and order", () => {
    const tiles = (images: AssessmentImage[]) => finding(assessSource(input([page(1, { images })])), "raster-tiles")
    const id = (n: number) => `pg001_im${String(n).padStart(3, "0")}`
    /** `rows` by `columns` tiles of `size` points, `gap` apart, numbered row by row; `skip` leaves cells out. */
    const gridOf = (rows: number, columns: number, size: number, { gap = 0, skip = [] as number[] } = {}) =>
      Array.from({ length: rows * columns }, (_, index) => index)
        .filter((index) => !skip.includes(index))
        .map((index) => placed(id(index + 1), 20 + (index % columns) * (size + gap), 100 + Math.floor(index / columns) * (size + gap), size, size))

    it("AC-19: a grid with a missing tile is not a rectangle, however many tiles it has", () => {
      // The allowance for the seams must not add up to a whole tile.
      expect(tiles(gridOf(2, 3, 30, { skip: [2] }))).toBeUndefined()
      expect(tiles(gridOf(2, 5, 30, { skip: [4] }))).toBeUndefined()
      expect(tiles(gridOf(2, 8, 45, { skip: [7] }))).toBeUndefined()
      expect(tiles(gridOf(2, 18, 30, { skip: [17] }))).toBeUndefined()
      // A hole in the middle is not a rectangle either.
      expect(tiles(gridOf(3, 3, 30, { skip: [4] }))).toBeUndefined()
    })

    it("AC-19: rasters laid on top of each other are not tiles", () => {
      const gap = SOURCE_THRESHOLDS.tileGapPoints
      // Two pieces under each other, and a second copy of the lower one in the same place:
      // the copies cover the box, but pieces of one picture do not lie on each other.
      const upper = placed(id(1), 100, 100, 100, 80)
      const lower = placed(id(2), 100, 180, 100, 30)
      expect(tiles([upper, lower])).toMatchObject({ params: { tiles: 2, groups: 1 } })
      expect(tiles([upper, lower, placed(id(3), 100, 180, 100, 30)])).toBeUndefined()
      // The same in a grid: a second raster on one of its cells.
      expect(tiles([...gridOf(2, 2, 100), placed(id(5), 120, 200, 100, 100)])).toBeUndefined()
      // A raster that lies across the tiles without sharing an edge with any is not one of them.
      expect(tiles([...gridOf(1, 3, 100), placed(id(4), 70, 100, 100, 100)])).toMatchObject({ params: { tiles: 3, groups: 1 } })
      // Neighbours may overlap along their seam by as much as they may be apart.
      expect(tiles([upper, placed(id(2), 100, 180 - gap, 100, 30)])).toMatchObject({ params: { tiles: 2, groups: 1 } })
      expect(tiles(gridOf(3, 3, 30, { gap: -gap }))).toMatchObject({ params: { tiles: 9, groups: 1 } })
    })

    it("AC-19: a copy of a tile is found wherever it comes in the order", () => {
      // A copy of the first tile, last by id: the two are not next to each other in any order.
      expect(tiles([...gridOf(2, 2, 100), placed(id(5), 20, 100, 100, 100)])).toBeUndefined()
    })

    it("AC-19: a tile that starts a little inside the box still belongs to its group", () => {
      // The bottom-left tile starts 1.5 pt in. It joins through its right-hand neighbour, and
      // the edge it leaves uncovered is thinner than a hole.
      const [first, second, , fourth] = gridOf(2, 2, 100) as [AssessmentImage, AssessmentImage, AssessmentImage, AssessmentImage]
      expect(tiles([first, second, placed(id(3), 21.5, 200, 98.5, 100), fourth])).toMatchObject({ params: { tiles: 4, groups: 1 } })
    })

    it("AC-19: a complete grid is reported with the widest gap between every pair of tiles", () => {
      expect(tiles(gridOf(2, 5, 30))).toMatchObject({ params: { tiles: 10, groups: 1 } })
      expect(tiles(gridOf(2, 5, 30, { gap: SOURCE_THRESHOLDS.tileGapPoints }))).toMatchObject({ params: { tiles: 10, groups: 1 } })
      expect(tiles(gridOf(2, 18, 30, { gap: SOURCE_THRESHOLDS.tileGapPoints }))).toMatchObject({ params: { tiles: 36, groups: 1 } })
    })

    it("AC-19: groups tiles whose ids do not follow their positions", () => {
      // A row of three whose middle tile has the highest id, as the paint order can give it.
      const row = [placed(id(1), 100, 100, 100, 100), placed(id(3), 200, 100, 100, 100), placed(id(2), 300, 100, 100, 100)]
      expect(tiles(row)).toMatchObject({ params: { tiles: 3, groups: 1 }, evidence: [1, 2, 3].map((n) => ({ pageId: "pg001", imageId: id(n) })) })
    })

    it("AC-19: a neighbour of another height or width does not join the tiles", () => {
      const grid = gridOf(2, 2, 100)
      // Twice as tall, against the right side: with the grid it would fill a rectangle.
      const taller = placed(id(5), 220, 100, 100, 200)
      // Twice as wide, under the grid.
      const wider = placed(id(6), 20, 300, 200, 100)
      expect(tiles([...grid, taller])).toMatchObject({ params: { tiles: 4, groups: 1 } })
      expect(tiles([...grid, wider])).toMatchObject({ params: { tiles: 4, groups: 1 } })
    })

    it("keeps at most 50 images of evidence and still counts every tile", () => {
      const result = assessSource(input([page(1, { images: gridOf(6, 10, 30) })]))
      expect(SourceAssessment.parse(result)).toEqual(result)
      const found = finding(result, "raster-tiles")
      expect(found).toMatchObject({ params: { tiles: 60, groups: 1 } })
      expect(found?.evidence).toHaveLength(50)
    })
  })

  describe("figure-geometry rules: edges of the input", () => {
    it("AC-3: a raster placed with no area is never an overlay", () => {
      const nothing = placed(OVERLAY, 150, 150, 0, 0)
      const result = assessSource(input([page(1, { images: [body(), nothing] })]))
      expect(finding(result, "raster-overlay-split")).toBeUndefined()
    })

    it("AC-3: a page without dimensions still pairs its rasters, by their placements", () => {
      const result = assessSource(input([page(1, { pageWidth: 0, pageHeight: 0, images: [body(), overlay()] })]))
      expect(finding(result, "raster-overlay-split")).toMatchObject({ params: { pairs: 1 } })
    })

    it("AC-3: the plate test measures the part of the body that is on the page", () => {
      // Twice the page's area, but only half the page shows it: a picture, not a plate.
      const bleeding = placed(BODY, 300, 0, 1200, 800)
      const inside = placed(OVERLAY, 350, 100, 100, 100)
      expect(finding(assessSource(input([page(1, { images: [bleeding, inside] })])), "raster-overlay-split")).toMatchObject({ params: { pairs: 1 } })
      // The same size placed over the whole page is a plate, which whole-page-figure reports.
      const plate = placed(BODY, -300, 0, 1200, 800)
      expect(finding(assessSource(input([page(1, { images: [plate, inside] })])), "raster-overlay-split")).toBeUndefined()
    })

    it("AC-29: the cap counts rasters that extraction could not place", () => {
      const unplaced = (index: number): AssessmentImage => ({ ...placed(`pg001_un${String(index).padStart(3, "0")}`, 0, 0, 10, 10), bounds: null })
      const withUnplaced = (count: number) =>
        assessSource(input([page(1, { images: [body(), overlay(), ...Array.from({ length: count }, (_, index) => unplaced(index))] })]))
      expect(withUnplaced(198).summary.incomplete).toEqual([])
      expect(withUnplaced(199).summary.incomplete).toContainEqual({ kind: "raster-overlay-split", reason: "budget", pageIds: ["pg001"] })
    })

    it("AC-4: a raster under two vector figures is counted once", () => {
      const first: AssessmentImage = { ...placed("pg001_im010", 100, 100, 300, 300), renderMethod: "vector" }
      const second: AssessmentImage = { ...placed("pg001_im011", 100, 100, 300, 300), renderMethod: "vector" }
      const under = placed("pg001_im001", 150, 150, 100, 100)
      const result = assessSource(input([page(1, { images: [under, first, second], figures: [figure(first.imageId, 0), figure(second.imageId, 1)] })]))
      expect(finding(result, "figure-render-holes")).toMatchObject({ params: { figures: 2, rasters: 1 } })
    })

    it("measures low-resolution-raster across the width of the placement", () => {
      const low = (image: AssessmentImage) => finding(assessSource(input([page(1, { images: [image] })])), "low-resolution-raster")
      // Two inches square: 75 dpi across and 300 dpi along is low; the other way round is not.
      expect(low(placed(BODY, 100, 100, 144, 144, { nativeWidth: 150, nativeHeight: 600 }))).toMatchObject({ params: { count: 1, minDpi: 75 } })
      expect(low(placed(BODY, 100, 100, 144, 144, { nativeWidth: 600, nativeHeight: 150 }))).toBeUndefined()
    })

    it("does not count a clipped vector image as layered artwork", () => {
      const vector: AssessmentImage = { ...placed(BODY, 100, 100, 300, 300, { clipped: true }), renderMethod: "vector" }
      expect(finding(assessSource(input([page(1, { images: [vector] })])), "layered-artwork")).toBeUndefined()
    })
  })
})

describe("assessSource: signal-fed and document rules", () => {
  const signals = (overrides: Partial<SourcePageSignals> = {}): SourcePageSignals => ({ ...SIGNALS, ...overrides })
  const withPdf = (overrides: Partial<SourceAssessmentInput["pdf"]>): Partial<SourceAssessmentInput> =>
    ({ pdf: { ...input([]).pdf, ...overrides } })
  const withSettings = (overrides: Partial<SourceAssessmentInput["settings"]>): Partial<SourceAssessmentInput> =>
    ({ settings: { ...input([]).settings, ...overrides } })
  const NONE = { type: "action", action: "none" }
  /** The kinds that read the extractor's signals or the watermark record, page by page. */
  const PAGE_FED = [...SIGNAL_FED_KINDS, "watermark-detected"]
  /** The kinds that read the document itself. */
  const DOCUMENT_FED = ["pdf-encrypted", "optional-content", "pdf-container"]

  it("AC-7: reports page-geometry beyond 2 % deviation, rotation or differing page boxes", () => {
    const geometry = (build: (n: number) => Partial<PageAssessmentInput>, overrides: Partial<SourceAssessmentInput> = {}) =>
      assessSource(input(pages(10, (n) => page(n, build(n))), overrides))
    const found = (result: SourceAssessment) => finding(result, "page-geometry")

    expect(found(geometry(() => ({})))).toBeUndefined()
    // 2 % taller than the other pages is still the same size; a little more is not.
    expect(found(geometry((n) => (n === 4 ? { pageHeight: 816 } : {})))).toBeUndefined()
    expect(found(geometry((n) => (n === 4 ? { pageHeight: 817 } : {})))).toEqual({
      id: "page-geometry", kind: "page-geometry", severity: "warning", pageIds: ["pg004"],
      params: { size: 1, rotated: 0, boxes: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT },
      evidence: [{ pageId: "pg004" }],
      recommendation: { type: "action", action: "normalise-pages" },
    })
    // A landscape page among portrait pages.
    expect(found(geometry((n) => (n === 7 ? { pageWidth: PAGE_HEIGHT, pageHeight: PAGE_WIDTH } : {}))))
      .toMatchObject({ severity: "warning", pageIds: ["pg007"], params: { size: 1 } })
    // A rotated page.
    expect(found(geometry((n) => (n === 2 ? { signals: signals({ rotate: 90 }) } : {}))))
      .toMatchObject({ severity: "warning", pageIds: ["pg002"], params: { size: 0, rotated: 1, boxes: 0 } })
    // Only the page boxes differ: bleed and slug, the normal state of a print export.
    const bleed = found(geometry((n) => ({ signals: signals(n <= 3 ? { trimBoxDiffers: true } : n === 4 ? { cropBoxDiffers: true } : {}) })))
    expect(bleed).toMatchObject({ severity: "info", pageIds: ["pg001", "pg002", "pg003", "pg004"], params: { size: 0, rotated: 0, boxes: 4 } })
    // With a deviating size, the pages named are the deviating ones; the boxes are counted.
    expect(found(geometry((n) => (n === 9 ? { pageWidth: 400 } : { signals: signals({ trimBoxDiffers: n === 1 }) }))))
      .toMatchObject({ severity: "warning", pageIds: ["pg009"], params: { size: 1, boxes: 1 } })

    // A merged spread is twice the width of a single page: not a deviation once spreads are in use.
    const spread = (n: number) => (n === 5 ? { pageWidth: PAGE_WIDTH * 2 } : {})
    expect(found(geometry(spread))).toMatchObject({ severity: "warning", pageIds: ["pg005"] })
    expect(found(geometry(spread, withSettings({ spreadPairs: [5] })))).toBeUndefined()
    expect(found(geometry(spread, withSettings({ spreadMode: true })))).toBeUndefined()

    // Without signals the size is still compared; rotation and boxes are reported as not looked at.
    const legacy = geometry((n) => ({ signals: null, ...(n === 4 ? { pageHeight: 900 } : {}) }))
    expect(found(legacy)).toMatchObject({ severity: "warning", pageIds: ["pg004"] })
    expect(legacy.summary.incomplete).toContainEqual({ kind: "page-geometry", reason: "no-signals", pageIds: pages(10, (n) => pageId(n)) })
  })

  it("AC-7: a page without a size is not compared, and is listed as not measured", () => {
    const sizeless = (n: number) => page(n, { pageWidth: 0, pageHeight: 0 })
    // One page without a size among sized pages: no deviation is reported for it.
    const one = assessSource(input([page(1), page(2), sizeless(3)]))
    expect(finding(one, "page-geometry")).toBeUndefined()
    expect(one.summary.incomplete).toContainEqual({ kind: "page-geometry", reason: "no-signals", pageIds: ["pg003"] })
    // Most pages without a size: the sized page is not measured against a usual size of nothing.
    const most = assessSource(input([sizeless(1), sizeless(2), page(3)]))
    expect(finding(most, "page-geometry")).toBeUndefined()
    expect(most.summary.incomplete).toContainEqual({ kind: "page-geometry", reason: "no-signals", pageIds: ["pg001", "pg002"] })
    // A real deviation among the sized pages is still reported, without the sizeless page.
    const deviating = assessSource(input([page(1), page(2), page(3, { pageHeight: 900 }), sizeless(4)]))
    expect(finding(deviating, "page-geometry")).toMatchObject({ severity: "warning", pageIds: ["pg003"], params: { size: 1 } })
    // One entry per kind and reason, also when a page has no signals either.
    const both = assessSource(input([page(1), page(2, { signals: null }), sizeless(3)]))
    expect(both.summary.incomplete.filter((entry) => entry.kind === "page-geometry"))
      .toEqual([{ kind: "page-geometry", reason: "no-signals", pageIds: ["pg002", "pg003"] }])
  })

  it("AC-7: a page without a size keeps its rotation and page-box evidence", () => {
    const sizeless = (n: number, overrides: Partial<SourcePageSignals> = {}) =>
      page(n, { pageWidth: 0, pageHeight: 0, signals: signals(overrides) })
    const unmeasured = (...pageIds: string[]) => [{ kind: "page-geometry", reason: "no-signals", pageIds }]
    const incomplete = (result: SourceAssessment) => result.summary.incomplete.filter((entry) => entry.kind === "page-geometry")

    // Among sized pages: the rotation is reported, the size is not.
    const some = assessSource(input([page(1), page(2), sizeless(3, { rotate: 90 })]))
    expect(finding(some, "page-geometry")).toMatchObject({
      severity: "warning", pageIds: ["pg003"],
      params: { size: 0, rotated: 1, boxes: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT },
    })
    expect(incomplete(some)).toEqual(unmeasured("pg003"))

    // No page has a size: there is no usual size to name, and the rest is still reported.
    const rotated = assessSource(input([sizeless(1), sizeless(2, { rotate: 90 }), sizeless(3, { trimBoxDiffers: true })]))
    expect(finding(rotated, "page-geometry")).toEqual({
      id: "page-geometry", kind: "page-geometry", severity: "warning", pageIds: ["pg002"],
      params: { size: 0, rotated: 1, boxes: 1 },
      evidence: [{ pageId: "pg002" }],
      recommendation: { type: "action", action: "normalise-pages" },
    })
    expect(incomplete(rotated)).toEqual(unmeasured("pg001", "pg002", "pg003"))
    const boxed = assessSource(input([sizeless(1), sizeless(2, { cropBoxDiffers: true })]))
    expect(finding(boxed, "page-geometry")).toMatchObject({ severity: "info", pageIds: ["pg002"], params: { size: 0, rotated: 0, boxes: 1 } })

    // No size and nothing else to report: no finding, only the pages not measured.
    const plain = assessSource(input([sizeless(1), sizeless(2)]))
    expect(finding(plain, "page-geometry")).toBeUndefined()
    expect(incomplete(plain)).toEqual(unmeasured("pg001", "pg002"))
  })

  it("AC-9: counts image decode failures without aborting extraction", () => {
    const failed = (overrides: Partial<SourcePageSignals>) =>
      finding(assessSource(input([page(1), page(2, { signals: signals(overrides) })])), "image-decode-failed")

    expect(failed({ imageDecodeFailed: 1 })).toEqual({
      id: "image-decode-failed:pg002", kind: "image-decode-failed", severity: "warning", pageIds: ["pg002"],
      params: { images: 1, figures: 0 }, evidence: [{ pageId: "pg002" }], recommendation: NONE,
    })
    expect(failed({ figureRenderFailed: 2 })).toMatchObject({ params: { images: 0, figures: 2 } })
    // An orientation that was not applied keeps the original pixels: evidence, not a failure.
    expect(failed({ orientationNotApplied: 3 })).toBeUndefined()
  })

  it("reports pdf-encrypted for restricted permissions (AC-10, the rule half)", () => {
    const encrypted = (permissions: SourceAssessmentInput["pdf"]["permissions"]) =>
      assessSource(input([page(1)], withPdf({ permissions, encryption: "AES 128-bit" })))

    expect(finding(encrypted({ copy: false, accessibility: true, print: false }), "pdf-encrypted")).toEqual({
      id: "pdf-encrypted", kind: "pdf-encrypted", severity: "info", pageIds: [],
      params: { copy: false, accessibility: true, print: false }, evidence: [], recommendation: NONE,
    })
    // Encrypted, but nothing restricted.
    expect(finding(encrypted(PERMISSIONS), "pdf-encrypted")).toBeUndefined()
    // Permissions nobody read: not looked at, for the whole book.
    const unread = encrypted(null)
    expect(finding(unread, "pdf-encrypted")).toBeUndefined()
    expect(unread.summary.incomplete).toEqual([{ kind: "pdf-encrypted", reason: "no-signals", pageIds: [] }])
    expect(unread.summary).toMatchObject({ coverage: "partial", incompletePages: 1 })
    expect(unread.pages[0]?.unevaluated).toEqual([])
  })

  it("AC-11: extract step warning appears only with warning or critical findings or partial coverage", () => {
    const clean = assessSource(input(pages(4, (n) => page(n))))
    expect(clean.summary).toMatchObject({ counts: { info: 0, warning: 0, critical: 0 }, coverage: "complete" })
    expect(sourceAssessmentWarning(clean)).toBeUndefined()
    // Info findings alone are no warning.
    const informed = assessSource(input(pages(10, (n) => (n === 1 ? emptyPage(n, { signals: signals({ inkFraction: 0 }) }) : page(n)))))
    expect(informed.summary.counts).toMatchObject({ warning: 0, critical: 0 })
    expect(informed.summary.counts.info).toBeGreaterThan(0)
    expect(sourceAssessmentWarning(informed)).toBeUndefined()

    const degraded = assessSource(input(pages(10, (n) => (n <= 3 ? emptyPage(n) : page(n)))))
    expect(sourceAssessmentWarning(degraded)).toEqual({ kind: "source-assessment", warning: 1, critical: 0, incompletePages: 0 })
    const poor = assessSource(input(pages(10, (n) => (n <= 9 ? emptyPage(n) : page(n, { signals: signals({ imageDecodeFailed: 1 }) })))))
    expect(sourceAssessmentWarning(poor)).toEqual({ kind: "source-assessment", warning: 1, critical: 1, incompletePages: 0 })
    // Nothing found, and not everything looked at.
    const partial = assessSource(input(pages(4, (n) => page(n, { signals: n === 1 ? null : SIGNALS }))))
    expect(partial.summary.counts).toEqual({ info: 0, warning: 0, critical: 0 })
    const warning = sourceAssessmentWarning(partial)
    expect(warning).toEqual({ kind: "source-assessment", warning: 0, critical: 0, incompletePages: 1 })
    expect(SourceAssessmentStepWarning.parse(warning)).toEqual(warning)
  })

  it("AC-18: shape-flood alone raises no step warning, and never hides a warning or partial coverage", () => {
    const FLOOD = { counters: { vectorShapes: SOURCE_THRESHOLDS.shapeFloodVectorShapes + 1, imageShapes: 0 } }
    // Only a complex page: nothing to warn about at the Extract step.
    const complex = assessSource(input(pages(10, (n) => page(n, n === 1 ? FLOOD : {}))))
    expect(finding(complex, "shape-flood")).toMatchObject({ severity: "info" })
    expect(sourceAssessmentWarning(complex)).toBeUndefined()
    // Beside a real warning, the step warning is the warning's.
    const degraded = assessSource(input(pages(10, (n) => (n <= 3 ? emptyPage(n, n === 1 ? FLOOD : {}) : page(n)))))
    expect(sourceAssessmentWarning(degraded)).toMatchObject({ kind: "source-assessment", warning: 1, critical: 0, incompletePages: 0 })
    // Not everything looked at: the step still says so.
    const partial = assessSource(input(pages(4, (n) => page(n, { signals: n === 1 ? null : SIGNALS, ...(n === 1 ? FLOOD : {}) }))))
    expect(finding(partial, "shape-flood")).toMatchObject({ severity: "info" })
    expect(sourceAssessmentWarning(partial)).toMatchObject({ kind: "source-assessment", warning: 0, critical: 0, incompletePages: 1 })
  })

  it("the step warning counts kinds of problem: one per kind, severity and recommendation, not one per page", () => {
    // The same overlay pair on three pages is three findings, but one problem to act on.
    const split = (n: number) => page(n, { images: [placed(`pg00${n}_im001`, 100, 100, 300, 300), placed(`pg00${n}_im002`, 150, 150, 100, 100)] })
    const book = assessSource(input([split(1), split(2), split(3), page(4)]))
    expect(book.summary.counts.warning).toBe(3)
    expect(sourceAssessmentWarning(book)).toEqual({ kind: "source-assessment", warning: 1, critical: 0, incompletePages: 0 })
  })

  it("AC-20: counts invisible glyphs and grades an OCR layer as a scan", () => {
    // A scan with an OCR layer: a full-page raster, and every glyph drawn invisibly.
    const ocr = signals({ totalGlyphs: 900, invisibleGlyphs: 900 })
    const scan = assessSource(input([page(1, { images: [raster("pg001_im001", 1)], signals: ocr }), page(2), page(3)]))
    expect(finding(scan, "hidden-text-layer")).toEqual({
      id: "hidden-text-layer:pg001", kind: "hidden-text-layer", severity: "warning", pageIds: ["pg001"],
      params: { invisible: 900, total: 900, ratio: 1 }, evidence: [{ pageId: "pg001", imageId: "pg001_im001" }],
      recommendation: { type: "action", action: "get-text-pdf" },
    })
    expect(scan.pages[0]).toMatchObject({ pageType: "scanned", textChars: 900 })
    expect(scan.summary.pagesWithText).toBe(2)
    expect(finding(scan, "text-layer-empty")).toMatchObject({ pageIds: ["pg001"] })

    // The same hidden text on a digital page with body text and no raster under it.
    const digital = assessSource(input([page(1, { textChars: 1500, signals: signals({ totalGlyphs: 1500, invisibleGlyphs: 900 }) })]))
    expect(finding(digital, "hidden-text-layer")).toMatchObject({ severity: "info", params: { invisible: 900, total: 1500, ratio: 0.6 }, evidence: [{ pageId: "pg001" }] })
    expect(digital.pages[0]?.pageType).toBe("digital")
    // Under half of the glyphs: no hidden layer.
    const few = assessSource(input([page(1, { signals: signals({ totalGlyphs: 1000, invisibleGlyphs: 499 }) })]))
    expect(finding(few, "hidden-text-layer")).toBeUndefined()
  })

  it("AC-21: reports optional-content layers and pdf-container forms and portfolios", () => {
    const structured = (overrides: Partial<typeof STRUCTURE>) =>
      assessSource(input([page(1)], withPdf({ structure: { ...STRUCTURE, ...overrides } })))

    expect(finding(structured({ layers: 2, layersOffByDefault: 1, layerNames: ["English", "Kiswahili"] }), "optional-content")).toEqual({
      id: "optional-content", kind: "optional-content", severity: "warning", pageIds: [],
      params: { layers: 2, off: 1, names: ["English", "Kiswahili"] }, evidence: [], recommendation: NONE,
    })
    expect(finding(structured({}), "optional-content")).toBeUndefined()

    const container = (overrides: Partial<typeof STRUCTURE>) => finding(structured(overrides), "pdf-container")
    expect(container({ portfolio: true })).toEqual({
      id: "pdf-container", kind: "pdf-container", severity: "critical", pageIds: [],
      params: { form: "none", portfolio: true, attachments: 0 }, evidence: [],
      recommendation: { type: "action", action: "get-text-pdf" },
    })
    // A dynamic form shows a "please wait" page in place of the book.
    expect(container({ xfa: true, needsRendering: true })).toMatchObject({ severity: "critical", params: { form: "dynamic", portfolio: false } })
    expect(container({ xfa: true })).toMatchObject({ severity: "warning", params: { form: "static" } })
    expect(container({ embeddedFiles: 2 })).toMatchObject({ severity: "info", params: { form: "none", attachments: 2 } })
    expect(container({})).toBeUndefined()
    expect(structured({ portfolio: true }).summary.readiness).toBe("poor")

    // A structure nobody read: both kinds are not looked at, for the whole book.
    const unread = assessSource(input([page(1), page(2)], withPdf({ structure: null })))
    expect(unread.findings).toEqual([])
    expect(unread.summary.incomplete).toEqual(["optional-content", "pdf-container"].map((kind) => ({ kind, reason: "no-signals", pageIds: [] })))
    expect(unread.summary.incompletePages).toBe(2)
  })

  it("AC-22: reports raster-occluded for opaque content painted over a raster", () => {
    const PHOTO = "pg001_im001"
    const photo = placed(PHOTO, 100, 100, 300, 300)
    const occluded = (coveredRatio: number, byKind: "fill" | "image" = "fill", overrides: Partial<PageAssessmentInput> = {}) =>
      assessSource(input([page(1, { images: [photo], signals: signals({ occludedRasters: [{ imageId: PHOTO, coveredRatio, byKind }] }), ...overrides })]))

    expect(finding(occluded(0.1), "raster-occluded")).toEqual({
      id: "raster-occluded:pg001", kind: "raster-occluded", severity: "info", pageIds: ["pg001"],
      params: { rasters: 1, coveredRatio: 0.1, byKind: "fill" }, evidence: [{ pageId: "pg001", imageId: PHOTO }],
      recommendation: { type: "action", action: "figure-cleanup" },
    })
    expect(finding(occluded(0.09), "raster-occluded")).toBeUndefined()
    // A plate under a white panel is a page background, not a hidden picture.
    expect(finding(occluded(0.4, "fill", { images: [raster(PHOTO, 0.9)] }), "raster-occluded")).toBeUndefined()

    // The raster over the photo is its overlay: raster-overlay-split already reports the pair.
    const pair = [photo, placed("pg001_im002", 150, 150, 100, 100)]
    const overlaid = occluded(0.12, "image", { images: pair })
    expect(finding(overlaid, "raster-overlay-split")).toBeDefined()
    expect(finding(overlaid, "raster-occluded")).toBeUndefined()
    // A fill over the same photo is something else, and is reported.
    expect(finding(occluded(0.12, "fill", { images: pair }), "raster-occluded")).toBeDefined()

    // Several rasters on a page: one finding, the most covered first.
    const two = assessSource(input([page(1, {
      images: [photo, placed("pg001_im003", 100, 500, 200, 200)],
      signals: signals({ occludedRasters: [{ imageId: PHOTO, coveredRatio: 0.2, byKind: "fill" }, { imageId: "pg001_im003", coveredRatio: 0.55, byKind: "image" }] }),
    })]))
    expect(finding(two, "raster-occluded")).toMatchObject({
      params: { rasters: 2, coveredRatio: 0.55, byKind: "image" },
      evidence: [{ pageId: "pg001", imageId: "pg001_im003" }, { pageId: "pg001", imageId: PHOTO }],
    })

    // The extractor's pass ran out of budget on the page: said, not passed over.
    const truncated = assessSource(input([page(1, { images: [photo], signals: signals({ truncated: ["raster-occluded"] }) }), page(2)]))
    expect(truncated.summary.incomplete).toEqual([{ kind: "raster-occluded", reason: "budget", pageIds: ["pg001"] }])
  })

  it("AC-24: every remaining kind fires at its threshold and not below", () => {
    const book = (...bookPages: PageAssessmentInput[]) => input(bookPages)
    const inked = (inkFraction: number) => emptyPage(1, { signals: signals({ inkFraction }) })
    const glyphs = (unmappedGlyphs: number, replacementChars: number) => page(1, { signals: signals({ totalGlyphs: 1000, unmappedGlyphs, replacementChars }) })
    const photo = (nativeWidth: number, overrides: Partial<AssessmentImage> = {}) =>
      page(1, { images: [placed("pg001_im001", 100, 100, 144, 144, { nativeWidth, nativeHeight: nativeWidth, ...overrides })] })
    const coloured = (colorClass: SourcePageSignals["rasters"][number]["colorClass"], masks: { imageMask?: boolean; softMask?: boolean } = {}) =>
      page(1, { images: [placed("pg001_im001", 100, 100, 144, 144)], signals: signals({ rasters: [{ ...rasterSignal("pg001_im001", masks), colorClass }] }) })
    const stamped = (watermark: PageAssessmentInput["watermark"]) => pages(4, (n) => page(n, { watermark: n <= 2 ? watermark : NO_WATERMARK }))
    const removalOn = withSettings({ removeWatermarks: true })
    const megapixels = (side: number) => page(1, { images: [{ ...raster("pg001_im001", 0.5), nativeWidth: side, nativeHeight: side }] })
    const latin = (letters: number) => input([page(1, { scripts: { Latn: letters } })], withSettings({ editingLanguage: "ru" }))

    const table: Array<{ name: string; kind: string; fires: SourceAssessmentInput; expect: object; quiet: SourceAssessmentInput; quietExpect?: object }> = [
      { name: "ink and no text, at 0.5 % ink", kind: "ink-without-text", fires: book(inked(0.005)), expect: { id: "ink-without-text:pg001", severity: "info", params: { ink: 0.005 }, recommendation: NONE }, quiet: book(inked(0.0049)) },
      { name: "ink over a page with text", kind: "ink-without-text", fires: book(inked(0.3)), expect: { severity: "info" }, quiet: book(page(1, { signals: signals({ inkFraction: 0.3 }) })) },
      { name: "a blank page, under 0.1 % ink", kind: "blank-page", fires: book(inked(0.0009)), expect: { id: "blank-page:pg001", severity: "info", recommendation: NONE }, quiet: book(inked(0.001)) },
      { name: "unmapped glyphs above 2 %", kind: "text-unmapped-glyphs", fires: book(glyphs(15, 6)), expect: { id: "text-unmapped-glyphs:pg001", severity: "warning", params: { unmapped: 15, replacement: 6, total: 1000, ratio: 0.021 }, recommendation: { type: "action", action: "get-text-pdf" } }, quiet: book(glyphs(14, 6)), quietExpect: { severity: "info", params: { ratio: 0.02 } } },
      { name: "one unmapped glyph", kind: "text-unmapped-glyphs", fires: book(glyphs(0, 1)), expect: { severity: "info" }, quiet: book(glyphs(0, 0)) },
      { name: "Latin text for a Cyrillic language, from 20 letters", kind: "script-mismatch", fires: latin(20), expect: { severity: "warning", params: { textScript: "Latn" } }, quiet: latin(19) },
      { name: "a raster under 100 dpi", kind: "low-resolution-raster", fires: book(photo(199)), expect: { severity: "info", params: { minDpi: 99.5, uniform: false } }, quiet: book(photo(200)) },
      { name: "a CMYK raster", kind: "needs-convert-colorspace", fires: book(coloured("cmyk")), expect: { id: "needs-convert-colorspace", severity: "info", pageIds: ["pg001"], params: { count: 1, cmyk: 1, indexed: 0, separation: 0, lab: 0 }, recommendation: NONE }, quiet: book(coloured("rgb")) },
      { name: "a separation raster", kind: "needs-convert-colorspace", fires: book(coloured("separation")), expect: { params: { count: 1, separation: 1 } }, quiet: book(coloured("gray")) },
      { name: "an indexed or Lab raster", kind: "needs-convert-colorspace", fires: book(coloured("indexed"), page(2, { images: [placed("pg002_im001", 0, 0, 144, 144)], signals: signals({ rasters: [{ ...rasterSignal("pg002_im001"), colorClass: "lab" }] }) })), expect: { pageIds: ["pg001", "pg002"], params: { count: 2, indexed: 1, lab: 1 } }, quiet: book(coloured("other")) },
      { name: "a blended raster", kind: "layered-artwork", fires: book(photo(600, { blendMode: "multiply" })), expect: { severity: "info", params: { blend: 1 } }, quiet: book(photo(600, { blendMode: "normal" })) },
      { name: "a raster under full opacity", kind: "layered-artwork", fires: book(photo(600, { opacity: 0.99 })), expect: { params: { opacity: 1 } }, quiet: book(photo(600, { opacity: 1 })) },
      { name: "a clipped raster", kind: "layered-artwork", fires: book(photo(600, { clipped: true })), expect: { params: { clip: 1 } }, quiet: book(photo(600)) },
      { name: "a stencil", kind: "layered-artwork", fires: book(coloured("gray", { imageMask: true })), expect: { params: { stencil: 1, softMask: 0 } }, quiet: book(coloured("gray")) },
      { name: "a soft-masked raster", kind: "layered-artwork", fires: book(coloured("rgb", { softMask: true })), expect: { params: { stencil: 0, softMask: 1 } }, quiet: book(coloured("rgb")) },
      { name: "a text stamp, with removal off", kind: "watermark-detected", fires: book(...stamped({ textSignatures: 1, cleanedImages: 0 })), expect: { id: "watermark-detected", severity: "warning", pageIds: ["pg001", "pg002"], params: { pages: 2 }, recommendation: { type: "setting", key: "remove_watermarks", value: true } }, quiet: book(...stamped(NO_WATERMARK)) },
      { name: "stamps removed, with removal on", kind: "watermark-detected", fires: input(stamped({ textSignatures: 2, cleanedImages: 3 }), removalOn), expect: { severity: "info", pageIds: ["pg001", "pg002"], params: { removedText: 2, removedImage: 2 }, recommendation: NONE }, quiet: input(stamped(NO_WATERMARK), removalOn) },
      { name: "a stamp removed from images only", kind: "watermark-detected", fires: input(stamped({ textSignatures: 0, cleanedImages: 1 }), removalOn), expect: { severity: "info", params: { removedText: 0, removedImage: 2 } }, quiet: book(...stamped({ textSignatures: 0, cleanedImages: 1 })) },
      { name: "more than 300 pages", kind: "book-scale", fires: book(...pages(301, (n) => page(n))), expect: { severity: "warning", params: { pages: 301 } }, quiet: book(...pages(300, (n) => page(n))) },
      { name: "more than 500 megapixels", kind: "book-scale", fires: book(megapixels(22400)), expect: { params: { megapixels: 501.8 } }, quiet: book(megapixels(22360)) },
      { name: "more than 1,500 vector shapes", kind: "shape-flood", fires: book(page(1, { counters: { vectorShapes: 1501, imageShapes: 0 } })), expect: { severity: "info" }, quiet: book(page(1, { counters: { vectorShapes: 1500, imageShapes: 60 } })) },
      { name: "more than 60 rasters", kind: "shape-flood", fires: book(page(1, { counters: { vectorShapes: 0, imageShapes: 61 } })), expect: { params: { rasters: 61 } }, quiet: book(page(1, { counters: { vectorShapes: 0, imageShapes: 60 } })) },
    ]
    for (const row of table) {
      const fired = assessSource(row.fires)
      expect(SourceAssessment.safeParse(fired).success, `${row.name}: the node is valid`).toBe(true)
      expect(finding(fired, row.kind), `${row.name}: fires`).toMatchObject({ kind: row.kind, ...row.expect })
      const quiet = finding(assessSource(row.quiet), row.kind)
      if (row.quietExpect) expect(quiet, `${row.name}: just below`).toMatchObject(row.quietExpect)
      else expect(quiet, `${row.name}: just below`).toBeUndefined()
    }
  })

  it.each([false, true])("keeps both physical pages of the last spread when trimming (automatic %s)", (spreadMode) => {
    const blank = (n: number) => emptyPage(n, { signals: signals({ inkFraction: 0 }) })
    const spread = page(2, { pageId: "pg002003", pageWidth: 1200 })
    for (const trailing of [true, false]) {
      const book = input([blank(1), spread, ...(trailing ? [blank(4)] : [])])
      book.pdf.totalPagesInPdf = trailing ? 4 : 3
      book.settings = { ...book.settings, spreadMode, spreadPairs: spreadMode ? [] : [2] }
      expect(finding(assessSource(book), "blank-page")?.recommendation).toMatchObject({
        action: "trim-page-range", params: { start: 2, end: 3 },
      })
    }
  })

  it("recommends trimming the page range for blank pages at either end only", () => {
    const blank = (n: number) => emptyPage(n, { signals: signals({ inkFraction: 0 }) })
    const book = (blankPages: number[], total = 8) => assessSource(input(pages(total, (n) => (blankPages.includes(n) ? blank(n) : page(n)))))
    const blanks = (result: SourceAssessment) => result.findings.filter((item) => item.kind === "blank-page")

    const ends = blanks(book([1, 2, 5, 8]))
    expect(ends.map((item) => item.id)).toEqual(["blank-page:pg001", "blank-page:pg002", "blank-page:pg005", "blank-page:pg008"])
    const trim = { type: "action", action: "trim-page-range", params: { start: 3, end: 7 } }
    expect(ends.map((item) => item.recommendation)).toEqual([trim, trim, { type: "action", action: "none" }, trim])
    expect(book([1, 2, 5, 8]).pages[0]?.pageType).toBe("blank")
    // Only the middle: nothing to trim.
    expect(blanks(book([4])).map((item) => item.recommendation)).toEqual([{ type: "action", action: "none" }])
    // A cover is a picture, never a blank page.
    const covered = assessSource(input([imageOnlyPage(1), blank(2), page(3), page(4)]))
    expect(blanks(covered).map((item) => [item.id, item.recommendation.type === "action" && item.recommendation.action])).toEqual([["blank-page:pg002", "none"]])
    // A book of blank pages has no range to keep.
    expect(blanks(book([1, 2, 3], 3)).map((item) => item.recommendation)).toEqual(Array(3).fill({ type: "action", action: "none" }))
  })

  it("AC-33: an extraction without signals reports the missing checks as incomplete", () => {
    const unsignalled = (n: number, overrides: Partial<PageAssessmentInput> = {}) => page(n, { signals: null, watermark: null, ...overrides })
    const book = input([
      unsignalled(1), unsignalled(2, { pageHeight: 1000 }),
      unsignalled(3, { images: [placed("pg003_im001", 100, 100, 200, 200, { opacity: 0.5 })] }),
    ], withPdf({ permissions: null, structure: null }))
    const result = assessSource(book)
    const everyPage = ["pg001", "pg002", "pg003"]

    expect(SourceAssessment.parse(result)).toEqual(result)
    // Every kind that reads a signal, page by page; every document kind, for the whole book.
    expect(result.summary.incomplete).toEqual([
      ...PAGE_FED.map((kind) => ({ kind, reason: "no-signals", pageIds: everyPage })),
      ...DOCUMENT_FED.map((kind) => ({ kind, reason: "no-signals", pageIds: [] })),
    ])
    expect(result.summary).toMatchObject({ coverage: "partial", incompletePages: 3 })
    expect(result.pages.map((item) => item.unevaluated)).toEqual([PAGE_FED, PAGE_FED, PAGE_FED])
    // The halves that need no signal still run.
    expect(result.findings.map((item) => item.id)).toEqual(["layered-artwork", "page-geometry"])
    expect(finding(result, "page-geometry")).toMatchObject({ severity: "warning", pageIds: ["pg002"] })
    expect(finding(result, "layered-artwork")).toMatchObject({ params: { count: 1, opacity: 1 } })
    // The trigger changes nothing else: a Reassess of the same input gives the same node.
    const reassessed = assessSource({ ...book, trigger: "reassess" })
    expect({ ...reassessed, trigger: "extract" }).toEqual(result)

    // With everything recorded, nothing is left out.
    const recorded = assessSource(input(pages(3, (n) => page(n))))
    expect(recorded.summary).toMatchObject({ incomplete: [], coverage: "complete", incompletePages: 0 })
  })
})

/** A stored image as the extractor hands it over. */
const image = (id: string, index: number) =>
  ({ imageId: `${id}_im00${index}`, pageId: id, buffer: Buffer.from(`${id}-${index}`), format: "png" as const, hash: `${id}-${index}`, width: 200, height: 100, renderMethod: "raster" as const, bounds: { x: 1, y: 2, width: 30, height: 40 } })
/** An extracted page with its render and two images. */
const extracted = (id: string, pageNumber: number, text: string, renderHash = `render-${id}`) => ({
  pageId: id, pageNumber, text,
  pageImage: { imageId: `${id}_page`, pageId: id, buffer: Buffer.from(renderHash), format: "png" as const, hash: renderHash, width: 1200, height: 1600 },
  images: [image(id, 1), image(id, 2)],
  positionedText: { drawItems: [], pageWidth: 600, pageHeight: 800, renderWidth: 1200, renderHeight: 1600 },
})

/** A book in a temporary folder for the tests of one `describe`. */
function storedBook() {
  let root: string
  const LABEL = "book"
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-source-assessment-")) })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  const withStorage = <T,>(run: (storage: Storage) => T): T => {
    const storage = createBookStorage(LABEL, root)
    try { return run(storage) } finally { storage.close() }
  }
  const sql = (statement: string, params: Array<string | number | null> = []) => {
    const db = openBookDb(path.join(root, LABEL, `${LABEL}.db`))
    try { db.run(statement, params) } finally { db.close() }
  }
  const addImageRow = (imageId: string, id: string, source: string) =>
    sql("INSERT INTO images (image_id, page_id, path, hash, width, height, source, render_method, bounds_x, bounds_y, bounds_w, bounds_h) VALUES (?, ?, ?, ?, 10, 10, ?, NULL, NULL, NULL, NULL, NULL)",
      [imageId, id, `images/${imageId}.png`, `hash-${imageId}`, source])
  return { withStorage, sql, addImageRow }
}

describe("freshness", () => {
  const pair = (id: string, evidenceHash: string) => ({ pageId: id, evidenceHash })

  it("AC-43: an assessment of pages the book no longer has is never shown as current", () => {
    const assessed = [pair("pg004", "a"), pair("pg005", "b")]

    expect(sourceAssessmentFreshness(assessed, [pair("pg005", "b"), pair("pg004", "a")])).toBe("current")
    expect(sourceAssessmentFreshness([], [])).toBe("current")
    // A merged pair under a new id, a page added, a page removed.
    expect(sourceAssessmentFreshness(assessed, [pair("pg004005", "c")])).toBe("pages-changed")
    expect(sourceAssessmentFreshness(assessed, [...assessed, pair("pg006", "d")])).toBe("pages-changed")
    expect(sourceAssessmentFreshness(assessed, [pair("pg004", "a")])).toBe("pages-changed")
    // The same ids with another fingerprint, and two pages that swapped fingerprints.
    expect(sourceAssessmentFreshness(assessed, [pair("pg004", "a"), pair("pg005", "x")])).toBe("pages-changed")
    expect(sourceAssessmentFreshness(assessed, [pair("pg004", "b"), pair("pg005", "a")])).toBe("pages-changed")
  })

  describe("pageEvidenceHashes", () => {
    const { withStorage, sql, addImageRow } = storedBook()
    const hashes = () => withStorage((storage) => pageEvidenceHashes(storage))
    const hashOf = (id: string) => hashes().find((item) => item.pageId === id)?.evidenceHash

    beforeEach(() => withStorage((storage) => {
      for (const [id, pageNumber] of [["pg004", 4], ["pg005", 5]] as const) {
        const item = extracted(id, pageNumber, `Text of ${id}`)
        storage.putExtractedPage(item)
        storage.putNodeData("positioned-text", id, item.positionedText)
        storage.putNodeData("extraction-debug", id, { pageId: id, totalShapes: 3, groups: [] })
      }
    }))

    it("gives every stored page a fingerprint, in page order, the same on every read", () => {
      const first = hashes()
      expect(first.map((item) => item.pageId)).toEqual(["pg004", "pg005"])
      expect(first[0].evidenceHash).toMatch(/^[0-9a-f]{64}$/)
      expect(first[0].evidenceHash).not.toBe(first[1].evidenceHash)
      expect(hashes()).toEqual(first)
      expect(sourceAssessmentFreshness(first, hashes())).toBe("current")
    })

    it.each<[string, () => void]>([
      ["the page text", () => withStorage((storage) => storage.putExtractedPage(extracted("pg004", 4, "Other text")))],
      ["the page number", () => sql("UPDATE pages SET page_number = 40 WHERE page_id = 'pg004'")],
      ["the render row's hash", () => withStorage((storage) => storage.putExtractedPage(extracted("pg004", 4, "Text of pg004", "another-render")))],
      ["an extraction-written image row added", () => addImageRow("pg004_im003", "pg004", "extract")],
      ["an extraction-written image row removed", () => sql("DELETE FROM images WHERE image_id = 'pg004_im002'")],
      ["an image row's hash", () => sql("UPDATE images SET hash = 'changed' WHERE image_id = 'pg004_im001'")],
      ["an image row's size", () => sql("UPDATE images SET width = 201 WHERE image_id = 'pg004_im001'")],
      ["an image row's render method", () => sql("UPDATE images SET render_method = 'page-crop' WHERE image_id = 'pg004_im001'")],
      ["an image row's bounds", () => sql("UPDATE images SET bounds_w = 31 WHERE image_id = 'pg004_im001'")],
      ["an image row without bounds", () => sql("UPDATE images SET bounds_x = NULL, bounds_y = NULL, bounds_w = NULL, bounds_h = NULL WHERE image_id = 'pg004_im001'")],
      ["the positioned-text data", () => withStorage((storage) => storage.putNodeData("positioned-text", "pg004", { drawItems: [], pageWidth: 601, pageHeight: 800, renderWidth: 1200, renderHeight: 1600 }))],
      ["the extraction-debug data", () => withStorage((storage) => storage.putNodeData("extraction-debug", "pg004", { pageId: "pg004", totalShapes: 4, groups: [] }))],
      ["a missing extraction-debug node", () => sql("DELETE FROM node_data WHERE node = 'extraction-debug' AND item_id = 'pg004'")],
    ])("AC-43: a page back under its id with the same render and other images is out of date (%s)", (_name, change) => {
      const before = hashes()
      change()
      const after = hashes()

      expect(after.find((item) => item.pageId === "pg004")?.evidenceHash).not.toBe(before[0].evidenceHash)
      expect(after.find((item) => item.pageId === "pg005")?.evidenceHash).toBe(before[1].evidenceHash)
      expect(sourceAssessmentFreshness(before, after)).toBe("pages-changed")
    })

    it.each<[string, () => void]>([
      ["a crop", () => addImageRow("pg004_im001_crop_v1", "pg004", "crop")],
      ["a segment", () => addImageRow("pg004_im001_seg001_v1", "pg004", "segment")],
      ["an upload", () => addImageRow("pg004_upload1", "pg004", "upload")],
      ["a translated image", () => addImageRow("pg004_im001_tr_fr", "pg004", "translate")],
      ["a pruned image in a new image-filtering version", () => withStorage((storage) => storage.putNodeData("image-filtering", "pg004", { images: [{ imageId: "pg004_im001", isPruned: true, reason: "too small" }] }))],
      ["a new image-meaningfulness version", () => withStorage((storage) => storage.putNodeData("image-meaningfulness", "pg004", { images: [{ imageId: "pg004_im001", isPruned: true, reason: "duplicate of pg005_im001" }] }))],
      ["a new assessment version", () => withStorage((storage) => storage.putNodeData("source-assessment", "book", { schemaVersion: 1 }))],
      ["the same positioned-text data written again", () => withStorage((storage) => storage.putNodeData("positioned-text", "pg004", extracted("pg004", 4, "Text of pg004").positionedText))],
    ])("AC-43: what a later step adds to a page leaves its fingerprint unchanged (%s)", (_name, change) => {
      const before = hashes()
      change()
      expect(hashes()).toEqual(before)
      expect(sourceAssessmentFreshness(before, hashes())).toBe("current")
    })

    it("fingerprints the node versions a page is built from: a rollback brings the fingerprint back", () => {
      const before = hashOf("pg004")
      withStorage((storage) => storage.putNodeData("extraction-debug", "pg004", { pageId: "pg004", totalShapes: 9, groups: [] }))
      expect(hashOf("pg004")).not.toBe(before)

      withStorage((storage) => storage.setCurrentNodeVersion("extraction-debug", "pg004", 1))
      expect(hashOf("pg004")).toBe(before)
    })

    it("compares the two nodes as stored: the same data in another key order reads as changed", () => {
      const before = hashes()
      // Extraction writes one key order, so this only happens to a node written by other code.
      withStorage((storage) => storage.putNodeData("positioned-text", "pg004", { renderHeight: 1600, renderWidth: 1200, pageHeight: 800, pageWidth: 600, drawItems: [] }))
      expect(sourceAssessmentFreshness(before, hashes())).toBe("pages-changed")
      expect(hashOf("pg005")).toBe(before[1].evidenceHash)
    })

    it("tells a node the page does not have from every text a node can hold", () => {
      const store = (node: string, text: string) => {
        sql("DELETE FROM node_data WHERE node = ? AND item_id = 'pg004'", [node])
        sql("INSERT INTO node_data (node, item_id, version, data) VALUES (?, 'pg004', 1, ?)", [node, text])
      }
      sql("DELETE FROM node_data WHERE node = 'extraction-debug' AND item_id = 'pg004'")
      const withoutNode = hashOf("pg004")
      // Stored text of any kind, valid JSON or not: none of it reads as "no node".
      for (const text of ["null", "", "absent", "\nabsent\n", "{\"absent\":true}"]) {
        store("extraction-debug", text)
        expect(hashOf("pg004")).not.toBe(withoutNode)
      }
      // The end of one node's text is not the start of the next one's.
      const split = (positioned: string, debug: string) => { store("positioned-text", positioned); store("extraction-debug", debug); return hashOf("pg004") }
      expect(split("ab", "c")).not.toBe(split("a", "bc"))
      expect(split("a\ndata\nb", "c")).not.toBe(split("a", "b\ndata\nc"))
      expect(split("ab", "c")).toBe(split("ab", "c"))
    })

    it("reads the whole book in four storage reads, whatever its page count (open question 11)", () => {
      const reads = withStorage((storage) => {
        for (let pageNumber = 6; pageNumber < 40; pageNumber++) {
          const id = `pg${String(pageNumber).padStart(3, "0")}`
          storage.putExtractedPage(extracted(id, pageNumber, `Text of ${id}`))
          storage.putNodeData("positioned-text", id, { pageWidth: pageNumber })
        }
        const calls: string[] = []
        const counted = new Proxy(storage, {
          get(target, name, receiver) {
            const value = Reflect.get(target, name, receiver)
            if (typeof value !== "function" || name === "readSnapshot") return value
            return (...args: unknown[]) => { calls.push(String(name)); return (value as (...input: unknown[]) => unknown).apply(target, args) }
          },
        })
        expect(pageEvidenceHashes(counted)).toHaveLength(36)
        return calls.sort()
      })
      expect(reads).toEqual(["getCurrentNodeTexts", "getCurrentNodeTexts", "getImagesBySource", "getPages"])
    })

    it("reads a merged pair under its new id as changed pages", () => {
      const before = hashes()
      withStorage((storage) => {
        storage.putExtractedPage(extracted("pg004005", 4, "Both pages"))
        storage.deletePage("pg004")
        storage.deletePage("pg005")
      })
      expect(hashes().map((item) => item.pageId)).toEqual(["pg004005"])
      expect(sourceAssessmentFreshness(before, hashes())).toBe("pages-changed")
      expect(hashOf("pg004")).toBeUndefined()
    })
  })
})

describe("building the input", () => {
  const { withStorage, addImageRow } = storedBook()
  const REMOVAL_OFF = { removeWatermarks: false }
  const REMOVAL_ON = { removeWatermarks: true }
  const BOUNDS = { x: 1, y: 2, width: 30, height: 40 }

  /** pg004 as an extraction leaves it: the second image is a figure painted first, under the text and the first image. */
  const pg004 = () => ({
    ...extracted("pg004", 4, "Text of pg004"),
    positionedText: {
      drawItems: [
        { kind: "image" as const, imageId: "pg004_im002", bounds: BOUNDS, clipPath: "M0 0H30V40Z", blendMode: "multiply", opacity: 0.5 },
        { kind: "paragraph" as const, textId: "pg004_p000", top: 60, left: 50, lineHeight: 12, segments: [], text: "Hello  big\nworld" },
        { kind: "image" as const, imageId: "pg004_im001", bounds: BOUNDS },
      ],
      pageWidth: 600, pageHeight: 800, renderWidth: 1200, renderHeight: 1600,
    },
    extractionDebug: {
      pageId: "pg004", totalShapes: 9, totalTextShapes: 0, totalVectorShapes: 7, totalImageShapes: 2, backgroundsFiltered: 0,
      groupsBeforeMerge: 1, groupsAfterMerge: 1, textOnlyGroupsSkipped: 0, tooSmallGroupsSkipped: 0,
      groups: [{
        imageId: "pg004_im002", groupIndex: 3, shapeCount: 7, shapes: [], groupBbox: [0, 0, 30, 40] as [number, number, number, number],
        hasImages: true, hasText: false, hasNonText: true, renderMethod: "raster" as const, renderReason: "test", coveredRasterImageIds: ["pg004_im001"],
      }],
    },
  })
  const store = (page: ReturnType<typeof pg004>) => withStorage((storage) => {
    storage.putExtractedPage(page)
    storage.putNodeData("positioned-text", page.pageId, page.positionedText)
    storage.putNodeData("extraction-debug", page.pageId, page.extractionDebug)
  })
  const fromStorage = (id = "pg004", signals: SourcePageSignals | null = null, extraction = REMOVAL_OFF) =>
    withStorage((storage) => pageInputFromStorage(storage, id, signals, extraction))

  beforeEach(() => store(pg004()))

  it("reads each raster's clip box from the path extraction stored, in the placement's coordinates", () => {
    const page = pg004()
    // The right half of a merged spread: extraction has already moved the placement and its
    // clip path by the left page's width, so the box is read as stored, with no shift here.
    const onRightPage = { x: 700, y: 100, width: 470, height: 332 }
    page.positionedText.drawItems[0] = { kind: "image", imageId: "pg004_im002", bounds: onRightPage, clipPath: "M700 100L840 100L840 227L700 227Z", blendMode: "multiply", opacity: 0.5 }
    page.positionedText.pageWidth = 1200
    store(page)
    const images = fromStorage().images
    expect(images.find((image) => image.imageId === "pg004_im002")).toMatchObject({ clipped: true, clipBounds: { x: 700, y: 100, width: 140, height: 127 } })
    // No clip path: not clipped, and no box.
    expect(images.find((image) => image.imageId === "pg004_im001")).toMatchObject({ clipped: false, clipBounds: null })
  })

  it("keeps a raster clipped when its clip path cannot be read", () => {
    for (const clipPath of ["M0 0H30V40Z", "junk", "M0 0L10"]) {
      const page = pg004()
      page.positionedText.drawItems[0] = { ...page.positionedText.drawItems[0], clipPath } as never
      store(page)
      expect(fromStorage().images.find((image) => image.imageId === "pg004_im002"), clipPath).toMatchObject({ clipped: true, clipBounds: null })
    }
  })

  it("builds a page from the rows and nodes extraction stored", () => {
    expect(fromStorage()).toEqual({
      pageId: "pg004", pageNumber: 4,
      textChars: 11, scripts: scriptHistogram("Text of pg004"),
      textBlocks: [{ x: 50, y: 60, chars: 13 }],
      pageWidth: 600, pageHeight: 800,
      images: [
        { imageId: "pg004_im001", hash: "pg004-1", nativeWidth: 200, nativeHeight: 100, bounds: BOUNDS, renderMethod: "raster", paintOrder: 2, blendMode: null, opacity: null, clipped: false, clipBounds: null },
        // Its stored path uses commands the box reader does not know: clipped, box unknown.
        { imageId: "pg004_im002", hash: "pg004-2", nativeWidth: 200, nativeHeight: 100, bounds: BOUNDS, renderMethod: "raster", paintOrder: 0, blendMode: "multiply", opacity: 0.5, clipped: true, clipBounds: null },
      ],
      figures: [{ imageId: "pg004_im002", groupIndex: 3, bounds: BOUNDS, renderMethod: "raster", coveredRasterImageIds: ["pg004_im001"] }],
      counters: { vectorShapes: 7, imageShapes: 2 },
      signals: null,
      watermark: null,
    })
  })

  it("builds the same page from memory and from storage", () => {
    // The extractor hands the images over in its own order; the stored rows come back by id.
    const inMemory = { ...pg004(), images: [...pg004().images].reverse() }
    expect(pageInputFromExtractedPage(inMemory, REMOVAL_OFF)).toEqual(fromStorage())
  })

  it("reads only the images extraction wrote, and never the page render", () => {
    const before = fromStorage()
    addImageRow("pg004_im001_crop_v1", "pg004", "crop")
    addImageRow("pg004_im001_seg001_v1", "pg004", "segment")
    addImageRow("pg004_upload1", "pg004", "upload")
    addImageRow("pg004_im001_tr_fr", "pg004", "translate")

    expect(fromStorage()).toEqual(before)
    expect(before.images.map((item) => item.imageId)).toEqual(["pg004_im001", "pg004_im002"])
  })

  it("carries the signals it is given and adds none of its own", () => {
    expect(fromStorage("pg004", SIGNALS).signals).toEqual(SIGNALS)
    expect(pageInputFromExtractedPage(pg004(), REMOVAL_OFF).signals).toBeNull()
    // In memory they are the extractor's, when its signal pass gave any.
    expect(pageInputFromExtractedPage({ ...pg004(), sourceSignals: SIGNALS }, REMOVAL_OFF).signals).toEqual(SIGNALS)
    expect(pageInputFromExtractedPage({ ...pg004(), sourceSignals: null }, REMOVAL_OFF).signals).toBeNull()
    expect(pageInputFromExtractedPage({ ...pg004(), sourceSignals: SIGNALS }, REMOVAL_OFF)).toEqual(fromStorage("pg004", SIGNALS))
  })

  it("records what watermark removal took from the page, and nothing when removal was off", () => {
    const signature = { text: "DRAFT", bbox: [0, 0, 10, 10] as [number, number, number, number], rotated: true, pagesSeen: 4, pagesSampled: 4 }
    const stamp = { bbox: [0, 0, 10, 10] as [number, number, number, number], peakOpacity: 0.3, colourFade: 0, overContent: 0, replacesContent: 0, pagesSampled: 4, cleanedImageStrengths: [1, 0.8, 1] }
    const cleaned = pg004()
    store({ ...cleaned, extractionDebug: { ...cleaned.extractionDebug, watermarks: [signature, signature], rasterWatermark: stamp } })

    expect(fromStorage("pg004", null, REMOVAL_ON).watermark).toEqual({ textSignatures: 2, cleanedImages: 3 })
    // Without removal no detection ran, whatever the record holds.
    expect(fromStorage("pg004", null, REMOVAL_OFF).watermark).toBeNull()

    store(pg004())
    expect(fromStorage("pg004", null, REMOVAL_ON).watermark).toEqual({ textSignatures: 0, cleanedImages: 0 })
  })

  it("builds a page that has no positioned text and no debug record", () => {
    withStorage((storage) => storage.putExtractedPage(extracted("pg009", 9, "")))

    expect(fromStorage("pg009")).toMatchObject({
      pageId: "pg009", textChars: 0, textBlocks: [], pageWidth: 0, pageHeight: 0, figures: [],
      counters: { vectorShapes: 0, imageShapes: 0 },
      images: [{ imageId: "pg009_im001", paintOrder: null, blendMode: null, opacity: null, clipped: false }, { imageId: "pg009_im002" }],
    })
  })

  it("refuses a page the book does not have", () => {
    expect(() => fromStorage("pg404")).toThrow(/pg404/)
  })

  it("adds each page's fingerprint from storage, and refuses a page without one", () => {
    const stored = withStorage((storage) => pageEvidenceHashes(storage))
    const page = fromStorage()

    expect(withStorage((storage) => withEvidenceHashes(storage, [page]))).toEqual([{ ...page, evidenceHash: stored[0].evidenceHash }])
    expect(() => withStorage((storage) => withEvidenceHashes(storage, [{ ...page, pageId: "pg404" }]))).toThrow(/pg404/)
  })

  describe("reusableSignals", () => {
    const OTHER: SourcePageSignals = { ...SIGNALS, inkFraction: 0.7 }
    /** The latest version: it assessed pg004 and pg005 as they are stored now, pg005 without signals. */
    const latest = () => withStorage((storage) => {
      const hashed = withEvidenceHashes(storage, [
        pageInputFromStorage(storage, "pg004", OTHER, REMOVAL_OFF),
        pageInputFromStorage(storage, "pg005", null, REMOVAL_OFF),
      ])
      return assessSource(input(hashed))
    })
    const reusable = (version: SourceAssessment | null) => withStorage((storage) => [...reusableSignals(version, storage)])

    beforeEach(() => withStorage((storage) => storage.putExtractedPage(extracted("pg005", 5, "Text of pg005"))))

    it("AC-43: a Reassess reuses signals only for unchanged pages", () => {
      const version = latest()
      expect(reusable(version)).toEqual([["pg004", OTHER]])

      // The page is back under its id with another text: its signals describe another extraction.
      withStorage((storage) => storage.putExtractedPage(extracted("pg004", 4, "Other text")))
      expect(reusable(version)).toEqual([])
    })

    it("AC-43: a page the latest version did not assess, and a book without a version, have no signals to reuse", () => {
      const version = latest()
      withStorage((storage) => {
        storage.putExtractedPage(extracted("pg004005", 4, "Both pages"))
        storage.deletePage("pg004")
        storage.deletePage("pg005")
      })

      expect(reusable(version)).toEqual([])
      expect(reusable(null)).toEqual([])
    })
  })
})
