// SPEC-0001 B6 (#1205) whole-document glossary reuse, through the real run
// route and worker. Only the provider adapter is replaced by an offline
// recorder; collection, batching, generation, merge, identity, C1 and storage
// are real.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { GLOSSARY_BATCH_MAX_TOKENS, runFullPipeline, withSourceGenerationTracking } from "@adt/pipeline"
import { GLOSSARY_GENERATION_EVIDENCE_NODE, type GlossaryItem, type GlossaryOutput } from "@adt/types"
import type { LlmLogEntry } from "@adt/llm"
import { createGlossaryRoutes } from "./glossary.js"
import { createStageRoutes } from "./stages.js"
import { createDebugRoutes } from "./debug.js"
import { createPageRoutes } from "./pages.js"
import { createPromptRoutes } from "./prompts.js"
import { createPresetRoutes } from "./presets.js"
import { createStageRunner } from "../services/stage-runner.js"
import { createStageService } from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { bookWriterMiddleware } from "../middleware/book-writer.js"
import { errorHandler } from "../middleware/error-handler.js"

type Request = { maxTokens?: number; context: { pages: Array<{ pageNumber: number; text: string }>; excluded_words: string[] } }
const { generateObject } = vi.hoisted(() => ({ generateObject: vi.fn() }))
vi.mock("@adt/llm", async (original) => ({
  ...await original<typeof import("@adt/llm")>(),
  createLLMModel: (options: { modelId: string; promptEngine?: { renderPrompt: (name: string, context: object, opts: { modelId: string }) => Promise<unknown> }; onLog?: (entry: LlmLogEntry) => void }) => ({
    generateObject: async (request: Request & { prompt: string }) => {
      // The second argument exposes the admitted operation: its model and a
      // render through the engine the run was given (rendered only on demand).
      const result = await generateObject(request, { modelId: options.modelId, render: () => options.promptEngine!.renderPrompt(request.prompt, request.context, { modelId: options.modelId }) })
      options.onLog?.({ requestId: `r${generateObject.mock.calls.length}`, timestamp: new Date().toISOString(), taskType: "glossary",
        promptName: request.prompt, modelId: options.modelId, cacheHit: false, success: true, errorCount: 0, attempt: 0, durationMs: 1, messages: [] })
      return result
    },
  }),
}))

// The supported DAG executor, run directly: scheduling and extraction admission
// are stubbed (as in the TOC reuse test). No CLI resume is claimed.
vi.mock("../../../../packages/pipeline/dist/dag.js", async (actual) => ({ ...await actual<object>(),
  runPipelineDAG: async (executors: Map<string, (p: unknown) => Promise<void>>, progress: unknown) => { await executors.get("glossary")!(progress); return { status: "completed" } } }))
vi.mock("../../../../packages/pipeline/dist/extraction-admission.js", async (actual) => ({ ...await actual<object>(), prepareExtractionAdmission: () => ({ outcome: "fresh" }) }))

let root: string, app: Hono, configPath: string
let bus: ReturnType<typeof createBookEventBus>
const label = "glossary-reuse"
const prompts = path.resolve("prompts"), assets = path.resolve("assets/adt")
const baseConfig = "default_model: ollama:tinyllama\nediting_language: en\nrole_types:\n  section_text: Text\nstructure_types: {}\n"
const book = () => createBookStorage(label, root)
function current(): { version: number; data: GlossaryOutput } {
  const db = book()
  try { const row = db.getLatestNodeData("glossary", "book")!; return { version: row.version, data: row.data as GlossaryOutput } }
  finally { db.close() }
}
function versions() { const db = book(); try { return db.getAllNodeVersions("glossary", "book").length } finally { db.close() } }
function evidenceWrites() { const db = book(); try { return db.getAllNodeVersions(GLOSSARY_GENERATION_EVIDENCE_NODE, "book").length } finally { db.close() } }
function sourceState() { const db = book(); try { return db.getLatestNodeData("source-generation-state", "glossary")?.data } finally { db.close() } }
function setConfig(extra: string) { fs.writeFileSync(configPath, baseConfig + extra) }
function putGlossary(items: GlossaryItem[]) { const db = book(); try { return db.putNodeData("glossary", "book", { items, pageCount: 2, generatedAt: "fixture" }) } finally { db.close() } }
type LlmLogs = { logs: Array<{ data: { cacheHit?: boolean } }> }
async function json<T>(url: string): Promise<T> { const response = await app.request(`/books/${label}/${url}`); expect(response.status, await response.clone().text()).toBe(200); return response.json() as Promise<T> }
/** Save through the real PUT route with its version and identity guards. */
async function save(edit: (items: GlossaryItem[]) => GlossaryItem[]) {
  const loaded = await json<GlossaryOutput & { version: number }>("glossary")
  const response = await send("glossary", { ...loaded, items: edit(loaded.items) })
  expect(response.status, await response.clone().text()).toBe(200)
}
async function runDag() {
  const pdfPath = path.join(root, "fixture.pdf")
  fs.writeFileSync(pdfPath, "stub; extraction is not exercised by this executor probe")
  await runFullPipeline({ label, booksRoot: root, pdfPath, promptsDir: prompts, templatesDir: path.resolve("templates"), configPath }, { emit() {} })
}
function send(url: string, body: unknown, method = "PUT") {
  return app.request(`/books/${label}/${url}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
}
async function run() {
  let done: { status: string; error?: string } | undefined
  const dispose = bus.addListener(label, (event) => {
    if (event.type === "stage-run-complete") done = { status: "completed" }
    if (event.type === "stage-run-error") done = { status: "failed", error: event.error }
    if (event.type === "stage-run-cancelled") done = { status: "cancelled" }
  })
  try {
    const response = await send("stages/run", { fromStage: "glossary", toStage: "glossary" }, "POST")
    expect(response.status, await response.clone().text()).toBe(200)
    await vi.waitFor(() => expect(done).toBeDefined(), { timeout: 5000 })
    return done!
  } finally { dispose() }
}
const pageId = (n: number) => `pg00${n}`
function writePage(n: number, text: string) {
  const id = pageId(n)
  const db = book()
  try {
    withSourceGenerationTracking(db, () => {
      db.putNodeData("page-sectioning", id, { source: "ai", reasoning: "", sections: [{ sectionId: `${id}_sec001`, sectionType: "content", backgroundColor: "#fff", textColor: "#000", pageNumber: n, isPruned: false,
        nodes: [{ nodeId: `${id}_t001`, role: "section_text", text, isPruned: false }] }] })
      db.putNodeData("web-rendering", id, { sections: [{ sectionId: `${id}_sec001`, sectionIndex: 0, sectionType: "content", reasoning: "", html: `<p data-id="${id}_t001">${text}</p>` }] })
    })
  } finally { db.close() }
}
function seed(pageCount: number) {
  const db = book()
  try {
    for (let n = 1; n <= pageCount; n++) {
      db.putExtractedPage({ pageId: pageId(n), pageNumber: n, text: "", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 10, renderWidth: 10, renderHeight: 10 }, images: [],
        pageImage: { pageId: pageId(n), imageId: `${pageId(n)}_page`, buffer: Buffer.from("x"), format: "png", hash: `h${n}`, width: 10, height: 10 } })
    }
    db.putNodeData("metadata", "book", { language_code: "en", title: "Fixture" })
  } finally { db.close() }
  for (let n = 1; n <= pageCount; n++) writePage(n, `Lesson ${n} about photosynthesis and cells`)
}
const term = (word: string, extra: Partial<GlossaryItem> = {}): GlossaryItem => ({ word, definition: `${word} meaning`, variations: [], emojis: [], ...extra })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-glossary-reuse-"))
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, baseConfig)
  generateObject.mockReset().mockImplementation(async () => ({
    object: { reasoning: "fixture", items: [term("Cell", { definition: "Generated cell" }), term("Photosynthesis", { definition: "Generated photosynthesis" })] },
  }))
  mount(prompts)
})
function mount(promptsDir: string) {
  bus = createBookEventBus()
  const decisions = createPageErrorDecisions(bus)
  const service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().use("/books/:label/*", bookWriterMiddleware(root))
    .route("/", createGlossaryRoutes(root, promptsDir, configPath))
    .route("/", createDebugRoutes(root, promptsDir, configPath))
    .route("/", createPageRoutes(root, promptsDir, assets, configPath))
    .route("/", createStageRoutes(service, bus, decisions, root, promptsDir, assets, configPath))
    .route("/", createPromptRoutes(promptsDir, root, configPath))
    .route("/", createPresetRoutes(configPath, root))
  app.onError(errorHandler)
}
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

it("AC-29: an unchanged ordinary rerun of an evidenced AI glossary makes no provider request and writes no version", async () => {
  seed(2)
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(1)
  const first = current()
  expect(first.data.items.map((item) => [item.word, item.source])).toEqual([["Cell", "ai"], ["Photosynthesis", "ai"]])

  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(versions()).toBe(1)
  expect(current()).toEqual(first)
  expect(evidenceWrites()).toBe(1)
  // The fingerprinted token limit is the one the batch request sends.
  expect((generateObject.mock.calls[0][0] as Request).maxTokens).toBe(GLOSSARY_BATCH_MAX_TOKENS)
  // The inspectable log shows exactly the one real call; the reuse is no cache hit.
  const logs = await json<LlmLogs>("debug/llm-logs?step=glossary")
  expect(logs.logs).toHaveLength(1)
  expect(logs.logs[0].data.cacheHit).toBe(false)
  // Glossary's C1 rule records the baseline on every successful run.
  expect(sourceState()).toMatchObject({ needsUpdate: false })
})

it("AC-35 / B6.5 item 2: a regenerating run keeps an absent-source term with its ID, text and image, unrelabelled, beside a same-word generated term", async () => {
  seed(2)
  const unknown = term("Photosynthesis", { id: "gl001", definition: "Legacy definition", imageId: "pg001_page" })
  const manual = term("Membrane", { id: "gl002", source: "manual" })
  const db = book()
  db.putNodeData("glossary", "book", { items: [unknown, manual, term("Old", { id: "gl003", source: "ai" })], pageCount: 2, generatedAt: "legacy" })
  db.close()

  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(1)
  const items = current().data.items
  expect(items.find((item) => item.id === "gl001")).toEqual(unknown)
  expect(items.find((item) => item.id === "gl002")).toEqual(manual)
  // The generated same-word term does not replace or duplicate the protected one.
  expect(items.filter((item) => item.word.toLowerCase() === "photosynthesis")).toHaveLength(1)
  expect(items.find((item) => item.word === "Cell")).toMatchObject({ source: "ai", definition: "Generated cell" })
})

it("AC-35: protected terms keep IDs, images and sign-language videos; an unknown pruned term stays unstamped and excluded", async () => {
  seed(2)
  const unknown = term("Photosynthesis", { id: "gl001", imageId: "pg001_page" })
  const prunedUnknown = term("Chlorophyll", { id: "gl002", pruned: true })
  const manual = term("Cell", { id: "gl003", source: "manual", definition: "My cell" })
  putGlossary([unknown, prunedUnknown, manual])
  const db = book()
  db.putSignLanguageVideo("vid-unknown", Buffer.from("a"), "a.mp4", "video/mp4"); db.assignSignLanguageVideo("vid-unknown", "gl001")
  db.putSignLanguageVideo("vid-manual", Buffer.from("b"), "b.mp4", "video/mp4"); db.assignSignLanguageVideo("vid-manual", "gl003")
  db.close()
  generateObject.mockImplementation(async () => ({ object: { reasoning: "", items: [term("Cell"), term("Chlorophyll"), term("Photosynthesis"), term("Stoma")] } }))

  expect(await run()).toEqual({ status: "completed" })
  expect((generateObject.mock.calls[0][0] as Request).context.excluded_words).toEqual(["Chlorophyll"])
  const items = current().data.items
  expect(items.find((item) => item.id === "gl001")).toEqual(unknown)
  expect(items.find((item) => item.id === "gl002")).toEqual(prunedUnknown)
  expect(items.find((item) => item.id === "gl003")).toEqual(manual)
  expect(items.map((item) => item.word).sort()).toEqual(["Cell", "Chlorophyll", "Photosynthesis", "Stoma"])
  const after = book()
  try { expect(Object.fromEntries(after.getSignLanguageVideos().map((video) => [video.videoId, video.sectionId]))).toEqual({ "vid-unknown": "gl001", "vid-manual": "gl003" }) }
  finally { after.close() }
})

it.each([
  ["page text", () => writePage(2, "Lesson 2 about roots"), true],
  ["prompt bytes", () => {
    const dir = path.join(root, label, "prompts")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "glossary.liquid"), fs.readFileSync(path.join(prompts, "glossary.liquid"), "utf8") + "\nBe brief.")
  }, true],
  ["model", () => setConfig("glossary:\n  model: ollama:other\n"), true],
  ["retry limit", () => setConfig("glossary:\n  max_retries: 7\n"), true],
  ["amount", () => setConfig("glossary_amount: concise\n"), true],
  ["user instructions", () => setConfig("glossary_user_prompt: Prefer biology terms\n"), true],
  ["seed terms", () => setConfig("glossary_seed_terms:\n  - { id: seed-root, word: Root, definition: Plant part, variations: [], emojis: [] }\n"), true],
  ["language", () => fs.writeFileSync(configPath, baseConfig.replace("editing_language: en", "editing_language: fr")), true],
  ["an equal-value config save (default retry limit written explicitly)", () => setConfig("glossary:\n  max_retries: 5\n"), false],
  ["a timeout-only change", () => setConfig("glossary:\n  timeout: 300\n"), false],
] as const)("AC-30: %s", async (_name, change, regenerates) => {
  seed(2)
  await run()
  change()
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(regenerates ? 2 : 1)
  expect(versions()).toBe(regenerates ? 2 : 1)
})

it("AC-33 / AC-34: author add, edit, delete and prune keep reuse; a later source change sends pruned words and keeps them pruned", async () => {
  seed(2)
  await run()
  await save((items) => [
    ...items.filter((item) => item.word !== "Cell").map((item) => item.word === "Photosynthesis" ? { ...item, pruned: true } : item),
    term("Membrane", { source: "manual" }),
  ])
  expect(versions()).toBe(2)
  const saved = current()
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(current()).toEqual(saved)
  expect(evidenceWrites()).toBe(1)

  writePage(1, "Lesson 1 about leaves")
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect((generateObject.mock.calls[1][0] as Request).context.excluded_words).toEqual(["Photosynthesis"])
  const items = current().data.items
  expect(items.filter((item) => item.word === "Photosynthesis")).toEqual([expect.objectContaining({ pruned: true, source: "ai" })])
  expect(items.find((item) => item.word === "Membrane")).toMatchObject({ source: "manual" })
  // The deleted AI term may return on regeneration (no tombstone).
  expect(items.find((item) => item.word === "Cell")).toMatchObject({ source: "ai" })
})

it("AC-33: an author image attachment (term stays ai, as the view saves it) and a definition edit (relabelled manual, as the view saves it) keep reuse", async () => {
  seed(2)
  await run()
  const generated = current().data.items.find((item) => item.word === "Cell")!
  // The view attaches a picture with `{ ...item, imageId }`, keeping `source: "ai"`.
  await save((items) => items.map((item) => item.word === "Cell" ? { ...item, imageId: "pg001_page" } : item))
  expect(await run()).toEqual({ status: "completed" })
  expect([generateObject.mock.calls.length, versions(), evidenceWrites()]).toEqual([1, 2, 1])
  expect(current().data.items.find((item) => item.word === "Cell")).toEqual({ ...generated, imageId: "pg001_page" })

  // The view relabels a definition edit `manual`.
  await save((items) => items.map((item) => item.word === "Photosynthesis" ? { ...item, definition: "My own definition", source: "manual" } : item))
  expect(await run()).toEqual({ status: "completed" })
  expect([generateObject.mock.calls.length, versions(), evidenceWrites()]).toEqual([1, 3, 1])
  const items = current().data.items
  expect(items.find((item) => item.word === "Photosynthesis")).toMatchObject({ definition: "My own definition", source: "manual" })
  expect(items.find((item) => item.word === "Cell")).toEqual({ ...generated, imageId: "pg001_page" })
  // History keeps every version.
  const db = book()
  try { expect(db.getAllNodeVersions("glossary", "book").map((row) => row.version)).toEqual(expect.arrayContaining([1, 2, 3])) }
  finally { db.close() }
})

it("AC-33: an ai-labelled term whose content differs from the accepted set regenerates", async () => {
  seed(2)
  await run()
  await save((items) => items.map((item) => item.word === "Cell" ? { ...item, definition: "Edited but still ai" } : item))
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(current().data.items.find((item) => item.word === "Cell")).toMatchObject({ definition: "Generated cell" })
})

it("AC-37: legacy AI output without evidence regenerates once, then reuses", async () => {
  seed(2)
  putGlossary([term("Cell", { id: "gl001", source: "ai" })])
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(evidenceWrites()).toBe(1)
})

it("AC-36: legacy empty output without proof publishes once with no call; reuse survives a PUT and an HTTP restore; an invalidated selection is not reused", async () => {
  seed(0)
  putGlossary([])
  expect(await run()).toEqual({ status: "completed" })
  expect([versions(), evidenceWrites()]).toEqual([2, 1])
  expect(await run()).toEqual({ status: "completed" })
  expect([versions(), evidenceWrites()]).toEqual([2, 1])
  await save((items) => [...items, term("Membrane", { source: "manual" })])
  expect(await run()).toEqual({ status: "completed" })
  expect([versions(), current().version, evidenceWrites()]).toEqual([3, 3, 1])
  const restored = await send("versions/glossary/book/restore", { version: 2, baseVersion: 3 }, "POST")
  expect(restored.status, await restored.clone().text()).toBe(200)
  expect(await run()).toEqual({ status: "completed" })
  expect([versions(), current().version, evidenceWrites()]).toEqual([3, 2, 1])
  const db = book(); db.clearNodesByType(["glossary"]); db.close()
  expect(await run()).toEqual({ status: "completed" })
  expect([versions(), current().version, evidenceWrites()]).toEqual([5, 5, 2])
  expect(generateObject).not.toHaveBeenCalled()
})

it("AC-38: after an HTTP restore reuse follows only the content binding, and the restore writes no evidence", async () => {
  seed(2)
  await run()
  writePage(2, "Lesson 2 about roots")
  generateObject.mockImplementation(async () => ({ object: { reasoning: "", items: [term("Root")] } }))
  await run()
  expect([versions(), evidenceWrites()]).toEqual([2, 2])
  const restored = await send("versions/glossary/book/restore", { version: 1, baseVersion: 2 }, "POST")
  expect(restored.status, await restored.clone().text()).toBe(200)
  expect(evidenceWrites()).toBe(2)
  // Version 1's terms are accepted only under the old text's recipe.
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(3)
  writePage(2, "Lesson 2 about photosynthesis and cells")
  const back = await send("versions/glossary/book/restore", { version: 1, baseVersion: 3 }, "POST")
  expect(back.status, await back.clone().text()).toBe(200)
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(3)
  expect(current().version).toBe(1)
})

it("AC-38: failure and cancellation keep the prior output and evidence; Keep writes no evidence and certifies nothing", async () => {
  seed(2)
  await run()
  const before = current()
  writePage(2, "Lesson 2 about roots")
  generateObject.mockRejectedValueOnce(new Error("provider unavailable"))
  expect((await run()).status).toBe("failed")
  expect([current(), evidenceWrites()]).toEqual([before, 1])

  let finish: (() => void) | undefined
  generateObject.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ object: { reasoning: "", items: [term("Root")] } }) }))
  const cancelled = run()
  await vi.waitFor(() => expect(finish).toBeDefined())
  expect((await send("stages/cancel", {}, "POST")).status).toBe(202)
  finish?.()
  expect(await cancelled).toEqual({ status: "cancelled" })
  expect([current(), evidenceWrites()]).toEqual([before, 1])

  expect(sourceState()).toMatchObject({ needsUpdate: true })
  expect((await send("source-generation/glossary/keep", {}, "POST")).status).toBe(200)
  expect(evidenceWrites()).toBe(1)
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(4)
})

it("AC-38: a source change during the call fails without publishing", async () => {
  seed(2)
  await run()
  writePage(2, "Lesson 2 about roots")
  generateObject.mockImplementationOnce(async () => {
    writePage(1, "Lesson 1 changed during the call")
    return { object: { reasoning: "", items: [term("Root")] } }
  })
  const result = await run()
  expect(result.status).toBe("failed")
  expect(result.error).toContain("Source inputs changed")
  expect([versions(), evidenceWrites()]).toEqual([1, 1])
})

it("AC-38 / B6.11: an admitted operation keeps its captured prompt, model and settings through global saves; the next requested run uses the saved inputs", async () => {
  // Global prompt saves write the prompts directory, so it is a disposable copy outside the books root.
  const globalPrompts = fs.mkdtempSync(path.join(os.tmpdir(), "adt-glossary-global-prompts-"))
  try {
    fs.cpSync(prompts, globalPrompts, { recursive: true })
    mount(globalPrompts)
    seed(2)
    const marker = "GLOBAL SAVE DURING THE RUN"
    type Admitted = { modelId: string; render: () => Promise<unknown> }
    const observed: unknown[][] = []
    const observe = async (request: Request & { maxRetries?: number }, operation: Admitted) =>
      observed.push([operation.modelId, request.maxRetries, JSON.stringify(await operation.render()).includes(marker)])
    let finish: (() => void) | undefined
    generateObject.mockImplementationOnce((request: Request, operation: Admitted) => new Promise((resolve) => {
      finish = async () => { await observe(request, operation); resolve({ object: { reasoning: "", items: [term("Cell")] } }) }
    }))
    const first = run()
    await vi.waitFor(() => expect(finish).toBeDefined())
    // Global saves while the operation is in flight: the prompt and the default
    // model through their real routes, a consumed setting in the global config.
    const original = fs.readFileSync(path.join(prompts, "glossary.liquid"), "utf8")
    const saved = await app.request("/prompts/glossary", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: original.replace(/\{% endchat %\}\s*$/, `${marker}\n{% endchat %}\n`) }) })
    expect(saved.status, await saved.clone().text()).toBe(200)
    setConfig("glossary:\n  max_retries: 7\n")
    // Saves carry the revision they were read at, as the Studio sends it.
    const { choices } = await (await app.request("/config/default-model")).json() as { choices: { revision: number } }
    const model = await app.request("/config/default-model", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: "ollama:other", expectedRevision: choices.revision }) })
    expect(model.status, await model.clone().text()).toBe(200)
    finish!()
    // The admitted operation generated and published with the values captured at admission.
    expect(await first).toEqual({ status: "completed" })
    expect(observed).toEqual([["ollama:tinyllama", 5, false]])
    expect([versions(), evidenceWrites()]).toEqual([1, 1])
    // Its receipt names the admitted inputs, so the next requested operation does not reuse it:
    // it captures the saved prompt, model and setting and publishes a new version.
    generateObject.mockImplementationOnce(async (request: Request, operation: Admitted) => {
      await observe(request, operation)
      return { object: { reasoning: "", items: [term("Cell"), term("Root")] } }
    })
    expect(await run()).toEqual({ status: "completed" })
    expect(generateObject).toHaveBeenCalledTimes(2)
    expect(observed[1]).toEqual(["ollama:other", 7, true])
    expect([versions(), evidenceWrites()]).toEqual([2, 2])
    // The new receipt names the saved inputs: an unchanged run reuses it.
    expect(await run()).toEqual({ status: "completed" })
    expect([generateObject.mock.calls.length, versions()]).toEqual([2, 2])
  } finally { fs.rmSync(globalPrompts, { recursive: true, force: true }) }
})

it("refuses stored glossary data that does not parse before any provider call or write", async () => {
  seed(2)
  const db = book(); db.putNodeData("glossary", "book", { items: [{ word: "Broken" }], pageCount: 1, generatedAt: "x" }); db.close()
  const result = await run()
  expect(result.status).toBe("failed")
  expect(result.error).toBe(`Stored glossary data is invalid for book: ${label}`)
  expect(generateObject).not.toHaveBeenCalled()
  expect([versions(), evidenceWrites()]).toEqual([1, 0])
})

it("AC-40: evidence written by either runner is accepted by the other on unchanged inputs", async () => {
  seed(2)
  await runDag()
  expect([generateObject.mock.calls.length, evidenceWrites()]).toEqual([1, 1])
  await run()
  expect([generateObject.mock.calls.length, versions()]).toEqual([1, 1])
  writePage(2, "Lesson 2 about roots")
  await run()
  await runDag()
  expect([generateObject.mock.calls.length, versions()]).toEqual([2, 2])
  expect((await json<LlmLogs>("debug/llm-logs?step=glossary")).logs).toHaveLength(2)
})
