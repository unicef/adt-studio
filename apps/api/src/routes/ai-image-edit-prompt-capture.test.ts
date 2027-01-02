// SPEC-0011 C (#1367), image prompts: the actual image edit route
// (POST /books/:label/images/ai-generate with a reference image), both through
// the route's TaskService admission boundary (a stub that queues the executor)
// and synchronously, with the image provider transport replaced offline.
// Prompt edits are made the way Studio makes them: the prompt routes write a
// version plus `.current` under the base name. SPEC-0011: one resolution
// algorithm for the image prompts; capture at admission; in-flight work keeps
// the captured bytes; the next admission observes the edit; a required input
// that cannot be captured fails before any provider call.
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
interface SentBody { input?: Array<{ type: string; text?: string; data?: string; mime_type?: string }>; response_format?: unknown }
/** Each provider call's request body. */
let bodies: SentBody[]
/** The prompt text each provider call received (`{ type: "text" }` input part). */
let sent: string[]
let queued: TaskExecutor[]

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-image-edit-prompt-"))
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
  bodies = []; sent = []; queued = []
  vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: { body?: string }) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as SentBody
    bodies.push(body)
    sent.push((body.input ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n"))
    return Response.json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "image", mime_type: "image/png", data: png }] }] })
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  fs.rmSync(root, { recursive: true, force: true })
})

const tasks: TaskService = { submitTask: (_label, _kind, _description, fn) => { queued.push(fn); return { taskId: `t${queued.length}` } }, getActiveTasks: () => [] }
/** `null`: no TaskService, so the route runs the edit synchronously. */
const pages = (taskService: TaskService | null) =>
  new Hono().route("/", createPageRoutes(books, prompts, path.join(root, "assets"), configPath, taskService ?? undefined)).onError(errorHandler)
const promptRoutes = () => createPromptRoutes(prompts, books, configPath)
const bookFlat = () => path.join(books, "book", "prompts", "ai_image_edit.liquid")
const writeBookFlat = (content: string) => { fs.mkdirSync(path.dirname(bookFlat()), { recursive: true }); fs.writeFileSync(bookFlat(), content) }

/** Save an image prompt as the Studio editor does (no model): book or global. */
async function save(content: string, { scope = "book", name = "ai_image_edit" }: { scope?: "book" | "global"; name?: string } = {}) {
  const url = scope === "book" ? `/books/book/prompts/${name}` : `/prompts/${name}`
  const response = await promptRoutes().request(url, { method: "PUT", headers, body: JSON.stringify({ content }) })
  expect(response.status).toBe(200)
  return response.json() as Promise<{ source: string; resolvedName: string; version: string }>
}
/** An image edit of the page image (the reference image). */
const edit = (userPrompt: string, taskService: TaskService | null = tasks, extra: Record<string, unknown> = {}) =>
  pages(taskService).request("/books/book/images/ai-generate?pageId=pg001", { method: "POST", headers, body: JSON.stringify({ prompt: userPrompt, referenceImageId: "pg001_page", ...extra }) })
/** Admit one queued edit; the provider runs only when the task executes. */
async function admit(userPrompt: string, extra: Record<string, unknown> = {}) {
  const response = await edit(userPrompt, tasks, extra)
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ status: "submitted" })
  return queued.at(-1)!
}

it("queued: a book edit prompt saved through the prompt API reaches the edit transport with the reference and style images, and no size", async () => {
  expect(await save("SAVED-EDIT-V1 {{ user_prompt }}")).toMatchObject({ source: "book", resolvedName: "ai_image_edit" })
  const read = await (await promptRoutes().request("/books/book/prompts/ai_image_edit")).json() as { content: string }
  expect(read.content).toContain("SAVED-EDIT-V1")
  await (await admit("make it blue", { styleImageId: "pg001_page" }))(() => {})
  expect(sent).toEqual(["SAVED-EDIT-V1 make it blue"])
  // Edit-mode provider parameters are unchanged: both images as stored, no aspect ratio.
  expect(bodies[0].input!.filter((part) => part.type === "image").map((part) => part.data)).toEqual([png, png])
  expect(bodies[0].response_format).toBeUndefined()
}, 30_000)

it("queued: a save between admission and execution does not reach the admitted edit; the next admission sends it", async () => {
  await save("SAVED-EDIT-V1 {{ user_prompt }}")
  const first = await admit("make it blue")
  await save("SAVED-EDIT-V2 {{ user_prompt }}") // after admission, before execution
  await first(() => {})
  await (await admit("make it red"))(() => {})
  expect(sent).toEqual(["SAVED-EDIT-V1 make it blue", "SAVED-EDIT-V2 make it red"])
}, 30_000)

it("queued: a manual book edit prompt file changed between admission and execution does not reach the admitted edit; the next admission sends it", async () => {
  writeBookFlat("MANUAL-EDIT-V1 {{ user_prompt }}")
  const first = await admit("make it blue")
  writeBookFlat("MANUAL-EDIT-V2 {{ user_prompt }}")
  await first(() => {})
  await (await admit("make it red"))(() => {})
  expect(sent).toEqual(["MANUAL-EDIT-V1 make it blue", "MANUAL-EDIT-V2 make it red"])
}, 30_000)

it("sync: without TaskService a global edit prompt saved through the prompt API reaches the provider; a later save reaches the next request", async () => {
  expect(await save("SAVED-GLOBAL-EDIT-V1 {{ user_prompt }}", { scope: "global" })).toMatchObject({ source: "global", resolvedName: "ai_image_edit" })
  expect((await edit("make it blue", null)).status).toBe(200)
  await save("SAVED-GLOBAL-EDIT-V2 {{ user_prompt }}", { scope: "global" })
  expect((await edit("make it red", null)).status).toBe(200)
  expect(sent).toEqual(["SAVED-GLOBAL-EDIT-V1 make it blue", "SAVED-GLOBAL-EDIT-V2 make it red"])
}, 30_000)

it.each([
  { path: "queued", taskService: tasks },
  { path: "sync", taskService: null },
])("$path: a selected edit prompt whose include no root provides fails at admission, before any provider call", async ({ taskService }) => {
  await save('INCLUDES {% include "image_edit_missing_part" %} {{ user_prompt }}')
  const response = await edit("make it blue", taskService)
  expect(response.status).toBe(404)
  expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "image_edit_missing_part", reason: "missing" })
  expect(queued).toEqual([])
  expect(sent).toEqual([])
}, 30_000)

it("an edit prompt file that cannot be read fails at admission, before any provider call", async () => {
  fs.mkdirSync(bookFlat(), { recursive: true }) // a directory where the book's file is expected
  const response = await edit("make it blue")
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "ai_image_edit", reason: "unreadable" })
  expect(queued).toEqual([])
  expect(sent).toEqual([])
}, 30_000)

it("no installed edit template keeps the existing behaviour: the user's prompt is sent as written", async () => {
  fs.rmSync(path.join(prompts, "ai_image_edit.liquid"))
  await (await admit("  make it blue  "))(() => {})
  expect(sent).toEqual(["  make it blue  "])
}, 30_000)

it("an empty edit template keeps the existing behaviour (user's prompt as written); a whitespace-only one renders empty, as before", async () => {
  writeBookFlat("")
  await (await admit("make it blue"))(() => {})
  writeBookFlat(" \n ")
  await (await admit("make it red"))(() => {})
  expect(sent).toEqual(["make it blue", ""])
}, 30_000)

it.each([
  { template: "shipped", source: null },
  { template: "a BOM before a leading whitespace-control tag", source: "﻿  {%- if style %}S={{ style }}{% endif %} {{ user_prompt }}\n" },
  { template: "literal -%} text at the end", source: "Edit {{ user_prompt }} -%}\n" },
])("whitespace: $template sends the bytes the previous trim-then-render sent; the user's own whitespace is kept", async ({ source }) => {
  if (source !== null) writeBookFlat(source)
  const template = source ?? fs.readFileSync(path.join(prompts, "ai_image_edit.liquid"), "utf8")
  const userPrompt = "\n  make it blue  \n"
  await (await admit(userPrompt, { style: "watercolor" }))(() => {})
  expect(sent).toHaveLength(1)
  expect(sent[0]).toBe(await renderLiquidTemplate(template.trim(), { user_prompt: userPrompt, style: "watercolor", image_type: null }))
}, 30_000)

it("generation control: a generation is unaffected by a saved edit prompt", async () => {
  await save("SAVED-EDIT-V1 {{ user_prompt }}")
  const generation = fs.readFileSync(path.join(prompts, "ai_image_generation.liquid"), "utf8")
  const response = await pages(tasks).request("/books/book/images/ai-generate?pageId=pg001", { method: "POST", headers, body: JSON.stringify({ prompt: "a red kite" }) })
  expect(response.status).toBe(200)
  await queued.at(-1)!(() => {})
  expect(sent).toEqual([await renderLiquidTemplate(generation.trim(), { user_prompt: "a red kite", style: null, image_type: null })])
}, 30_000)
