import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { Hono } from "hono"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

interface StubImage { imageId: string; width: number; height: number }
interface StubRequest { log?: { taskType?: string }; context?: { images?: StubImage[] } }
const stub = vi.hoisted(() => ({ calls: [] as string[], failReset: false, failSummary: false }))
vi.mock("@adt/llm", async original => ({
  ...await original<typeof import("@adt/llm")>(),
  createLLMModel: () => ({
    async generateObject(request: StubRequest) {
      const task = request.log?.taskType ?? "unknown"
      stub.calls.push(task)
      const each = <T>(result: T) => ({ object: { images: (request.context?.images ?? []).map(image => ({ image_id: image.imageId, reasoning: "stub", ...result })) } })
      if (task === "metadata") return { object: { title: "Raven", authors: [], publisher: null, language_code: "en", cover_page_number: 1, reasoning: "stub" } }
      if (task === "book-summary") {
        if (stub.failSummary) throw new Error("fault after the new extraction completed")
        return { object: { summary: "A stub summary." } }
      }
      if (task === "image-meaningfulness") return each({ is_meaningful: true })
      if (task === "image-segmentation") return each({ needs_segmentation: false, segments: [] })
      if (task === "image-cropping") return each({ should_crop: false, crop_left: 0, crop_top: 0, crop_right: 1, crop_bottom: 1 })
      throw new Error(`Unexpected provider call: ${task}`)
    },
  }),
}))
vi.mock("@adt/pipeline", async original => ({
  ...await original<typeof import("@adt/pipeline")>(),
  generateBookOutline: async () => { stub.calls.push("book-outline"); return { entries: [] } },
}))
vi.mock("@adt/storage", async original => {
  const real = await original<typeof import("@adt/storage")>()
  return { ...real, createBookStorage: (...args: Parameters<typeof real.createBookStorage>) => {
    const storage = real.createBookStorage(...args)
    const reset = storage.resetExtractData?.bind(storage)
    if (reset) storage.resetExtractData = () => { if (stub.failReset) throw new Error("fault after the record was written"); reset() }
    return storage
  } }
})

import { createBookStorage, openBookDb } from "@adt/storage"
import type { Storage } from "@adt/storage"
import { ExtractRerunDiscards, FONT_REGISTRY_NODE, PIPELINE, PROJECT_IDENTITY_FILE, SourceAssessment, type ExtractRerunRequest, type ExtractRerunStatus } from "@adt/types"
import { createStageRunner } from "./stage-runner.js"
import { createStageService, type StageRunner } from "./stage-service.js"
import { createBookEventBus, type BookSSEEvent } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { createBook } from "./book-service.js"
import { createStageRoutes, makeBeforeRun } from "../routes/stages.js"
import { createBookRoutes } from "../routes/books.js"
import { errorHandler } from "../middleware/error-handler.js"
import { formatStepWarnings, sourceAssessmentWarning } from "@adt/pipeline"
import { writeAssessment } from "./__tests__/source-assessment-fixtures.js"

const repo = path.resolve(import.meta.dirname, "../../../..")
const label = "book"
const extractSteps = PIPELINE.find(stage => stage.name === "extract")!.steps.map(step => step.name)
const config = 'structure_types: {}\nrole_types: {}\ndefault_model: "ollama:llama3"\nconcurrency: 1\nimage_filters:\n  segmentation: true\n  cropping: true\n'
const dirs: string[] = []
let template: string

const tempRoot = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "extract-replace-"))
  dirs.push(root)
  fs.writeFileSync(path.join(root, "config.yaml"), config)
  return root
}
const runOptions = (root: string, extraction?: ExtractRerunRequest) => ({
  booksDir: root, promptsDir: root, configPath: path.join(root, "config.yaml"), credentials: {}, fromStage: "extract", toStage: "extract", extraction,
})

/** A real, complete first Extract run of pages 1–2 with nothing after it (case C). */
beforeAll(async () => {
  template = tempRoot()
  createBook(label, fs.readFileSync(path.join(repo, "tests/fixtures/raven.pdf")), template, { start_page: 1, end_page: 2 })
  await createStageRunner().run(label, runOptions(template), { emit() {} })
}, 120_000)
beforeEach(() => { stub.calls.length = 0; stub.failReset = false; stub.failSummary = false })
afterAll(() => { for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true }) })

interface Book {
  root: string
  dir: string
  record(): { attemptId: string; status: string; inputs: { startPage: number; endPage: number }; pages: unknown[] }
  /** The request Studio would send for the book as it is now. */
  request(action?: ExtractRerunRequest["action"]): ExtractRerunRequest
  read<T>(use: (storage: Storage) => T): T
  rows<T = Record<string, unknown>>(sql: string): T[]
  exec(sql: string): void
}
function book(): Book {
  const root = tempRoot()
  const dir = path.join(root, label)
  fs.cpSync(path.join(template, label), dir, { recursive: true })
  const db = <T>(use: (db: ReturnType<typeof openBookDb>) => T): T => { const handle = openBookDb(path.join(dir, `${label}.db`)); try { return use(handle) } finally { handle.close() } }
  const record = () => JSON.parse(fs.readFileSync(path.join(dir, "extraction.json"), "utf8"))
  const read: Book["read"] = use => { const storage = createBookStorage(label, root); try { return use(storage) } finally { storage.close() } }
  return {
    root, dir, record, read,
    request: (action = "replace") => ({
      action, attemptId: fs.existsSync(path.join(dir, "extraction.json")) ? record().attemptId : null,
      contentToken: read(storage => storage.readExtractContentToken!()),
    }),
    rows: sql => db(handle => handle.all(sql)) as never,
    exec: sql => db(handle => { handle.exec(sql) }),
  }
}
const statuses = (b: Book) => Object.fromEntries(b.read(storage => storage.getStepRuns()).map(run => [run.step, run.status]))
const allDone = Object.fromEntries(extractSteps.map(step => [step, "done"]))
const count = (b: Book, table: string) => b.rows<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)[0].n
const pageNumbers = (b: Book) => b.read(storage => storage.getPages().map(page => page.pageNumber))
/** Every version of the book's source assessment (SPEC-0021), oldest first. */
const assessments = (b: Book) => b.read(storage => storage.getAllNodeVersions("source-assessment", "book")).map(row => SourceAssessment.parse(row.data))
/** Append the version a Reassess would write. */
const reassess = (b: Book) => b.read(storage => { storage.putNodeData("source-assessment", "book", { ...(storage.getLatestNodeData("source-assessment", "book")!.data as object), trigger: "reassess" }) })
/** The writer lease of a run that has just settled is not book content. */
const listing = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(entry => !entry.name.startsWith(".book-writer") && !entry.name.endsWith(".lock"))
  .map(entry => path.join(entry.parentPath, entry.name)).sort()
const snapshot = (b: Book) => ({
  db: createHash("sha256").update(fs.readFileSync(path.join(b.dir, `${label}.db`))).digest("hex"),
  record: fs.existsSync(path.join(b.dir, "extraction.json")) ? fs.readFileSync(path.join(b.dir, "extraction.json"), "utf8") : null,
  files: listing(b.dir),
})
const setWindow = (b: Book, startPage: number, endPage: number) => {
  const file = path.join(b.dir, "config.yaml")
  const text = fs.readFileSync(file, "utf8")
  expect(text).toMatch(/^start_page: 1$/m)
  fs.writeFileSync(file, text.replace(/^start_page: 1$/m, `start_page: ${startPage}`).replace(/^end_page: 2$/m, `end_page: ${endPage}`))
}
const makePart = (b: Book) => fs.writeFileSync(path.join(b.dir, "part.json"), JSON.stringify({ adtPart: 1, sourceLabel: "source", title: null,
  range: { startPage: 1, endPage: 2 }, pageCount: 12, fingerprint: null, identityHash: "a", semanticsHash: "b",
  createdAt: "2026-01-01T00:00:00.000Z", partLabelSuggestion: "source-part-1" }))
function server(root: string, runner: StageRunner = createStageRunner()) {
  const bus = createBookEventBus()
  const decisions = createPageErrorDecisions(bus)
  const service = createStageService(runner, bus, decisions)
  const app = new Hono().onError(errorHandler)
    .route("/", createStageRoutes(service, bus, decisions, root, root, root, path.join(root, "config.yaml")))
  const post = (body: unknown) => app.request(`/books/${label}/stages/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  const status = async () => await (await app.request(`/books/${label}/step-status`)).json() as { extractRerun: ExtractRerunStatus; extractRerunDiscards: unknown }
  const offered = async () => (await status()).extractRerun
  /** Post a run and wait for it to settle. */
  const run = async (body: unknown): Promise<BookSSEEvent> => {
    const settled = new Promise<BookSSEEvent>(resolve => {
      const stop = bus.addListener(label, event => {
        if (event.type === "stage-run-complete" || event.type === "stage-run-error") { stop(); resolve(event) }
      })
    })
    const response = await post(body)
    expect(response.status, await response.clone().text()).toBe(200)
    return settled
  }
  return { app, bus, service, post, status, offered, run }
}
const extractRun = (extraction: unknown) => ({ fromStage: "extract", toStage: "extract", extraction })
const digest = expect.stringMatching(/^[a-f0-9]{64}$/)
const refusal = async (response: Response) => ({ status: response.status, ...(await response.json() as { code?: string; error: string }) })
/** The replace request (the book's current one unless `binding` overrides it)
 * is refused by the route, by the queued-run preparation and by the runner,
 * and changes nothing. */
async function refusedEverywhere(b: Book, binding: Partial<ExtractRerunRequest>, code: string, message = /./): Promise<void> {
  const before = snapshot(b)
  const request = { ...b.request(), ...binding }
  const { post, service } = server(b.root)
  const body = await refusal(await post(extractRun(request)))
  expect(body).toMatchObject({ status: 409, code })
  expect(body.error).toMatch(message)
  expect(service.getStatus(label).active).toBeNull()
  expect(() => makeBeforeRun(label, "extract", "extract", b.root, undefined, path.join(b.root, "config.yaml"), request)()).toThrow(code)
  await expect(createStageRunner().run(label, runOptions(b.root, request), { emit() {} })).rejects.toMatchObject({ code })
  expect(snapshot(b)).toEqual(before)
  expect(stub.calls).toEqual([])
}

describe("SPEC-0003 Extract replace", { timeout: 60_000 }, () => {
  it("RAC-23: replace extracts again with the current settings", async () => {
    const b = book()
    const first = b.record()
    expect(first).toMatchObject({ status: "complete", inputs: { startPage: 1, endPage: 2 } })
    expect(pageNumbers(b)).toEqual([1, 2])
    expect(statuses(b)).toEqual(allDone)
    const { offered, run } = server(b.root)
    expect(await offered()).toEqual({ actions: ["replace"], attemptId: first.attemptId, contentToken: digest, blockedReason: null })

    // The user's case: nothing but Extract ran, and the page range changes.
    setWindow(b, 3, 5)
    expect(await offered()).toEqual({ actions: ["replace"], attemptId: first.attemptId, contentToken: digest, blockedReason: null })
    expect(await run(extractRun(b.request()))).toEqual({ type: "stage-run-complete", label })

    const record = b.record()
    expect(record).toMatchObject({ status: "complete", inputs: { startPage: 3, endPage: 5 } })
    expect(record.attemptId).not.toBe(first.attemptId)
    expect(record.pages).toHaveLength(3)
    expect(pageNumbers(b)).toEqual([3, 4, 5])
    expect(b.rows<{ page_id: string }>("SELECT DISTINCT page_id FROM images ORDER BY page_id").map(row => row.page_id)).toEqual(b.read(storage => storage.getPages().map(page => page.pageId)))
    expect(fs.readdirSync(path.join(b.dir, "images")).sort()).toEqual(b.rows<{ path: string }>("SELECT path FROM images").map(row => path.basename(row.path)).sort())
    expect(statuses(b)).toEqual(allDone)
    expect(stub.calls).toEqual(expect.arrayContaining(["metadata", "book-summary", "book-outline", "image-meaningfulness", "image-segmentation", "image-cropping"]))
    expect(await offered()).toEqual({ actions: ["replace"], attemptId: record.attemptId, contentToken: digest, blockedReason: null })
  })

  it("AC-31 (SPEC-0021): a retry or a replace starts the assessment again with the new extraction (replace)", async () => {
    const b = book()
    const first = b.record()
    reassess(b)
    // The extraction's version, the one the metadata step appended for the book's language (AC-40), and the Reassess.
    expect(assessments(b).map(version => [version.trigger, version.assessedExtraction]))
      .toEqual([["extract", first.attemptId], ["settings-change", first.attemptId], ["reassess", first.attemptId]])
    // The stage runner hands the downstream settings to the extraction, which records them.
    expect(assessments(b)[0].settings).toMatchObject({ startPage: 1, endPage: 2, editingLanguage: null, segmentationEnabled: true })

    // A replace that is refused before its reset keeps both versions.
    const refused = book()
    reassess(refused)
    setWindow(refused, 98, 99)
    const before = snapshot(refused)
    expect(await server(refused.root).run(extractRun(refused.request()))).toMatchObject({ type: "stage-run-error", code: "EXTRACTION_INPUT_INVALID" })
    expect(snapshot(refused)).toEqual(before)
    expect(assessments(refused)).toHaveLength(3)

    // An admitted one deletes them with the pages, and the new attempt writes a first version.
    setWindow(b, 3, 5)
    expect(await server(b.root).run(extractRun(b.request()))).toEqual({ type: "stage-run-complete", label })
    const record = b.record()
    expect(record.attemptId).not.toBe(first.attemptId)
    const versions = assessments(b)
    expect(versions.map(version => version.trigger)).toEqual(["extract", "settings-change"])
    expect(versions[0]).toMatchObject({ trigger: "extract", assessedExtraction: record.attemptId, settings: { startPage: 3, endPage: 5, segmentationEnabled: true } })
    expect(versions[0].pages.map(page => page.pageId)).toEqual(b.read(storage => storage.getPages().map(page => page.pageId)))
    expect(b.rows("SELECT version FROM node_data WHERE node = 'source-assessment' ORDER BY version")).toEqual([{ version: 1 }, { version: 2 }])
  })

  it("AC-40 (SPEC-0021): the metadata step appends a settings-change version", async () => {
    const b = book()
    // Extract ran with no editing language; the metadata step then set the book's to "en".
    const [extracted, refreshed, ...later] = assessments(b)
    expect(later).toEqual([])
    expect(extracted).toMatchObject({ trigger: "extract", settings: { editingLanguage: null } })
    expect(refreshed).toMatchObject({ trigger: "settings-change", assessedExtraction: extracted.assessedExtraction, settings: { ...extracted.settings, editingLanguage: "en" } })
    expect(refreshed.pages).toEqual(extracted.pages)
    expect(refreshed.source).toEqual(extracted.source)

    // Run again, the step leaves the effective editing language as it is: no version is written.
    b.exec("DELETE FROM step_runs WHERE step = 'metadata'")
    expect(await server(b.root).offered()).toMatchObject({ actions: expect.arrayContaining(["resume"]) })
    expect(await server(b.root).run(extractRun(b.request("resume")))).toEqual({ type: "stage-run-complete", label })
    expect(stub.calls).toContain("metadata")
    expect(assessments(b)).toHaveLength(2)
  })

  it("AC-42 (SPEC-0021): a replace sent after the settings save it was built before is accepted", async () => {
    const b = book()
    // "Save & Re-run": Studio builds the request, saves through PUT config, then sends the run.
    const request = b.request()
    const books = new Hono().onError(errorHandler).route("/", createBookRoutes(b.root, b.root, path.join(b.root, "config.yaml")))
    const saved = await books.request(`/books/${label}/config`, {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ config: { start_page: 1, end_page: 2, editing_language: "ar" } }),
    })
    expect(saved.status, await saved.clone().text()).toBe(200)
    // The save's hook appended a version, and the content the request is bound to is the same.
    expect(assessments(b).at(-1)).toMatchObject({ trigger: "settings-change", settings: { editingLanguage: "ar" } })
    expect(b.request().contentToken).toBe(request.contentToken)

    expect(await server(b.root).run(extractRun(request))).toEqual({ type: "stage-run-complete", label })

    // The new attempt assessed with the saved setting, so its metadata step had nothing to refresh.
    const versions = assessments(b)
    expect(versions.map(version => [version.trigger, version.settings.editingLanguage])).toEqual([["extract", "ar"]])
    expect(versions[0].assessedExtraction).toBe(b.record().attemptId)
  })

  it("AC-25 (SPEC-0021): the extract event carries the derived warning, GET step-status agrees until a later version, and none of it is stored", async () => {
    const b = book()
    const { bus, run, app } = server(b.root)
    const events: BookSSEEvent[] = []
    bus.addListener(label, event => { events.push(event) })
    const stepWarnings = async () => ((await (await app.request(`/books/${label}/step-status`)).json()) as { stepWarnings: Record<string, unknown[]> | null }).stepWarnings

    // An English book set to Arabic: its text's script is a warning (script-mismatch).
    fs.appendFileSync(path.join(b.dir, "config.yaml"), "editing_language: ar\n")
    expect(await run(extractRun(b.request()))).toEqual({ type: "stage-run-complete", label })

    // The version this run wrote: every kind is evaluated, and the script is a warning.
    const [written] = assessments(b)
    expect(written.findings.map(finding => [finding.kind, finding.severity])).toContainEqual(["script-mismatch", "warning"])
    const warning = sourceAssessmentWarning(written)
    expect(warning).toEqual({ kind: "source-assessment", warning: written.summary.counts.warning, critical: written.summary.counts.critical, incompletePages: 0 })
    const completion = events.flatMap(event => event.type === "progress" ? [event.data] : []).find(event => event.type === "step-complete" && event.step === "extract")
    expect(completion).toMatchObject({ warnings: [warning], message: formatStepWarnings([warning!]) })
    expect((await stepWarnings())?.extract).toEqual([warning])

    // Derived on read and never stored: the step's row holds no warning and no text with the counts.
    expect(b.read(storage => storage.getStepRuns().find(step => step.step === "extract"))).toMatchObject({ status: "done", warnings: null, warningSource: "recorded" })
    expect(JSON.stringify(b.rows("SELECT message, warnings FROM step_runs WHERE step = 'extract'"))).not.toMatch(/source-assessment|source assessment/)

    // A later version: the read follows it, and the event of the run stays what it was.
    const later = b.read(storage => writeAssessment(storage))
    expect(sourceAssessmentWarning(later.assessment)).not.toEqual(warning)
    expect((await stepWarnings())?.extract).toEqual(sourceAssessmentWarning(later.assessment) ? [sourceAssessmentWarning(later.assessment)] : undefined)
    expect(completion).toMatchObject({ warnings: [warning] })
  }, 120_000)

  it("RAC-23: fonts, typography, configuration, LLM log and cache survive a replace", async () => {
    const b = book()
    b.read(storage => {
      storage.putNodeData(FONT_REGISTRY_NODE, "book", { fonts: [{ id: "custom", family: "Custom", source: "upload", faces: [{ weight: 400, style: "normal", file: "custom.woff2", format: "woff2" }] }] })
      storage.putNodeData("font-assignment", "book", { roles: {} })
      storage.putNodeData("typography", "book", { roles: {} })
      // Edits made in Extract: they belong to the extraction that is replaced.
      storage.putNodeData("metadata", "book", { title: "Edited by hand", authors: [], publisher: null, language_code: "en", cover_page_number: 1, reasoning: "" })
      storage.putCroppedImage({ imageId: "pg001_im001", pageId: "pg001", version: 7, buffer: Buffer.from("png"), width: 4, height: 4 })
    })
    b.exec("INSERT INTO llm_log (timestamp, step, data) VALUES ('2026-01-01T00:00:00.000Z', 'metadata', '{}')")
    const files: Record<string, string> = {
      "fonts/custom.woff2": "font", "styleguides/book-generated.md": "# Guide", "templates/two_column.liquid": "<section></section>",
      "prompts/metadata.liquid": "prompt", ".cache/entry.json": "{}",
    }
    for (const [file, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(b.dir, file)), { recursive: true })
      fs.writeFileSync(path.join(b.dir, file), content)
    }
    const kept = () => ({
      nodes: b.rows("SELECT node, item_id, version, data FROM node_data WHERE node IN ('font-registry', 'font-assignment', 'typography') ORDER BY node"),
      log: b.rows("SELECT step, data FROM llm_log"),
      files: Object.fromEntries([...Object.keys(files), `${label}.pdf`, "config.yaml", PROJECT_IDENTITY_FILE].map(file => [file, createHash("sha256").update(fs.readFileSync(path.join(b.dir, file))).digest("hex")])),
    })
    const before = kept()
    expect(before.nodes).toHaveLength(3)
    const crop = b.rows<{ path: string }>("SELECT path FROM images WHERE source = 'crop'")
    expect(crop).toHaveLength(1)

    const { run } = server(b.root)
    expect(await run(extractRun(b.request()))).toEqual({ type: "stage-run-complete", label })
    expect(b.record()).toMatchObject({ status: "complete" })
    expect(kept()).toEqual(before)
    expect(b.rows("SELECT 1 FROM images WHERE source = 'crop'")).toEqual([])
    expect(fs.existsSync(path.join(b.dir, crop[0].path))).toBe(false)
    expect(b.read(storage => storage.getLatestNodeData("metadata", "book")?.data)).toMatchObject({ title: "Raven" })
    expect(statuses(b)).toEqual(allDone)
  })

  it("RAC-23: replace with an old attemptId is refused", async () => {
    const b = book()
    const old = b.request()
    await refusedEverywhere(b, { attemptId: "00000000-0000-4000-8000-000000000000" }, "EXTRACTION_RERUN_STALE")
    await refusedEverywhere(b, { attemptId: null }, "EXTRACTION_RERUN_STALE")
    // The attempt a confirmation was shown for is gone once the book is extracted again.
    expect(await server(b.root).run(extractRun(old))).toEqual({ type: "stage-run-complete", label })
    stub.calls.length = 0
    await refusedEverywhere(b, old, "EXTRACTION_RERUN_STALE", /^EXTRACTION_RERUN_STALE: (?!.*(fresh|pnpm pipeline))/)
    // The new attempt named with the old content, and the old attempt with the new content.
    await refusedEverywhere(b, { contentToken: old.contentToken }, "EXTRACTION_RERUN_STALE")
    await refusedEverywhere(b, { attemptId: old.attemptId }, "EXTRACTION_RERUN_STALE")
  })

  it("RAC-23: a replace with a page range outside the PDF is refused before the reset", async () => {
    const b = book()
    setWindow(b, 98, 99)
    const before = snapshot(b)
    await expect(createStageRunner().run(label, runOptions(b.root, b.request()), { emit() {} })).rejects.toMatchObject({ code: "EXTRACTION_INPUT_INVALID" })
    expect(snapshot(b)).toEqual(before)
    // Through the route the run starts and fails with the same typed error, still without a write.
    const { offered, run } = server(b.root)
    expect(await run(extractRun(b.request()))).toMatchObject({ type: "stage-run-error", code: "EXTRACTION_INPUT_INVALID" })
    expect(snapshot(b)).toEqual(before)
    expect(await offered()).toMatchObject({ actions: ["replace"] })
  })

  it("RAC-23: replace is refused on a part book", async () => {
    const b = book()
    makePart(b)
    expect(await server(b.root).status()).toMatchObject({ extractRerun: { actions: [], blockedReason: "part-book" }, extractRerunDiscards: null })
    await refusedEverywhere(b, {}, "EXTRACTION_RERUN_STALE")
    // A part with unfinished Extract steps resumes; it still cannot be replaced.
    b.read(storage => storage.clearStepRuns(["image-cropping"]))
    expect(await server(b.root).offered()).toMatchObject({ actions: ["resume"] })
    await refusedEverywhere(b, {}, "EXTRACTION_RERUN_STALE")
  })

  it("RAC-23: replace is never queued", async () => {
    const b = book()
    let finish = () => {}
    let entered = () => {}
    const running = new Promise<void>(resolve => { entered = resolve })
    const blocked: StageRunner = { run: () => new Promise<void>(resolve => { finish = resolve; entered() }) }
    const { post, service, bus } = server(b.root, blocked)
    const settled = new Promise<void>(resolve => bus.addListener(label, event => { if (event.type === "stage-run-complete") resolve() }))
    const before = snapshot(b)
    // Another stage's run occupies the book, held at the runner before it changes anything.
    expect(service.startStageRun(label, { ...runOptions(b.root), fromStage: "package", toStage: "package" }).status).toBe("started")
    await running
    for (const action of ["replace", "retry"] as const) {
      expect(await refusal(await post(extractRun(b.request(action))))).toMatchObject({ status: 409, code: "EXTRACTION_RERUN_STALE" })
      expect(service.getStatus(label).queue).toEqual([])
    }
    // A resume keeps the ordinary queue: it is re-checked when it starts.
    expect(service.getStatus(label).active).toMatchObject({ fromStage: "package", status: "running" })
    expect(snapshot(b)).toEqual(before)
    finish()
    await settled
    expect(snapshot(b)).toEqual(before)
  })

  it("RAC-23: replace is refused once Sectioning or later output exists", async () => {
    const sectioned = book()
    sectioned.read(storage => storage.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [] }))
    const later = book()
    later.read(storage => storage.markStepCompleted("tts"))
    for (const [b, message] of [[sectioned, /Full extraction reruns cannot safely reconcile existing Sectioning/], [later, /Re-extraction of an existing book/]] as const) {
      expect(await server(b.root).status()).toMatchObject({ extractRerun: { actions: [], blockedReason: "downstream-output" }, extractRerunDiscards: null })
      await refusedEverywhere(b, {}, "SECTIONING_REGENERATION_BLOCKED", message)
    }
  })

  it("RAC-23: replace works on an older book without an extraction record", async () => {
    const b = book()
    fs.rmSync(path.join(b.dir, "extraction.json"))
    const { offered, run } = server(b.root)
    expect(await offered()).toEqual({ actions: ["replace"], attemptId: null, contentToken: digest, blockedReason: null })
    await refusedEverywhere(b, { attemptId: "00000000-0000-4000-8000-000000000000" }, "EXTRACTION_RERUN_STALE")
    setWindow(b, 2, 2)
    expect(b.request()).toMatchObject({ attemptId: null })
    expect(await run(extractRun(b.request()))).toEqual({ type: "stage-run-complete", label })
    expect(b.record()).toMatchObject({ status: "complete", inputs: { startPage: 2, endPage: 2 } })
    expect(pageNumbers(b)).toEqual([2])
    expect(statuses(b)).toEqual(allDone)
  })

  it("RAC-23: an interrupted replace leaves a book that can be retried", async () => {
    const b = book()
    const first = b.record()
    const { offered, run } = server(b.root)
    stub.failReset = true
    expect((await run(extractRun(b.request()))).type).toBe("stage-run-error")
    // The usable extraction was given up at the first change, and its data is still there.
    expect(b.record()).toMatchObject({ status: "failed", attemptId: first.attemptId })
    expect(pageNumbers(b)).toEqual([1, 2])
    expect(await offered()).toEqual({ actions: ["retry"], attemptId: first.attemptId, contentToken: digest, blockedReason: null })
    await refusedEverywhere(b, {}, "EXTRACTION_RERUN_STALE")
    stub.failReset = false
    expect(await run(extractRun(b.request("retry")))).toEqual({ type: "stage-run-complete", label })
    expect(b.record()).toMatchObject({ status: "complete" })
    expect(statuses(b)).toEqual(allDone)
  })

  it("RAC-23: the reset clears the Extract step records, so a resume after an interrupted replace runs the later steps", async () => {
    const b = book()
    expect(statuses(b)).toEqual(allDone)
    const { offered, run } = server(b.root)
    // The new extraction completes, then the book summary fails.
    stub.failSummary = true
    expect((await run(extractRun(b.request()))).type).toBe("stage-run-error")
    const settled = statuses(b)
    // The older attempt's records are gone: only what this attempt ran is recorded.
    expect(settled).toEqual({ extract: "done", metadata: "done", "book-summary": "error" })
    expect(await offered()).toMatchObject({ actions: ["resume", "replace"] })

    // A resume must run every step the failed replace did not finish.
    stub.failSummary = false
    stub.calls.length = 0
    expect(await run(extractRun(b.request("resume")))).toEqual({ type: "stage-run-complete", label })
    expect(stub.calls).toEqual(expect.arrayContaining(["book-summary", "book-outline", "image-meaningfulness"]))
    expect(statuses(b)).toEqual(allDone)
  })

  it("RAC-24: step-status reports what a replace discards", async () => {
    const b = book()
    const discards = async () => {
      const value = (await server(b.root).status()).extractRerunDiscards
      return value === null ? null : ExtractRerunDiscards.parse(value)
    }
    // Page renders are not counted as images: each page is already counted once.
    const extracted = count(b, "images WHERE image_id != page_id || '_page'")
    expect(extracted).toBeGreaterThan(0)
    expect(count(b, "images")).toBe(extracted + 2)
    expect(await discards()).toEqual({ pages: 2, extractedImages: extracted, addedImages: 0 })
    const tokenBefore = (await server(b.root).offered()).contentToken
    // A crop, a segment and an upload made in Extract.
    b.read(storage => {
      storage.putCroppedImage({ imageId: "pg001_im001", pageId: "pg001", version: 1, buffer: Buffer.from("png"), width: 4, height: 4 })
      storage.putSegmentedImage({ sourceImageId: "pg001_im001", segmentIndex: 1, pageId: "pg001", version: 1, buffer: Buffer.from("png"), width: 4, height: 4 })
    })
    b.exec("INSERT INTO images (image_id, page_id, path, hash, width, height, source) VALUES ('pg001_upload001', 'pg001', 'images/pg001_upload001.png', 'h', 4, 4, 'upload')")
    fs.writeFileSync(path.join(b.dir, "images", "pg001_upload001.png"), "png")
    expect(await discards()).toEqual({ pages: 2, extractedImages: extracted, addedImages: 3 })
    // The token reported with the counts describes the same content.
    expect((await server(b.root).offered()).contentToken).toEqual(digest)
    expect((await server(b.root).offered()).contentToken).not.toBe(tokenBefore)
    // Offered together with resume, and for an older book without a record.
    b.read(storage => storage.recordStepError("book-summary", "provider failed"))
    expect(await server(b.root).offered()).toMatchObject({ actions: ["resume", "replace"] })
    expect(await discards()).toEqual({ pages: 2, extractedImages: extracted, addedImages: 3 })
    // Nothing is counted when a replace is not offered.
    const record = path.join(b.dir, "extraction.json")
    fs.writeFileSync(record, JSON.stringify({ ...b.record(), status: "failed" }))
    expect(await server(b.root).offered()).toMatchObject({ actions: ["retry"] })
    expect(await discards()).toBeNull()
    expect(await (await server(tempRoot()).app.request("/books/missing/step-status")).json()).toMatchObject({ extractRerunDiscards: null })
  })

  describe.each(["a book with an extraction record", "an older book without an extraction record"])("RAC-23: consent is bound to the content the confirmation described (%s)", kind => {
    it.each(["a book detail is edited", "an image decision is made", "an image is uploaded"])("%s while the confirmation is open", async change => {
      const b = book()
      if (kind === "an older book without an extraction record") fs.rmSync(path.join(b.dir, "extraction.json"))
      // The dialog opens: Studio keeps the binding step-status reported with the counts.
      const { status } = server(b.root)
      const shown = await status()
      expect(shown.extractRerun).toMatchObject({ actions: ["replace"], contentToken: digest })
      const confirmed: ExtractRerunRequest = { action: "replace", attemptId: shown.extractRerun.attemptId, contentToken: shown.extractRerun.contentToken! }

      // Another window changes the book through its own storage handle.
      if (change === "a book detail is edited") b.read(storage => storage.putNodeData("metadata", "book", { title: "Edited meanwhile" }))
      if (change === "an image decision is made") {
        b.read(storage => {
          const list = storage.getLatestNodeData("image-filtering", "pg001")!.data as { images: Array<{ imageId: string; isPruned: boolean }> }
          storage.putNodeData("image-filtering", "pg001", { images: list.images.map(image => ({ ...image, isPruned: true })) })
        })
      }
      if (change === "an image is uploaded") {
        b.exec("INSERT INTO images (image_id, page_id, path, hash, width, height, source) VALUES ('pg001_upload001', 'pg001', 'images/pg001_upload001.png', 'h', 4, 4, 'upload')")
        fs.writeFileSync(path.join(b.dir, "images", "pg001_upload001.png"), "png")
      }
      const newer = {
        metadata: b.read(storage => storage.getLatestNodeData("metadata", "book")),
        decisions: b.read(storage => storage.getLatestNodeData("image-filtering", "pg001")),
        images: b.rows("SELECT image_id, source FROM images ORDER BY image_id"),
      }

      // Confirming now is refused everywhere, and the newer work is intact.
      await refusedEverywhere(b, confirmed, "EXTRACTION_RERUN_STALE")
      expect(b.read(storage => storage.getLatestNodeData("metadata", "book"))).toEqual(newer.metadata)
      expect(b.read(storage => storage.getLatestNodeData("image-filtering", "pg001"))).toEqual(newer.decisions)
      expect(b.rows("SELECT image_id, source FROM images ORDER BY image_id")).toEqual(newer.images)
      expect(pageNumbers(b)).toEqual([1, 2])

      // A confirmation of the book as it is now, counts included, is accepted.
      const current = await status()
      expect(current.extractRerun.contentToken).not.toBe(confirmed.contentToken)
      expect(await server(b.root).run(extractRun({ ...confirmed, contentToken: current.extractRerun.contentToken }))).toEqual({ type: "stage-run-complete", label })
    })
  })

  it("RAC-23: a replace without a content token is not a valid request", async () => {
    const b = book()
    const before = snapshot(b)
    const { post, service } = server(b.root)
    for (const contentToken of [undefined, null, "", "not-a-digest"]) {
      const response = await post(extractRun({ action: "replace", attemptId: b.record().attemptId, contentToken }))
      expect(response.status, JSON.stringify(contentToken)).toBe(400)
    }
    expect(service.getStatus(label).active).toBeNull()
    expect(snapshot(b)).toEqual(before)
  })
})
