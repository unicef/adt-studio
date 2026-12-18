import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("../source-assessment.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../source-assessment.js")>()
  return {
    ...actual,
    pageInputFromExtractedPage: vi.fn(actual.pageInputFromExtractedPage),
    sourceAssessmentWarning: vi.fn(actual.sourceAssessmentWarning),
  }
})

// The fixture's first pages are not a spread. One suggestion is planted, so the
// tests can see that the run hands its suggestions to the assessment.
vi.mock("../spread-detection.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../spread-detection.js")>(),
  detectSpreads: () => [{ lead: 2, confidence: 0.9 }],
}))

import { countPdfPages } from "@adt/pdf"
import { createBookStorage, readExtractionManifest, type Storage } from "@adt/storage"
import { SourceAssessment, type ProgressEvent } from "@adt/types"
import { extractPDF, type ExtractOptions } from "../pdf-extraction.js"
import {
  SOURCE_RULES_VERSION,
  assessSource,
  pageEvidenceHashes,
  pageInputFromExtractedPage,
  pageInputFromStorage,
  reusableSignals,
  sourceAssessmentFreshness,
  sourceAssessmentWarning,
  withEvidenceHashes,
} from "../source-assessment.js"
import { formatStepWarnings } from "../step-warnings.js"
import type { SpreadSuggestion } from "../spread-detection.js"

/**
 * SPEC-0021 PR 2d: the assessment an Extract run writes. Every test extracts the
 * first three pages of the raven fixture for real.
 */
const RAVEN_PDF = path.resolve(import.meta.dirname, "../../../../tests/fixtures/raven.pdf")
const LABEL = "raven"
const WINDOW = { pdfPath: RAVEN_PDF, startPage: 1, endPage: 3 }
const PAGE_IDS = ["pg001", "pg002", "pg003"]

const collect = vi.mocked(pageInputFromExtractedPage)
const dirs: string[] = []
const open: Storage[] = []
afterAll(() => {
  for (const storage of open) storage.close()
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})
afterEach(() => { collect.mockClear() })
const completion = (b: Book) => b.events.find((event) => event.type === "step-complete" && event.step === "extract")

interface Book { dir: string; storage: Storage; events: ProgressEvent[]; extract(options?: Partial<ExtractOptions>): Promise<"extracted" | "reused"> }
/** A new, empty book. `onEvent` sees each progress event as the run emits it. */
function book(onEvent: (event: ProgressEvent, storage: Storage) => void = () => {}): Book {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-source-assessment-write-"))
  dirs.push(root)
  const storage = createBookStorage(LABEL, root)
  open.push(storage)
  const events: ProgressEvent[] = []
  return {
    dir: path.join(root, LABEL), storage, events,
    extract: (options = {}) => extractPDF({ ...WINDOW, ...options }, storage, { emit: (event) => { onEvent(event, storage); events.push(event) } }),
  }
}

/** Every stored version of the node, oldest first. */
const versions = (b: Book) => b.storage.getAllNodeVersions("source-assessment", "book")
const latest = (b: Book) => SourceAssessment.parse(b.storage.getLatestNodeData("source-assessment", "book")?.data)
const record = (b: Book) => readExtractionManifest(b.dir)!
const pageIds = (b: Book) => b.storage.getPages().map((page) => page.pageId)
const eventTypes = (b: Book) => b.events.filter((event) => event.type !== "step-progress").map((event) => event.type)

describe("the assessment an Extract run writes", { timeout: 120_000 }, () => {
  describe("a complete extraction", () => {
    let b: Book
    let inMemory: ReturnType<typeof pageInputFromExtractedPage>[]
    /** Whether the node was there when Extract reported that it had completed. */
    let writtenBeforeCompletion = false

    beforeAll(async () => {
      b = book((event, storage) => {
        if (event.type === "step-complete") writtenBeforeCompletion = storage.getLatestNodeData("source-assessment", "book") !== null
      })
      expect(await b.extract({ assessmentSettings: { editingLanguage: "en", segmentationEnabled: true } })).toBe("extracted")
      inMemory = collect.mock.results.map((result) => result.value)
    })

    it("AC-1: writes one valid source-assessment node per extract run", () => {
      const stored = versions(b)
      expect(stored).toHaveLength(1)
      const node = SourceAssessment.parse(stored[0].data)
      const manifest = record(b)

      expect(manifest.status).toBe("complete")
      expect(node.pages.map((page) => page.pageId)).toEqual(PAGE_IDS)
      expect(node.summary.pageCount).toBe(3)
      expect(node).toMatchObject({ schemaVersion: 1, rulesVersion: SOURCE_RULES_VERSION, trigger: "extract", assessedExtraction: manifest.attemptId })
      expect(Date.parse(node.generatedAt)).not.toBeNaN()
      // Derived from the extraction and never part of its record.
      expect(manifest.nodes.map((entry) => entry.node)).not.toContain("source-assessment")
      // Written inside the attempt, before Extract reports that it completed.
      expect(eventTypes(b)).toEqual(["step-start", "step-complete"])
      expect(writtenBeforeCompletion).toBe(true)
    })

    it("AC-11: extract step warning appears only with warning or critical findings or partial coverage", async () => {
      // Every kind is evaluated on the fixture and nothing in it is a warning (the
      // rule itself, partial coverage included, is unit-tested in source-assessment.test.ts).
      const node = latest(b)
      expect(node.summary).toMatchObject({ coverage: "complete", counts: { warning: 0, critical: 0 } })
      expect(completion(b)).toEqual({ type: "step-complete", step: "extract" })

      // An assessment with something to warn about: the event carries it.
      const warning = { kind: "source-assessment" as const, warning: 1, critical: 0, incompletePages: 2 }
      vi.mocked(sourceAssessmentWarning).mockReturnValueOnce(warning)
      const warned = book()
      expect(await warned.extract()).toBe("extracted")
      expect(versions(warned)).toHaveLength(1)
      expect(completion(warned)).toEqual({ type: "step-complete", step: "extract", warnings: [warning], message: formatStepWarnings([warning]) })
    })

    it("AC-1: records the PDF, the settings the extraction ran with and each page's fingerprint", () => {
      const node = latest(b)

      expect(node.source).toMatchObject({
        totalPagesInPdf: countPdfPages(fs.readFileSync(RAVEN_PDF)), bytes: fs.statSync(RAVEN_PDF).size,
        producerFamily: "other",
        permissions: { print: true, copy: true, accessibility: true },
        structure: {
          layers: 0, layersOffByDefault: 0, xfa: false, needsRendering: false, portfolio: false,
          embeddedFiles: 0, tagged: false, repaired: false, layerNames: [],
        },
        // The fixture is not encrypted, which mupdf reports as "None".
        encryption: null,
      })
      expect(node.source.format).toMatch(/^PDF/)
      // The extraction's own settings come from what was admitted; the two others from the caller.
      expect(node.settings).toEqual({
        figureExtractionMode: "all", removeWatermarks: false, spreadMode: false, spreadPairs: [], startPage: 1, endPage: 3,
        editingLanguage: "en", segmentationEnabled: true,
      })
      // The spread suggestions the run stored are the ones it assessed.
      expect(node.findings.find((finding) => finding.kind === "spreads-unmarked")).toMatchObject({ params: { leads: [2] }, pageIds: ["pg002", "pg003"] })
      expect(node.pages.map(({ pageId, evidenceHash }) => ({ pageId, evidenceHash }))).toEqual(pageEvidenceHashes(b.storage))
      expect(sourceAssessmentFreshness(node.pages, pageEvidenceHashes(b.storage))).toBe("current")
    })

    it("builds the same page input from memory as from storage", () => {
      expect(inMemory.map((page) => page.pageId)).toEqual(PAGE_IDS)
      for (const page of inMemory) {
        // The signals are the extractor's own and are in no table: storage is handed them.
        expect(pageInputFromStorage(b.storage, page.pageId, page.signals, { removeWatermarks: false })).toEqual(page)
      }
      // The pages are not empty shells: the comparison covers text, placements and counters.
      expect(inMemory.every((page) => page.pageWidth > 0 && page.pageHeight > 0)).toBe(true)
      expect(inMemory.some((page) => page.textBlocks.length > 0 && page.textChars > 0)).toBe(true)
      expect(inMemory.some((page) => page.images.some((image) => image.bounds !== null && image.paintOrder !== null))).toBe(true)
    })

    it("a fresh extraction carries each page's signals, and every kind is evaluated", () => {
      const node = latest(b)

      expect(node.pages.map((page) => page.signals)).toEqual(inMemory.map((page) => page.signals))
      for (const page of node.pages) {
        expect(page.signals).not.toBeNull()
        expect(page.signals?.inkFraction).toBeGreaterThan(0)
        expect(page.signals?.truncated).toEqual([])
        expect(page.signals?.rasters.map((raster) => raster.imageId))
          .toEqual(b.storage.getPageImages(page.pageId).filter((image) => image.imageId !== `${page.pageId}_page`).map((image) => image.imageId)
            .filter((imageId) => page.signals?.rasters.some((raster) => raster.imageId === imageId)))
      }
      // The fixture's text is counted by the recorder.
      expect(node.pages.some((page) => (page.signals?.totalGlyphs ?? 0) > 0)).toBe(true)
      // With removal off, the stamps were still looked for and none was found (decision 37).
      expect(node.pages.map((page) => page.signals?.textWatermarkSignatures)).toEqual([0, 0, 0])
      expect(node.summary.incomplete).toEqual([])
      expect(node.summary).toMatchObject({ coverage: "complete", incompletePages: 0 })
    })

    it("AC-33: an extraction without signals reports the missing checks as incomplete", async () => {
      // An extractor whose signal pass failed on every page hands the pages over without signals.
      const withSignals = collect.getMockImplementation()!
      collect.mockImplementation((page, extraction) => withSignals({ ...page, sourceSignals: null }, extraction))
      const bare = book()
      try {
        expect(await bare.extract()).toBe("extracted")
      } finally {
        collect.mockImplementation(withSignals)
      }
      const node = latest(bare)

      expect(node.pages.every((page) => page.signals === null)).toBe(true)
      expect(node.summary.incomplete.every((entry) => entry.reason === "no-signals")).toBe(true)
      expect(node.summary.incomplete.map((entry) => [entry.kind, entry.pageIds])).toEqual([
        ["ink-without-text", PAGE_IDS], ["blank-page", PAGE_IDS], ["text-unmapped-glyphs", PAGE_IDS], ["hidden-text-layer", PAGE_IDS],
        ["mixed-page-types", PAGE_IDS], ["raster-occluded", PAGE_IDS], ["needs-convert-colorspace", PAGE_IDS], ["layered-artwork", PAGE_IDS],
        ["image-decode-failed", PAGE_IDS], ["page-geometry", PAGE_IDS],
        // The stamp count travels in the signals too.
        ["watermark-detected", PAGE_IDS],
        // The document reads do not: they are read from the document, not the pages.
      ])
      expect(node.summary).toMatchObject({ coverage: "partial", incompletePages: 3 })
      // The pages are the same pages: only what could be checked on them differs.
      const facts = (pages: typeof node.pages) => pages.map(({ pageId, evidenceHash, imageCount, textChars }) => ({ pageId, evidenceHash, imageCount, textChars }))
      expect(facts(node.pages)).toEqual(facts(latest(b).pages))
      expect(node.pages.every((page) => page.unevaluated.length === 11)).toBe(true)
      expect(latest(b).pages.map((page) => page.unevaluated)).toEqual(Array(3).fill([]))
    })

    it("AC-33: the Extract write is identical to a Reassess of the same storage", () => {
      const node = latest(b)
      const signals = reusableSignals(node, b.storage)
      const suggestions = (b.storage.getLatestNodeData("spread-suggestions", "book")?.data as { suggestions: SpreadSuggestion[] }).suggestions

      const reassessed = assessSource({
        generatedAt: node.generatedAt, trigger: "reassess", assessedExtraction: node.assessedExtraction,
        pdf: node.source, settings: node.settings, spreadSuggestions: suggestions,
        pages: withEvidenceHashes(b.storage, pageIds(b).map((pageId) => (
          pageInputFromStorage(b.storage, pageId, signals.get(pageId) ?? null, { removeWatermarks: node.settings.removeWatermarks })
        ))),
      })

      // A Reassess reads no PDF: it reuses the signals the extraction recorded.
      expect(signals.size).toBe(3)
      expect({ ...reassessed, trigger: "extract" }).toEqual(node)
    })

    it("AC-31: a refused rerun and a resume keep every assessment version (a direct call)", async () => {
      // v2, as a Reassess appends it.
      b.storage.putNodeData("source-assessment", "book", { ...latest(b), trigger: "reassess" })
      const before = { versions: versions(b), record: fs.readFileSync(path.join(b.dir, "extraction.json"), "utf8"), images: fs.readdirSync(path.join(b.dir, "images")).sort() }
      expect(before.versions).toHaveLength(2)
      const unchanged = () => {
        expect(versions(b)).toEqual(before.versions)
        expect(fs.readFileSync(path.join(b.dir, "extraction.json"), "utf8")).toBe(before.record)
        expect(fs.readdirSync(path.join(b.dir, "images")).sort()).toEqual(before.images)
        expect(pageIds(b)).toEqual(PAGE_IDS)
      }
      b.events.length = 0

      // Identical bytes and inputs: a verified reuse, which writes nothing. The
      // assessment's own settings are not extraction inputs, so they change nothing.
      expect(await b.extract()).toBe("reused")
      expect(await b.extract({ assessmentSettings: { editingLanguage: "fr", segmentationEnabled: false } })).toBe("reused")
      expect(b.events).toEqual([])
      unchanged()
      expect(sourceAssessmentFreshness(latest(b).pages, pageEvidenceHashes(b.storage))).toBe("current")

      // A changed setting is refused before any write.
      await expect(b.extract({ endPage: 2 })).rejects.toMatchObject({ code: "EXTRACTION_INPUTS_CHANGED" })
      await expect(b.extract({ removeWatermarks: true })).rejects.toMatchObject({ code: "EXTRACTION_INPUTS_CHANGED" })
      unchanged()

      // So is a book whose extraction record is failed, or missing.
      fs.writeFileSync(path.join(b.dir, "extraction.json"), JSON.stringify({ ...JSON.parse(before.record), status: "failed" }))
      await expect(b.extract()).rejects.toMatchObject({ code: "EXTRACTION_INCOMPLETE" })
      fs.rmSync(path.join(b.dir, "extraction.json"))
      await expect(b.extract()).rejects.toMatchObject({ code: "EXTRACTION_LEGACY" })
      fs.writeFileSync(path.join(b.dir, "extraction.json"), before.record)
      unchanged()
    })
  })

  describe("AC-38: a failing assessment never fails or changes an extraction", () => {
    let reference: Book
    beforeAll(async () => {
      reference = book()
      await reference.extract()
    })

    /** The extraction is complete and is the one a run without the failure gives. */
    const expectCompleteWithoutNode = async (b: Book) => {
      const { attemptId: _attempt, ...manifest } = record(b)
      const { attemptId: _reference, ...expected } = record(reference)
      expect(manifest.status).toBe("complete")
      expect(manifest).toEqual(expected)
      expect(eventTypes(b)).toEqual(["step-start", "step-complete"])
      // Without an assessment the step completes without a warning.
      expect(completion(b)).toEqual({ type: "step-complete", step: "extract" })
      expect(pageIds(b)).toEqual(PAGE_IDS)
      expect(versions(b)).toEqual([])
      expect(b.storage.getLatestNodeData("source-assessment", "book")).toBeNull()
      // The extraction is still a verified one: an identical call reuses it and writes no node.
      expect(await b.extract()).toBe("reused")
      expect(versions(b)).toEqual([])
    }

    it("when a page input cannot be collected", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const b = book()
      collect.mockImplementationOnce(collect.getMockImplementation()!).mockImplementationOnce(() => { throw new Error("no room for page two") })

      expect(await b.extract()).toBe("extracted")

      await expectCompleteWithoutNode(b)
      expect(warn.mock.calls.flat().join("\n")).toContain("no room for page two")
      warn.mockRestore()
    })

    it("when the node cannot be written", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const b = book()
      const put = b.storage.putNodeData.bind(b.storage)
      b.storage.putNodeData = (node, itemId, data) => {
        if (node === "source-assessment") throw new Error("the disk is full")
        return put(node, itemId, data)
      }

      expect(await b.extract()).toBe("extracted")

      await expectCompleteWithoutNode(b)
      expect(warn.mock.calls.flat().join("\n")).toContain("the disk is full")
      warn.mockRestore()
    })

    it("the reference run, without a failure, has its node", () => {
      expect(versions(reference)).toHaveLength(1)
    })
  })
})
