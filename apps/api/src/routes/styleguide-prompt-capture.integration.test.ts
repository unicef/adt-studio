/**
 * SPEC-0011 C (#1367): style guide generation (`POST
 * /books/:label/generate-styleguide`, synchronous) renders the
 * `styleguide_generation` input captured at its admission, through the real
 * page, prompt and error-handler routes and the real LLM client. A required
 * prompt that cannot be captured is reported precisely before any provider call
 * or style guide write. Provider traffic is a stubbed `fetch` (an `ollama:`
 * model, so no key or paid call); the book is synthetic.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage } from "@adt/storage"
import { errorHandler } from "../middleware/error-handler.js"
import { createPageRoutes } from "./pages.js"
import { createPromptRoutes } from "./prompts.js"

const label = "styleguide-inputs"
const png = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAYAAADkOT91AAAAH0lEQVR4AV3BwREAMAiAMMr+O1ufHsmbxSEhISEh8QGPSwQIxMxWxQAAAABJRU5ErkJggg=="
const transport = vi.fn<typeof fetch>()
let root: string, booksDir: string, promptsDir: string, configPath: string
let sent: Array<{ model: string; text: string }>

const TEMPLATE = (marker: string) => `{% chat role: "user" %}${marker} {% for p in page_images %}<<{{ p.page_id }}>>{% endfor %}{% endchat %}`
const reply = () => Response.json({ id: "t", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({
  reasoning: "r", content: "# Guide", preview_html: "<p>guide</p>",
}) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })

const bookDir = () => path.join(booksDir, label)
const bookPrompts = () => path.join(bookDir(), "prompts")
const guideDir = () => path.join(bookDir(), "styleguides")
function writePrompt(dir: string, relative: string, content: string) {
  const file = path.join(dir, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-styleguide-inputs-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(promptsDir, { recursive: true })
  fs.writeFileSync(configPath, "default_model: ollama:default-model\nrole_types:\n  section_text: Main body text\nstructure_types:\n  paragraph: Paragraph\n")
  writePrompt(promptsDir, "styleguide_generation.liquid", TEMPLATE("GLOBAL-BASE"))
  const storage = createBookStorage(label, booksDir)
  try {
    storage.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "", positionedText: { drawItems: [], pageWidth: 4, pageHeight: 6, renderWidth: 4, renderHeight: 6 }, pageImage: { imageId: "pg001_page", pageId: "pg001", buffer: Buffer.from(png, "base64"), format: "png", hash: "page", width: 4, height: 6 }, images: [] })
  } finally { storage.close() }
  fs.writeFileSync(path.join(bookDir(), "config.yaml"), "")
  sent = []
  transport.mockReset()
  transport.mockImplementation(async (_url, request) => {
    const body = JSON.parse(String(request?.body)) as { model: string; messages: Array<{ content: unknown }> }
    sent.push({ model: body.model, text: body.messages.map((m) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n") })
    return reply()
  })
  vi.stubGlobal("fetch", transport)
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

const generate = () => new Hono().route("/", createPageRoutes(booksDir, promptsDir, path.join(root, "assets"), configPath)).onError(errorHandler)
  .request(`/books/${label}/generate-styleguide`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pageIds: ["pg001"] }) })
async function save(content: string) {
  const response = await createPromptRoutes(promptsDir, booksDir, configPath).request(`/books/${label}/prompts/styleguide_generation`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ content }) })
  expect(response.status, await response.clone().text()).toBe(200)
}
const guideFiles = () => fs.existsSync(guideDir()) ? fs.readdirSync(guideDir()).sort() : []

it("control: a book prompt saved through the prompt API reaches the provider with the configured task model; the guide is written", async () => {
  fs.writeFileSync(path.join(bookDir(), "config.yaml"), "styleguide_generation:\n  model: ollama:task-model\n")
  await save(TEMPLATE("SAVED-BOOK"))
  const response = await generate()
  expect(response.status, await response.clone().text()).toBe(200)
  expect(await response.json()).toMatchObject({ content: "# Guide", reasoning: "r" })
  expect(sent).toEqual([{ model: "task-model", text: expect.stringContaining("SAVED-BOOK <<pg001>>") }])
  expect(guideFiles()).toEqual([`${label}-generated-preview.html`, `${label}-generated.md`])
}, 30_000)

it("no installed styleguide_generation prompt fails as missing, before any provider call or guide write", async () => {
  fs.rmSync(path.join(promptsDir, "styleguide_generation.liquid"))
  const response = await generate()
  expect(response.status).toBe(404)
  expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "styleguide_generation", reason: "missing" })
  expect(transport).not.toHaveBeenCalled()
  expect(guideFiles()).toEqual([])
}, 30_000)

it("a selected prompt whose literal include no root provides fails as missing, before any provider call or guide write", async () => {
  await save(`{% chat role: "user" %}{% include "styleguide_missing_part" %}{% endchat %}`)
  const response = await generate()
  expect(response.status).toBe(404)
  expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "styleguide_missing_part", reason: "missing" })
  expect(transport).not.toHaveBeenCalled()
  expect(guideFiles()).toEqual([])
}, 30_000)

it("an unreadable styleguide_generation prompt fails as unreadable, before any provider call or guide write", async () => {
  fs.mkdirSync(path.join(bookPrompts(), "styleguide_generation.liquid"), { recursive: true })
  const response = await generate()
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "styleguide_generation", reason: "unreadable" })
  expect(transport).not.toHaveBeenCalled()
  expect(guideFiles()).toEqual([])
}, 30_000)
