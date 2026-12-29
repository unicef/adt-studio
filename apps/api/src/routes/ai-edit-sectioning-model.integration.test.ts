/**
 * SPEC-0011 (#1367) C3, #1304 item 2: the AI section edit and its verification
 * pass both run with the Sectioning task's model and effort.
 *
 * Real pages route → aiEditSection → real LLM client and prompt engine. The
 * provider is a stubbed global `fetch` answering the OpenAI Responses API with
 * a fake key, so no network or paid call happens. Only the Playwright
 * screenshot renderer is replaced (as page-edit-service.test.ts does) so the
 * verify pass is reached.
 *
 * Contract: SPEC-0011-prompt-persistence.md "`html_edit_verify` uses editing
 * model and effort, with default-install and divergent task/default fixtures".
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import { PIPELINE, PageSectioningOutput } from "@adt/types"
import { createPageRoutes } from "./pages.js"
import { errorHandler } from "../middleware/error-handler.js"

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
vi.mock("@adt/pipeline", async (original) => ({
  ...(await original<typeof import("@adt/pipeline")>()),
  createScreenshotRenderer: async () => ({ screenshot: async () => PNG, close: async () => {} }),
  buildScreenshotHtml: async () => "<html></html>",
}))

const label = "ai-edit-sectioning-model"
const KEY = "sk-fixture-offline"
const LUNA = "openai:gpt-6-luna"
const SOL = "openai:gpt-6.1-sol"
let root: string, booksDir: string, promptsDir: string, configPath: string, webAssetsDir: string
type Sent = { kind: string; marker: string; model: string; effort: string | null }
let sent: Sent[]

function writePrompt(relative: string, body: string) {
  const file = path.join(promptsDir, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `{% chat role: "user" %}${body}{% endchat %}`)
}

/** Base and Luna-variant edit/verify templates, each with a unique marker; no Sol variant. */
function writeEditPrompts() {
  for (const [variant, folder] of [["BASE", ""], ["LUNA", "openai_gpt_6_luna/"]] as const) {
    writePrompt(`${folder}html_edit.liquid`, `KIND=edit MARKER=EDIT-${variant}`)
    writePrompt(`${folder}html_edit_verify.liquid`, `KIND=verify MARKER=VERIFY-${variant}`)
  }
}

function writeConfig(lines: string[]) {
  fs.writeFileSync(configPath, [
    "role_types:\n  text: Text",
    "structure_types:\n  group: Group",
    "section_types:\n  text: Text section",
    "concurrency: 1",
    ...lines,
  ].join("\n") + "\n")
}

function seedBook() {
  const db = createBookStorage(label, booksDir)
  try {
    db.putNodeData("metadata", "book", { language_code: "en" })
    db.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "Hello world", images: [],
      positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 },
      pageImage: { pageId: "pg001", imageId: "pg001_page", buffer: Buffer.from("px"), hash: "px", width: 100, height: 100, format: "png" } } as never)
    db.putNodeData("image-filtering", "pg001", { images: [] })
    db.putNodeData("book-outline", "book", { reasoning: "", entries: [], styleClusters: [] })
    for (const step of PIPELINE.find((stage) => stage.name === "extract")!.steps) db.markStepCompleted(step.name)
    db.putNodeData("page-sectioning", "pg001", PageSectioningOutput.parse({ reasoning: "", sections: [{
      sectionId: "pg001_sec001", sectionType: "text", pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black",
      nodes: [{ nodeId: "pg001_t1", role: "text", text: "Hello world", isPruned: false }] }] }))
    db.putNodeData("web-rendering", "pg001", { sections: [{ sectionIndex: 0, sectionId: "pg001_sec001", sectionType: "text", reasoning: "",
      html: '<section data-section-id="pg001_sec001"><p data-id="pg001_t1">Hello world</p></section>' }] })
    fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), "editing_language: en\noutput_languages: [en]\n")
  } finally { db.close() }
  writeSectioningLifecycle(path.join(booksDir, label), "page", true)
}

function reply(text: string) {
  return Response.json({ id: "resp_fixture", model: "fixture", status: "completed",
    output: [{ type: "message", id: "msg_1", role: "assistant", phase: "final_answer", content: [{ type: "output_text", text }] }],
    usage: { input_tokens: 1, output_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } })
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-ai-edit-model-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  webAssetsDir = path.join(root, "web-assets")
  configPath = path.join(root, "config.yaml")
  for (const dir of [booksDir, promptsDir, webAssetsDir]) fs.mkdirSync(dir)
  writeEditPrompts()
  sent = []
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (url, request) => {
    expect(String(url)).toBe("https://api.openai.com/v1/responses")
    const body = JSON.parse(String(request?.body)) as { model: string; reasoning?: { effort?: string }; input: unknown }
    const text = JSON.stringify(body.input)
    const kind = /KIND=(\w+)/.exec(text)?.[1] ?? "unknown"
    sent.push({ kind, marker: /MARKER=([A-Z-]+)/.exec(text)?.[1] ?? "none", model: `openai:${body.model}`, effort: body.reasoning?.effort ?? null })
    if (kind === "edit") return reply(JSON.stringify({ reasoning: "edited", feasible: true, unsupported_reason: "",
      content: '<section data-section-id="pg001_sec001"><p data-id="pg001_t1">Hello there</p></section>' }))
    if (kind === "verify") return reply(JSON.stringify({ applied: true, reason: "applied" }))
    throw new Error(`Unexpected provider request: ${text.slice(0, 200)}`)
  }))
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

async function runAiEdit() {
  const app = new Hono()
  app.onError(errorHandler)
  app.route("/", createPageRoutes(booksDir, promptsDir, webAssetsDir, configPath))
  const db = createBookStorage(label, booksDir)
  const baseVersion = db.getCurrentNodeVersion("page-sectioning", "pg001") ?? 0
  const renderingBaseVersion = db.getSelectedNodeVersion("web-rendering", "pg001") ?? 0
  db.close()
  const response = await app.request(`/books/${label}/pages/pg001/sections/0/ai-edit`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-OpenAI-Key": KEY },
    body: JSON.stringify({ instruction: "Say hello there", baseVersion, renderingBaseVersion }),
  })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(await response.json()).toMatchObject({ status: "applied", verification: { applied: true } })
  return sent
}

describe("AC-4/12 #1304 item 2: AI edit verification uses the Sectioning model and effort", () => {
  it("task model and effort differ from default_model: edit and verify both use the task's model, effort and variant", async () => {
    writeConfig([`default_model: "${SOL}"`, "page_sectioning:", "  mode: page", `  model: "${LUNA}"`, "  reasoning_effort: high", "  max_refinements: 0", "  max_retries: 0"])
    seedBook()
    expect(await runAiEdit()).toEqual([
      { kind: "edit", marker: "EDIT-LUNA", model: LUNA, effort: "high" },
      { kind: "verify", marker: "VERIFY-LUNA", model: LUNA, effort: "high" },
    ])
  })

  it("no task model or task effort: edit and verify both fall back to default_model and default_reasoning_effort", async () => {
    writeConfig([`default_model: "${LUNA}"`, "default_reasoning_effort: high", "page_sectioning:", "  mode: page", "  max_refinements: 0", "  max_retries: 0"])
    seedBook()
    expect(await runAiEdit()).toEqual([
      { kind: "edit", marker: "EDIT-LUNA", model: LUNA, effort: "high" },
      { kind: "verify", marker: "VERIFY-LUNA", model: LUNA, effort: "high" },
    ])
  })

  it("shipped-config shape (Sol default, Sol Sectioning pin at medium): verify keeps Sol and uses the pinned medium effort", async () => {
    writeConfig([`default_model: "${SOL}"`, "page_sectioning:", "  mode: page", `  model: "${SOL}"`, "  reasoning_effort: medium", "  max_refinements: 0", "  max_retries: 0"])
    seedBook()
    expect(await runAiEdit()).toEqual([
      { kind: "edit", marker: "EDIT-BASE", model: SOL, effort: "medium" },
      { kind: "verify", marker: "VERIFY-BASE", model: SOL, effort: "medium" },
    ])
  })
})
