/**
 * SPEC-0011 C (#1367): font analysis (`POST /books/:label/fonts/analyze`)
 * renders the `font_assignment` input, model and configuration captured at its
 * admission, through the real font, prompt and error-handler routes and the real
 * LLM client. "Queued" is the route's TaskService admission boundary, exercised
 * with a stub TaskService that stores the submitted executor and runs it later;
 * "sync" is no TaskService. Provider traffic is a stubbed `fetch` (an `ollama:`
 * model, so no key or paid call); the book and its font registry are synthetic.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage } from "@adt/storage"
import { FONT_ASSIGNMENT_NODE, FONT_ASSIGNMENT_ITEM_ID, FONT_REGISTRY_NODE, FONT_REGISTRY_ITEM_ID } from "@adt/types"
import { errorHandler } from "../middleware/error-handler.js"
import type { TaskExecutor, TaskService } from "../services/task-service.js"
import { createFontRoutes } from "./fonts.js"
import { createPromptRoutes } from "./prompts.js"

const label = "font-inputs"
const png = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAYAAADkOT91AAAAH0lEQVR4AV3BwREAMAiAMMr+O1ufHsmbxSEhISEh8QGPSwQIxMxWxQAAAABJRU5ErkJggg=="
const transport = vi.fn<typeof fetch>()
let root: string, booksDir: string, promptsDir: string, configPath: string
let sent: Array<{ model: string; text: string }>
let queued: TaskExecutor[]

const TEMPLATE = (marker: string) => `{% chat role: "user" %}${marker} {% for f in fonts %}<<{{ f.id }}:{{ f.locked_role }}>>{% endfor %}{% endchat %}`
const reply = () => Response.json({ id: "t", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({
  reasoning: "r",
  assignments: [{ font_id: "serif-one", role: "heading", usage_notes: "titles" }, { font_id: "sans-one", role: "heading", usage_notes: "locked" }],
}) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })

const bookDir = () => path.join(booksDir, label)
const bookPrompts = () => path.join(bookDir(), "prompts")
function writePrompt(dir: string, relative: string, content: string) {
  const file = path.join(dir, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}
const writeBookConfig = (yaml: string) => fs.writeFileSync(path.join(bookDir(), "config.yaml"), yaml)

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-font-inputs-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(promptsDir, { recursive: true })
  fs.writeFileSync(configPath, "default_model: ollama:default-model\nrole_types:\n  section_text: Main body text\nstructure_types:\n  paragraph: Paragraph\n")
  writePrompt(promptsDir, "font_assignment.liquid", TEMPLATE("GLOBAL-BASE"))
  const storage = createBookStorage(label, booksDir)
  try {
    storage.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "", positionedText: { drawItems: [], pageWidth: 4, pageHeight: 6, renderWidth: 4, renderHeight: 6 }, pageImage: { imageId: "pg001_page", pageId: "pg001", buffer: Buffer.from(png, "base64"), format: "png", hash: "page", width: 4, height: 6 }, images: [] })
    storage.putNodeData(FONT_REGISTRY_NODE, FONT_REGISTRY_ITEM_ID, { fonts: [
      { id: "serif-one", family: "Serif One", source: "upload", faces: [{ file: "a.ttf", weight: 400, style: "normal", format: "truetype" }], role: "unassigned", roleLockedByUser: false },
      { id: "sans-one", family: "Sans One", source: "upload", faces: [{ file: "b.ttf", weight: 400, style: "normal", format: "truetype" }], role: "body", roleLockedByUser: true },
    ] })
  } finally { storage.close() }
  writeBookConfig("")
  sent = []; queued = []
  transport.mockReset()
  transport.mockImplementation(async (_url, request) => {
    const body = JSON.parse(String(request?.body)) as { model: string; messages: Array<{ content: unknown }> }
    sent.push({ model: body.model, text: body.messages.map((m) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n") })
    return reply()
  })
  vi.stubGlobal("fetch", transport)
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

const tasks: TaskService = { submitTask: (_label, _kind, _description, fn) => { queued.push(fn); return { taskId: `t${queued.length}` } }, getActiveTasks: () => [] }
const fonts = (taskService: TaskService | null) => new Hono().route("/", createFontRoutes(booksDir, promptsDir, configPath, taskService ?? undefined)).onError(errorHandler)
const analyze = (taskService: TaskService | null = tasks) => fonts(taskService).request(`/books/${label}/fonts/analyze`, { method: "POST" })
/** Admit one queued analysis; the provider runs only when the task executes. */
async function admit() {
  const response = await analyze()
  expect(response.status, await response.clone().text()).toBe(200)
  expect(await response.json()).toMatchObject({ status: "submitted" })
  return queued.at(-1)!
}
/** Save the prompt as the Studio editor does (no model), for the book. */
async function save(content: string) {
  const response = await createPromptRoutes(promptsDir, booksDir, configPath).request(`/books/${label}/prompts/font_assignment`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ content }) })
  expect(response.status, await response.clone().text()).toBe(200)
}
function readNodes() {
  const storage = createBookStorage(label, booksDir)
  try {
    return {
      registry: storage.getLatestNodeData(FONT_REGISTRY_NODE, FONT_REGISTRY_ITEM_ID),
      assignment: storage.getLatestNodeData(FONT_ASSIGNMENT_NODE, FONT_ASSIGNMENT_ITEM_ID),
    }
  } finally { storage.close() }
}

it("queued: a book prompt saved after admission does not reach the admitted analysis; the next admission sends it", async () => {
  await save(TEMPLATE("SAVED-V1"))
  const first = await admit()
  await save(TEMPLATE("SAVED-V2")) // after admission, before execution
  await first(() => {})
  await (await admit())(() => {})
  expect(sent.map((call) => call.text.match(/SAVED-V\d/)?.[0])).toEqual(["SAVED-V1", "SAVED-V2"])
}, 30_000)

it("queued: a manual book prompt file changed after admission does not reach the admitted analysis; the next admission sends it", async () => {
  writePrompt(bookPrompts(), "font_assignment.liquid", TEMPLATE("MANUAL-V1"))
  const first = await admit()
  writePrompt(bookPrompts(), "font_assignment.liquid", TEMPLATE("MANUAL-V2"))
  await first(() => {})
  await (await admit())(() => {})
  expect(sent.map((call) => call.text.match(/MANUAL-V\d/)?.[0])).toEqual(["MANUAL-V1", "MANUAL-V2"])
}, 30_000)

it("queued: the configured task model and custom prompt are those at admission; a configuration change reaches the next admission", async () => {
  writePrompt(promptsDir, "custom_fonts.liquid", TEMPLATE("CUSTOM"))
  writeBookConfig("font_assignment:\n  model: ollama:task-model\n  prompt: custom_fonts\n")
  const first = await admit()
  writeBookConfig("font_assignment:\n  model: ollama:other-model\n")
  await first(() => {})
  await (await admit())(() => {})
  expect(sent.map((call) => [call.model, call.text.match(/CUSTOM|GLOBAL-BASE/)?.[0]])).toEqual([["task-model", "CUSTOM"], ["other-model", "GLOBAL-BASE"]])
}, 30_000)

it("queued: the task model's variant of the prompt is selected before the base, across the book then prompts roots", async () => {
  writePrompt(bookPrompts(), "font_assignment.liquid", TEMPLATE("BOOK-BASE"))
  writePrompt(promptsDir, "ollama_default_model/font_assignment.liquid", TEMPLATE("GLOBAL-MODEL"))
  await (await admit())(() => {})
  expect(sent.map((call) => call.text.match(/BOOK-BASE|GLOBAL-MODEL/)?.[0])).toEqual(["GLOBAL-MODEL"])
}, 30_000)

it("sync: without TaskService the analysis sends the captured prompt and keeps the registry semantics (locked role kept, unlocked role assigned)", async () => {
  await save(TEMPLATE("SAVED-SYNC"))
  const response = await analyze(null)
  expect(response.status, await response.clone().text()).toBe(200)
  expect(sent).toHaveLength(1)
  expect(sent[0].text).toContain("SAVED-SYNC <<serif-one:>><<sans-one:body>>")
  const { registry, assignment } = readNodes()
  expect(assignment?.data).toMatchObject({ reasoning: "r" })
  expect((registry?.data as { fonts: Array<{ id: string; role: string }> }).fonts.map((f) => [f.id, f.role])).toEqual([["serif-one", "heading"], ["sans-one", "body"]])
  expect(await response.json()).toEqual({ version: registry?.version })
}, 30_000)

it.each([
  { path: "queued", taskService: tasks },
  { path: "sync", taskService: null },
])("$path: a selected prompt whose literal include no root provides fails at admission, before any provider call or output write", async ({ taskService }) => {
  await save(`{% chat role: "user" %}{% include "font_missing_part" %}{% endchat %}`)
  const before = readNodes()
  const response = await analyze(taskService)
  expect(response.status).toBe(404)
  expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "font_missing_part", reason: "missing" })
  expect(queued).toEqual([])
  expect(transport).not.toHaveBeenCalled()
  expect(readNodes()).toEqual(before)
}, 30_000)

it("no installed font_assignment prompt fails at admission as missing, before any provider call", async () => {
  fs.rmSync(path.join(promptsDir, "font_assignment.liquid"))
  const response = await analyze()
  expect(response.status).toBe(404)
  expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "font_assignment", reason: "missing" })
  expect(queued).toEqual([])
  expect(transport).not.toHaveBeenCalled()
}, 30_000)

it("an unreadable font_assignment prompt fails at admission, before any provider call", async () => {
  fs.mkdirSync(path.join(bookPrompts(), "font_assignment.liquid"), { recursive: true })
  const response = await analyze()
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "font_assignment", reason: "unreadable" })
  expect(queued).toEqual([])
  expect(transport).not.toHaveBeenCalled()
}, 30_000)
