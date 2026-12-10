import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { Hono } from "hono"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

interface StubImage { imageId: string; width: number; height: number }
interface StubRequest { log?: { taskType?: string }; context?: { images?: StubImage[] } }
const stub = vi.hoisted(() => ({
  calls: [] as string[],
  failWhileExtracting: false,
  /** Bytes written over the book's PDF right after the run route's own check passed. */
  swapAfterCheck: null as Buffer | null,
}))
vi.mock("@adt/llm", async original => ({
  ...await original<typeof import("@adt/llm")>(),
  createLLMModel: () => ({
    async generateObject(request: StubRequest) {
      const task = request.log?.taskType ?? "unknown"
      stub.calls.push(task)
      const each = <T>(result: T) => ({ object: { images: (request.context?.images ?? []).map(image => ({ image_id: image.imageId, reasoning: "stub", ...result })) } })
      if (task === "metadata") return { object: { title: "Raven", authors: [], publisher: null, language_code: "en", cover_page_number: 1, reasoning: "stub" } }
      if (task === "book-summary") return { object: { summary: "A stub summary." } }
      if (task === "image-meaningfulness") return each({ is_meaningful: true })
      if (task === "image-segmentation") return each({ needs_segmentation: false, segments: [] })
      if (task === "image-cropping") return each({ should_crop: false, crop_left: 0, crop_top: 0, crop_right: 1, crop_bottom: 1 })
      throw new Error(`Unexpected provider call: ${task}`)
    },
  }),
}))
vi.mock("@adt/pipeline", async original => {
  const real = await original<typeof import("@adt/pipeline")>()
  return {
    ...real,
    generateBookOutline: async () => { stub.calls.push("book-outline"); return { entries: [] } },
    // The PDF is replaced between the route's check and the worker.
    assertSourcePdfNotLocked: (pdfPath: string) => {
      real.assertSourcePdfNotLocked(pdfPath)
      if (stub.swapAfterCheck) fs.writeFileSync(pdfPath, stub.swapAfterCheck)
    },
  }
})
vi.mock("@adt/storage", async original => {
  const real = await original<typeof import("@adt/storage")>()
  return { ...real, createBookStorage: (...args: Parameters<typeof real.createBookStorage>) => {
    const storage = real.createBookStorage(...args)
    const put = storage.putExtractedPage.bind(storage)
    storage.putExtractedPage = page => { put(page); if (stub.failWhileExtracting) throw new Error("fault while extracting") }
    return storage
  } }
})

import { createBookStorage, openBookDb } from "@adt/storage"
import type { Storage } from "@adt/storage"
import { PIPELINE, type ExtractRerunRequest, type ExtractRerunStatus } from "@adt/types"
import { createStageRunner } from "./stage-runner.js"
import { createStageService } from "./stage-service.js"
import { createBookEventBus, type BookSSEEvent } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { createBook } from "./book-service.js"
import { createStageRoutes } from "../routes/stages.js"
import { errorHandler } from "../middleware/error-handler.js"
// A password-required PDF cannot be told from its bytes, so none is committed: the
// pdf package's test fixture builds one.
import { createEncryptedPdf } from "../../../../packages/pdf/src/__tests__/source-document-pdf.fixture.js"

/**
 * SPEC-0021 AC-10 at the HTTP boundary: a PDF that needs a password is refused by
 * the run route before anything is created, and by the worker's admission when it is
 * put in place after the route's check.
 */
const repo = path.resolve(import.meta.dirname, "../../../..")
const label = "book"
const extractSteps: readonly string[] = PIPELINE.find(stage => stage.name === "extract")!.steps.map(step => step.name)
const config = 'structure_types: {}\nrole_types: {}\ndefault_model: "ollama:llama3"\nconcurrency: 1\nimage_filters:\n  segmentation: true\n  cropping: true\n'
const LOCKED = createEncryptedPdf({ userPassword: "secret" })
const dirs: string[] = []
const templates = { fresh: "", failed: "", complete: "" }

const tempRoot = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "extract-password-"))
  dirs.push(root)
  fs.writeFileSync(path.join(root, "config.yaml"), config)
  return root
}
const runOptions = (root: string) => ({
  booksDir: root, promptsDir: root, configPath: path.join(root, "config.yaml"), credentials: {}, fromStage: "extract", toStage: "extract",
})

/** Three books of pages 1–2: never extracted, a first attempt that failed while the first
 *  page was stored (a retry is offered), and a complete extraction (a replace is offered). */
beforeAll(async () => {
  const raven = fs.readFileSync(path.join(repo, "tests/fixtures/raven.pdf"))
  for (const kind of ["fresh", "failed", "complete"] as const) {
    templates[kind] = tempRoot()
    createBook(label, raven, templates[kind], { start_page: 1, end_page: 2 })
  }
  stub.failWhileExtracting = true
  await expect(createStageRunner().run(label, runOptions(templates.failed), { emit() {} })).rejects.toThrow("fault while extracting")
  stub.failWhileExtracting = false
  await createStageRunner().run(label, runOptions(templates.complete), { emit() {} })
}, 180_000)
beforeEach(() => { stub.calls.length = 0; stub.swapAfterCheck = null })
afterAll(() => { for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true }) })

interface Book {
  root: string
  dir: string
  pdf: string
  read<T>(use: (storage: Storage) => T): T
  rows<T = Record<string, unknown>>(sql: string): T[]
}
function book(kind: keyof typeof templates): Book {
  const root = tempRoot()
  const dir = path.join(root, label)
  fs.cpSync(path.join(templates[kind], label), dir, { recursive: true })
  const dbPath = path.join(dir, `${label}.db`)
  // A book that was never extracted may have no database yet: reading must not create one.
  const db = <T>(use: (db: ReturnType<typeof openBookDb>) => T, none: T): T => {
    if (!fs.existsSync(dbPath)) return none
    const handle = openBookDb(dbPath)
    try { return use(handle) } finally { handle.close() }
  }
  return {
    root, dir, pdf: path.join(dir, `${label}.pdf`),
    read: use => { const storage = createBookStorage(label, root); try { return use(storage) } finally { storage.close() } },
    rows: sql => db(handle => handle.all(sql), []) as never,
  }
}
const lock = (b: Book) => fs.writeFileSync(b.pdf, LOCKED)
const recordText = (b: Book) => {
  const file = path.join(b.dir, "extraction.json")
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null
}
/** The writer lease of a run that has just settled is not book content. */
const listing = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(entry => !entry.name.startsWith(".book-writer") && !entry.name.endsWith(".lock"))
  .map(entry => path.join(entry.parentPath, entry.name)).sort()
const imageBytes = (b: Book) => {
  const images = path.join(b.dir, "images")
  if (!fs.existsSync(images)) return {}
  return Object.fromEntries(fs.readdirSync(images).sort().map(name => [name, createHash("sha256").update(fs.readFileSync(path.join(images, name))).digest("hex")]))
}
/** What an extraction writes: the record, the pages, the images and every node, with its history. */
const extraction = (b: Book) => ({
  record: recordText(b),
  pages: b.rows("SELECT * FROM pages ORDER BY page_id"),
  images: b.rows("SELECT * FROM images ORDER BY image_id"),
  nodes: b.rows("SELECT node, item_id, version, data FROM node_data ORDER BY node, item_id, version"),
  imageBytes: imageBytes(b),
  files: listing(b.dir),
})
/** Everything in the book directory, the database byte for byte. */
const snapshot = (b: Book) => ({
  db: fs.existsSync(path.join(b.dir, `${label}.db`)) ? createHash("sha256").update(fs.readFileSync(path.join(b.dir, `${label}.db`))).digest("hex") : null,
  ...extraction(b),
})
const extractRows = (b: Book) => b.rows<{ step: string }>("SELECT step FROM step_runs").filter(row => extractSteps.includes(row.step))

function server(root: string) {
  const bus = createBookEventBus()
  const decisions = createPageErrorDecisions(bus)
  const service = createStageService(createStageRunner(), bus, decisions)
  const app = new Hono().onError(errorHandler)
    .route("/", createStageRoutes(service, bus, decisions, root, root, root, path.join(root, "config.yaml")))
  const post = (body: unknown) => app.request(`/books/${label}/stages/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  /** The action step status offers for the book as it is now, bound to it. */
  const offered = async (): Promise<ExtractRerunRequest> => {
    const status = (await (await app.request(`/books/${label}/step-status`)).json() as { extractRerun: ExtractRerunStatus }).extractRerun
    expect(status.blockedReason).toBeNull()
    expect(status.actions).toHaveLength(1)
    return { action: status.actions[0] as ExtractRerunRequest["action"], attemptId: status.attemptId, contentToken: status.contentToken! }
  }
  /** Post a run the route accepts and wait for it to settle. */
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
  return { service, post, offered, run }
}
const extractRun = (extraction?: ExtractRerunRequest) => ({ fromStage: "extract", toStage: "extract", ...(extraction ? { extraction } : {}) })
const refusal = async (response: Response) => ({ status: response.status, ...(await response.json() as { code?: string; error: string }) })

describe("AC-10: a password-required PDF", { timeout: 120_000 }, () => {
  describe("is refused by the run route before anything is created", () => {
    /** The route answers 409 with the code; no run, no step row, nothing cleared. */
    async function refusedByTheRoute(b: Book, request?: ExtractRerunRequest) {
      lock(b)
      const before = snapshot(b)
      const { post, service } = server(b.root)
      expect(await refusal(await post(extractRun(request)))).toMatchObject({ status: 409, code: "EXTRACTION_PASSWORD_REQUIRED" })
      expect(service.getStatus(label)).toMatchObject({ active: null, queue: [] })
      expect(snapshot(b)).toEqual(before)
      expect(stub.calls).toEqual([])
    }

    it("a first extraction", async () => {
      const b = book("fresh")
      await refusedByTheRoute(b)
      expect(recordText(b)).toBeNull()
      expect(extractRows(b)).toEqual([])
    })

    it("a retry of a failed attempt, with the action step status offers", async () => {
      const b = book("failed")
      const request = await server(b.root).offered()
      expect(request).toMatchObject({ action: "retry", attemptId: expect.any(String) })
      await refusedByTheRoute(b, request)
    })

    it("a replace of a complete extraction, with the action step status offers", async () => {
      const b = book("complete")
      const request = await server(b.root).offered()
      expect(request).toMatchObject({ action: "replace", attemptId: expect.any(String) })
      await refusedByTheRoute(b, request)
    })

    it("before every other check: a run without an action on a book with pages is not reported as blocked", async () => {
      await refusedByTheRoute(book("complete"))
    })
  })

  describe("put in place after the route's check, is refused by the worker as the book's record says", () => {
    it("(i) no record (a first extraction): the run fails with the code, and nothing is written", async () => {
      const b = book("fresh")
      stub.swapAfterCheck = LOCKED
      expect(await server(b.root).run(extractRun())).toMatchObject({ type: "stage-run-error", code: "EXTRACTION_PASSWORD_REQUIRED" })
      expect(recordText(b)).toBeNull()
      expect(b.read(storage => storage.getPages())).toEqual([])
      expect(b.read(storage => storage.getLatestNodeData("source-assessment", "book"))).toBeNull()
      expect(stub.calls).toEqual([])
    })

    it.each(["failed", "complete"] as const)("(ii) a readable record (%s): the run fails as a changed source, and the book is untouched", async kind => {
      const b = book(kind)
      const { offered, run } = server(b.root)
      const request = await offered()
      expect(request.action).toBe(kind === "failed" ? "retry" : "replace")
      const before = extraction(b)
      stub.swapAfterCheck = LOCKED
      expect(await run(extractRun(request))).toMatchObject({ type: "stage-run-error", code: "EXTRACTION_SOURCE_CHANGED" })
      expect(extraction(b)).toEqual(before)
      expect(stub.calls).toEqual([])
    })

    it("(iii) a retry on a record that cannot be read: the run fails with the code, and the book is untouched", async () => {
      const b = book("failed")
      fs.writeFileSync(path.join(b.dir, "extraction.json"), "{")
      const { offered, run } = server(b.root)
      const request = await offered()
      expect(request).toMatchObject({ action: "retry", attemptId: null })
      const before = extraction(b)
      stub.swapAfterCheck = LOCKED
      expect(await run(extractRun(request))).toMatchObject({ type: "stage-run-error", code: "EXTRACTION_PASSWORD_REQUIRED" })
      expect(extraction(b)).toEqual(before)
      expect(stub.calls).toEqual([])
    })
  })

  describe("the guards in front of the worker stay as they are, for a PDF that opens", () => {
    it("a run from Extract without an action on a book with pages", async () => {
      const b = book("complete")
      expect(await refusal(await server(b.root).post(extractRun()))).toMatchObject({ status: 409, code: "SECTIONING_REGENERATION_BLOCKED" })
    })

    it("a replace on a record that cannot be read", async () => {
      const b = book("complete")
      const request = await server(b.root).offered()
      fs.writeFileSync(path.join(b.dir, "extraction.json"), "{")
      expect(await refusal(await server(b.root).post(extractRun({ ...request, attemptId: null }))))
        .toMatchObject({ status: 409, code: "EXTRACTION_RERUN_STALE" })
    })
  })
})
