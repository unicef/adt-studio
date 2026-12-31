// SPEC-0011 C (#1367), image prompts: the actual "Generate new" route
// (POST /books/:label/images/ai-generate, no reference image), both through the
// TaskService admission boundary and synchronously, with the image provider
// transport replaced offline. Prompt edits are made the way Studio makes them:
// the prompt routes write a version plus `.current` under the base name (the
// editor hides the model). SPEC-0011: one resolution algorithm for the image
// prompts; capture at admission; in-flight work keeps the captured bytes; the
// next admission observes the edit; a required input that cannot be captured
// fails before any provider call.
// Real: page routes, prompt routes, error handler, prompt capture and
// rendering, image cache and storage. Isolated: provider transport (fetch).
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { renderLiquidTemplate } from "@adt/llm"
import { errorHandler } from "../middleware/error-handler.js"
import type { TaskExecutor, TaskService } from "../services/task-service.js"
import { createPageRoutes } from "./pages.js"
import { createPromptRoutes } from "./prompts.js"

const png = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAYAAADkOT91AAAAH0lEQVR4AV3BwREAMAiAMMr+O1ufHsmbxSEhISEh8QGPSwQIxMxWxQAAAABJRU5ErkJggg=="
const headers = { "content-type": "application/json", "X-Google-API-Key": "google-test" }
const repo = process.cwd()
let root: string, books: string, prompts: string, configPath: string
/** The prompt text each provider call received (`{ type: "text" }` input part). */
let sent: string[]
let queued: TaskExecutor[]

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-image-generation-prompt-"))
  books = path.join(root, "books")
  prompts = path.join(root, "prompts")
  // Isolated copy: global saves must never touch the repository's prompts.
  fs.cpSync(path.join(repo, "prompts"), prompts, { recursive: true })
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, 'structure_types: {}\nrole_types: {}\ndefault_image_generation_model: "google:gemini-3.1-flash-image"\n')
  const storage = createBookStorage("book", books)
  try {
    storage.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "", positionedText: { drawItems: [], pageWidth: 4, pageHeight: 6, renderWidth: 4, renderHeight: 6 }, pageImage: { imageId: "pg001_page", pageId: "pg001", buffer: Buffer.from(png, "base64"), format: "png", hash: "page", width: 4, height: 6 }, images: [] })
  } finally { storage.close() }
  sent = []; queued = []
  vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: { body?: string }) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { input?: Array<{ type: string; text?: string }> }
    sent.push((body.input ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n"))
    return Response.json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "image", mime_type: "image/png", data: png }] }] })
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  fs.rmSync(root, { recursive: true, force: true })
})

const tasks: TaskService = { submitTask: (_label, _kind, _description, fn) => { queued.push(fn); return { taskId: `t${queued.length}` } }, getActiveTasks: () => [] }
/** `null`: no TaskService, so the route runs the generation synchronously. */
const pages = (taskService: TaskService | null) =>
  new Hono().route("/", createPageRoutes(books, prompts, path.join(root, "assets"), configPath, taskService ?? undefined)).onError(errorHandler)
const promptRoutes = () => createPromptRoutes(prompts, books, configPath)
const bookFlat = () => path.join(books, "book", "prompts", "ai_image_generation.liquid")
const writeBookFlat = (content: string) => { fs.mkdirSync(path.dirname(bookFlat()), { recursive: true }); fs.writeFileSync(bookFlat(), content) }

/** Save an image prompt as the Studio editor does (no model): book or global. */
async function save(content: string, { scope = "book", name = "ai_image_generation" }: { scope?: "book" | "global"; name?: string } = {}) {
  const url = scope === "book" ? `/books/book/prompts/${name}` : `/prompts/${name}`
  const response = await promptRoutes().request(url, { method: "PUT", headers, body: JSON.stringify({ content }) })
  expect(response.status).toBe(200)
  return response.json() as Promise<{ source: string; resolvedName: string; version: string }>
}
const generate = (userPrompt: string, taskService: TaskService | null = tasks, extra: Record<string, unknown> = {}) =>
  pages(taskService).request("/books/book/images/ai-generate?pageId=pg001", { method: "POST", headers, body: JSON.stringify({ prompt: userPrompt, ...extra }) })
/** Admit one queued "Generate new" request; the provider runs only when the task executes. */
async function admit(userPrompt: string) {
  const response = await generate(userPrompt)
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ status: "submitted" })
  return queued.at(-1)!
}

it("queued: a book prompt saved through the prompt API reaches the next admitted generation", async () => {
  expect(await save("SAVED-BOOK-V1 {{ user_prompt }}")).toMatchObject({ source: "book", resolvedName: "ai_image_generation" })
  // The editor reads back the saved version as the effective book prompt.
  const read = await (await promptRoutes().request("/books/book/prompts/ai_image_generation")).json() as { content: string }
  expect(read.content).toContain("SAVED-BOOK-V1")
  await (await admit("a red kite"))(() => {})
  expect(sent).toEqual(["SAVED-BOOK-V1 a red kite"])
}, 30_000)

it("queued: a save between admission and execution does not reach the admitted generation; the next admission sends it", async () => {
  await save("SAVED-BOOK-V1 {{ user_prompt }}")
  const first = await admit("a red kite")
  await save("SAVED-BOOK-V2 {{ user_prompt }}") // after admission, before execution
  await first(() => {})
  const second = await admit("a blue kite")
  await second(() => {})
  expect(sent).toEqual(["SAVED-BOOK-V1 a red kite", "SAVED-BOOK-V2 a blue kite"])
}, 30_000)

it("queued: a manual book prompt file edited between admission and execution does not reach the admitted generation; the next admission sends it", async () => {
  writeBookFlat("MANUAL-FILE-V1 {{ user_prompt }}")
  const first = await admit("a red kite")
  writeBookFlat("MANUAL-FILE-V2 {{ user_prompt }}")
  await first(() => {})
  await (await admit("a blue kite"))(() => {})
  expect(sent).toEqual(["MANUAL-FILE-V1 a red kite", "MANUAL-FILE-V2 a blue kite"])
}, 30_000)

it("control: a manual book prompt file present at admission and execution reaches the provider", async () => {
  writeBookFlat("MANUAL-FILE-V1 {{ user_prompt }}")
  await (await admit("a red kite"))(() => {})
  expect(sent).toEqual(["MANUAL-FILE-V1 a red kite"])
}, 30_000)

it("sync: without TaskService a global prompt saved through the prompt API reaches the provider; a later save reaches the next request", async () => {
  expect(await save("SAVED-GLOBAL-V1 {{ user_prompt }}", { scope: "global" })).toMatchObject({ source: "global", resolvedName: "ai_image_generation" })
  expect((await generate("a red kite", null)).status).toBe(200)
  await save("SAVED-GLOBAL-V2 {{ user_prompt }}", { scope: "global" })
  expect((await generate("a blue kite", null)).status).toBe(200)
  expect(sent).toEqual(["SAVED-GLOBAL-V1 a red kite", "SAVED-GLOBAL-V2 a blue kite"])
}, 30_000)

it.each([
  { path: "queued", taskService: tasks },
  { path: "sync", taskService: null },
])("$path: a selected prompt whose include no root provides fails at admission, before any provider call", async ({ taskService }) => {
  await save('INCLUDES {% include "image_generation_missing_part" %} {{ user_prompt }}')
  const response = await generate("a red kite", taskService)
  expect(response.status).toBe(404)
  expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "image_generation_missing_part", reason: "missing" })
  expect(queued).toEqual([])
  expect(sent).toEqual([])
}, 30_000)

it("a prompt file that cannot be read fails at admission, before any provider call", async () => {
  fs.mkdirSync(bookFlat(), { recursive: true }) // a directory where the book's file is expected
  const response = await generate("a red kite")
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "ai_image_generation", reason: "unreadable" })
  expect(queued).toEqual([])
  expect(sent).toEqual([])
}, 30_000)

it("no installed template keeps the existing behaviour: the user's prompt is sent as written", async () => {
  fs.rmSync(path.join(prompts, "ai_image_generation.liquid"))
  await (await admit("  a red kite  "))(() => {})
  expect(sent).toEqual(["  a red kite  "])
}, 30_000)

it("an empty template keeps the existing behaviour (user's prompt as written); a whitespace-only one renders empty, as before", async () => {
  writeBookFlat("")
  await (await admit("a red kite"))(() => {})
  writeBookFlat(" \n ")
  await (await admit("a blue kite"))(() => {})
  expect(sent).toEqual(["a red kite", ""])
}, 30_000)

it.each([
  { template: "shipped", source: null },
  { template: "variable at the end", source: "Draw: {{ user_prompt }}" },
  { template: "template edge whitespace", source: "\n\n  Draw {{ user_prompt }}\n\n" },
  { template: "whitespace control at both edges", source: "  {%- if style %}S={{ style }}{% endif %} {{ user_prompt }} {%- if image_type %}T{% endif -%}\n\n" },
  { template: "a BOM before a leading whitespace-control tag", source: "\uFEFF  {%- if style %}S={{ style }}{% endif %} {{ user_prompt }}\n" },
  { template: "literal -%} text at the end", source: "Draw {{ user_prompt }} -%}\n" },
  { template: "literal -}} text at the end", source: "Draw {{ user_prompt }} -}}\n" },
])("whitespace: $template sends the bytes the previous trim-then-render sent; the user's own whitespace is kept", async ({ source }) => {
  if (source !== null) writeBookFlat(source)
  const template = source ?? fs.readFileSync(path.join(prompts, "ai_image_generation.liquid"), "utf8")
  const userPrompt = "\n  a red kite  \n"
  await (await admit(userPrompt))(() => {})
  expect(sent).toHaveLength(1)
  expect(sent[0]).toBe(await renderLiquidTemplate(template.trim(), { user_prompt: userPrompt, style: null, image_type: null }))
  if (source === "Draw: {{ user_prompt }}") expect(sent[0]).toBe("Draw: \n  a red kite  \n")
}, 30_000)

it("edit-mode control: an image edit keeps its existing prompt read, unaffected by a saved generation prompt", async () => {
  await save("SAVED-BOOK-V1 {{ user_prompt }}")
  const edit = fs.readFileSync(path.join(prompts, "ai_image_edit.liquid"), "utf8")
  await (await (async () => {
    const response = await generate("make it blue", tasks, { referenceImageId: "pg001_page" })
    expect(response.status).toBe(200)
    return queued.at(-1)!
  })())(() => {})
  expect(sent).toEqual([await renderLiquidTemplate(edit.trim(), { user_prompt: "make it blue", style: null, image_type: null })])
}, 30_000)
