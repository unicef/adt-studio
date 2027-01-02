/**
 * SPEC-0011 C1/C3 AC-12 (#1367): the captured prompt-input records an agent
 * templated-activity creation renders from must be stored with, and bound to,
 * the exact output version they produced. A refused publication must store
 * neither. The real `createTemplatedActivity` tool and renderer run against a
 * temp book. Provider traffic is a stubbed `fetch` (an `ollama:` model, so no
 * key or paid call).
 *
 * The persistence probe is deliberately destination-neutral. It searches every
 * stored node version for the records' revisions and digests. `llm_log`
 * telemetry is reported separately and never counts as binding.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { captureTaskPromptInput, type LlmLogEntry } from "@adt/llm"
import { LEGACY_PROMPT_PRECEDENCE } from "@adt/pipeline"
import { DEFAULT_BASE_PROMPT_MODEL_ID } from "@adt/types"
import { createBookTools } from "../tools/book-tools.js"

const label = "book"
let root: string
let booksDir: string
let promptsDir: string
let storage: ReturnType<typeof createBookStorage>
let tools: ReturnType<typeof createBookTools>["tools"]
let logged: LlmLogEntry[]
let onFirstCall: (() => void) | undefined

const section = (id: string) => ({ sectionId: id, sectionType: "text_only", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [] })
const rendered = (owner: string, id: string, text: string) => ({ sectionIndex: 0, sectionId: owner, sectionType: "text_only", reasoning: "", html: `<section data-section-id="${owner}"><p data-id="${id}">${text}</p></section>` })
const RENDER = '{% chat role: "user" %}RENDER {{ section_id }}{% endchat %}'
const ANSWERS = '{% chat role: "user" %}ANSWERS {{ section_id }}{% endchat %}'
const HTML = `<div id="content"><section data-section-id="pg001_sec002" data-section-type="activity_open_ended_answer"><p data-id="new-question" class="adt-body">New question</p><textarea data-id="activity_gen_input1" aria-label="Answer"></textarea></section></div>`
const completion = (content: unknown) => Response.json({ id: "t", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-agent-provenance-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  fs.mkdirSync(promptsDir)
  const configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, [
    "role_types: {}", "structure_types: {}", "default_model: ollama:tinyllama",
    "default_render_strategy: activity",
    "render_strategies:", "  activity:", "    render_type: activity", "    config:",
    "      prompt: render", "      answer_prompt: answers", "      max_retries: 0", "",
  ].join("\n"))
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), RENDER)
  fs.writeFileSync(path.join(promptsDir, "answers.liquid"), ANSWERS)
  storage = createBookStorage(label, booksDir)
  storage.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "", pageImage: { pageId: "pg001", imageId: "pg001_page", buffer: Buffer.from("page"), format: "png", hash: "page", width: 100, height: 100 }, images: [] } as unknown as Parameters<typeof storage.putExtractedPage>[0])
  storage.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [section("pg001_sec001")] })
  storage.putNodeData("web-rendering", "pg001", { sections: [rendered("pg001_sec001", "own", "Original question")] })
  logged = []
  const append = storage.appendLlmLog.bind(storage)
  vi.spyOn(storage, "appendLlmLog").mockImplementation((entry) => { logged.push(entry); append(entry) })
  onFirstCall = undefined
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockImplementation(async (_url, request) => {
    const first = onFirstCall; onFirstCall = undefined; first?.()
    return String(request?.body).includes("ANSWERS")
      ? completion({ reasoning: "answers", answers: [{ id: "activity_gen_input1", value: "An answer" }] })
      : completion({ reasoning: "render", content: HTML })
  }))
  tools = createBookTools({ storage, bookLabel: label, booksDir, promptsDir, configPath, credentials: {} }).tools
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })

/** What the operation captures at admission, computed independently through the shared producer. */
const expected = (name: string) => captureTaskPromptInput({
  name, task: "render_strategies.activity",
  model: { effective: "ollama:tinyllama", source: { kind: "default" } },
  basePromptModelId: DEFAULT_BASE_PROMPT_MODEL_ID,
  roots: { book: path.join(booksDir, label, "prompts"), prompts: promptsDir },
  precedence: LEGACY_PROMPT_PRECEDENCE,
}).input

const create = () => (tools.createTemplatedActivity!.execute! as (args: unknown, options: unknown) => Promise<unknown>)({ pageId: "pg001", sectionType: "activity_open_ended_answer", sectioningJson: JSON.stringify({ reasoning: "test", nodes: [{ nodeId: "new-question", role: "activity_question", text: "New question" }] }), userInstructions: null }, {} as never) as Promise<{ ok: boolean; version?: number; error?: string }>

/** Every stored node version whose bytes carry this record's revision and content digest. */
function storedWith(record: { revision: string; content: { sha256: string } }) {
  return storage.getNodeVersionFingerprint().flatMap(({ node, itemId }) => storage.getAllNodeVersionsRaw(node, itemId)
    .filter((row) => row.data?.includes(record.revision) && row.data.includes(record.content.sha256))
    .map((row) => ({ node, itemId, version: row.version, data: row.data! })))
}

it("a created activity's render and answer records are stored, bound to the exact rendering version it published", async () => {
  const render = expected("render")
  const answer = expected("answers")
  const result = await create()
  expect(result.error).toBeUndefined()
  expect(result).toMatchObject({ ok: true, version: expect.any(Number) })
  // Sanity: the independently captured records describe the bytes actually sent.
  expect(logged.map((entry) => entry.promptName).sort()).toEqual(["answers", "render"])

  const telemetryOnly = logged.some((entry) => JSON.stringify(entry).includes(render.revision))
  const bound = (record: typeof render) => storedWith(record).filter((row) =>
    (row.node === "web-rendering" && row.itemId === "pg001" && row.version === result.version)
    || row.data.includes(`"renderingVersion":${result.version}`))
  expect({ telemetryOnly, render: bound(render).length > 0, answer: bound(answer).length > 0 })
    .toEqual({ telemetryOnly: expect.any(Boolean), render: true, answer: true })
})

it("a publication refused because the page changed mid-render stores no record", async () => {
  const render = expected("render")
  onFirstCall = () => storage.putNodeData("web-rendering", "pg001", { sections: [rendered("pg001_sec001", "own", "Edited meanwhile")] })
  const result = await create()
  expect(result).toMatchObject({ ok: false, error: expect.stringContaining("Page changed") })
  expect(storedWith(render)).toEqual([])
  expect(storedWith(expected("answers"))).toEqual([])
})
