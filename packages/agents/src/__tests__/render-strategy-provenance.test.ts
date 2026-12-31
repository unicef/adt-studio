/**
 * SPEC-0011 C1/C3 AC-12 (#1367): the agent's synthetic activity renderer
 * captures each phase's prompt with its provenance record, under the API's
 * render-strategy task identity (`render_strategies.<name>`), and the record
 * describes exactly the bytes that reached the transport. Provider traffic is
 * a stubbed `fetch` (an `ollama:` model, so no key or paid call); books and
 * prompt roots are temp fixtures.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createBookStorage, type Storage } from "@adt/storage"
import { captureTaskPromptInput } from "@adt/llm"
import { DEFAULT_BASE_PROMPT_MODEL_ID, DEFAULT_LLM_MODEL_ID } from "@adt/types"
import { renderSyntheticActivity } from "../tools/render-section.js"

const label = "strategy-provenance"
const SECTION_ID = "pg001_sec002"
const SECTION_TYPE = "activity_custom"
const TASK = "render_strategies.custom_activity"
const transport = vi.fn<typeof fetch>()
let root: string
let booksDir: string
let promptsDir: string
let configPath: string
let storage: Storage
let sent: Array<{ model: string; text: string }>

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
const TEMPLATE = (marker: string) => `{% chat role: "user" %}${marker} {{ section_type }}{% endchat %}`
function writePrompt(dir: string, relative: string, marker: string) {
  const file = path.join(dir, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, TEMPLATE(marker))
  return TEMPLATE(marker)
}
const bookPrompts = () => path.join(booksDir, label, "prompts")

function completion(content: unknown) {
  return Response.json({ id: "t", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
}
const HTML = `<section data-section-type="${SECTION_TYPE}" data-section-id="${SECTION_ID}" aria-label="Activity"><p data-id="pg001_tx900">Text</p><div data-activity-status role="status" aria-live="polite"></div></section>`

function writeConfig(strategyModel: string | null, mapped = true) {
  fs.writeFileSync(configPath, [
    "default_model: ollama:default-model",
    "role_types:\n  section_text: Main body text",
    "structure_types:\n  paragraph: Paragraph",
    "render_strategies:",
    "  custom_activity:",
    "    render_type: activity",
    "    config:",
    "      prompt: agent_activity",
    "      answer_prompt: agent_activity_answers",
    ...(strategyModel ? [`      model: ${strategyModel}`] : []),
    "      max_retries: 0",
    ...(mapped ? ["section_render_strategies:", `  ${SECTION_TYPE}: custom_activity`] : []),
    "",
  ].join("\n"))
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-strategy-provenance-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(booksDir)
  fs.mkdirSync(promptsDir)
  storage = createBookStorage(label, booksDir)
  storage.putNodeData("metadata", "book", { language_code: "en" })
  fs.writeFileSync(path.join(booksDir, label, "config.yaml"), "editing_language: en\noutput_languages: [en]\n")
  sent = []
  transport.mockReset()
  transport.mockImplementation(async (_url, request) => {
    const body = JSON.parse(String(request?.body)) as { model: string; messages: Array<{ content: unknown }> }
    const text = body.messages.map((message) => typeof message.content === "string" ? message.content : JSON.stringify(message.content)).join("\n")
    sent.push({ model: body.model, text })
    return text.includes("ANSWERS")
      ? completion({ reasoning: "answers", answers: [{ id: "pg001_tx900", value: true }] })
      : completion({ reasoning: "render", content: HTML })
  })
  vi.stubGlobal("fetch", transport)
})
afterEach(() => { vi.unstubAllGlobals(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })

const render = (sectionType = SECTION_TYPE) => renderSyntheticActivity({
  storage, bookLabel: label, booksDir, promptsDir, configPath,
  anchorPageId: "pg001", sectionIndex: 1, sectionId: SECTION_ID, sectionType,
  nodes: [{ nodeId: "pg001_tx900", isPruned: false, role: "section_text", text: "Text" }],
  credentials: {},
})
type Result = Awaited<ReturnType<typeof render>> & { promptInputs?: unknown }

describe("renderSyntheticActivity — render-strategy prompt provenance (SPEC-0011 AC-12)", () => {
  it("records each phase's captured input under the strategy's task identity, bound to the bytes the transport received", async () => {
    writeConfig("ollama:activity-model")
    writePrompt(promptsDir, "agent_activity.liquid", "GLOBAL-RENDER")
    writePrompt(promptsDir, "agent_activity_answers.liquid", "GLOBAL-ANSWERS")
    const renderBytes = writePrompt(bookPrompts(), "ollama_activity_model/agent_activity.liquid", "BOOK-VARIANT-RENDER")
    const answerBytes = writePrompt(bookPrompts(), "ollama_activity_model/agent_activity_answers.liquid", "BOOK-VARIANT-ANSWERS")

    const result = await render() as Result
    expect(sent.map((call) => call.model)).toEqual(["activity-model", "activity-model"])
    expect(sent[0].text).toContain("BOOK-VARIANT-RENDER")
    expect(sent[1].text).toContain("BOOK-VARIANT-ANSWERS")
    expect(result.rendering).toMatchObject({ html: HTML, activityAnswers: { pg001_tx900: true } })
    const model = { effective: "ollama:activity-model", source: { kind: "own" }, promptModelId: "ollama:activity-model" }
    expect(result.promptInputs).toMatchObject({
      render: {
        name: "agent_activity", task: TASK, model, precedence: "legacy", namespace: { status: "not-observed" },
        selection: { kind: "legacy-file", tier: "book", sourceId: "0:ollama_activity_model/agent_activity.liquid", version: null },
        content: { sha256: sha(renderBytes) }, provenance: { shippedBase: { status: "unknown" } },
      },
      answer: {
        name: "agent_activity_answers", task: TASK, model,
        selection: { kind: "legacy-file", tier: "book", sourceId: "0:ollama_activity_model/agent_activity_answers.liquid" },
        content: { sha256: sha(answerBytes) },
      },
    })
  })

  it("a strategy without its own model records the default model as the source", async () => {
    writeConfig(null)
    const renderBytes = writePrompt(promptsDir, "agent_activity.liquid", "GLOBAL-RENDER")
    writePrompt(promptsDir, "agent_activity_answers.liquid", "GLOBAL-ANSWERS")

    const result = await render() as Result
    expect(sent.map((call) => call.model)).toEqual(["default-model", "default-model"])
    expect(result.promptInputs).toMatchObject({
      render: { task: TASK, model: { effective: "ollama:default-model", source: { kind: "default" } },
        selection: { tier: "prompts-dir", sourceId: "1:agent_activity.liquid" }, content: { sha256: sha(renderBytes) } },
      answer: { task: TASK, model: { effective: "ollama:default-model", source: { kind: "default" } } },
    })
  })

  it("a section no strategy is selected for renders with the hard defaults and records them under the web-rendering task and the configured default model", async () => {
    writeConfig("ollama:activity-model", false)
    writePrompt(promptsDir, "web_generation_html.liquid", "HARD-DEFAULT-RENDER")

    const result = await render() as Result
    // One hard-default call, under the book's default model: the unmapped strategy's model is not used.
    expect(DEFAULT_LLM_MODEL_ID).not.toBe("ollama:default-model")
    expect(sent.map((call) => call.model)).toEqual(["default-model"])
    expect(sent[0].text).toContain("HARD-DEFAULT-RENDER")
    // The record is the shared producer's capture of the same bytes, computed independently.
    const expected = captureTaskPromptInput({
      name: "web_generation_html", task: "web-rendering", model: { effective: "ollama:default-model", source: { kind: "default" } },
      basePromptModelId: DEFAULT_BASE_PROMPT_MODEL_ID, roots: { book: bookPrompts(), prompts: promptsDir }, precedence: { mode: "legacy" },
    }).input
    expect(result.promptInputs).toEqual({ render: expected })
    expect(expected).toMatchObject({
      task: "web-rendering", model: { effective: "ollama:default-model", source: { kind: "default" }, promptModelId: "ollama:default-model" },
      selection: { kind: "legacy-file", tier: "prompts-dir", sourceId: "1:web_generation_html.liquid" },
      content: { sha256: sha(TEMPLATE("HARD-DEFAULT-RENDER")) },
    })
  })

  it("the shared producer accepts the strategy identity under legacy precedence only", () => {
    writePrompt(promptsDir, "agent_activity.liquid", "GLOBAL-RENDER")
    const request = (precedence: { mode: "legacy" } | { mode: "namespace"; bookRootId: string }) => () => captureTaskPromptInput({
      name: "agent_activity", task: TASK, model: { effective: "ollama:default-model", source: { kind: "default" } },
      basePromptModelId: DEFAULT_BASE_PROMPT_MODEL_ID, roots: { book: bookPrompts(), prompts: promptsDir }, precedence,
    })
    expect(request({ mode: "legacy" })().input).toMatchObject({ task: TASK, name: "agent_activity" })
    expect(request({ mode: "namespace", bookRootId: "book-root" })).toThrow(/render-strategy tasks use legacy precedence/)
  })
})
