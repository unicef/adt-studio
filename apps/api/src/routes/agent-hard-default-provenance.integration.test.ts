/**
 * SPEC-0011 AC-12 (#1367): an assistant-created section rendered with no
 * render strategy selected (the hard-default LLM render: `web_generation_html`
 * under the book's configured `default_model`, call-log task `web-rendering`).
 * Real assistant tool, render-section capture, guarded publication and the
 * existing version reader; provider traffic is a stubbed `fetch` (an
 * `ollama:` model, so no key or paid call); the book is a temp fixture
 * (harness of agent-prompt-provenance.integration.test.ts).
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { createBookTools } from "@adt/agents"
import { captureTaskPromptInput } from "@adt/llm"
import { LEGACY_PROMPT_PRECEDENCE, reconcileActivityIds, storyboardSectionOutputSignature } from "@adt/pipeline"
import { DEFAULT_BASE_PROMPT_MODEL_ID, DEFAULT_LLM_MODEL_ID, type SectionRendering } from "@adt/types"
import { createDebugRoutes } from "./debug.js"
import { createPageRoutes } from "./pages.js"
import { createFontRoutes } from "./fonts.js"
import { errorHandler } from "../middleware/error-handler.js"

const label = "provenance"
let root: string
let promptsDir: string
let configPath: string
let onFirstCall: (() => void) | undefined

const store = () => createBookStorage(label, root)
const sectioning = (id: string) => ({ sectionId: id, sectionType: "text_only", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [] })
const entry = (owner: string, id: string, text: string) => ({ sectionIndex: 0, sectionId: owner, sectionType: "text_only", reasoning: "", html: `<section data-section-id="${owner}"><p data-id="${id}">${text}</p></section>` })
const RENDER = '{% chat role: "user" %}RENDER {{ section_id }}{% endchat %}'
const ANSWERS = '{% chat role: "user" %}ANSWERS {{ section_id }}{% endchat %}'
const HTML = `<div id="content"><section data-section-id="pg001_sec002" data-section-type="activity_open_ended_answer"><p data-id="new-question" class="adt-body">New question</p><textarea aria-label="Answer"></textarea></section></div>`
const completion = (content: unknown) => Response.json({ id: "t", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-agent-hard-default-provenance-"))
  promptsDir = path.join(root, "prompts-root")
  fs.mkdirSync(promptsDir)
  configPath = path.join(root, "config.yaml")
  // No render strategy: the section renders with the hard defaults, under the configured default model.
  fs.writeFileSync(configPath, ["role_types: {}", "structure_types: {}", "default_model: ollama:tinyllama", ""].join("\n"))
  fs.writeFileSync(path.join(promptsDir, "web_generation_html.liquid"), RENDER)
  const db = store()
  db.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "", pageImage: { pageId: "pg001", imageId: "pg001_page", buffer: Buffer.from("page"), format: "png", hash: "page", width: 100, height: 100 }, images: [] } as unknown as Parameters<typeof db.putExtractedPage>[0])
  db.putNodeData("metadata", "book", { language_code: "en" })
  db.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [sectioning("pg001_sec001")] })
  db.putNodeData("web-rendering", "pg001", { sections: [entry("pg001_sec001", "own", "Original question")] })
  fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), "editing_language: en\noutput_languages: [en]\n")
  db.close()
  onFirstCall = undefined
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockImplementation(async (_url, request) => {
    const first = onFirstCall; onFirstCall = undefined; first?.()
    return String(request?.body).includes("ANSWERS")
      ? completion({ reasoning: "answers", answers: [{ id: "activity_gen_input1", value: "An answer" }] })
      : completion({ reasoning: "render", content: HTML })
  }))
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

/** What the operation captures at admission, computed independently through the shared producer. */
const expected = (name: string) => captureTaskPromptInput({
  name, task: "web-rendering",
  model: { effective: "ollama:tinyllama", source: { kind: "default" } },
  basePromptModelId: DEFAULT_BASE_PROMPT_MODEL_ID,
  roots: { book: path.join(root, label, "prompts"), prompts: promptsDir },
  precedence: LEGACY_PROMPT_PRECEDENCE,
}).input
const digest = storyboardSectionOutputSignature

/** Run a real assistant tool against a fresh storage handle, as the agent service does. */
async function tool(name: "createTemplatedActivity" | "updateSection", args: Record<string, unknown>) {
  const db = store()
  try {
    const { tools } = createBookTools({ storage: db, bookLabel: label, booksDir: root, promptsDir, configPath, credentials: {} })
    return await (tools[name]!.execute! as (input: unknown, options: unknown) => Promise<unknown>)(args, {}) as { ok: boolean; version?: number; error?: string }
  } finally { db.close() }
}
const create = () => tool("createTemplatedActivity", { pageId: "pg001", sectionType: "activity_open_ended_answer", sectioningJson: JSON.stringify({ reasoning: "test", nodes: [{ nodeId: "new-question", role: "activity_question", text: "New question" }] }), userInstructions: null })

/** The existing version reader: every stored `web-rendering` version of pg001, newest first. */
async function versions() {
  const response = await createDebugRoutes(root, promptsDir, configPath).request(`/books/${label}/debug/versions/web-rendering/pg001?includeData=true`)
  expect(response.status).toBe(200)
  return (await response.json() as { versions: Array<{ version: number; data: { sections: SectionRendering[] }; storyboardClassification: string }> }).versions
}
const generatedEntry = (version: { data: { sections: SectionRendering[] } }) => version.data.sections.find((section) => section.sectionId === "pg001_sec002")
const records = (list: Awaited<ReturnType<typeof versions>>) => list.flatMap((version) => version.data.sections.filter((section) => section.promptInputs).map((section) => ({ version: version.version, sectionId: section.sectionId })))

async function saveRendering(sections: SectionRendering[]) {
  const app = createPageRoutes(root, path.resolve("prompts"), path.resolve("assets"))
  app.onError(errorHandler)
  const db = store()
  const baseVersion = db.getSelectedNodeVersion("web-rendering", "pg001") ?? 0
  db.close()
  const response = await app.request(`/books/${label}/pages/pg001/rendering`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sections, baseVersion }) })
  expect(response.status).toBe(200)
  return (await response.json() as { version: number }).version
}

it("a hard-default assistant creation stores the captured record of its web-rendering prompt under the configured default model, in the version it published", async () => {
  const render = expected("web_generation_html")
  expect(render).toMatchObject({ task: "web-rendering", model: { effective: "ollama:tinyllama", source: { kind: "default" } }, precedence: "legacy" })
  expect(DEFAULT_LLM_MODEL_ID).not.toBe("ollama:tinyllama")
  const result = await create()
  expect(result.error).toBeUndefined()
  expect(result).toMatchObject({ ok: true, version: 2 })
  // The provider request is the baseline's: one call, the configured model, the same prompt bytes.
  const sent = vi.mocked(fetch).mock.calls.map(call => JSON.parse(String(call[1]?.body)) as { model: string; messages: Array<{ content: unknown }> })
  expect(sent).toHaveLength(1)
  expect(sent[0].model).toBe("tinyllama")
  expect(sent[0].messages.at(-1)!.content).toBe("RENDER pg001_sec002")
  const [latest, previous] = await versions()
  expect(latest.version).toBe(result.version)
  const created = generatedEntry(latest)!
  expect(created.promptInputs).toEqual({ render, output: digest(created) })
  expect(latest.storyboardClassification).toBe("manual")
  expect(latest.data.sections.find((section) => section.sectionId === "pg001_sec001")!.promptInputs).toBeUndefined()
  expect(records([previous])).toEqual([])
})

it("a hard-default assistant creation with the prompt file missing is refused as before: no provider call, version or record", async () => {
  fs.rmSync(path.join(promptsDir, "web_generation_html.liquid"))
  const result = await create()
  expect(result).toEqual({ ok: false, error: "Prompt not found: web_generation_html" })
  expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  const list = await versions()
  expect(list.map(version => version.version)).toEqual([1])
  expect(records(list)).toEqual([])
})
