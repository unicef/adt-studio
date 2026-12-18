import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/** Failures the tests switch on, at the places SPEC-0021's AC-43 names. */
const faults = vi.hoisted(() => ({
  /** The spreads route's and a Reassess's append throws. */
  append: false,
  /** The settings hook of a save throws. */
  hook: false,
  /** The spreads route stops when it comes to delete this page. */
  deletePage: null as string | null,
}))
const fakePdf = vi.hoisted(() => {
  const id = (group: number[]) => `pg${group.map((index) => String(index + 1).padStart(3, "0")).join("")}`
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==", "base64")
  /** A page as the extractor returns it. With figure grouping it has a second image; its render is the same either way. */
  const page = (group: number[], figures: boolean) => {
    const pageId = id(group)
    const image = (index: number) => ({
      imageId: `${pageId}_im00${index}`, pageId, buffer: png, format: "png" as const, hash: `${pageId}-${index}`,
      width: 400, height: 300, renderMethod: "raster" as const, bounds: { x: 10, y: 10 * index, width: 200, height: 150 },
    })
    return {
      pageId, pageNumber: group[0] + 1, text: "A page whose text layer is long enough to count as one.",
      pageImage: { imageId: `${pageId}_page`, pageId, buffer: Buffer.from(`render-${pageId}`), format: "png" as const, hash: `render-${pageId}`, width: 1200, height: 1600 },
      images: figures ? [image(1), image(2)] : [image(1)],
      positionedText: { drawItems: [], pageWidth: 600, pageHeight: 800, renderWidth: 1200, renderHeight: 1600 },
    }
  }
  return { id, page }
})

vi.mock("@adt/pdf", async (original) => ({
  ...await original<typeof import("@adt/pdf")>(),
  countPdfPages: () => 8,
  extractPages: async ({ groups, vectorTextGrouping }: { groups: number[][]; vectorTextGrouping?: boolean }) =>
    groups.map((group) => ({
      ...fakePdf.page(group, vectorTextGrouping === true),
      sourceSignals: { ...CLEAN_SIGNALS, inkFraction: 0.42 },
    })),
}))
vi.mock("@adt/pipeline", async (original) => {
  const real = await original<typeof import("@adt/pipeline")>()
  return {
    ...real,
    assessSourceFromStorage: (...args: Parameters<typeof real.assessSourceFromStorage>) => {
      if (faults.append) throw new Error("injected: the assessment could not be appended")
      return real.assessSourceFromStorage(...args)
    },
    refreshSourceAssessmentSettings: (...args: Parameters<typeof real.refreshSourceAssessmentSettings>) => {
      if (faults.hook) throw new Error("injected: the settings hook failed")
      return real.refreshSourceAssessmentSettings(...args)
    },
  }
})
vi.mock("@adt/storage", async (original) => {
  const real = await original<typeof import("@adt/storage")>()
  return {
    ...real,
    createBookStorage: (...args: Parameters<typeof real.createBookStorage>) => {
      const storage = real.createBookStorage(...args)
      const deletePage = storage.deletePage.bind(storage)
      storage.deletePage = (pageId: string) => {
        if (faults.deletePage === pageId) throw new Error(`injected: the route stopped before deleting ${pageId}`)
        deletePage(pageId)
      }
      return storage
    },
  }
})

import { createBookStorage, openBookDb, type Storage } from "@adt/storage"
import { SourceAssessment } from "@adt/types"
import { bookWriterMiddleware } from "../middleware/book-writer.js"
import { errorHandler } from "../middleware/error-handler.js"
import { ADT_IMPORT_CURRENT_FILE } from "../services/adt-import/source.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { getBook } from "../services/book-service.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import type { StageService } from "../services/stage-service.js"
import { CLEAN_SIGNALS, writeAssessment } from "../services/__tests__/source-assessment-fixtures.js"
import { createBookRoutes } from "./books.js"
import { createPageRoutes } from "./pages.js"
import { createSourceAssessmentRoutes } from "./source-assessment.js"
import { createStageRoutes } from "./stages.js"

interface AssessmentBody {
  version: number | null; assessment: SourceAssessment | null; freshness: string | null
  assessedWith: { olderRules: boolean; differentSettings: boolean } | null
}
interface StepStatusBody { stepWarnings: Record<string, Array<Record<string, unknown>>> | null; extractRerun?: { contentToken?: string | null } }

const SIGNAL_KIND = "ink-without-text"

describe("source assessment writers (SPEC-0021, PR 4b)", () => {
  let booksDir: string
  let configPath: string
  let app: Hono
  const label = "assessed-book"

  beforeEach(() => {
    faults.append = false
    faults.hook = false
    faults.deletePage = null
    booksDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-source-assessment-writers-"))
    configPath = path.join(booksDir, "global-config.yaml")
    fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\nfigure_extraction_mode: \"off\"\n")
    const bus = createBookEventBus()
    const service = { getStatus: () => ({ active: null, queue: [] }), getQueuedStages: () => [], startStageRun: () => { throw new Error("no run may start") } } as unknown as StageService
    app = new Hono()
    app.onError(errorHandler)
    app.use("/api/books/:label/*", bookWriterMiddleware(booksDir))
    app.route("/api", createSourceAssessmentRoutes(booksDir, configPath))
    app.route("/api", createPageRoutes(booksDir, booksDir, booksDir, configPath))
    app.route("/api", createBookRoutes(booksDir, booksDir, configPath))
    app.route("/api", createStageRoutes(service, bus, createPageErrorDecisions(bus), booksDir, "", "", configPath))
  })
  afterEach(() => fs.rmSync(booksDir, { recursive: true, force: true }))

  const withStorage = <T,>(run: (storage: Storage) => T, book = label): T => {
    const storage = createBookStorage(book, booksDir)
    try { return run(storage) } finally { storage.close() }
  }
  const sql = (statement: string, params: Array<string | number | null> = [], book = label) => {
    const db = openBookDb(path.join(booksDir, book, `${book}.db`))
    try { db.run(statement, params) } finally { db.close() }
  }

  /**
   * A PDF book of eight extracted pages, as Extract leaves it with figure
   * extraction off. Page 2 has no text layer; page 3 is one image over the page.
   */
  function seedBook(book = label): void {
    withStorage((storage) => {
      for (let number = 1; number <= 8; number += 1) {
        const page = fakePdf.page([number - 1], false)
        if (number === 2) page.text = ""
        if (number === 3) page.images[0].bounds = { x: 0, y: 0, width: 600, height: 800 }
        storage.putExtractedPage(page)
        storage.putNodeData("positioned-text", page.pageId, page.positionedText)
      }
      storage.putNodeData("metadata", "book", { title: "A book", authors: [], publisher: null, language_code: null, cover_page_number: 1, reasoning: "seed" })
      storage.markStepCompleted("extract")
    }, book)
    fs.writeFileSync(path.join(booksDir, book, `${book}.pdf`), "%PDF-1.7 fixture")
  }
  /** The book with the version its extraction wrote: every page has signals. */
  function seedAssessedBook(book = label): { version: number; assessment: SourceAssessment } {
    seedBook(book)
    return withStorage((storage) => writeAssessment(storage), book)
  }

  const json = (method: string, body?: unknown): RequestInit => ({
    method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const getAssessment = async (book = label) => await (await app.request(`/api/books/${book}/source-assessment`)).json() as AssessmentBody
  const reassess = async (book = label) => {
    const response = await app.request(`/api/books/${book}/source-assessment/reassess`, json("POST"))
    return { status: response.status, body: await response.json() as AssessmentBody & { code?: string; error?: string } }
  }
  const putConfig = async (config: Record<string, unknown>, book = label) => {
    const response = await app.request(`/api/books/${book}/config`, json("PUT", { config }))
    return { status: response.status, body: await response.json() as { config: Record<string, unknown> } }
  }
  const putMetadata = async (language: string | null, book = label) =>
    (await app.request(`/api/books/${book}/metadata`, json("PUT", { title: "A book", authors: [], publisher: null, language_code: language }))).status
  const applySpreads = async (spreadPairs: number[], book = label) => {
    const response = await app.request(`/api/books/${book}/spreads/apply`, json("POST", { spreadPairs }))
    return { status: response.status, body: await response.json() as Record<string, unknown> }
  }
  const stepStatus = async (book = label) => await (await app.request(`/api/books/${book}/step-status`)).json() as StepStatusBody
  const pageList = async (book = label) =>
    await (await app.request(`/api/books/${book}/pages`)).json() as Array<{ pageId: string; sourceFindings?: { kinds: string[] } }>
  const versions = (book = label) => withStorage((storage) => storage.getAllNodeVersions("source-assessment", "book"), book)
  const stored = (book = label) => versions(book).map((row) => SourceAssessment.parse(row.data))
  const pageIds = (book = label) => withStorage((storage) => storage.getPages().map((page) => page.pageId), book)
  const signalsOf = (assessment: SourceAssessment) => Object.fromEntries(assessment.pages.map((page) => [page.pageId, page.signals]))
  const withoutSignals = (assessment: SourceAssessment) => assessment.pages.filter((page) => page.signals === null).map((page) => page.pageId)
  const noSignalPages = (assessment: SourceAssessment) =>
    assessment.summary.incomplete.find((entry) => entry.kind === SIGNAL_KIND && entry.reason === "no-signals")?.pageIds ?? []
  const kinds = (assessment: SourceAssessment) => assessment.findings.map((finding) => finding.kind)

  /** Every surface the API serves shows this version's counts. */
  async function expectServedEverywhere(version: number): Promise<SourceAssessment> {
    const read = await getAssessment()
    expect(read).toMatchObject({ version, freshness: "current" })
    const assessment = read.assessment!
    const { warning, critical } = assessment.summary.counts
    const derived = (await stepStatus()).stepWarnings?.extract ?? []
    if (warning + critical > 0 || assessment.summary.coverage === "partial") {
      expect(derived).toEqual([{ kind: "source-assessment", warning, critical, incompletePages: assessment.summary.incompletePages }])
    } else {
      expect(derived).toEqual([])
    }
    const pages = await pageList()
    for (const rollup of assessment.pages) {
      expect(pages.find((page) => page.pageId === rollup.pageId)?.sourceFindings?.kinds, rollup.pageId).toEqual(rollup.kinds)
    }
    expect(getBook(label, booksDir).sourceReadiness).toEqual({ readiness: assessment.summary.readiness, coverage: assessment.summary.coverage })
    return assessment
  }

  /** No surface shows anything of the stored version as current. */
  async function expectOutdatedEverywhere(version: number): Promise<void> {
    const read = await getAssessment()
    expect(read).toMatchObject({ version, freshness: "pages-changed" })
    expect(read.assessment).not.toBeNull()
    expect((await stepStatus()).stepWarnings?.extract).toEqual([{ kind: "source-assessment-outdated" }])
    for (const page of await pageList()) expect(page, page.pageId).not.toHaveProperty("sourceFindings")
    expect(getBook(label, booksDir)).not.toHaveProperty("sourceReadiness")
  }

  describe("POST /books/:label/source-assessment/reassess", () => {
    it("AC-28: every surface counts from the latest assessment after each trigger: a Reassess", async () => {
      const first = seedAssessedBook()
      const before = JSON.stringify(versions())

      const { status, body } = await reassess()

      expect(status).toBe(200)
      expect(body).toMatchObject({ version: first.version + 1, freshness: "current" })
      expect(body.assessment).toMatchObject({ trigger: "reassess", source: first.assessment.source })
      expect(await getAssessment()).toEqual(body)
      // The earlier version is still there, as it was written.
      expect(JSON.stringify(versions().slice(0, 1))).toBe(before)
      // The pages did not change, so every page keeps its signals and the findings are the same.
      expect(withoutSignals(body.assessment!)).toEqual([])
      expect(body.assessment!.findings).toEqual(first.assessment.findings)
      const served = await expectServedEverywhere(first.version + 1)
      expect(kinds(served)).toContain("text-layer-empty")
    })

    it("AC-28: a book extracted before the assessment existed gets its first version, without signals", async () => {
      seedBook()
      expect(await getAssessment()).toEqual({ version: null, assessment: null, freshness: null, assessedWith: null })
      expect((await stepStatus()).stepWarnings).toBeNull()
      await putConfig({ remove_watermarks: true, start_page: 1, end_page: 8 })

      const { status, body } = await reassess()

      expect(status).toBe(200)
      expect(body).toMatchObject({ version: 1, freshness: "current" })
      const assessment = body.assessment!
      expect(assessment.trigger).toBe("reassess")
      expect(assessment.assessedExtraction).toBeNull()
      expect(withoutSignals(assessment)).toHaveLength(8)
      expect(noSignalPages(assessment)).toHaveLength(8)
      expect(assessment.summary.coverage).toBe("partial")
      // What the PDF is was never recorded: only what the file still tells.
      expect(assessment.source).toMatchObject({ producer: null, totalPagesInPdf: 8, bytes: "%PDF-1.7 fixture".length, permissions: null, structure: null })
      // Nor what it was extracted with: the book's configuration is the best record there is.
      expect(assessment.settings).toMatchObject({ figureExtractionMode: "off", removeWatermarks: true, spreadMode: false, spreadPairs: [], startPage: 1, endPage: 8 })
      await expectServedEverywhere(1)
    })

    it("AC-35: an imported ADT book is never assessed", async () => {
      seedBook()
      fs.writeFileSync(path.join(booksDir, label, ADT_IMPORT_CURRENT_FILE), "{}")

      const refused = await reassess()
      expect(refused.status).toBe(409)
      expect(refused.body.error).toMatch(/PDF/)
      expect((await putConfig({ editing_language: "ar" })).status).toBe(200)
      expect(await putMetadata("ar")).toBe(200)
      expect(versions()).toEqual([])
      expect(await getAssessment()).toEqual({ version: null, assessment: null, freshness: null, assessedWith: null })
    })

    it("AC-35: an assessed book that an imported bundle took over is not assessed again", async () => {
      seedAssessedBook()
      fs.writeFileSync(path.join(booksDir, label, ADT_IMPORT_CURRENT_FILE), "{}")

      expect((await reassess()).status).toBe(409)
      expect((await putConfig({ editing_language: "ar" })).status).toBe(200)
      expect(versions()).toHaveLength(1)
    })

    it("is refused with EXTRACTION_INCOMPLETE for a book without pages or with an extraction that is not complete", async () => {
      expect((await reassess("no-such-book")).status).toBe(404)

      // The wizard created the book; Extract has not run.
      fs.mkdirSync(path.join(booksDir, "new-book"))
      fs.writeFileSync(path.join(booksDir, "new-book", "new-book.pdf"), "%PDF-1.7")
      expect(await reassess("new-book")).toMatchObject({ status: 409, body: { code: "EXTRACTION_INCOMPLETE" } })
      // Nor does a save before Extract create anything for the assessment.
      expect((await putConfig({ editing_language: "ar" }, "new-book")).status).toBe(200)
      expect(fs.existsSync(path.join(booksDir, "new-book", "new-book.db"))).toBe(false)

      seedAssessedBook()
      const digest = "a".repeat(64)
      fs.writeFileSync(path.join(booksDir, label, "extraction.json"), JSON.stringify({
        schemaVersion: 1, attemptId: "3f0c1f0e-58a5-4d8a-9d0e-6f6f1f0e58a5", status: "failed", sourceHash: digest, inputFingerprint: digest,
        inputs: { contractVersion: 1, startPage: 1, endPage: 8, spreadMode: false, spreadPairs: [], vectorTextGrouping: false, keepCoveredRasters: false, removeWatermarks: false, fixedLayout: false },
        pages: [], assets: [], images: [], nodes: [],
      }))
      expect(await reassess()).toMatchObject({ status: 409, body: { code: "EXTRACTION_INCOMPLETE" } })
      // The saves do nothing for such a book either.
      expect((await putConfig({ editing_language: "ar" })).status).toBe(200)
      expect(versions()).toHaveLength(1)
    })

    it("AC-34: images added after extraction write no version and do not enter a Reassess", async () => {
      seedAssessedBook()
      const before = (await reassess()).body.assessment!

      withStorage((storage) => {
        // A crop from the page, an upload, an image picked from another page, and a later classification.
        storage.putCroppedImage({ imageId: "pg004_crop", pageId: "pg004", version: 1, buffer: Buffer.from("crop"), width: 50, height: 50 })
        storage.putNodeData("image-filtering", "pg004", { images: [{ imageId: "pg004_im001", isPruned: true, reason: "test" }] })
      })
      for (const [imageId, source] of [["pg004_upload", "upload"], ["pg004_picked", "upload"], ["pg004_seg001", "segment"]]) {
        sql("INSERT INTO images (image_id, page_id, path, hash, width, height, source) VALUES (?, 'pg004', ?, ?, 600, 800, ?)", [imageId, `images/${imageId}.png`, `hash-${imageId}`, source])
      }

      // Nothing was written for them, and the version still describes the stored pages.
      expect(versions()).toHaveLength(2)
      expect((await getAssessment()).freshness).toBe("current")

      const after = (await reassess()).body.assessment!
      expect(after.findings).toEqual(before.findings)
      expect(after.summary.counts).toEqual(before.summary.counts)
      expect(after.pages).toEqual(before.pages)
    })
  })

  describe("the settings hook of PUT config and PUT metadata", () => {
    it("AC-28: every surface counts from the latest assessment after each trigger: an editing-language change", async () => {
      const first = seedAssessedBook()
      expect(kinds(first.assessment)).not.toContain("script-mismatch")

      // The pages are in Latin script; Arabic is not written in it.
      expect((await putConfig({ editing_language: "ar" })).status).toBe(200)
      const arabic = await expectServedEverywhere(first.version + 1)
      expect(arabic.trigger).toBe("settings-change")
      expect(arabic.settings.editingLanguage).toBe("ar")
      expect(kinds(arabic)).toContain("script-mismatch")
      expect(withoutSignals(arabic)).toEqual([])

      await putConfig({ editing_language: "en" })
      const english = await expectServedEverywhere(first.version + 2)
      expect(english.trigger).toBe("settings-change")
      expect(kinds(english)).not.toContain("script-mismatch")

      // A save that leaves both settings as they are, and one of another setting, write nothing.
      await putConfig({ editing_language: "en" })
      await putConfig({ editing_language: "en", concurrency: 2 })
      expect(versions()).toHaveLength(3)
      // An extraction setting saved without an extraction does not change what the book was extracted with.
      await putConfig({ editing_language: "en", remove_watermarks: true, figure_extraction_mode: "auto" })
      expect(versions()).toHaveLength(3)
    })

    it("AC-28: every surface counts from the latest assessment after each trigger: a segmentation toggle", async () => {
      const first = seedAssessedBook()
      const recommendation = (assessment: SourceAssessment) => assessment.findings.find((finding) => finding.kind === "whole-page-figure")?.recommendation
      expect(recommendation(first.assessment)).toEqual({ type: "setting", key: "image_filters.segmentation", value: true })

      await putConfig({ image_filters: { segmentation: true } })

      const toggled = await expectServedEverywhere(first.version + 1)
      expect(toggled.trigger).toBe("settings-change")
      expect(toggled.settings.segmentationEnabled).toBe(true)
      expect(recommendation(toggled)).toEqual({ type: "action", action: "figure-cleanup" })
    })

    it("AC-41: saving a downstream setting appends a version on an Extract-only book, a book with Sectioning output and a part, and starts no run", async () => {
      const books = ["extract-only", "sectioned", "a-part"]
      for (const book of books) seedAssessedBook(book)
      withStorage((storage) => {
        storage.putNodeData("page-sectioning", "pg001", { reasoning: "seed", sections: [] })
        storage.markStepCompleted("page-sectioning")
      }, "sectioned")
      fs.writeFileSync(path.join(booksDir, "a-part", "part.json"), JSON.stringify({
        adtPart: 1, sourceLabel: "the-whole-book", title: null, range: { startPage: 1, endPage: 8 }, pageCount: 16, fingerprint: {},
        identityHash: "identity", semanticsHash: "semantics", createdAt: "2026-12-09T12:00:00.000Z", partLabelSuggestion: "a-part",
      }))

      for (const book of books) {
        const runsBefore = JSON.stringify(withStorage((storage) => storage.getStepRuns(), book))
        for (const [config, expected] of [
          [{ editing_language: "ar" }, { editingLanguage: "ar", segmentationEnabled: false }],
          [{ editing_language: "ar", image_filters: { segmentation: true } }, { editingLanguage: "ar", segmentationEnabled: true }],
        ] as const) {
          expect((await putConfig(config, book)).status, book).toBe(200)
          const latest = stored(book).at(-1)!
          expect(latest.trigger, book).toBe("settings-change")
          expect(latest.settings, book).toMatchObject(expected)
        }
        expect(stored(book), book).toHaveLength(3)
        expect(JSON.stringify(withStorage((storage) => storage.getStepRuns(), book)), book).toBe(runsBefore)
      }
    })

    it("reads the settings in effect, the global configuration included", async () => {
      seedAssessedBook()
      // The editing language comes from the global configuration; the book's own save names another setting.
      fs.appendFileSync(configPath, "editing_language: ar\n")

      await putConfig({ concurrency: 2 })

      expect(stored().at(-1)).toMatchObject({ trigger: "settings-change", settings: { editingLanguage: "ar" } })
      // The read compares with the same settings: this version was written with those in effect.
      expect((await getAssessment()).assessedWith).toEqual({ olderRules: false, differentSettings: false })
    })

    it("a metadata save appends a version only when it moves the effective editing language", async () => {
      seedAssessedBook()

      // The configuration names no editing language, so the book's language is the effective one.
      expect(await putMetadata("ar")).toBe(200)
      expect(stored().at(-1)).toMatchObject({ trigger: "settings-change", settings: { editingLanguage: "ar" } })
      expect(kinds(stored().at(-1)!)).toContain("script-mismatch")
      expect(stored()).toHaveLength(2)

      // Once the configuration names one, the book's language no longer decides.
      await putConfig({ editing_language: "en" })
      expect(stored()).toHaveLength(3)
      expect(await putMetadata("fr")).toBe(200)
      expect(stored()).toHaveLength(3)
    })

    it("a failing hook does not fail the save", async () => {
      seedAssessedBook()
      faults.hook = true

      const saved = await putConfig({ editing_language: "ar" })
      expect(saved.status).toBe(200)
      expect(saved.body.config).toMatchObject({ editing_language: "ar" })
      expect(await putMetadata("ar")).toBe(200)
      expect(versions()).toHaveLength(1)

      // The next save that succeeds repairs the miss, though its own value is not new.
      faults.hook = false
      await putConfig({ editing_language: "ar" })
      expect(stored().at(-1)).toMatchObject({ trigger: "settings-change", settings: { editingLanguage: "ar" } })
    })
  })

  describe("POST /books/:label/spreads/apply", () => {
    it("AC-28: every surface counts from the latest assessment after each trigger: a spreads re-apply", async () => {
      const first = seedAssessedBook()

      expect(await applySpreads([4])).toEqual({ status: 200, body: { merged: 1, removed: 2, pageCount: 7 } })

      const merged = await expectServedEverywhere(first.version + 1)
      expect(merged.trigger).toBe("spreads-reapply")
      expect(merged.settings).toMatchObject({ spreadMode: false, spreadPairs: [4] })
      expect(merged.pages.map((page) => page.pageId)).toEqual(pageIds())
      expect(withoutSignals(merged)).toEqual([])
      expect(noSignalPages(merged)).toEqual([])
      expect(signalsOf(merged).pg004005?.inkFraction).toBe(0.42)
      expect(signalsOf(merged).pg001).toEqual(CLEAN_SIGNALS)

      // Un-applying brings the two pages back, extracted again in this request.
      expect((await applySpreads([])).body).toMatchObject({ merged: 2, removed: 1, pageCount: 8 })
      const split = await expectServedEverywhere(first.version + 2)
      expect(split.trigger).toBe("spreads-reapply")
      expect(split.settings.spreadPairs).toEqual([])
      expect(withoutSignals(split)).toEqual([])
      expect(signalsOf(split).pg004?.inkFraction).toBe(0.42)
      expect(signalsOf(split).pg005?.inkFraction).toBe(0.42)

      // The version records the pairs that were merged, not every pair that was asked for.
      await applySpreads([6, 60])
      expect(pageIds()).toContain("pg006007")
      expect(stored().at(-1)!.settings.spreadPairs).toEqual([6])
    })

    it("writes no first version for a book that was never assessed", async () => {
      seedBook()
      expect((await applySpreads([4])).status).toBe(200)
      expect(versions()).toEqual([])
    })

    it("AC-43: an assessment of pages the book no longer has is never shown as current (the append failed)", async () => {
      const first = seedAssessedBook()
      const before = JSON.stringify(versions())
      faults.append = true

      // (a) The route answers as it does without the assessment.
      expect(await applySpreads([4])).toEqual({ status: 200, body: { merged: 1, removed: 2, pageCount: 7 } })
      expect(pageIds()).toContain("pg004005")
      await expectOutdatedEverywhere(first.version)
      expect(JSON.stringify(versions())).toBe(before)

      // (c) A Reassess builds from the pages now stored.
      faults.append = false
      const repaired = await reassess()
      expect(repaired.body).toMatchObject({ version: first.version + 1, freshness: "current" })
      const assessment = await expectServedEverywhere(first.version + 1)
      expect(signalsOf(assessment)).toEqual({
        ...Object.fromEntries(["pg001", "pg002", "pg003", "pg006", "pg007", "pg008"].map((id) => [id, CLEAN_SIGNALS])),
        pg004005: null,
      })
      expect(noSignalPages(assessment)).toEqual(["pg004005"])
      // The version that went out of date is still in the history, byte for byte.
      expect(JSON.stringify(versions().slice(0, 1))).toBe(before)
    })

    it.each([
      ["after it wrote the merged page and before it deleted the first of the pair", "pg004", ["pg004", "pg004005", "pg005"]],
      ["after it deleted the first page of the pair and before the second", "pg005", ["pg004005", "pg005"]],
    ])("AC-43: an assessment of pages the book no longer has is never shown as current (the splice stopped %s)", async (_name, stopAt, left) => {
      const first = seedAssessedBook()
      const before = JSON.stringify(versions())
      faults.deletePage = stopAt

      expect((await applySpreads([4])).status).toBe(500)
      expect(pageIds().filter((id) => id.startsWith("pg004") || id === "pg005")).toEqual(left)
      await expectOutdatedEverywhere(first.version)

      faults.deletePage = null
      expect((await reassess()).body).toMatchObject({ version: first.version + 1, freshness: "current" })
      const assessment = await expectServedEverywhere(first.version + 1)
      expect(assessment.pages.map((page) => page.pageId)).toEqual(pageIds())
      expect(withoutSignals(assessment)).toEqual(["pg004005"])
      expect(JSON.stringify(versions().slice(0, 1))).toBe(before)
    })

    it("AC-43: a setting saved on a book whose pages changed appends a version built from storage", async () => {
      const first = seedAssessedBook()
      faults.append = true
      await applySpreads([4])
      await expectOutdatedEverywhere(first.version)

      // (f) The hook does not go through the failing append of the route.
      faults.append = false
      await putConfig({ editing_language: "ar" })

      const assessment = await expectServedEverywhere(first.version + 1)
      expect(assessment.trigger).toBe("settings-change")
      expect(assessment.pages.map((page) => page.pageId)).toEqual(pageIds())
      expect(withoutSignals(assessment)).toEqual(["pg004005"])
    })

    it("AC-43: a page back under its id with the same render and other images is out of date", async () => {
      // (g) v1 assessed the pages as extracted with figure extraction off.
      const first = seedAssessedBook()
      const before = JSON.stringify(versions())
      const extractionImages = (page: string) => withStorage((storage) => storage.getImagesBySource(["page", "extract"]).filter((image) => image.pageId === page))
      const renders = () => ["pg004", "pg005"].flatMap((page) => extractionImages(page).filter((image) => image.imageId === `${page}_page`).map((image) => [image.imageId, image.hash]))
      const rendersBefore = renders()
      expect(rendersBefore).toEqual([["pg004_page", "render-pg004"], ["pg005_page", "render-pg005"]])
      expect(extractionImages("pg004").map((image) => image.imageId)).toEqual(["pg004_im001", "pg004_page"])

      // The pair is merged and the append fails.
      faults.append = true
      await applySpreads([4])
      // The extraction setting is saved without an extraction, and that save's hook fails too.
      faults.hook = true
      expect((await putConfig({ figure_extraction_mode: "auto" })).status).toBe(200)
      // The spread is un-applied, and the append fails again.
      expect((await applySpreads([])).body).toMatchObject({ merged: 2, removed: 1, pageCount: 8 })
      faults.append = false
      faults.hook = false

      // The ids and the renders are v1's own again; the extracted images are not.
      expect(pageIds()).toEqual(first.assessment.pages.map((page) => page.pageId))
      expect(renders()).toEqual(rendersBefore)
      expect(extractionImages("pg004").map((image) => image.imageId)).toEqual(["pg004_im001", "pg004_im002", "pg004_page"])
      expect(JSON.stringify(versions())).toBe(before)
      await expectOutdatedEverywhere(first.version)

      const repaired = (await reassess()).body
      expect(repaired).toMatchObject({ version: first.version + 1, freshness: "current" })
      const assessment = repaired.assessment!
      expect(withoutSignals(assessment)).toEqual(["pg004", "pg005"])
      expect(noSignalPages(assessment)).toEqual(["pg004", "pg005"])
      // No evidence names an image the book does not hold.
      const held = new Set(withStorage((storage) => storage.getImagesBySource(["page", "extract"]).map((image) => image.imageId)))
      const named = assessment.findings.flatMap((finding) => finding.evidence.flatMap((evidence) => (evidence.imageId ? [evidence.imageId] : [])))
      expect(named.filter((imageId) => !held.has(imageId))).toEqual([])
      expect(JSON.stringify(versions().slice(0, 1))).toBe(before)
    })
  })

  describe("what the latest version was assessed with (`assessedWith`)", () => {
    const UP_TO_DATE = { olderRules: false, differentSettings: false }

    it("is null for a book without an assessment, and all false for one written with the rules and settings in effect", async () => {
      seedBook()
      expect(await getAssessment()).toEqual({ version: null, assessment: null, freshness: null, assessedWith: null })
      fs.mkdirSync(path.join(booksDir, "no-database"))
      expect(await getAssessment("no-database")).toEqual({ version: null, assessment: null, freshness: null, assessedWith: null })

      expect((await reassess()).body.assessedWith).toEqual(UP_TO_DATE)
      expect((await getAssessment()).assessedWith).toEqual(UP_TO_DATE)
    })

    it("AC-28: a version written with older rules says so until a Reassess", async () => {
      const first = seedAssessedBook()
      withStorage((storage) => storage.putNodeData("source-assessment", "book", { ...first.assessment, rulesVersion: first.assessment.rulesVersion - 1 }))
      expect((await getAssessment()).assessedWith).toEqual({ olderRules: true, differentSettings: false })

      expect((await reassess()).body.assessedWith).toEqual(UP_TO_DATE)
    })

    it.each([
      ["the editing language", { editing_language: "ar" }],
      ["segmentation", { image_filters: { segmentation: true } }],
    ])("a version whose settings a save did not reach says so until a Reassess: %s", async (_name, config) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      seedAssessedBook()
      // The save succeeds and its hook fails: the assessment still describes the old setting.
      faults.hook = true
      expect((await putConfig(config)).status).toBe(200)
      faults.hook = false
      expect(versions()).toHaveLength(1)
      expect((await getAssessment()).assessedWith).toEqual({ olderRules: false, differentSettings: true })

      expect((await reassess()).body.assessedWith).toEqual(UP_TO_DATE)
      warn.mockRestore()
    })

    it("the book's language counts while the configuration names none", async () => {
      seedAssessedBook()
      withStorage((storage) => storage.putNodeData("metadata", "book", { title: "A book", authors: [], publisher: null, language_code: "fr", cover_page_number: 1, reasoning: "seed" }))
      expect((await getAssessment()).assessedWith).toEqual({ olderRules: false, differentSettings: true })
    })

    it("an extraction setting saved without an extraction is not a different setting", async () => {
      seedAssessedBook()
      await putConfig({ figure_extraction_mode: "auto", remove_watermarks: true })
      expect((await getAssessment()).assessedWith).toEqual(UP_TO_DATE)
    })

    it("a configuration that cannot be read does not fail the read", async () => {
      seedAssessedBook()
      fs.writeFileSync(path.join(booksDir, label, "config.yaml"), "editing_language: [not, a, language\n")
      const response = await app.request(`/api/books/${label}/source-assessment`)
      expect(response.status).toBe(200)
      expect((await response.json() as AssessmentBody).assessedWith).toEqual(UP_TO_DATE)
    })
  })

  it("AC-42: a new assessment version does not change the content token", async () => {
    seedAssessedBook()
    const token = () => withStorage((storage) => storage.readExtractContentToken!())
    const before = token()

    await reassess()
    expect(token()).toBe(before)
    await putConfig({ editing_language: "ar" })
    expect(stored().at(-1)!.trigger).toBe("settings-change")
    expect(token()).toBe(before)

    // The edits that change the book still change it, whatever their hook appends.
    expect(await putMetadata("fr")).toBe(200)
    const afterMetadata = token()
    expect(afterMetadata).not.toBe(before)
    await applySpreads([4])
    expect(stored().at(-1)!.trigger).toBe("spreads-reapply")
    expect(token()).not.toBe(afterMetadata)
  })
})
