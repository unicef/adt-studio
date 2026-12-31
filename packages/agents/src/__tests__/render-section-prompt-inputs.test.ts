/**
 * SPEC-0011 C3 (#1367): the agent's synthetic activity renderer renders the
 * prompts captured at its admission, through the real renderer and LLM client.
 * Provider traffic is a stubbed `fetch` (an `ollama:` model, so no key or paid
 * call); books and prompt roots are temp fixtures.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createBookStorage, type Storage } from "@adt/storage"
import { renderSyntheticActivity } from "../tools/render-section.js"

const label = "agent-render-inputs"
const SECTION_ID = "pg001_sec002"
const SECTION_TYPE = "activity_custom"
const transport = vi.fn<typeof fetch>()
let root: string
let booksDir: string
let promptsDir: string
let configPath: string
let storage: Storage
let sent: Array<{ model: string; text: string }>
let onSend: ((index: number) => void) | null

const TEMPLATE = (marker: string) => `{% chat role: "user" %}${marker} {{ section_type }}{% endchat %}`

function writePrompt(dir: string, relative: string, marker: string) {
  const file = path.join(dir, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, TEMPLATE(marker))
  return file
}
const bookPrompts = () => path.join(booksDir, label, "prompts")

function completion(content: unknown) {
  return Response.json({ id: "t", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
}
const HTML = `<section data-section-type="${SECTION_TYPE}" data-section-id="${SECTION_ID}" aria-label="Activity"><p data-id="pg001_tx900">Text</p><div data-activity-status role="status" aria-live="polite"></div></section>`
const rendered = () => completion({ reasoning: "render", content: HTML })
const answered = () => completion({ reasoning: "answers", answers: [{ id: "pg001_tx900", value: true }] })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-agent-render-inputs-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(booksDir)
  fs.mkdirSync(promptsDir)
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
    "      model: ollama:activity-model",
    "      max_retries: 0",
    "section_render_strategies:",
    `  ${SECTION_TYPE}: custom_activity`,
    "",
  ].join("\n"))
  storage = createBookStorage(label, booksDir)
  storage.putNodeData("metadata", "book", { language_code: "en" })
  fs.writeFileSync(path.join(booksDir, label, "config.yaml"), "editing_language: en\noutput_languages: [en]\n")
  sent = []
  onSend = null
  transport.mockReset()
  transport.mockImplementation(async (_url, request) => {
    const body = JSON.parse(String(request?.body)) as { model: string; messages: Array<{ content: unknown }> }
    const text = body.messages.map((message) => typeof message.content === "string" ? message.content : JSON.stringify(message.content)).join("\n")
    const index = sent.length
    sent.push({ model: body.model, text })
    onSend?.(index)
    return text.includes("ANSWERS") ? answered() : rendered()
  })
  vi.stubGlobal("fetch", transport)
})
afterEach(() => { vi.unstubAllGlobals(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })

const render = () => renderSyntheticActivity({
  storage, bookLabel: label, booksDir, promptsDir, configPath,
  anchorPageId: "pg001", sectionIndex: 1, sectionId: SECTION_ID, sectionType: SECTION_TYPE,
  nodes: [{ nodeId: "pg001_tx900", isPruned: false, role: "section_text", text: "Text" }],
  credentials: {},
})

/** Every path and byte under the prompt roots (the book's DB and LLM cache are written as before). */
function promptTree(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const dir of [promptsDir, bookPrompts()]) {
    if (!fs.existsSync(dir)) continue
    for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
      const file = path.join(entry.parentPath, entry.name)
      out[path.relative(root, file)] = entry.isFile() ? fs.readFileSync(file, "utf8") : "<dir>"
    }
  }
  return out
}

describe("renderSyntheticActivity — captured render and answer prompts (SPEC-0011 C3)", () => {
  it("renders both phases with the strategy model's legacy model-first winners and returns the rendering", async () => {
    writePrompt(promptsDir, "agent_activity.liquid", "GLOBAL-RENDER")
    writePrompt(promptsDir, "agent_activity_answers.liquid", "GLOBAL-ANSWERS")
    writePrompt(promptsDir, "ollama_default_model/agent_activity.liquid", "GLOBAL-DEFAULT-RENDER")
    writePrompt(bookPrompts(), "ollama_activity_model/agent_activity.liquid", "BOOK-VARIANT-RENDER")
    writePrompt(bookPrompts(), "ollama_activity_model/agent_activity_answers.liquid", "BOOK-VARIANT-ANSWERS")
    const files = promptTree()

    const { section, rendering } = await render()
    expect(sent.map((call) => call.model)).toEqual(["activity-model", "activity-model"])
    expect(sent[0].text).toContain(`BOOK-VARIANT-RENDER ${SECTION_TYPE}`)
    expect(sent[1].text).toContain(`BOOK-VARIANT-ANSWERS ${SECTION_TYPE}`)
    expect(section).toMatchObject({ sectionId: SECTION_ID, sectionType: SECTION_TYPE })
    expect(rendering).toMatchObject({ sectionId: SECTION_ID, sectionType: SECTION_TYPE, html: HTML, activityAnswers: { pg001_tx900: true }, activityReasoning: "answers" })
    expect(promptTree()).toEqual(files)
  })

  it("an answer prompt edited during the render call is not seen by that operation; the next admission sends the edit", async () => {
    writePrompt(promptsDir, "agent_activity.liquid", "RENDER")
    const answers = writePrompt(promptsDir, "agent_activity_answers.liquid", "ORIGINAL-ANSWERS")
    onSend = (index) => { if (index === 0) fs.writeFileSync(answers, TEMPLATE("EDITED-ANSWERS")) }

    await render()
    expect(sent).toHaveLength(2)
    expect(sent[1].text).toContain("ORIGINAL-ANSWERS")
    expect(sent[1].text).not.toContain("EDITED-ANSWERS")

    // The unchanged render prompt is served from the normal LLM cache, so only
    // the answer call reaches the transport.
    onSend = null
    sent = []
    await render()
    expect(sent.at(-1)?.text).toContain("EDITED-ANSWERS")
  })

  it("a missing answer prompt is reported as missing before any provider call", async () => {
    writePrompt(promptsDir, "agent_activity.liquid", "RENDER")
    const failure = await render().then(() => null, (error: unknown) => error as { code?: string; prompt?: string; reason?: string })
    expect({ calls: transport.mock.calls.length, code: failure?.code, prompt: failure?.prompt, reason: failure?.reason })
      .toEqual({ calls: 0, code: "PROMPT_INPUT_UNAVAILABLE", prompt: "agent_activity_answers", reason: "missing" })
  })

  it("an unreadable answer prompt is reported as unreadable, naming the requested prompts and no host path, before any provider call", async () => {
    writePrompt(promptsDir, "agent_activity.liquid", "RENDER")
    fs.mkdirSync(path.join(promptsDir, "agent_activity_answers.liquid"))
    const failure = await render().then(() => null, (error: unknown) => error as { code?: string; prompt?: string; reason?: string; message?: string; cause?: unknown })
    expect({ calls: transport.mock.calls.length, code: failure?.code, prompt: failure?.prompt, reason: failure?.reason, hasCause: failure?.cause instanceof Error })
      .toEqual({ calls: 0, code: "PROMPT_INPUT_UNAVAILABLE", prompt: "agent_activity, agent_activity_answers", reason: "unreadable", hasCause: true })
    expect(failure?.message).not.toContain(root)
    expect(failure?.message).not.toContain(path.sep + "prompts")
  })

  it("an answer prompt whose literal include no root provides is reported as missing before any provider call", async () => {
    writePrompt(promptsDir, "agent_activity.liquid", "RENDER")
    fs.writeFileSync(path.join(promptsDir, "agent_activity_answers.liquid"), `{% chat role: "user" %}{% include "_does_not_exist" %}ANSWERS{% endchat %}`)
    const failure = await render().then(() => null, (error: unknown) => error as { code?: string; prompt?: string; reason?: string; message?: string })
    expect({ calls: transport.mock.calls.length, code: failure?.code, prompt: failure?.prompt, reason: failure?.reason })
      .toEqual({ calls: 0, code: "PROMPT_INPUT_UNAVAILABLE", prompt: "_does_not_exist", reason: "missing" })
    expect(failure?.message).not.toContain(root)
  })
})
