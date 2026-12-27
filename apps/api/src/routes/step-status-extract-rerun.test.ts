import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

const inspection = vi.hoisted(() => ({ fail: false, failCounts: false }))
vi.mock("@adt/storage", async original => {
  const real = await original<typeof import("@adt/storage")>()
  return { ...real, createBookStorage: (...args: Parameters<typeof real.createBookStorage>) => {
    const storage = real.createBookStorage(...args)
    if (inspection.fail) storage.inspectExtractOnly = () => { throw new Error("inspection failed") }
    if (inspection.failCounts) storage.countExtractDiscards = () => { throw new Error("counting failed") }
    return storage
  } }
})
import { createBookStorage, openBookDb } from "@adt/storage"
import type { Storage } from "@adt/storage"
import { extractPDF } from "@adt/pipeline"
import { ExtractRerunStatus, PIPELINE } from "@adt/types"
import { createStageRoutes } from "./stages.js"
import { errorHandler } from "../middleware/error-handler.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import type { StageService } from "../services/stage-service.js"
import { ADT_IMPORT_CURRENT_FILE } from "../services/adt-import/source.js"

const repo = path.resolve(import.meta.dirname, "../../../..")
const extractSteps = PIPELINE.find(stage => stage.name === "extract")!.steps.map(step => step.name)
const dirs: string[] = []
let template: string

/** One real single-page extraction with every Extract step done, copied per case. */
beforeAll(async () => {
  template = fs.mkdtempSync(path.join(os.tmpdir(), "step-status-rerun-"))
  dirs.push(template)
  const storage = createBookStorage("book", template)
  try {
    await extractPDF({ pdfPath: path.join(repo, "tests/fixtures/raven.pdf"), startPage: 1, endPage: 1 }, storage, { emit() {} })
    for (const step of extractSteps) storage.markStepCompleted(step)
  } finally { storage.close() }
}, 60_000)
afterEach(() => { inspection.fail = false; inspection.failCounts = false; vi.restoreAllMocks() })
afterAll(() => { for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true }) })

interface Fixture { root: string; bookDir: string; edit(use: (storage: Storage) => void): void }
function fixture(extracted = true): Fixture {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "step-status-rerun-"))
  dirs.push(root)
  fs.writeFileSync(path.join(root, "config.yaml"), "structure_types: {}\nrole_types: {}\n")
  const bookDir = path.join(root, "book")
  if (extracted) {
    fs.cpSync(path.join(template, "book"), bookDir, { recursive: true })
    // The settings the template was extracted with, saved as Studio saves them.
    fs.writeFileSync(path.join(bookDir, "config.yaml"), "start_page: 1\nend_page: 1\n")
  }
  const edit: Fixture["edit"] = use => {
    const storage = createBookStorage("book", root)
    try { use(storage) } finally { storage.close() }
  }
  return { root, bookDir, edit }
}
const attemptOf = (bookDir: string): string => JSON.parse(fs.readFileSync(path.join(bookDir, "extraction.json"), "utf8")).attemptId

const digest = expect.stringMatching(/^[a-f0-9]{64}$/)

async function extractRerun(root: string, run: { active?: { status: string }; queued?: string[] } = {}): Promise<ExtractRerunStatus> {
  const bus = createBookEventBus()
  const service = {
    getStatus: () => ({ active: run.active ? { label: "book", fromStage: "extract", toStage: "extract", ...run.active } : null, queue: [] }),
    getQueuedStages: () => run.queued ?? [],
  } as unknown as StageService
  const app = new Hono().onError(errorHandler)
    .route("/", createStageRoutes(service, bus, createPageErrorDecisions(bus), root, root, root, path.join(root, "config.yaml")))
  const response = await app.request("/books/book/step-status")
  expect(response.status).toBe(200)
  const body = await response.json() as { extractRerun: unknown; steps: Record<string, string> }
  expect(body.steps).toBeDefined()
  return ExtractRerunStatus.parse(body.extractRerun)
}

describe("RAC-24: step-status reports actions and reason", { timeout: 30_000 }, () => {
  it("a book without a database", async () => {
    const f = fixture(false)
    expect(await extractRerun(f.root)).toEqual({ actions: [], attemptId: null, contentToken: null, blockedReason: null })
    expect(fs.existsSync(f.bookDir)).toBe(false)
  })

  it("a fresh book before its first extraction", async () => {
    const f = fixture(false)
    f.edit(() => undefined)
    fs.copyFileSync(path.join(template, "book", "book.pdf"), path.join(f.bookDir, "book.pdf"))
    expect(await extractRerun(f.root)).toEqual({ actions: [], attemptId: null, contentToken: null, blockedReason: null })
  })

  it("a healthy extracted book with every Extract step done", async () => {
    const f = fixture()
    expect(await extractRerun(f.root)).toEqual({ actions: ["replace"], attemptId: attemptOf(f.bookDir), contentToken: digest, blockedReason: null })
  })

  it("an Extract step in error", async () => {
    const f = fixture()
    f.edit(storage => storage.recordStepError("book-summary", "provider failed"))
    expect(await extractRerun(f.root)).toEqual({ actions: ["resume", "replace"], attemptId: attemptOf(f.bookDir), contentToken: digest, blockedReason: null })
  })

  it("RAC-21: resume is offered only while the extraction settings are the ones the extraction used", async () => {
    const f = fixture()
    const settings = (yaml: string) => fs.writeFileSync(path.join(f.bookDir, "config.yaml"), yaml)
    const offered = async () => (await extractRerun(f.root)).actions
    f.edit(storage => storage.recordStepError("book-summary", "provider failed"))
    settings("start_page: 1\nend_page: 1\n")
    expect(await offered()).toEqual(["resume", "replace"])
    // The Overview saved another page range: finishing would not use it.
    settings("start_page: 1\nend_page: 2\n")
    expect(await offered()).toEqual(["replace"])
    settings("start_page: 1\nend_page: 1\n")
    expect(await offered()).toEqual(["resume", "replace"])
    // The same for the grouping mode, the figure extraction and the watermark removal.
    for (const changed of ["spread_mode: true", "figure_extraction_mode: off", "remove_watermarks: true"]) {
      settings(`start_page: 1\nend_page: 1\n${changed}\n`)
      expect(await offered(), changed).toEqual(["replace"])
    }
    // A setting written out with the value the extraction used is not a change.
    settings("start_page: 1\nend_page: 1\nspread_mode: false\nremove_watermarks: false\n")
    expect(await offered()).toEqual(["resume", "replace"])
    // Spreads applied after the extraction change the pages, not what a resume needs (RAC-21).
    settings("start_page: 1\nend_page: 1\nspread_pairs: [1]\n")
    expect(await offered()).toEqual(["resume", "replace"])
  })

  it("RAC-21: saved settings an extraction would refuse count as changed", async () => {
    const f = fixture()
    const settings = (yaml: string) => fs.writeFileSync(path.join(f.bookDir, "config.yaml"), yaml)
    const offered = async () => (await extractRerun(f.root)).actions
    f.edit(storage => storage.recordStepError("book-summary", "provider failed"))
    settings("start_page: 1\nend_page: 1\n")
    expect(await offered()).toEqual(["resume", "replace"])
    // A page range outside the PDF cannot be the one the extraction used, and
    // it must not hide a change saved with it (here the grouping mode).
    for (const refused of ["start_page: 999999\nend_page: 999999\n", "start_page: 999999\nend_page: 999999\nspread_mode: true\n"]) {
      settings(refused)
      expect(await offered(), refused).toEqual(["replace"])
    }
    settings("start_page: 1\nend_page: 1\n")
    expect(await offered()).toEqual(["resume", "replace"])
  })

  it("RAC-21: resume stays offered when the settings cannot be compared", async () => {
    const f = fixture()
    f.edit(storage => storage.recordStepError("book-summary", "provider failed"))
    const pdf = path.join(f.bookDir, "book.pdf")
    const aside = path.join(f.root, "aside.pdf")
    fs.writeFileSync(path.join(f.bookDir, "config.yaml"), "start_page: 1\nend_page: 2\n")
    expect((await extractRerun(f.root)).actions).toEqual(["replace"])
    // Without the PDF the page range cannot be resolved. A resume does not need
    // the PDF, and nothing says the settings changed.
    fs.renameSync(pdf, aside)
    expect((await extractRerun(f.root)).actions).toContain("resume")
    fs.renameSync(aside, pdf)
    // A part book: its page window is fixed, and its other settings are checked when it is retried or merged.
    fs.writeFileSync(path.join(f.bookDir, "config.yaml"), "start_page: 1\nend_page: 1\nspread_mode: true\n")
    expect((await extractRerun(f.root)).actions).toEqual(["replace"])
    fs.writeFileSync(path.join(f.bookDir, "part.json"), JSON.stringify({ adtPart: 1, sourceLabel: "source", title: null,
      range: { startPage: 1, endPage: 1 }, pageCount: 1, fingerprint: null, identityHash: "a", semanticsHash: "b",
      createdAt: "2026-01-01T00:00:00.000Z", partLabelSuggestion: "source-part-1" }))
    expect((await extractRerun(f.root)).actions).toEqual(["resume"])
  })

  it("a failed extraction record", async () => {
    const f = fixture()
    const record = path.join(f.bookDir, "extraction.json")
    fs.writeFileSync(record, JSON.stringify({ ...JSON.parse(fs.readFileSync(record, "utf8")), status: "failed" }))
    expect(await extractRerun(f.root)).toEqual({ actions: ["retry"], attemptId: attemptOf(f.bookDir), contentToken: digest, blockedReason: null })
    fs.writeFileSync(record, "{")
    expect(await extractRerun(f.root)).toEqual({ actions: ["retry"], attemptId: null, contentToken: digest, blockedReason: null })
  })

  it("a book with a page-sectioning node", async () => {
    const f = fixture()
    f.edit(storage => storage.putNodeData("page-sectioning", "pg001", { sections: [] }))
    expect(await extractRerun(f.root)).toEqual({ actions: [], attemptId: attemptOf(f.bookDir), contentToken: null, blockedReason: "downstream-output" })
  })

  it("an imported ADT project", async () => {
    const f = fixture()
    fs.writeFileSync(path.join(f.bookDir, ADT_IMPORT_CURRENT_FILE), "{}")
    expect(await extractRerun(f.root)).toMatchObject({ actions: [], blockedReason: "not-pdf-source" })
  })

  it("a part book", async () => {
    const f = fixture()
    fs.writeFileSync(path.join(f.bookDir, "part.json"), JSON.stringify({ adtPart: 1, sourceLabel: "source", title: null,
      range: { startPage: 1, endPage: 1 }, pageCount: 1, fingerprint: null, identityHash: "a", semanticsHash: "b",
      createdAt: "2026-01-01T00:00:00.000Z", partLabelSuggestion: "source-part-1" }))
    expect(await extractRerun(f.root)).toEqual({ actions: [], attemptId: attemptOf(f.bookDir), contentToken: null, blockedReason: "part-book" })
    f.edit(storage => storage.clearStepRuns(["image-cropping"]))
    expect(await extractRerun(f.root)).toEqual({ actions: ["resume"], attemptId: attemptOf(f.bookDir), contentToken: null, blockedReason: null })
  })

  it.each([{ active: { status: "running" } }, { active: { status: "cancelling" } }, { queued: ["extract"] }])("an active or queued run: %j", async run => {
    const f = fixture()
    expect(await extractRerun(f.root, run)).toEqual({ actions: [], attemptId: attemptOf(f.bookDir), contentToken: null, blockedReason: "run-active" })
  })

  it("a settled failed run does not count as active", async () => {
    const f = fixture()
    expect(await extractRerun(f.root, { active: { status: "failed" } })).toMatchObject({ actions: ["replace"], blockedReason: null })
  })

  it("a failing inspection leaves the rest of step-status usable", async () => {
    const f = fixture()
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
    inspection.fail = true
    expect(await extractRerun(f.root)).toEqual({ actions: [], attemptId: null, contentToken: null, blockedReason: "unrecognized-content" })
    expect(logged).toHaveBeenCalledTimes(1)
  })

  it("RAC-24: failing to count what a replace discards leaves the rest of step-status usable", async () => {
    const f = fixture()
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
    inspection.failCounts = true
    // The replace stays offered; its confirmation is shown without counts.
    expect(await extractRerun(f.root)).toMatchObject({ actions: ["replace"], blockedReason: null, contentToken: digest })
    expect(logged).toHaveBeenCalledTimes(1)
  })

  it("the content token follows the content a retry or replace discards", async () => {
    const f = fixture()
    const token = async () => (await extractRerun(f.root)).contentToken
    const first = await token()
    expect(first).toEqual(digest)
    expect(await token()).toBe(first)

    // Kept by a reset, or bookkeeping of the run itself: not part of the token.
    f.edit(storage => {
      storage.putNodeData("typography", "book", { edited: true })
      storage.appendLlmLog({ requestId: "r1", timestamp: "2026-01-01T00:00:00.000Z", taskType: "metadata", pageId: "pg001", success: true, errorCount: 0 } as Parameters<Storage["appendLlmLog"]>[0])
    })
    expect(await token()).toBe(first)

    // A new version of an Extract node (a metadata edit, an image decision).
    f.edit(storage => storage.putNodeData("metadata", "book", { title: "Edited" }))
    const afterEdit = await token()
    expect(afterEdit).toEqual(digest)
    expect(afterEdit).not.toBe(first)

    // An image row, as an upload adds one.
    const db = openBookDb(path.join(f.bookDir, "book.db"))
    try { db.run("INSERT INTO images (image_id, page_id, path, hash, width, height, source) VALUES ('pg001_upload001', 'pg001', 'images/pg001_upload001.png', 'h', 4, 4, 'upload')") }
    finally { db.close() }
    fs.writeFileSync(path.join(f.bookDir, "images", "pg001_upload001.png"), "png")
    const afterUpload = await token()
    expect(afterUpload).toEqual(digest)
    expect(afterUpload).not.toBe(afterEdit)

    // The extraction record.
    const record = path.join(f.bookDir, "extraction.json")
    fs.writeFileSync(record, JSON.stringify({ ...JSON.parse(fs.readFileSync(record, "utf8")), status: "failed" }))
    const afterRecord = await extractRerun(f.root)
    expect(afterRecord).toMatchObject({ actions: ["retry"], contentToken: digest })
    expect(afterRecord.contentToken).not.toBe(afterUpload)
  })

  it("AC-42: a new assessment version does not change the content token", async () => {
    const f = fixture()
    const before = await extractRerun(f.root)
    expect(before).toMatchObject({ actions: ["replace"], contentToken: digest })

    // The first version, then a second one as a Reassess or a settings change appends.
    f.edit(storage => storage.putNodeData("source-assessment", "book", { trigger: "extract" }))
    const assessed = await extractRerun(f.root)
    expect(assessed).toEqual(before)
    f.edit(storage => storage.putNodeData("source-assessment", "book", { trigger: "settings-change" }))
    expect(await extractRerun(f.root)).toEqual(before)

    // An edit that changes the book still changes the token.
    f.edit(storage => storage.putNodeData("metadata", "book", { title: "Edited" }))
    const edited = await extractRerun(f.root)
    expect(edited).toMatchObject({ actions: ["replace"], contentToken: digest })
    expect(edited.contentToken).not.toBe(before.contentToken)
  })

  it("binds a book that has no extraction record", async () => {
    const f = fixture()
    fs.rmSync(path.join(f.bookDir, "extraction.json"))
    const before = await extractRerun(f.root)
    expect(before).toEqual({ actions: ["replace"], attemptId: null, contentToken: digest, blockedReason: null })
    f.edit(storage => storage.putNodeData("metadata", "book", { title: "Edited" }))
    const after = await extractRerun(f.root)
    expect(after).toMatchObject({ actions: ["replace"], attemptId: null, contentToken: digest })
    expect(after.contentToken).not.toBe(before.contentToken)
  })
})
