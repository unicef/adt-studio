/**
 * SPEC-0011 AC-12 (#1367), O1: an assistant-created activity's captured prompt
 * inputs are stored as the server-owned `SectionRendering.promptInputs` of the
 * entry it generated, in the same `web-rendering` version, and read through the
 * existing version reader. Only that guarded generated publication attaches it.
 * A later edit is not described by it, a client cannot supply it, and
 * historical versions keep it. Provider traffic is a stubbed `fetch` (an
 * `ollama:` model, so no key or paid call); the book is a temp fixture.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { createBookTools } from "@adt/agents"
import { captureTaskPromptInput } from "@adt/llm"
import { LEGACY_PROMPT_PRECEDENCE, reconcileActivityIds, storyboardSectionOutputSignature } from "@adt/pipeline"
import { DEFAULT_BASE_PROMPT_MODEL_ID, type SectionRendering } from "@adt/types"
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
const HTML = `<div id="content"><section data-section-id="pg001_sec002" data-section-type="activity_open_ended_answer"><p data-id="new-question" class="adt-body">New question</p><textarea data-id="activity_gen_input1" aria-label="Answer"></textarea></section></div>`
const completion = (content: unknown) => Response.json({ id: "t", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-agent-prompt-provenance-"))
  promptsDir = path.join(root, "prompts-root")
  fs.mkdirSync(promptsDir)
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, [
    "role_types: {}", "structure_types: {}", "default_model: ollama:tinyllama",
    "default_render_strategy: activity",
    "render_strategies:", "  activity:", "    render_type: activity", "    config:",
    "      prompt: render", "      answer_prompt: answers", "      max_retries: 0", "",
  ].join("\n"))
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), RENDER)
  fs.writeFileSync(path.join(promptsDir, "answers.liquid"), ANSWERS)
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
  name, task: "render_strategies.activity",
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

it("the created entry's captured render and answer inputs are read back from the exact version its guarded publication wrote", async () => {
  const render = expected("render")
  const answer = expected("answers")
  const result = await create()
  expect(result.error).toBeUndefined()
  expect(result).toMatchObject({ ok: true, version: expect.any(Number) })

  const [latest, previous] = await versions()
  expect(latest.version).toBe(result.version)
  const created = generatedEntry(latest)!
  expect(created.promptInputs).toEqual({ render, answer, output: digest(created) })
  // An assistant creation remains authored content (SPEC-0002 :706); the record changes no classification.
  expect(latest.storyboardClassification).toBe("manual")
  expect(latest.data.sections.find((section) => section.sectionId === "pg001_sec001")!.promptInputs).toBeUndefined()
  expect(records([previous])).toEqual([])
})

it("a publication refused because the page changed mid-render writes no version and stores no record", async () => {
  onFirstCall = () => { const db = store(); db.putNodeData("web-rendering", "pg001", { sections: [entry("pg001_sec001", "own", "Edited meanwhile")] }); db.close() }
  const result = await create()
  expect(result).toMatchObject({ ok: false, error: expect.stringContaining("Page changed") })
  const list = await versions()
  expect(list.map((version) => version.version)).toEqual([2, 1])
  expect(records(list)).toEqual([])
})

it("a later assistant edit of the generated entry is not described by its record, which its generated version keeps", async () => {
  const created = await create()
  const generatedBefore = (await versions())[0]
  const edited = await tool("updateSection", { pageId: "pg001", sectionIndex: 1, html: '<section data-section-id="pg001_sec002" data-section-type="activity_open_ended_answer"><p data-id="new-question" class="adt-body">Edited question</p><textarea data-id="activity_gen_input1" aria-label="Answer"></textarea></section>', reasoning: "edit", activityAnswers: null })
  expect(edited).toMatchObject({ ok: true })
  const list = await versions()
  expect(list[0].version).toBe(edited.version)
  expect(records(list)).toEqual([{ version: created.version, sectionId: "pg001_sec002" }])
  expect(list.find((version) => version.version === created.version)).toEqual(generatedBefore)
})

it("an editor save that echoes the stored rendering, record included, is a no-op", async () => {
  const created = await create()
  const [latest] = await versions()
  expect(await saveRendering(latest.data.sections)).toBe(created.version)
  // A content-only transport without the server-owned record is the same content.
  expect(await saveRendering(latest.data.sections.map(({ promptInputs: _record, ...section }) => section))).toBe(created.version)
  expect((await versions())[0].version).toBe(created.version)
})

it("an editor edit of a sibling entry writes a version without the record; the generated version keeps it", async () => {
  const created = await create()
  const [generated] = await versions()
  const version = await saveRendering(generated.data.sections.map((section) => section.sectionId === "pg001_sec001"
    ? { ...section, html: section.html.replace("Original question", "Reworded question") } : section))
  const list = await versions()
  expect(list[0].version).toBe(version)
  expect(generatedEntry(list[0])!.html).toBe(generatedEntry(generated)!.html)
  expect(records(list)).toEqual([{ version: created.version, sectionId: "pg001_sec002" }])
  expect(list.find((entry) => entry.version === created.version)).toEqual(generated)
})

it("an editor save cannot supply a record, and an edited entry does not keep an inherited one", async () => {
  const created = await create()
  const [latest] = await versions()
  const record = generatedEntry(latest)!.promptInputs!
  // Forgery: a record (with a self-consistent digest) on an entry no generated publication wrote.
  const original = latest.data.sections.find((section) => section.sectionId === "pg001_sec001")!
  const forgedOriginal = { ...original, html: original.html.replace("Original question", "Reworded question") }
  // Edit: the generated entry's content changes while the client echoes its record.
  const created2 = generatedEntry(latest)!
  const editedGenerated = { ...created2, html: created2.html.replace("New question", "Edited question") }
  const version = await saveRendering([{ ...forgedOriginal, promptInputs: { ...record, output: digest(forgedOriginal) } }, editedGenerated])
  expect(version).toBeGreaterThan(created.version!)
  expect(records(await versions())).toEqual([{ version: created.version, sectionId: "pg001_sec002" }])
})

it("a book-wide font rewrite of the generated entry drops its record; the generated version keeps it, and an unchanged re-apply writes nothing", async () => {
  const created = await create()
  const [generated] = await versions()
  const apply = () => createFontRoutes(root, promptsDir, configPath).request(`/books/${label}/fonts/apply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scope: "paragraph", font: { kind: "reflowable", id: "lexend" } }) })
  const response = await apply()
  expect(response.status, await response.clone().text()).toBe(200)
  const list = await versions()
  expect(list[0].version).toBe(created.version! + 1)
  expect(generatedEntry(list[0])!.html).not.toBe(generatedEntry(generated)!.html)
  expect(records(list)).toEqual([{ version: created.version, sectionId: "pg001_sec002" }])
  expect(list.find((version) => version.version === created.version)).toEqual(generated)
  expect((await apply()).status).toBe(200)
  expect((await versions())[0].version).toBe(created.version! + 1)
})

it("catalog ID reconciliation that rewrites the generated entry drops its record and keeps history; with nothing to rewrite it writes nothing", async () => {
  const created = await create()
  const [generated] = await versions()
  const legacy = { ...generated.data, sections: generated.data.sections.map((section) => section.sectionId === "pg001_sec002"
    ? { ...section, html: section.html.replace(/<textarea data-id="[^"]*"/, '<textarea data-id="activity_gen_legacy1"') } : section) }
  // A stored entry still carrying unscoped legacy activity IDs, with its record, as reconciliation finds it.
  const db = store()
  try {
    db.putNodeData("web-rendering", "pg001", legacy)
    const seeded = db.getLatestNodeData("web-rendering", "pg001")!.version
    reconcileActivityIds(db, "pg001")
    const reconciled = db.getLatestNodeData("web-rendering", "pg001")!
    expect(reconciled.version).toBe(seeded + 1)
    const entry = (reconciled.data as { sections: SectionRendering[] }).sections.find((section) => section.sectionId === "pg001_sec002")!
    expect(entry.html).not.toBe(legacy.sections.find((section) => section.sectionId === "pg001_sec002")!.html)
    expect(entry.promptInputs).toBeUndefined()
    reconcileActivityIds(db, "pg001")
    expect(db.getLatestNodeData("web-rendering", "pg001")!.version).toBe(seeded + 1)
  } finally { db.close() }
  expect((await versions()).find((version) => version.version === created.version)).toEqual(generated)
})
