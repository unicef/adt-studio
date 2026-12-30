/**
 * SPEC-0011 C3 (#1367): manual image segmentation (`POST
 * /books/:label/images/:imageId/segment`) renders the `image_segmentation`
 * input captured at its admission, through the real route and LLM client.
 * Provider traffic is a stubbed `fetch` (an `ollama:` model, so no key or
 * paid call); books are temp fixtures. The route returns boxes only.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage } from "@adt/storage"
import { createPageRoutes } from "./pages.js"
import { errorHandler } from "../middleware/error-handler.js"

const label = "segment-inputs"
const IMAGE = "pg001_im001"
const transport = vi.fn<typeof fetch>()
let root: string
let booksDir: string
let promptsDir: string
let configPath: string
let sent: Array<{ model: string; text: string }>
/** Replies in order; the last one repeats. */
let replies: Array<() => Response>
let onSend: ((index: number) => void) | null

const TEMPLATE = (marker: string) =>
  `{% chat role: "user" %}${marker} {% for image in images %}<<{{ image.imageId }}>>{% endfor %}{% endchat %}`

function writePrompt(dir: string, relative: string, marker: string) {
  const file = path.join(dir, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, TEMPLATE(marker))
  return file
}

function seedBook(bookConfig: string) {
  const db = createBookStorage(label, booksDir)
  db.putNodeData("metadata", "book", { language_code: "en" })
  const image = (imageId: string) => ({ pageId: "pg001", imageId, buffer: Buffer.from(imageId), format: "png", hash: imageId, width: 100, height: 100 })
  db.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "", pageImage: image("pg001_page"), images: [image(IMAGE)] } as unknown as Parameters<typeof db.putExtractedPage>[0])
  fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), `editing_language: en\noutput_languages: [en]\n${bookConfig}`)
  db.close()
}
const bookPrompts = () => path.join(booksDir, label, "prompts")

function completion(content: unknown) {
  return Response.json({ id: "t", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
}
const segmented = () => completion({ images: [{ image_id: IMAGE, reasoning: "two panels", needs_segmentation: true, segments: [
  { label: "left", crop_left: 0, crop_top: 0, crop_right: 50, crop_bottom: 100 },
  { label: "right", crop_left: 50, crop_top: 0, crop_right: 100, crop_bottom: 100 },
] }] })
/** Fails the route's own validation (the requested image is missing), so the client retries. */
const missingImage = () => completion({ images: [] })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-segment-inputs-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(booksDir)
  fs.mkdirSync(promptsDir)
  fs.writeFileSync(configPath, "default_model: ollama:default-model\nrole_types:\n  section_text: Main body text\nstructure_types:\n  paragraph: Paragraph\n")
  sent = []
  replies = [segmented]
  onSend = null
  transport.mockReset()
  transport.mockImplementation(async (_url, request) => {
    const body = JSON.parse(String(request?.body)) as { model: string; messages: Array<{ content: unknown }> }
    const text = body.messages.map((message) => typeof message.content === "string" ? message.content : JSON.stringify(message.content)).join("\n")
    const index = sent.length
    sent.push({ model: body.model, text })
    onSend?.(index)
    return (replies[index] ?? replies.at(-1)!)()
  })
  vi.stubGlobal("fetch", transport)
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

function apiApp() {
  const app = new Hono()
  app.onError(errorHandler)
  app.route("/", createPageRoutes(booksDir, promptsDir, path.join(root, "web-assets"), configPath))
  return app
}
const segment = (app: Hono) => app.request(`/books/${label}/images/${IMAGE}/segment?pageId=pg001`, { method: "POST" })

/** Every path and byte under the prompts and books roots, minus SQLite and LLM cache files. */
function promptTree(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const dir of [promptsDir, booksDir]) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
      const file = path.join(entry.parentPath, entry.name)
      if (/\.db(-wal|-shm)?$|[\\/]\.cache([\\/]|$)/.test(file)) continue
      out[path.relative(root, file)] = entry.isFile() ? fs.readFileSync(file, "utf8") : "<dir>"
    }
  }
  return out
}
function bookState() {
  const db = createBookStorage(label, booksDir)
  try { return { images: db.getPageImages("pg001").map((image) => image.imageId), segmentation: db.getLatestNodeData("image-segmentation", "pg001") } } finally { db.close() }
}

describe("POST /books/:label/images/:imageId/segment — captured image_segmentation input (SPEC-0011 C3)", () => {
  it("sends the legacy model-first winner for the task model and returns boxes only; a stranded prompt gate writes nothing", async () => {
    seedBook("image_segmentation:\n  model: ollama:task-model\n")
    writePrompt(promptsDir, "image_segmentation.liquid", "GLOBAL-BASE")
    writePrompt(promptsDir, "ollama_default_model/image_segmentation.liquid", "GLOBAL-DEFAULT")
    writePrompt(bookPrompts(), "ollama_task_model/image_segmentation.liquid", "BOOK-TASK")
    fs.writeFileSync(path.join(promptsDir, ".global-prompt-writer.json"), JSON.stringify({ token: "stranded", pid: 2147483646, host: "elsewhere" }))
    const files = promptTree()
    const state = bookState()

    const response = await segment(apiApp())
    expect(response.status, await response.clone().text()).toBe(200)
    expect(await response.json()).toEqual({ segmented: true, imageWidth: 100, imageHeight: 100, regions: [
      { label: "left", cropLeft: 0, cropTop: 0, cropRight: 50, cropBottom: 100 },
      { label: "right", cropLeft: 50, cropTop: 0, cropRight: 100, cropBottom: 100 },
    ] })
    expect(sent).toHaveLength(1)
    expect(sent[0].model).toBe("task-model")
    expect(sent[0].text).toContain(`BOOK-TASK <<${IMAGE}>>`)
    expect(promptTree()).toEqual(files)
    expect(bookState()).toEqual(state)
  })

  it("an empty task model keeps falling through to the default; a retry after an in-flight edit sends the captured bytes; the next admission sends the edit", async () => {
    seedBook("image_segmentation:\n  model: \"\"\n  max_retries: 1\n")
    const prompt = writePrompt(promptsDir, "ollama_default_model/image_segmentation.liquid", "ORIGINAL")
    writePrompt(promptsDir, "image_segmentation.liquid", "GLOBAL-BASE")
    replies = [missingImage, segmented]
    onSend = (index) => { if (index === 0) fs.writeFileSync(prompt, TEMPLATE("EDITED")) }
    const app = apiApp()

    expect((await segment(app)).status).toBe(200)
    expect(sent.map((call) => call.model)).toEqual(["default-model", "default-model"])
    expect(sent[0].text).toContain(`ORIGINAL <<${IMAGE}>>`)
    expect(sent[1].text).toContain(`ORIGINAL <<${IMAGE}>>`)
    expect(sent[1].text).not.toContain("EDITED")

    onSend = null
    replies = [segmented]
    sent = []
    expect((await segment(app)).status).toBe(200)
    expect(sent).toHaveLength(1)
    expect(sent[0].text).toContain(`EDITED <<${IMAGE}>>`)
  })

  it("an unreadable required prompt is reported precisely before any provider call", async () => {
    seedBook("")
    writePrompt(promptsDir, "image_segmentation.liquid", "GLOBAL-BASE")
    fs.mkdirSync(path.join(bookPrompts(), "image_segmentation.liquid"), { recursive: true })
    const response = await segment(apiApp())
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "image_segmentation", reason: "unreadable" })
    expect(transport).not.toHaveBeenCalled()
  })

  it("a missing configured prompt is reported as missing before any provider call", async () => {
    seedBook("image_segmentation:\n  prompt: image_segmentation_custom\n")
    writePrompt(promptsDir, "image_segmentation.liquid", "DEFAULT-NAME-ONLY")
    const response = await segment(apiApp())
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "image_segmentation_custom", reason: "missing" })
    expect(transport).not.toHaveBeenCalled()
  })

  it("a malformed non-empty task model is a typed 400 request error before any provider call", async () => {
    seedBook("image_segmentation:\n  model: \"ollama:\"\n")
    writePrompt(promptsDir, "image_segmentation.liquid", "GLOBAL-BASE")
    const response = await segment(apiApp())
    const body = await response.json() as { code?: string }
    expect({ status: response.status, code: body.code }).toEqual({ status: 400, code: "PROMPT_INPUT_INVALID" })
    expect(transport).not.toHaveBeenCalled()
  })
})
