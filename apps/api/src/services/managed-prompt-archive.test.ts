// A project archive of a book whose Sectioning prompt family is managed
// (SPEC-0011 slice F, AC-17): real managed Save through the prompt routes,
// project ZIP export, project import into another books root with different
// global prompts, and the receiver's read. Files an interrupted publication
// of the prompt store leaves behind are not part of the archive.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { Hono } from "hono"
import { unzipSync } from "fflate"
import { createBookStorage, openBookDb } from "@adt/storage"
import { createPromptRoutes } from "../routes/prompts.js"
import { errorHandler } from "../middleware/error-handler.js"
import { exportProject } from "./export-service.js"
import { importProject } from "./import-service.js"

const label = "book"
const SOL = "custom:sol"
const json = { "Content-Type": "application/json" }
const template = (src: string) => `{% chat role: "user" %}sectioning src=${src} page={{ page.pageNumber }}{% endchat %}`

let tmp: string

interface Host { books: string; prompts: string; config: string; app: Hono }

function host(name: string, globalSource: string): Host {
  const books = path.join(tmp, `${name}-books`)
  const prompts = path.join(tmp, `${name}-prompts`)
  const config = path.join(tmp, `${name}-config.yaml`)
  fs.mkdirSync(books, { recursive: true })
  fs.mkdirSync(prompts, { recursive: true })
  fs.writeFileSync(path.join(prompts, "page_sectioning.liquid"), template(globalSource))
  fs.writeFileSync(config, "role_types:\n  text: Text\nstructure_types:\n  group: Group\nsection_types:\n  text: Text section\n"
    + `default_model: ${SOL}\nconcurrency: 1\npage_sectioning:\n  mode: page\n  model: ${SOL}\n  max_retries: 0\n  max_refinements: 0\n`)
  return { books, prompts, config, app: new Hono().onError(errorHandler).route("/", createPromptRoutes(prompts, books, config)) }
}

const read = async (h: Host, book: string) => {
  const response = await h.app.request(`/books/${book}/prompts/page_sectioning`)
  expect(response.status, await response.clone().text()).toBe(200)
  return response.json() as Promise<{ content: string; revision: string; family: { state: string; generation: number; selection: { selectionId: string; versionId?: string } } }>
}

async function save(h: Host, content: string) {
  const { revision } = await read(h, label)
  const response = await h.app.request(`/books/${label}/prompts/page_sectioning`, {
    method: "PUT", headers: json, body: JSON.stringify({ content, expectedRevision: revision }),
  })
  expect(response.status, await response.clone().text()).toBe(200)
}

function files(dir: string): Record<string, Buffer> {
  const out: Record<string, Buffer> = {}
  const walk = (current: string) => {
    if (!fs.existsSync(current)) return
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else out[path.relative(dir, full).split(path.sep).join("/")] = fs.readFileSync(full)
    }
  }
  walk(dir)
  return out
}

const llmRows = (books: string, book: string) => {
  const db = openBookDb(path.join(books, book, `${book}.db`))
  try { return db.all("SELECT id, request_id, timestamp, step, item_id, success, error_count, data FROM llm_log ORDER BY id") } finally { db.close() }
}

async function zipOf(books: string): Promise<Buffer> {
  const { stream } = await exportProject(label, books)
  const chunks: Uint8Array[] = []
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "f-managed-archive-"))
})
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe("project archive of a managed book prompt family", () => {
  it("carries the committed namespace, history, assets and call provenance; leaves store transients and globals out", async () => {
    const sender = host("sender", "SENDER_GLOBAL")
    const receiver = host("receiver", "RECEIVER_GLOBAL")
    const bookDir = path.join(sender.books, label)
    const storage = createBookStorage(label, sender.books)
    try {
      storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Text p1", images: [], positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 },
        pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("px-p1"), hash: "px-p1", width: 100, height: 100, format: "png" } })
      storage.appendLlmLog({
        requestId: "req-1", timestamp: "2027-01-02T00:00:00.000Z", taskType: "page-sectioning", pageId: "p1", promptName: "page_sectioning",
        modelId: SOL, cacheHit: false, success: true, errorCount: 0, attempt: 1, durationMs: 1,
        messages: [{ role: "user", content: [{ type: "text", text: "sectioning src=BOOK_EDIT_TWO page=1" }] }],
      })
    } finally { storage.close() }
    fs.writeFileSync(path.join(bookDir, `${label}.pdf`), Buffer.from("%PDF-1.0 synthetic"))

    await save(sender, template("BOOK_EDIT_ONE"))
    await save(sender, template("BOOK_EDIT_TWO"))
    const senderRead = await read(sender, label)
    expect(senderRead.family).toMatchObject({ state: "materialized", generation: 2 })

    // What an interrupted publication leaves: an uncommitted first-publication
    // namespace and a pending pointer of the committed one. Neither is referenced.
    const store = path.join(bookDir, "prompts", ".prompt-store")
    const staging = path.join(store, ".staging-00000000-0000-4000-8000-000000000001")
    fs.mkdirSync(path.join(staging, "versions"), { recursive: true })
    fs.mkdirSync(path.join(staging, "selections"))
    fs.writeFileSync(path.join(staging, "namespace.json"), "{}")
    fs.writeFileSync(path.join(staging, "current.json"), "{}")
    fs.writeFileSync(path.join(staging, "versions", "00000000-0000-4000-8000-000000000002.liquid"), "UNCOMMITTED_STAGING")
    const pending = path.join(store, "page_sectioning", "current.json.00000000-0000-4000-8000-000000000003.tmp")
    fs.writeFileSync(pending, "{\"uncommitted\":true}")

    const committed = Object.fromEntries(Object.entries(files(path.join(bookDir, "prompts")))
      .filter(([name]) => !name.includes("/.staging-") && !name.endsWith(".tmp")))
    const senderLog = llmRows(sender.books, label)

    const zip = await zipOf(sender.books)
    const entries = Object.keys(unzipSync(zip))
    expect(entries.filter((name) => name.includes(".staging-") || name.endsWith(".tmp"))).toEqual([])
    expect(entries.some((name) => name.startsWith("prompts/.prompt-store/page_sectioning/selections/"))).toBe(true)
    expect(entries).toContain(`${label}.db`)
    // No host-global prompt file enters the book archive.
    expect(entries.filter((name) => unzipSync(zip)[name] && Buffer.from(unzipSync(zip)[name]).toString().includes("SENDER_GLOBAL"))).toEqual([])
    // Exporting removes nothing from the sender's book.
    expect(fs.existsSync(pending)).toBe(true)
    expect(fs.existsSync(staging)).toBe(true)

    const imported = await importProject(zip, receiver.books)
    const receiverDir = path.join(receiver.books, imported.label)
    expect(files(path.join(receiverDir, "prompts"))).toEqual(committed)
    expect(files(path.join(receiverDir, "images"))).toEqual(files(path.join(bookDir, "images")))
    expect(llmRows(receiver.books, imported.label)).toEqual(senderLog)

    const receiverRead = await read(receiver, imported.label)
    expect(receiverRead.content).toBe(template("BOOK_EDIT_TWO"))
    expect(receiverRead.family).toMatchObject({ state: "materialized", generation: 2, selection: senderRead.family.selection })
    const history = await receiver.app.request(`/books/${imported.label}/prompts/page_sectioning/versions`)
    expect(history.status).toBe(200)
    const listed = JSON.stringify(await history.json())
    expect(listed).toContain("BOOK_EDIT_ONE")
    expect(listed).toContain("BOOK_EDIT_TWO")
    expect(listed).not.toContain("UNCOMMITTED_STAGING")
  })
})
