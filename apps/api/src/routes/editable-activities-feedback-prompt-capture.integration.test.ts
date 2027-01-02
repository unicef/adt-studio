/**
 * SPEC-0011 C (#1367): editable-activity feedback (`POST .../editable-activity/generate-feedback`)
 * captures its `activity_feedback` input (task `quiz_generation`) when the request
 * is admitted, through the real editable-activity, prompt and error-handler
 * routes, the real `generateActivityFeedback` and the real LLM client. Provider
 * traffic is a stubbed `fetch` (an `ollama:` model, so no key or paid call); the
 * book is synthetic. The route returns a draft for review and stores nothing.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage } from "@adt/storage"
import { EDITABLE_ACTIVITY_NODE } from "@adt/types"
import { errorHandler } from "../middleware/error-handler.js"
import { createEditableActivitiesRoutes } from "./editable-activities.js"
import { createPromptRoutes } from "./prompts.js"

const label = "feedback-inputs", pageId = "pg001"
const transport = vi.fn<typeof fetch>()
let root: string, booksDir: string, promptsDir: string, configPath: string
let sent: Array<{ model: string; text: string }>

const draft = { kind: "open-ended", sectionType: "activity_open_ended_answer", enabled: true, steps: [{ id: "draft-step", prompt: { text: "Draft question" }, multiline: true }] }
const saved = { ...draft, steps: [{ id: "saved-step", prompt: { text: "Saved question" }, multiline: true }] }
const TEMPLATE = (marker: string) => `{% chat role: "user" %}${marker} lang={{ language }} kind={{ activity_kind }} {{ steps_json }}{% endchat %}`
let replyIds: string[] = []
const reply = () => Response.json({ id: "t", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({
  reasoning: "r", steps: replyIds.map((id) => ({ id, correct: `yes ${id}`, incorrect: `try ${id}` })),
}) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })

const bookDir = () => path.join(booksDir, label)
const bookFlat = () => path.join(bookDir(), "prompts", "activity_feedback.liquid")
function writePrompt(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-feedback-inputs-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(promptsDir, { recursive: true })
  fs.writeFileSync(configPath, "default_model: ollama:default-model\nquiz_generation: { model: ollama:quiz-model }\npage_sectioning: { model: ollama:sectioning-model }\nrole_types:\n  section_text: Text\nstructure_types:\n  paragraph: Paragraph\n")
  writePrompt(path.join(promptsDir, "activity_feedback.liquid"), TEMPLATE("GLOBAL-BASE"))
  const storage = createBookStorage(label, booksDir)
  try {
    storage.putNodeData("metadata", "book", { language_code: "fr" })
    storage.putNodeData(EDITABLE_ACTIVITY_NODE, pageId, { activities: { "0": saved } })
  } finally { storage.close() }
  sent = []; replyIds = ["draft-step"]
  transport.mockReset()
  transport.mockImplementation(async (_url, request) => {
    const body = JSON.parse(String(request?.body)) as { model: string; messages: Array<{ content: unknown }> }
    sent.push({ model: body.model, text: body.messages.map((m) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n") })
    return reply()
  })
  vi.stubGlobal("fetch", transport)
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

const feedback = (body: unknown = { activity: draft }) => new Hono().onError(errorHandler)
  .route("/", createEditableActivitiesRoutes(booksDir, promptsDir, configPath))
  .request(`/books/${label}/pages/${pageId}/sections/0/editable-activity/generate-feedback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
async function save(content: string) {
  const response = await createPromptRoutes(promptsDir, booksDir, configPath).request(`/books/${label}/prompts/activity_feedback`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ content }) })
  expect(response.status, await response.clone().text()).toBe(200)
}
const entityVersion = () => { const s = createBookStorage(label, booksDir); try { return s.getLatestNodeData(EDITABLE_ACTIVITY_NODE, pageId)?.version } finally { s.close() } }

it("sends the book prompt saved through the prompt API for the unsaved draft, on the quiz model, and writes no activity version", async () => {
  const before = entityVersion()
  await save(TEMPLATE("BOOK-SAVED"))
  const response = await feedback()
  expect(response.status, await response.clone().text()).toBe(200)
  expect(await response.json()).toEqual({ feedback: { "draft-step": { correct: "yes draft-step", incorrect: "try draft-step" } } })
  expect(sent).toHaveLength(1)
  expect(sent[0].model).toBe("quiz-model")
  expect(sent[0].text).toContain("BOOK-SAVED")
  expect(sent[0].text).toContain("draft-step")
  expect(sent[0].text).not.toContain("saved-step")
  expect(entityVersion()).toBe(before)
}, 30_000)

it("without a draft, asks for feedback on the saved activity", async () => {
  replyIds = ["saved-step"]
  const response = await feedback({})
  expect(response.status, await response.clone().text()).toBe(200)
  expect(sent[0].text).toContain("GLOBAL-BASE")
  expect(sent[0].text).toContain("saved-step")
}, 30_000)

it("refuses a selected prompt whose literal include no root provides with a typed 404, before any provider call", async () => {
  await save('{% chat role: "user" %}INCLUDES {% include "feedback_missing_part" %} {{ steps_json }}{% endchat %}')
  const response = await feedback()
  const text = await response.text()
  expect(sent).toEqual([])
  expect(response.status).toBe(404)
  expect(JSON.parse(text)).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "feedback_missing_part", reason: "missing" })
}, 30_000)

it("refuses a selected prompt that cannot be read with a typed 409, before any provider call", async () => {
  fs.mkdirSync(bookFlat(), { recursive: true }) // a directory where the book's file is expected
  const response = await feedback()
  const text = await response.text()
  expect(sent).toEqual([])
  expect(response.status).toBe(409)
  expect(JSON.parse(text)).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "activity_feedback", reason: "unreadable" })
}, 30_000)
