import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { createLLMModel } from "@adt/llm"
import { errorHandler } from "../middleware/error-handler.js"
import { createEditableActivitiesRoutes } from "./editable-activities.js"

vi.mock("@adt/llm", async (importOriginal) => ({ ...await importOriginal<typeof import("@adt/llm")>(), createLLMModel: vi.fn(() => ({})) }))
vi.mock("@adt/pipeline", async (importOriginal) => ({ ...await importOriginal<typeof import("@adt/pipeline")>(), generateActivityFeedback: vi.fn(async () => []) }))

let root: string, configPath: string
const label = "book", pageId = "p1"
const activity = { kind: "open-ended", sectionType: "activity_open_ended_answer", enabled: true, steps: [{ id: "step-1", prompt: { text: "Question" }, multiline: true }] }
const writeConfig = (quizModel?: string, extra: string[] = []) => fs.writeFileSync(configPath, [
  "role_types: { section_text: Text }",
  "structure_types: { paragraph: Paragraph }",
  "default_model: openai:gpt-5.4",
  "page_sectioning: { model: openai:gpt-6.1-sol, reasoning_effort: max }",
  ...(quizModel ? [`quiz_generation: { model: ${quizModel} }`] : []),
  ...extra,
].join("\n"))
const requestFeedback = () => new Hono().onError(errorHandler)
  .route("/", createEditableActivitiesRoutes(root, path.resolve("prompts"), configPath))
  .request(`/books/${label}/pages/${pageId}/sections/0/editable-activity/generate-feedback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ activity }) })

beforeEach(() => {
  vi.mocked(createLLMModel).mockClear()
  root = fs.mkdtempSync(path.join(os.tmpdir(), "feedback-model-"))
  configPath = path.join(root, "config.yaml")
  createBookStorage(label, root).close()
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

it.each([
  [undefined, "openai:gpt-5.4"],
  ["openai:gpt-6-luna", "openai:gpt-6-luna"],
])("quiz feedback with quiz model %s runs on %s, never on the sectioning model", async (quizModel, expected) => {
  writeConfig(quizModel)
  expect((await requestFeedback()).status).toBe(200)
  expect(vi.mocked(createLLMModel)).toHaveBeenCalledWith(expect.objectContaining({ modelId: expected }))
})

it.each([
  [["default_reasoning_effort: low"], "low"],
  [["default_reasoning_effort: low", "quiz_generation: { reasoning_effort: high }"], "high"],
  [[], undefined],
])("quiz feedback with %j runs at effort %s, never at the sectioning effort", async (extra, expected) => {
  writeConfig(undefined, extra)
  expect((await requestFeedback()).status).toBe(200)
  expect(vi.mocked(createLLMModel).mock.calls[0][0].reasoningEffort).toBe(expected)
})
