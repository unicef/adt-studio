import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createBookStorage, ExtractionAdmissionError, openBookDb, type Storage } from "@adt/storage"
import { AppConfig, SourceAssessment, type SourcePageSignals } from "@adt/types"
import {
  assessSource,
  pageEvidenceHashes,
  pageInputFromStorage,
  pageInputsFromStorage,
  sourceAssessmentFreshness,
  withEvidenceHashes,
} from "../source-assessment.js"
import {
  assessSourceFromStorage,
  effectiveAssessmentSettings,
  refreshSourceAssessmentAfterMetadata,
  refreshSourceAssessmentSettings,
  type StorageAssessmentOptions,
} from "../source-reassess.js"

const SIGNALS: SourcePageSignals = {
  inkFraction: 0.2, unmappedGlyphs: 0, totalGlyphs: 0, invisibleGlyphs: 0, replacementChars: 0,
  imageDecodeFailed: 0, figureRenderFailed: 0, orientationNotApplied: 0, rotate: 0,
  cropBoxDiffers: false, trimBoxDiffers: false, occludedRasters: [], rasters: [], annotations: 0, truncated: [],
}
const TEXT = "A page whose text layer is long enough to count as one."
const pageId = (...numbers: number[]) => `pg${numbers.map((n) => String(n).padStart(3, "0")).join("")}`

const extracted = (id: string, pageNumber: number, text = TEXT) => ({
  pageId: id, pageNumber, text,
  pageImage: { imageId: `${id}_page`, pageId: id, buffer: Buffer.from(`render-${id}`), format: "png" as const, hash: `render-${id}`, width: 1200, height: 1600 },
  images: [{ imageId: `${id}_im001`, pageId: id, buffer: Buffer.from(`${id}-1`), format: "png" as const, hash: `${id}-1`, width: 200, height: 100, renderMethod: "raster" as const, bounds: { x: 1, y: 2, width: 30, height: 40 } }],
  positionedText: { drawItems: [], pageWidth: 600, pageHeight: 800, renderWidth: 1200, renderHeight: 1600 },
})

const PDF = {
  producer: "Adobe InDesign", creator: "InDesign", format: "PDF 1.7", encryption: null, totalPagesInPdf: 40, bytes: 123_456,
  producerFamily: "indesign" as const,
  permissions: { copy: true, accessibility: true, print: true },
  structure: {
    layers: 0, layersOffByDefault: 0, xfa: false, needsRendering: false, portfolio: false, embeddedFiles: 0,
    tagged: false, repaired: false, layerNames: [],
  },
}
const EXTRACTED_SETTINGS = {
  figureExtractionMode: "all" as const, removeWatermarks: true, spreadMode: false, spreadPairs: [] as number[],
  startPage: 2, endPage: 30, editingLanguage: null, segmentationEnabled: false,
}
const DIGEST = "a".repeat(64)
const ATTEMPT = "3f0c1f0e-58a5-4d8a-9d0e-6f6f1f0e58a5"

describe("assessing a stored book (SPEC-0021, PR 4b)", () => {
  let root: string
  const LABEL = "book"
  const bookDir = () => path.join(root, LABEL)

  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-source-reassess-")) })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  const withStorage = <T,>(run: (storage: Storage) => T): T => {
    const storage = createBookStorage(LABEL, root)
    try { return run(storage) } finally { storage.close() }
  }
  const store = (...pages: Array<ReturnType<typeof extracted>>) => withStorage((storage) => {
    for (const page of pages) {
      storage.putExtractedPage(page)
      storage.putNodeData("positioned-text", page.pageId, page.positionedText)
    }
  })
  /** The version Extract wrote for the pages now in storage, every page with signals. */
  const writeExtractVersion = (signals: SourcePageSignals | null = SIGNALS, settings = EXTRACTED_SETTINGS) => withStorage((storage) => {
    const pages = storage.getPages().map((page) => pageInputFromStorage(storage, page.pageId, signals, { removeWatermarks: settings.removeWatermarks }))
    const assessment = SourceAssessment.parse(assessSource({
      generatedAt: "2026-12-01T10:00:00.000Z", trigger: "extract", assessedExtraction: ATTEMPT,
      pdf: PDF, settings, spreadSuggestions: [], pages: withEvidenceHashes(storage, pages),
    }))
    return { version: storage.putNodeData("source-assessment", "book", assessment), assessment }
  })
  const writeManifest = (status: "complete" | "extracting" | "failed", inputs: Record<string, unknown> = {}) => {
    const complete = status === "complete"
    fs.writeFileSync(path.join(bookDir(), "extraction.json"), JSON.stringify({
      schemaVersion: 1, attemptId: ATTEMPT, status, sourceHash: DIGEST, inputFingerprint: DIGEST,
      inputs: {
        contractVersion: 1, startPage: 3, endPage: 12, spreadMode: false, spreadPairs: [5],
        vectorTextGrouping: true, keepCoveredRasters: true, removeWatermarks: false, fixedLayout: false, ...inputs,
      },
      pages: complete ? [{ pageId: "pg001", pageNumber: 1, textHash: DIGEST }] : [],
      assets: complete ? [{ path: "images/pg001_page.png", hash: DIGEST }] : [],
      images: complete ? [{ imageId: "pg001_page", pageId: "pg001", path: "images/pg001_page.png", width: 10, height: 10 }] : [],
      nodes: complete ? [{ node: "positioned-text", itemId: "pg001", version: 1, hash: DIGEST }] : [],
    }))
  }
  const versions = () => withStorage((storage) => storage.getAllNodeVersions("source-assessment", "book"))
  const latest = () => SourceAssessment.parse(versions().at(-1)!.data)

  const options = (overrides: Partial<StorageAssessmentOptions> = {}): StorageAssessmentOptions => ({
    trigger: "reassess",
    settings: { editingLanguage: "es", segmentationEnabled: true },
    extractionSettings: () => ({ figureExtractionMode: "off", removeWatermarks: false, spreadMode: false, spreadPairs: [], startPage: null, endPage: null }),
    pdf: () => ({ totalPagesInPdf: 9, bytes: 777 }),
    generatedAt: "2026-12-09T15:00:00.000Z",
    ...overrides,
  })
  const reassess = (overrides: Partial<StorageAssessmentOptions> = {}) =>
    withStorage((storage) => assessSourceFromStorage(storage, bookDir(), options(overrides)))
  const refresh = (overrides: Pick<Partial<StorageAssessmentOptions>, "settings"> = {}) =>
    withStorage((storage) => refreshSourceAssessmentSettings(storage, bookDir(), { settings: options(overrides).settings, generatedAt: options().generatedAt }))
  const noSignalKinds = (assessment: SourceAssessment, id: string) =>
    assessment.summary.incomplete.filter((entry) => entry.reason === "no-signals" && entry.pageIds.includes(id)).map((entry) => entry.kind)

  describe("assessSourceFromStorage", () => {
    it("appends a version built from storage and leaves the earlier one as it was written", () => {
      store(extracted("pg001", 1), extracted("pg002", 2, ""), extracted("pg003", 3))
      const first = writeExtractVersion()
      const before = JSON.stringify(versions())

      const written = reassess()

      expect(written.version).toBe(first.version + 1)
      expect(versions()).toHaveLength(2)
      expect(JSON.stringify(versions().slice(0, 1))).toBe(before)
      expect(latest()).toEqual(written.assessment)
      expect(written.assessment).toMatchObject({
        trigger: "reassess",
        generatedAt: "2026-12-09T15:00:00.000Z",
        // No extraction record: the book has none to name.
        assessedExtraction: null,
        // What the PDF is and what it was extracted with come from the version before.
        source: PDF,
        settings: { ...EXTRACTED_SETTINGS, editingLanguage: "es", segmentationEnabled: true },
      })
      // The pages are the stored ones, with the signals of the version before.
      expect(written.assessment.pages.map((page) => page.pageId)).toEqual(["pg001", "pg002", "pg003"])
      expect(written.assessment.pages.every((page) => page.signals !== null)).toBe(true)
      expect(written.assessment.findings.map((finding) => finding.kind)).toContain("text-layer-empty")
      withStorage((storage) => expect(sourceAssessmentFreshness(written.assessment.pages, pageEvidenceHashes(storage))).toBe("current"))
    })

    it("names the extraction the book's record names", () => {
      store(extracted("pg001", 1))
      writeExtractVersion()
      writeManifest("complete")
      expect(reassess().assessment.assessedExtraction).toBe(ATTEMPT)
    })

    it("assesses a book that has no version without signals, with the settings of its extraction record", () => {
      store(extracted("pg001", 1), extracted("pg002", 2))
      writeManifest("complete")

      const { version, assessment } = reassess()

      expect(version).toBe(1)
      expect(assessment.pages.map((page) => page.signals)).toEqual([null, null])
      expect(assessment.summary.coverage).toBe("partial")
      expect(noSignalKinds(assessment, "pg001")).toContain("ink-without-text")
      // Nothing recorded what the PDF is: only what the caller can still read from the file.
      expect(assessment.source).toEqual({
        producer: null, creator: null, format: null, encryption: null, totalPagesInPdf: 9, bytes: 777,
        producerFamily: "other", permissions: null, structure: null,
      })
      expect(assessment.settings).toEqual({
        figureExtractionMode: "auto", removeWatermarks: false, spreadMode: false, spreadPairs: [5], startPage: 3, endPage: 12,
        editingLanguage: "es", segmentationEnabled: true,
      })
    })

    it("falls back to the caller's extraction settings for a book with neither a version nor a record", () => {
      store(extracted("pg001", 1))
      const { assessment } = reassess({
        extractionSettings: () => ({ figureExtractionMode: "all", removeWatermarks: true, spreadMode: true, spreadPairs: [], startPage: 4, endPage: null }),
      })
      expect(assessment.settings).toMatchObject({ figureExtractionMode: "all", removeWatermarks: true, spreadMode: true, startPage: 4, endPage: null })
      expect(assessment.assessedExtraction).toBeNull()
      // Watermark detection ran with removal, so the page has a watermark record.
      expect(assessment.summary.incomplete.some((entry) => entry.kind === "watermark-detected")).toBe(false)
    })

    it("replaces a stored node that is not an assessment by a version built from storage", () => {
      store(extracted("pg001", 1))
      withStorage((storage) => storage.putNodeData("source-assessment", "book", { schemaVersion: 1, nonsense: true }))

      const { version, assessment } = reassess()

      expect(version).toBe(2)
      expect(assessment.pages[0].signals).toBeNull()
      expect(assessment.source.totalPagesInPdf).toBe(9)

      // Stored text that is not JSON at all is replaced the same way.
      const db = openBookDb(path.join(bookDir(), `${LABEL}.db`))
      try { db.run("UPDATE node_data SET data = 'not json' WHERE node = 'source-assessment' AND version = 2") } finally { db.close() }
      expect(refresh()).toBeNull()
      expect(reassess().version).toBe(3)
    })

    it("refuses a book without pages and a book whose extraction is not complete, and writes nothing", () => {
      withStorage(() => undefined)
      expect(() => reassess()).toThrowError(ExtractionAdmissionError)
      expect(() => reassess()).toThrowError(/EXTRACTION_INCOMPLETE/)

      store(extracted("pg001", 1))
      for (const status of ["extracting", "failed"] as const) {
        writeManifest(status)
        expect(() => reassess(), status).toThrowError(/EXTRACTION_INCOMPLETE/)
      }
      expect(versions()).toEqual([])
    })

    it("AC-43: a Reassess reuses signals only for unchanged pages", () => {
      store(extracted("pg004", 4), extracted("pg005", 5), extracted("pg006", 6))
      writeExtractVersion()
      // The spreads route merged the pair, and its own version was never written.
      store(extracted(pageId(4, 5), 4))
      withStorage((storage) => { storage.deletePage("pg004"); storage.deletePage("pg005") })

      const { assessment } = reassess()

      const signals = Object.fromEntries(assessment.pages.map((page) => [page.pageId, page.signals]))
      expect(signals).toEqual({ pg004005: null, pg006: SIGNALS })
      expect(noSignalKinds(assessment, "pg004005")).toContain("ink-without-text")
      expect(noSignalKinds(assessment, "pg006")).toEqual([])
      withStorage((storage) => expect(sourceAssessmentFreshness(assessment.pages, pageEvidenceHashes(storage))).toBe("current"))
    })

    it("AC-43: a page back under its id with other stored evidence does not get its old signals", () => {
      store(extracted("pg004", 4), extracted("pg005", 5))
      writeExtractVersion()
      store(extracted("pg004", 4, "Extracted again, with another text."))

      const signals = Object.fromEntries(reassess().assessment.pages.map((page) => [page.pageId, page.signals]))
      expect(signals).toEqual({ pg004: null, pg005: SIGNALS })
    })

    it("uses the signals of the pages extracted in this request, before any from the version before", () => {
      store(extracted("pg004", 4), extracted("pg005", 5))
      writeExtractVersion()
      const fresh: SourcePageSignals = { ...SIGNALS, inkFraction: 0.9 }
      store(extracted(pageId(4, 5), 4))
      withStorage((storage) => storage.deletePage("pg004"))

      const { assessment } = reassess({ trigger: "spreads-reapply", freshSignals: new Map([[pageId(4, 5), fresh], ["pg005", fresh]]) })

      expect(assessment.trigger).toBe("spreads-reapply")
      expect(Object.fromEntries(assessment.pages.map((page) => [page.pageId, page.signals?.inkFraction]))).toEqual({ pg004005: 0.9, pg005: 0.9 })
      expect(assessment.summary.coverage).toBe("complete")
    })

    it("records the pairs a spreads re-apply merged, and no longer suggests a pair that is merged", () => {
      store(extracted("pg003", 3), extracted(pageId(4, 5), 4), extracted("pg008", 8), extracted("pg009", 9))
      withStorage((storage) => storage.putNodeData("spread-suggestions", "book", { suggestions: [{ lead: 4, confidence: 0.9 }, { lead: 8, confidence: 0.8 }] }))
      writeExtractVersion(SIGNALS, { ...EXTRACTED_SETTINGS, spreadMode: true })

      const { assessment } = reassess({ trigger: "spreads-reapply", appliedSpreadPairs: [4] })

      expect(assessment.settings).toMatchObject({ spreadMode: false, spreadPairs: [4] })
      const finding = assessment.findings.find((item) => item.kind === "spreads-unmarked")
      expect(finding?.params).toEqual({ leads: [8] })
      expect(finding?.pageIds).toEqual(["pg008", "pg009"])

      // Once the other pair is merged too, nothing is left to suggest.
      store(extracted(pageId(8, 9), 8))
      withStorage((storage) => { storage.deletePage("pg008"); storage.deletePage("pg009") })
      const merged = reassess({ trigger: "spreads-reapply", appliedSpreadPairs: [4, 8] }).assessment
      expect(merged.settings.spreadPairs).toEqual([4, 8])
      expect(merged.findings.map((item) => item.kind)).not.toContain("spreads-unmarked")
    })

    it("keeps the recorded spread settings when no spreads were applied", () => {
      store(extracted("pg001", 1))
      writeExtractVersion(SIGNALS, { ...EXTRACTED_SETTINGS, spreadPairs: [6] })
      expect(reassess().assessment.settings).toMatchObject({ spreadMode: false, spreadPairs: [6] })
    })
  })

  describe("refreshSourceAssessmentSettings", () => {
    const SAME = { settings: { editingLanguage: null, segmentationEnabled: false } }

    it("writes nothing for a book without a version", () => {
      store(extracted("pg001", 1))
      expect(refresh()).toBeNull()
      expect(versions()).toEqual([])
    })

    it("writes nothing while the latest version has the settings in effect and describes the stored pages", () => {
      store(extracted("pg001", 1))
      writeExtractVersion()
      expect(refresh(SAME)).toBeNull()
      expect(versions()).toHaveLength(1)
    })

    it.each([
      ["the editing language", { editingLanguage: "ar", segmentationEnabled: false }],
      ["the segmentation setting", { editingLanguage: null, segmentationEnabled: true }],
    ])("appends a settings-change version when %s differs from the latest version's", (_name, settings) => {
      store(extracted("pg001", 1))
      writeExtractVersion()

      const written = refresh({ settings })

      expect(written?.version).toBe(2)
      expect(written?.assessment.trigger).toBe("settings-change")
      expect(written?.assessment.settings).toEqual({ ...EXTRACTED_SETTINGS, ...settings })
      expect(written?.assessment.pages[0].signals).toEqual(SIGNALS)
      // The version it wrote has the settings in effect: a second call has nothing to do.
      expect(refresh({ settings })).toBeNull()
    })

    it("AC-43: appends a version when the pages changed, even with the same settings", () => {
      store(extracted("pg004", 4), extracted("pg005", 5))
      writeExtractVersion()
      store(extracted(pageId(4, 5), 4))
      withStorage((storage) => { storage.deletePage("pg004"); storage.deletePage("pg005") })

      const written = refresh(SAME)

      expect(written?.assessment.trigger).toBe("settings-change")
      expect(written?.assessment.pages.map((page) => page.pageId)).toEqual(["pg004005"])
      expect(refresh(SAME)).toBeNull()
    })

    it("does nothing for an extraction that is not complete, and for a stored node that is not an assessment", () => {
      store(extracted("pg001", 1))
      writeExtractVersion()
      writeManifest("extracting")
      expect(refresh()).toBeNull()
      expect(versions()).toHaveLength(1)

      fs.rmSync(path.join(bookDir(), "extraction.json"))
      withStorage((storage) => storage.putNodeData("source-assessment", "book", { nonsense: true }))
      expect(refresh()).toBeNull()
      expect(versions()).toHaveLength(2)
    })
  })

  describe("refreshSourceAssessmentAfterMetadata", () => {
    const config = AppConfig.parse({ structure_types: {}, role_types: {} })
    const afterMetadata = (language: string | null, bookConfig = config) =>
      withStorage((storage) => refreshSourceAssessmentAfterMetadata(storage, bookDir(), bookConfig, { language_code: language }))

    it("AC-40: the metadata step's language is recorded by a metadata version, once", () => {
      store(extracted("pg001", 1))
      writeExtractVersion()

      afterMetadata("ar")

      // Its own trigger: the user changed no setting (Studio reads "when Extract read the book's language").
      expect(latest()).toMatchObject({ trigger: "metadata", settings: { ...EXTRACTED_SETTINGS, editingLanguage: "ar" }, source: PDF })
      expect(latest().findings.map((finding) => finding.kind)).toContain("script-mismatch")
      // The step leaves the effective editing language as it is: nothing is written.
      afterMetadata("ar")
      afterMetadata("fr", AppConfig.parse({ structure_types: {}, role_types: {}, editing_language: "ar" }))
      expect(versions()).toHaveLength(2)
    })

    it("AC-40: a failing hook does not fail the step", () => {
      store(extracted("pg001", 1))
      writeExtractVersion()
      // Stored page data the builder cannot read makes the write throw.
      withStorage((storage) => storage.putNodeData("positioned-text", "pg001", { drawItems: "not a list" }))

      expect(() => afterMetadata("ar")).not.toThrow()
      expect(versions()).toHaveLength(1)
    })
  })

  it("the effective editing language is the configuration's, and the book's language when it names none", () => {
    const config = (value: Record<string, unknown>) => AppConfig.parse({ structure_types: {}, role_types: {}, ...value })
    expect(effectiveAssessmentSettings(config({ editing_language: "fr", image_filters: { segmentation: true } }), { language_code: "es" }))
      .toEqual({ editingLanguage: "fr", segmentationEnabled: true })
    expect(effectiveAssessmentSettings(config({}), { language_code: "es" })).toEqual({ editingLanguage: "es", segmentationEnabled: false })
    expect(effectiveAssessmentSettings(config({}), { language_code: null })).toEqual({ editingLanguage: null, segmentationEnabled: false })
    expect(effectiveAssessmentSettings(config({}), null)).toEqual({ editingLanguage: null, segmentationEnabled: false })
  })

  it("builds every page's input in one pass exactly as the page-by-page builder does", () => {
    const withDebug = extracted("pg002", 2)
    store(extracted("pg001", 1), withDebug, extracted("pg003", 3, ""))
    withStorage((storage) => {
      storage.putNodeData("extraction-debug", "pg002", {
        pageId: "pg002", totalShapes: 9, totalTextShapes: 0, totalVectorShapes: 7, totalImageShapes: 2, backgroundsFiltered: 0,
        groupsBeforeMerge: 1, groupsAfterMerge: 1, textOnlyGroupsSkipped: 0, tooSmallGroupsSkipped: 0,
        groups: [{
          imageId: "pg002_im001", groupIndex: 3, shapeCount: 7, shapes: [], groupBbox: [0, 0, 30, 40],
          hasImages: true, hasText: false, hasNonText: true, renderMethod: "raster", renderReason: "test", coveredRasterImageIds: [],
        }],
      })
      // Added after extraction: not part of what is assessed.
      storage.putCroppedImage({ imageId: "pg001_crop", pageId: "pg001", version: 1, buffer: Buffer.from("crop"), width: 5, height: 5 })
    })

    withStorage((storage) => {
      const signals = new Map([["pg002", SIGNALS]])
      const extraction = { removeWatermarks: true }
      expect(pageInputsFromStorage(storage, signals, extraction)).toEqual(
        storage.getPages().map((page) => pageInputFromStorage(storage, page.pageId, signals.get(page.pageId) ?? null, extraction)),
      )
    })
  })
})
