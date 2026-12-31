/**
 * SPEC-0011 C (#1367): the targeted quiz call (`POST /books/:label/quizzes/generate-one`)
 * captures its `quiz_generation` input when the request is admitted, through the
 * real quiz, prompt and error-handler routes, the real `generateQuiz` and the real
 * LLM client. Provider traffic is a stubbed `fetch` (an `ollama:` model, so no key
 * or paid call); the book is a disposable temp fixture.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage } from "@adt/storage"
import type { Quiz, QuizGenerationOutput } from "@adt/types"
import { errorHandler } from "../middleware/error-handler.js"
import { createQuizRoutes } from "./quizzes.js"
import { createPromptRoutes } from "./prompts.js"

const label = "quiz-inputs"
const PAGE_IDS = ["pg001", "pg002", "pg003"] as const
const transport = vi.fn<typeof fetch>()
let root: string, booksDir: string, promptsDir: string, configPath: string
let sent: Array<{ model: string; text: string }>

const TEMPLATE = (marker: string) => `{% chat role: "user" %}${marker} {{ language_code }} {% for page in page_texts %}<<{{ page.pageId }}:{{ page.text }}>>{% endfor %}{% endchat %}`
const reply = () => Response.json({ id: "t", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({
  reasoning: "r", question: "Generated question?",
  options: [{ text: "x", explanation: "x-why" }, { text: "y", explanation: "y-why" }, { text: "z", explanation: "z-why" }], answer_index: 0,
}) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })

const useStorage = <T>(fn: (s: ReturnType<typeof createBookStorage>) => T): T => { const s = createBookStorage(label, booksDir); try { return fn(s) } finally { s.close() } }
const manualQuiz: Quiz = {
  quizId: "qz001", quizIndex: 0, afterPageId: "pg003", pageIds: ["pg003"], question: "Manual question",
  options: ["a", "b", "c"].map((text, index) => ({ optionId: `qz001_o${index}`, text, explanation: `${text}-why` })),
  answerIndex: 1, reasoning: "manual", source: "manual",
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-quiz-inputs-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(promptsDir, { recursive: true })
  fs.writeFileSync(configPath, "default_model: ollama:default-model\nquiz_generation: { model: ollama:quiz-model, pages_per_quiz: 3 }\nediting_language: en\nrole_types: { section_text: Text }\nstructure_types: { paragraph: Paragraph }\n")
  fs.writeFileSync(path.join(promptsDir, "quiz_generation.liquid"), TEMPLATE("GLOBAL-BASE"))
  useStorage((s) => {
    PAGE_IDS.forEach((pageId, index) => {
      const pageNumber = index + 1
      s.putExtractedPage({
        pageId, pageNumber, text: `Extract ${pageId}`,
        positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 },
        pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from("fixture"), format: "png", hash: `hash-${pageId}`, width: 100, height: 100 },
        images: [],
      })
      s.putNodeData("page-sectioning", pageId, { reasoning: "fixture", sections: [{ sectionId: `${pageId}_sec001`, sectionType: "content", nodes: [], backgroundColor: "#fff", textColor: "#000", pageNumber, isPruned: false }] })
      s.putNodeData("web-rendering", pageId, { sections: [{ sectionIndex: 0, sectionType: "content", reasoning: "fixture", html: `<p>Rendered ${pageId}</p>` }] })
    })
    const output: QuizGenerationOutput = { generatedAt: "2026-01-01T00:00:00.000Z", language: "en", pagesPerQuiz: 3, quizzes: [manualQuiz] }
    s.putNodeData("quiz-generation", "book", output)
  })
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

const quizApp = () => new Hono().onError(errorHandler).route("/", createQuizRoutes(booksDir, promptsDir, configPath))
const quizHistory = () => useStorage((s) => s.getAllNodeVersions("quiz-generation", "book"))
async function addAfter() {
  const baseVersion = useStorage((s) => s.getLatestNodeData("quiz-generation", "book")?.version ?? 0)
  return quizApp().request(`/books/${label}/quizzes/generate-one`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ baseVersion, pageIds: ["pg001", "pg002"], afterPageId: "pg002", placement: "after" }) })
}
async function save(content: string) {
  const response = await createPromptRoutes(promptsDir, booksDir, configPath).request(`/books/${label}/prompts/quiz_generation`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ content }) })
  expect(response.status, await response.clone().text()).toBe(200)
}

it("Add sends the saved book prompt; a saved prompt whose literal include no root provides is refused with a typed 404 before any provider call, leaving the quiz history unchanged", async () => {
  // Control: the saved book prompt reaches the provider on the quiz model; Add inserts an AI quiz, manual kept.
  await save(TEMPLATE("BOOK-SAVED"))
  const added = await addAfter()
  expect(added.status, await added.clone().text()).toBe(200)
  expect(sent).toHaveLength(1)
  expect(sent[0].model).toBe("quiz-model")
  expect(sent[0].text).toContain("BOOK-SAVED en <<pg001:")
  const afterControl = quizHistory()
  const latest = afterControl.at(-1)!.data as QuizGenerationOutput
  expect(latest.quizzes.map((q) => [q.afterPageId, q.source])).toEqual([["pg002", "ai"], ["pg003", "manual"]])
  expect(latest.quizzes[1]).toMatchObject({ quizId: "qz001", question: "Manual question" })

  // Gap: a selected prompt whose static include no root provides.
  await save('{% chat role: "user" %}INCLUDES {% include "quiz_missing_part" %}{% endchat %}')
  const refused = await addAfter()
  const text = await refused.text()
  expect(sent).toHaveLength(1)
  expect(quizHistory()).toEqual(afterControl)
  expect(refused.status).toBe(404)
  expect(JSON.parse(text)).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "quiz_missing_part", reason: "missing" })
}, 30_000)
