import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createBookStorage, openBookDb, type Storage } from "@adt/storage"
import { SourceAssessment, type SourcePageSignals } from "@adt/types"
import {
  SOURCE_RULES_VERSION,
  SOURCE_THRESHOLDS,
  assessSource,
  pageEvidenceHashes,
  scriptHistogram,
  sourceAssessmentFreshness,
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

function pageId(pageNumber: number): string {
  return `pg${String(pageNumber).padStart(3, "0")}`
}

/** A raster placed at the page origin that covers `share` of the page area. */
function raster(imageId: string, share: number, hash: string | null = null): AssessmentImage {
  return {
    imageId, hash, nativeWidth: 1200, nativeHeight: 1600, renderMethod: "raster",
    bounds: { x: 0, y: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT * share },
  }
}

/** A small extracted image with a hash and no page-wide placement. */
function picture(imageId: string, hash: string): AssessmentImage {
  return { imageId, hash, nativeWidth: 200, nativeHeight: 200, renderMethod: "raster", bounds: { x: 10, y: 10, width: 50, height: 50 } }
}

/** A page with a text layer and signals; `overrides` make it something else. */
function page(pageNumber: number, overrides: Partial<PageAssessmentInput> = {}): PageAssessmentInput {
  return {
    pageId: pageId(pageNumber), pageNumber, evidenceHash: `evidence-${pageNumber}`,
    textChars: 900, scripts: { Latn: 800 }, textBlocks: [{ x: 50, y: 60, chars: 900 }],
    pageWidth: PAGE_WIDTH, pageHeight: PAGE_HEIGHT,
    images: [], figures: [], counters: { vectorShapes: 0, imageShapes: 0 },
    signals: SIGNALS,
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
      producerFamily: "other", permissions: null, structure: null,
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
    // 3 of 10 pages are empty: a warning. One page also floods with shapes.
    const book = input(pages(10, (n) => (n <= 3
      ? emptyPage(n, n === 1 ? { counters: { vectorShapes: SOURCE_THRESHOLDS.shapeFloodVectorShapes + 1, imageShapes: 0 } } : {})
      : page(n))))
    const result = assessSource(book)

    expect(result.summary.readiness).toBe("degraded")
    expect(result.summary.counts).toEqual({ info: 0, warning: 2, critical: 0 })
    expect(result.summary.pagesWithFindings).toBe(3)
    expect(result.findings.map((item) => item.id)).toEqual(["text-layer-empty", "shape-flood:pg001"])
    expect(result.pages[0]).toMatchObject({ kinds: ["text-layer-empty", "shape-flood"], severity: "warning" })
    expect(result.pages[1]).toMatchObject({ kinds: ["text-layer-empty"], severity: "warning" })
    expect(result.pages[3]).toMatchObject({ kinds: [], severity: null })

    const poor = assessSource(input(pages(10, (n) => (n <= 8 ? emptyPage(n) : page(n)))))
    expect(poor.summary.readiness).toBe("poor")
  })

  it("gives a page the severity of its worst finding", () => {
    // Page 1 has no text (info for one page in ten) and a flood of shapes (warning).
    const flooded = (n: number) => (n === 1 ? emptyPage(n, { counters: { vectorShapes: SOURCE_THRESHOLDS.shapeFloodVectorShapes + 1, imageShapes: 0 } }) : page(n))
    const result = assessSource(input(pages(10, flooded)))
    expect(finding(result, "text-layer-empty")).toMatchObject({ severity: "info", pageIds: [pageId(1)] })
    expect(finding(result, "shape-flood")).toMatchObject({ severity: "warning", pageIds: [pageId(1)] })
    // Later rules may add kinds to this page; its severity is the worst of them all.
    expect(result.pages[0].kinds).toEqual(expect.arrayContaining(["text-layer-empty", "shape-flood"]))
    expect(result.pages[0].severity).toBe("warning")
  })

  it("reports a check it could not finish as incomplete, never as no findings", () => {
    // Without signals the ink-blank half of the page-type test cannot run (decision 20).
    const book = input(pages(4, (n) => page(n, { signals: n <= 3 ? null : SIGNALS })))
    const result = assessSource(book)

    expect(result.findings).toEqual([])
    expect(result.summary.readiness).toBe("ready")
    expect(result.summary.incomplete).toEqual([{ kind: "mixed-page-types", reason: "no-signals", pageIds: ["pg001", "pg002", "pg003"] }])
    expect(result.summary.coverage).toBe("partial")
    expect(result.summary.incompletePages).toBe(3)
    expect(result.pages.map((item) => item.unevaluated)).toEqual([["mixed-page-types"], ["mixed-page-types"], ["mixed-page-types"], []])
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
      id: "shape-flood:pg002", severity: "warning", pageIds: ["pg002"], params: { shapes: 1501, rasters: 0 },
      evidence: [{ pageId: "pg002" }], recommendation: { type: "action", action: "none" },
    })
    expect(finding(flood(0, 61), "shape-flood")).toMatchObject({ params: { shapes: 0, rasters: 61 } })
  })
})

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
    let root: string
    const LABEL = "book"

    beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-source-assessment-")) })
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

    const image = (id: string, index: number) =>
      ({ imageId: `${id}_im00${index}`, pageId: id, buffer: Buffer.from(`${id}-${index}`), format: "png" as const, hash: `${id}-${index}`, width: 200, height: 100, renderMethod: "raster" as const, bounds: { x: 1, y: 2, width: 30, height: 40 } })
    const extracted = (id: string, pageNumber: number, text: string, renderHash = `render-${id}`) => ({
      pageId: id, pageNumber, text,
      pageImage: { imageId: `${id}_page`, pageId: id, buffer: Buffer.from(renderHash), format: "png" as const, hash: renderHash, width: 1200, height: 1600 },
      images: [image(id, 1), image(id, 2)],
      positionedText: { drawItems: [], pageWidth: 600, pageHeight: 800, renderWidth: 1200, renderHeight: 1600 },
    })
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
      ["the same positioned-text data written again", () => withStorage((storage) => storage.putNodeData("positioned-text", "pg004", { renderHeight: 1600, renderWidth: 1200, pageHeight: 800, pageWidth: 600, drawItems: [] }))],
    ])("AC-43: what a later step adds to a page leaves its fingerprint unchanged (%s)", (_name, change) => {
      const before = hashes()
      change()
      expect(hashes()).toEqual(before)
      expect(sourceAssessmentFreshness(before, hashes())).toBe("current")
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
