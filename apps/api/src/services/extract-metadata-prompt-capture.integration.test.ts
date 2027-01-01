/**
 * SPEC-0011 C: the API Extract stage captures the metadata prompt once, when the
 * metadata step is admitted. Runs the real stage runner (an Extract resume on
 * synthetic stored pages), the real extractMetadata and the real LLM client;
 * provider traffic is a stubbed `fetch` (an `ollama:` model, no key).
 *
 * No book_summary template exists, so every run here stops at the step after
 * metadata: these cases cover the metadata step only, not a full Extract.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { PromptInputUnavailableError } from "@adt/llm"
import { createStageRunner } from "./stage-runner.js"
import { createPromptRoutes } from "../routes/prompts.js"

const label = "metadata-inputs"
const png = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAYAAADkOT91AAAAH0lEQVR4AV3BwREAMAiAMMr+O1ufHsmbxSEhISEh8QGPSwQIxMxWxQAAAABJRU5ErkJggg=="
const transport = vi.fn<typeof fetch>()
let root: string, booksDir: string, promptsDir: string, configPath: string
let sent: Array<{ model: string; text: string }>

const TEMPLATE = (marker: string) => `{% chat role: "user" %}${marker} {% for page in pages %}<<{{ page.pageNumber }}:{{ page.text }}>>{% endfor %}{% endchat %}`
const reply = () => Response.json({ id: "t", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({
  title: "Synthetic", authors: [], publisher: null, language_code: "en", cover_page_number: 1, reasoning: "r",
}) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })

const useStorage = <T>(fn: (s: ReturnType<typeof createBookStorage>) => T): T => { const s = createBookStorage(label, booksDir); try { return fn(s) } finally { s.close() } }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-metadata-inputs-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(promptsDir, { recursive: true })
  // No book_summary template: each run stops at the step after metadata.
  fs.writeFileSync(path.join(promptsDir, "metadata_extraction.liquid"), TEMPLATE("GLOBAL-BASE"))
  fs.writeFileSync(configPath, "default_model: ollama:default-model\nmetadata: { model: ollama:metadata-model }\nconcurrency: 1\nrole_types: { section_text: Text }\nstructure_types: { paragraph: Paragraph }\n")
  useStorage((s) => {
    for (const [index, pageId] of ["pg001", "pg002"].entries()) {
      s.putExtractedPage({
        pageId, pageNumber: index + 1, text: `Text of ${pageId}`,
        positionedText: { drawItems: [], pageWidth: 4, pageHeight: 6, renderWidth: 4, renderHeight: 6 },
        pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from(png, "base64"), format: "png", hash: `hash-${pageId}`, width: 4, height: 6 },
        images: [],
      })
    }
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

const resumeExtract = () => createStageRunner().run(label, {
  booksDir, promptsDir, configPath, credentials: {}, fromStage: "extract", toStage: "extract", extraction: { action: "resume", attemptId: null },
}, { emit() {} })
async function save(content: string) {
  const response = await createPromptRoutes(promptsDir, booksDir, configPath).request(`/books/${label}/prompts/metadata_extraction`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ content }) })
  expect(response.status, await response.clone().text()).toBe(200)
}
const metadataHistory = () => useStorage((s) => s.getAllNodeVersions("metadata", "book"))
const stepStatus = (step: string) => useStorage((s) => s.getStepRuns().find((run) => run.step === step))

it("sends the book prompt saved through the prompt API on the metadata model and stores the result", async () => {
  await save(TEMPLATE("BOOK-SAVED"))
  const outcome = await resumeExtract().then(() => "resolved", (err: unknown) => err)
  // The run then stops at the book summary step, which has no template here.
  expect(outcome).toBeInstanceOf(Error)
  expect(stepStatus("book-summary")?.status).toBe("error")
  expect(sent).toHaveLength(1)
  expect(sent[0].model).toBe("metadata-model")
  expect(sent[0].text).toContain("BOOK-SAVED <<1:Text of pg001>><<2:Text of pg002>>")
  expect(metadataHistory().map((row) => (row.data as { title: string }).title)).toEqual(["Synthetic"])
  expect(stepStatus("metadata")?.status).toBe("done")
}, 30_000)

it("refuses a saved metadata prompt whose literal include no root provides before any provider call", async () => {
  useStorage((s) => s.putNodeData("metadata", "book", { title: "Prior", authors: [], publisher: null, language_code: "en", cover_page_number: 1, reasoning: "seed" }))
  const before = metadataHistory()
  await save('{% chat role: "user" %}INCLUDES {% include "metadata_missing_part" %}{% endchat %}')
  const outcome = await resumeExtract().then(() => "resolved", (err: unknown) => err)
  expect(sent).toEqual([])
  expect(metadataHistory()).toEqual(before)
  expect(outcome).toBeInstanceOf(PromptInputUnavailableError)
  expect(outcome).toMatchObject({ prompt: "metadata_missing_part", reason: "missing" })
  expect(stepStatus("metadata")).toMatchObject({ status: "error", error: "Prompt not found: metadata_missing_part" })
}, 30_000)

it("does not capture the metadata prompt when a resume finds the metadata step settled", async () => {
  useStorage((s) => {
    s.putNodeData("metadata", "book", { title: "Prior", authors: [], publisher: null, language_code: "en", cover_page_number: 1, reasoning: "seed" })
    s.markStepCompleted("metadata")
  })
  const before = metadataHistory()
  await save('{% chat role: "user" %}INCLUDES {% include "metadata_missing_part" %}{% endchat %}')
  const outcome = await resumeExtract().then(() => "resolved", (err: unknown) => err)
  // The resume moves on to the book summary step, which has no template here.
  expect(outcome).toBeInstanceOf(Error)
  expect(outcome).not.toBeInstanceOf(PromptInputUnavailableError)
  expect(stepStatus("book-summary")?.status).toBe("error")
  expect(sent).toEqual([])
  expect(metadataHistory()).toEqual(before)
  expect(stepStatus("metadata")?.status).toBe("done")
}, 30_000)
