// SPEC-0001 B6 (#1205) TOC document reuse, through the real run route and
// worker. Only the provider adapter is replaced by an offline recorder; the
// generator, prompt capture, backend fingerprint, C1 receipt and storage are real.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { runFullPipeline, withSourceGenerationTracking } from "@adt/pipeline"
import { TOC_GENERATION_EVIDENCE_NODE } from "@adt/types"
import type { LlmLogEntry } from "@adt/llm"
import { createTocRoutes } from "./toc.js"
import { createPageRoutes } from "./pages.js"
import { createPromptRoutes } from "./prompts.js"
import { createPresetRoutes } from "./presets.js"
import { createStageRoutes } from "./stages.js"
import { createDebugRoutes } from "./debug.js"
import { createStageRunner } from "../services/stage-runner.js"
import { createStageService } from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { bookWriterMiddleware } from "../middleware/book-writer.js"
import { errorHandler } from "../middleware/error-handler.js"

type Request = { context: { headings: Array<{ sectionId: string; title: string }> } }
const { generateObject, created } = vi.hoisted(() => ({ generateObject: vi.fn(), created: [] as unknown[] }))
vi.mock("@adt/llm", async (original) => ({
  ...await original<typeof import("@adt/llm")>(),
  createLLMModel: (options: { modelId: string; onLog?: (entry: LlmLogEntry) => void }) => {
    created.push(options)
    return {
      generateObject: async (request: Request & { prompt: string }) => {
        const result = await generateObject(request)
        options.onLog?.({ requestId: `r${generateObject.mock.calls.length}`, timestamp: new Date().toISOString(), taskType: "toc-generation",
          promptName: request.prompt, modelId: options.modelId, cacheHit: false, success: true, errorCount: 0, attempt: 0, durationMs: 1, messages: [] })
        return result
      },
    }
  },
}))

// The supported DAG executor, run directly: scheduling and extraction admission
// are stubbed (as in pipeline-dag-publication.test.ts). No CLI resume is claimed.
vi.mock("../../../../packages/pipeline/dist/dag.js", async (actual) => ({ ...await actual<object>(),
  runPipelineDAG: async (executors: Map<string, (p: unknown) => Promise<void>>, progress: unknown) => { await executors.get("toc-generation")!(progress); return { status: "completed" } } }))
vi.mock("../../../../packages/pipeline/dist/extraction-admission.js", async (actual) => ({ ...await actual<object>(), prepareExtractionAdmission: () => ({ outcome: "fresh" }) }))

let root: string, app: Hono, configPath: string
let bus: ReturnType<typeof createBookEventBus>
const label = "toc-reuse"
const prompts = path.resolve("prompts"), assets = path.resolve("assets/adt")
const baseConfig = 'default_model: ollama:tinyllama\nrole_types:\n  heading: Heading\nstructure_types: {}\n'
const book = () => createBookStorage(label, root)
function read(node = "toc-generation", itemId = "book") { const db = book(); try { return db.getLatestNodeData(node, itemId) } finally { db.close() } }
function versions(node = "toc-generation", itemId = "book") { const db = book(); try { return db.getAllNodeVersions(node, itemId).length } finally { db.close() } }
function stepStatus() { const db = book(); try { return db.getStepRuns().find((run) => run.step === "toc-generation")?.status } finally { db.close() } }
function sourceState() { return read("source-generation-state", "toc-generation")?.data }
function evidenceWrites() {
  const db = book()
  try { return db.getNodeItemIds(TOC_GENERATION_EVIDENCE_NODE).reduce((sum, item) => sum + db.getAllNodeVersions(TOC_GENERATION_EVIDENCE_NODE, item).length, 0) }
  finally { db.close() }
}
function setConfig(extra: string) { fs.writeFileSync(configPath, baseConfig + extra) }
function setMetadataLanguage(code: string) { const db = book(); try { db.putNodeData("metadata", "book", { language_code: code, title: "Fixture" }) } finally { db.close() } }
function bookPrompt(text: string) {
  const dir = path.join(root, label, "prompts")
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "toc_generation.liquid"), fs.readFileSync(path.join(prompts, "toc_generation.liquid"), "utf8") + text)
}
async function json(url: string) { const response = await app.request(`/books/${label}/${url}`); expect(response.status, await response.clone().text()).toBe(200); return response.json() }
function send(url: string, body: unknown, method = "PUT") {
  return app.request(`/books/${label}/${url}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
}
async function run(extra = {}) {
  let done: { status: string; error?: string } | undefined
  const dispose = bus.addListener(label, (event) => {
    if (event.type === "stage-run-complete") done = { status: "completed" }
    if (event.type === "stage-run-error") done = { status: "failed", error: event.error }
    if (event.type === "stage-run-cancelled") done = { status: "cancelled" }
  })
  try {
    const response = await send("stages/run", { fromStage: "toc", toStage: "toc", ...extra }, "POST")
    expect(response.status, await response.clone().text()).toBe(200)
    await vi.waitFor(() => expect(done).toBeDefined(), { timeout: 5000 })
    return done!
  } finally { dispose() }
}
function writePage(n: number, heading: string | null) {
  const id = `pg00${n}`
  const db = book()
  try {
    withSourceGenerationTracking(db, () => {
    db.putNodeData("page-sectioning", id, { source: "ai", reasoning: "", sections: [{ sectionId: `${id}_sec001`, sectionType: "content", backgroundColor: "#fff", textColor: "#000", pageNumber: n, isPruned: false,
      nodes: heading === null ? [{ nodeId: `${id}_t001`, role: "section_text", text: "Body", isPruned: false }] : [{ nodeId: `${id}_h1`, role: "heading", text: heading, isPruned: false }] }] })
    db.putNodeData("web-rendering", id, { sections: [{ sectionId: `${id}_sec001`, sectionIndex: 0, sectionType: "content", reasoning: "",
      html: heading === null ? `<p data-id="${id}_t001">Body</p>` : `<h1 data-id="${id}_h1">${heading}</h1>` }] })
    })
  } finally { db.close() }
}

function seed(headings: Array<string | null>) {
  const db = book()
  try {
    headings.forEach((_, i) => db.putExtractedPage({ pageId: `pg00${i + 1}`, pageNumber: i + 1, text: "", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 10, renderWidth: 10, renderHeight: 10 }, images: [],
      pageImage: { pageId: `pg00${i + 1}`, imageId: `pg00${i + 1}_page`, buffer: Buffer.from("x"), format: "png", hash: `h${i}`, width: 10, height: 10 } }))
    db.putNodeData("metadata", "book", { language_code: "en", title: "Fixture" })
  } finally { db.close() }
  headings.forEach((heading, i) => writePage(i + 1, heading))
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-toc-reuse-"))
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, baseConfig)
  created.length = 0
  generateObject.mockReset().mockImplementation(async ({ context }: Request) => ({
    object: { reasoning: "fixture", entries: context.headings.map((h) => ({ title: h.title, level: 1, sectionId: h.sectionId })) },
  }))
  mount(prompts)
})
function mount(promptsDir: string) {
  bus = createBookEventBus()
  const decisions = createPageErrorDecisions(bus)
  const service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().use("/books/:label/*", bookWriterMiddleware(root))
    .route("/", createTocRoutes(root))
    .route("/", createPageRoutes(root, promptsDir, assets, configPath))
    .route("/", createDebugRoutes(root, promptsDir, configPath))
    .route("/", createStageRoutes(service, bus, decisions, root, promptsDir, assets, configPath))
    .route("/", createPromptRoutes(promptsDir, root, configPath))
    .route("/", createPresetRoutes(configPath, root))
  app.onError(errorHandler)
}
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

it("AC-29: an unchanged ordinary rerun of an evidenced AI TOC makes no provider request and writes no version", async () => {
  seed(["Chapter one", "Chapter two"])
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(1)
  const first = read()!
  expect(first.data).toMatchObject({ source: "ai", entries: [{ title: "Chapter one" }, { title: "Chapter two" }] })

  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(read()).toEqual(first)
  expect(versions()).toBe(1)
  // The inspectable log shows exactly the one real call; the reuse is no cache hit.
  const logs = await json("debug/llm-logs?step=toc-generation")
  expect(logs.logs).toHaveLength(1)
  expect(logs.logs[0].data.cacheHit).toBe(false)
  // TOC's C1 rule still applies: the step completes and the baseline is current.
  expect(stepStatus()).toBe("done")
  expect(sourceState()).toMatchObject({ needsUpdate: false })
})

it("AC-36: an evidenced empty AI TOC (no headings) is reused without a repeated empty version", async () => {
  seed([null, null])
  expect(await run()).toEqual({ status: "completed" })
  expect(read()!.data).toMatchObject({ source: "ai", entries: [] })
  expect(versions()).toBe(1)
  expect(await run()).toEqual({ status: "completed" })
  expect(versions()).toBe(1)
  expect(generateObject).not.toHaveBeenCalled()
})

it.each([
  ["source heading", () => writePage(1, "Chapter one, revised")],
  ["language", () => setMetadataLanguage("fr")],
  ["prompt bytes", () => bookPrompt("\nPrefer short titles.\n")],
  ["model", () => setConfig("toc_generation:\n  model: ollama:llama3\n")],
  ["TOC mode", () => setConfig("toc_mode: dynamic\n")],
  ["retry limit", () => setConfig("toc_generation:\n  max_retries: 7\n")],
])("AC-30: a changed %s makes the evidenced TOC ordinary work", async (_name, change) => {
  seed(["Chapter one", "Chapter two"])
  await run()
  change()
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(versions()).toBe(2)
  // The new version is evidenced in turn: the next unchanged run reuses it.
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(versions()).toBe(2)
})

it.each([
  ["an equal-valued config save", () => setConfig("# saved again with equal values\ntoc_mode: extract\n")],
  ["a source version bump with equal values", () => writePage(2, "Chapter two")],
  ["a headingless section change", () => writePage(3, null)],
])("AC-30: %s does not make the TOC work", async (_name, change) => {
  seed(["Chapter one", "Chapter two", null])
  await run()
  change()
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(versions()).toBe(1)
})

it("AC-36: one changed input regenerates an evidenced empty TOC", async () => {
  seed([null, null])
  await run()
  writePage(2, "Late heading")
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(read()!.data).toMatchObject({ source: "ai", entries: [{ title: "Late heading" }] })
})

it("AC-37: a legacy AI TOC without evidence is regenerated once, then reused; reads and saves write no evidence", async () => {
  seed(["Chapter one"])
  const db = book()
  db.putNodeData("toc-generation", "book", { source: "ai", entries: [{ id: "toc_001", title: "Chapter one", sectionId: "pg001_sec001", href: "pg001_sec001.html", chapterId: "pg001_h1", level: 1 }], pageCount: 1, generatedAt: "legacy" })
  db.close()
  await json("toc")
  expect(evidenceWrites()).toBe(0)
  await run()
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(versions()).toBe(2)
  expect(evidenceWrites()).toBe(1)
  await run()
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(versions()).toBe(2)

  // GET, Save and restore never write evidence; a manual save is protected.
  const toc = await json("toc")
  expect((await send("toc", { ...toc, entries: [{ ...toc.entries[0], title: "Hand title" }], baseVersion: toc.version })).status).toBe(200)
  expect(read()!.data).toMatchObject({ source: "manual" })
  await run()
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(read()!.version).toBe(3)
  expect((await send("versions/toc-generation/book/restore", { version: 2, baseVersion: 3 }, "POST")).status).toBe(200)
  expect(evidenceWrites()).toBe(1)
  // The restored AI version reuses only through its own receipt.
  await run()
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(read()).toMatchObject({ version: 2, data: { source: "ai" } })
})

it("AC-38: a restored version uses only its own receipt", async () => {
  seed(["Chapter one"])
  await run() // v1, recipe A
  bookPrompt("\nVariant B.\n")
  await run() // v2, recipe B
  expect(generateObject).toHaveBeenCalledTimes(2)
  fs.rmSync(path.join(root, label, "prompts"), { recursive: true }) // back to recipe A
  expect((await send("versions/toc-generation/book/restore", { version: 1, baseVersion: 2 }, "POST")).status).toBe(200)
  await run()
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(read()!.version).toBe(1)
  // Recipe A is current, but v2 holds only recipe B's receipt: ordinary work.
  expect((await send("versions/toc-generation/book/restore", { version: 2, baseVersion: 1 }, "POST")).status).toBe(200)
  await run()
  expect(generateObject).toHaveBeenCalledTimes(3)
  expect(read()!.version).toBe(3)
})

it("missing or corrupt evidence is ordinary work, not an error", async () => {
  seed(["Chapter one"])
  await run()
  const db = book()
  db.putNodeData(TOC_GENERATION_EVIDENCE_NODE, JSON.stringify(["book", 1]), { version: 1, tocVersion: 1, recipe: "not-a-digest" })
  db.close()
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(versions()).toBe(2)
})

it("AC-39: named replacement consent is never reused as a no-op", async () => {
  seed(["Chapter one"])
  await run()
  const toc = await json("toc")
  expect((await send("toc", { ...toc, entries: [{ ...toc.entries[0], title: "Hand title" }], baseVersion: toc.version }, "PUT")).status).toBe(200)
  const manual = read()!
  expect(manual.data).toMatchObject({ source: "manual" })
  // Ordinary run: protected skip, no call.
  await run()
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(await run({ replaceManual: true, protectedReplacements: [{ node: "toc-generation", itemId: "book", version: manual.version }] })).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(read()).toMatchObject({ version: manual.version + 1, data: { source: "ai" } })
})

it("AC-38: failure keeps output and evidence; a later unchanged run still reuses", async () => {
  seed(["Chapter one"])
  await run()
  const before = { toc: read(), evidence: evidenceWrites() }
  writePage(1, "Chapter one, revised")
  generateObject.mockRejectedValueOnce(new Error("provider down"))
  expect((await run()).status).toBe("failed")
  expect(read()).toEqual(before.toc)
  expect(evidenceWrites()).toBe(before.evidence)
  writePage(1, "Chapter one")
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(read()).toEqual(before.toc)
})

/** The selected TOC row, every TOC version row and every receipt row, keyed by item. */
function snapshot() {
  const db = book()
  try {
    return {
      selected: db.getLatestNodeData("toc-generation", "book"),
      toc: db.getAllNodeVersions("toc-generation", "book"),
      receipts: Object.fromEntries(db.getNodeItemIds(TOC_GENERATION_EVIDENCE_NODE).sort().map((item) => [item, db.getAllNodeVersions(TOC_GENERATION_EVIDENCE_NODE, item)])),
    }
  } finally { db.close() }
}

it("AC-38: cancellation during the provider call keeps the accepted TOC, its history and every receipt; the next run publishes the changed recipe", async () => {
  seed(["Chapter one", "Chapter two"])
  expect(await run()).toEqual({ status: "completed" })
  const accepted = snapshot()
  expect(accepted.toc).toHaveLength(1)
  expect(Object.keys(accepted.receipts)).toEqual([JSON.stringify(["book", 1])])

  writePage(1, "Chapter one, revised")
  let release: (() => void) | undefined
  generateObject.mockImplementationOnce(({ context }: Request) => new Promise((resolve) => {
    release = () => resolve({ object: { reasoning: "", entries: context.headings.map((h) => ({ title: h.title, level: 1, sectionId: h.sectionId })) } })
  }))
  const cancelled = run()
  await vi.waitFor(() => expect(release).toBeDefined())
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect((await send("stages/cancel", {}, "POST")).status).toBe(202)
  release!()
  expect(await cancelled).toEqual({ status: "cancelled" })
  // Nothing was published: the selected output, all its history and all receipts are byte-equal.
  expect(snapshot()).toEqual(accepted)

  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(3)
  const after = snapshot()
  expect(after.selected).toMatchObject({ version: 2, data: { source: "ai", entries: [{ title: "Chapter one, revised" }, { title: "Chapter two" }] } })
  expect(after.toc).toEqual([...accepted.toc, after.selected])
  const v1 = JSON.stringify(["book", 1]), v2 = JSON.stringify(["book", 2])
  expect(Object.keys(after.receipts)).toEqual([v1, v2].sort())
  expect(after.receipts[v1]).toEqual(accepted.receipts[v1])
  expect(after.receipts[v2]).toHaveLength(1)
  const receipt = after.receipts[v2][0].data as { tocVersion: number; recipe: string }
  expect(receipt.tocVersion).toBe(2)
  expect(receipt.recipe).toMatch(/^[a-f0-9]{64}$/)
  expect(receipt.recipe).not.toBe((accepted.receipts[v1][0].data as { recipe: string }).recipe)
  expect(stepStatus()).toBe("done")
})

it("AC-38: inputs changed between admission and publication publish nothing", async () => {
  seed(["Chapter one"])
  await run()
  writePage(1, "Chapter one, revised")
  generateObject.mockImplementationOnce(async ({ context }: Request) => {
    writePage(1, "Changed during the call")
    return { object: { reasoning: "", entries: context.headings.map((h) => ({ title: h.title, level: 1, sectionId: h.sectionId })) } }
  })
  const result = await run()
  expect(result.status).toBe("failed")
  expect(result.error).toContain("Source inputs changed")
  expect(versions()).toBe(1)
  expect(evidenceWrites()).toBe(1)
})

it("AC-38 / B6.11: an admitted operation keeps its captured prompt, model and settings through global saves; the next requested run uses the saved inputs", async () => {
  // Global prompt saves write the prompts directory, so it is a disposable copy outside the books root.
  const globalPrompts = fs.mkdtempSync(path.join(os.tmpdir(), "adt-toc-global-prompts-"))
  try {
    fs.cpSync(prompts, globalPrompts, { recursive: true })
    mount(globalPrompts)
    seed(["Chapter one"])
    const marker = "GLOBAL SAVE DURING THE RUN"
    // The model the run created is the admitted operation: its model id and prompt engine.
    const admitted = async (call: number) => {
      const request = generateObject.mock.calls[call][0] as Request & { prompt: string; maxRetries?: number }
      const model = created[call] as { modelId: string; promptEngine: { renderPrompt: (name: string, context: object, opts: { modelId: string }) => Promise<unknown> } }
      return [model.modelId, request.maxRetries, JSON.stringify(await model.promptEngine.renderPrompt(request.prompt, request.context, { modelId: model.modelId })).includes(marker)]
    }
    let release: (() => void) | undefined
    generateObject.mockImplementationOnce(({ context }: Request) => new Promise((resolve) => {
      release = () => resolve({ object: { reasoning: "", entries: context.headings.map((h) => ({ title: h.title, level: 1, sectionId: h.sectionId })) } })
    }))
    const first = run()
    await vi.waitFor(() => expect(release).toBeDefined())
    // Global saves while the operation is in flight: the prompt and the default
    // model through their real routes, a consumed setting in the global config.
    const original = fs.readFileSync(path.join(prompts, "toc_generation.liquid"), "utf8")
    const saved = await app.request("/prompts/toc_generation", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: original.replace(/\{% endchat %\}\s*$/, `${marker}\n{% endchat %}\n`) }) })
    expect(saved.status, await saved.clone().text()).toBe(200)
    setConfig("toc_generation:\n  max_retries: 7\n")
    // Saves carry the revision they were read at, as the Studio sends it.
    const { choices } = await (await app.request("/config/default-model")).json() as { choices: { revision: number } }
    const model = await app.request("/config/default-model", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: "ollama:other", expectedRevision: choices.revision }) })
    expect(model.status, await model.clone().text()).toBe(200)
    // The engine the operation holds still renders the captured bytes after the save.
    expect(await admitted(0)).toEqual(["ollama:tinyllama", 5, false])
    release!()
    expect(await first).toEqual({ status: "completed" })
    expect([versions(), evidenceWrites()]).toEqual([1, 1])
    // Its receipt names the admitted inputs, so the next requested operation does not reuse it:
    // it captures the saved prompt, model and setting and publishes a new version.
    expect(await run()).toEqual({ status: "completed" })
    expect(generateObject).toHaveBeenCalledTimes(2)
    expect(await admitted(1)).toEqual(["ollama:other", 7, true])
    expect([versions(), evidenceWrites()]).toEqual([2, 2])
    // The new receipt names the saved inputs: an unchanged run reuses it.
    expect(await run()).toEqual({ status: "completed" })
    expect([generateObject.mock.calls.length, versions()]).toEqual([2, 2])
  } finally { fs.rmSync(globalPrompts, { recursive: true, force: true }) }
})

it("AC-38: Keep writes no evidence and does not certify changed output", async () => {
  seed(["Chapter one"])
  await run()
  writePage(1, "Chapter one, revised")
  expect(sourceState()).toMatchObject({ needsUpdate: true })
  expect((await send("source-generation/toc/keep", {}, "POST")).status).toBe(200)
  expect(sourceState()).toMatchObject({ needsUpdate: false })
  expect(evidenceWrites()).toBe(1)
  await run()
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(read()!.data).toMatchObject({ entries: [{ title: "Chapter one, revised" }] })
})

it("AC-39: consent naming the evidenced AI version regenerates instead of reusing", async () => {
  seed(["Chapter one"])
  await run()
  expect(await run({ replaceManual: true, protectedReplacements: [{ node: "toc-generation", itemId: "book", version: 1 }] })).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(read()).toMatchObject({ version: 2, data: { source: "ai" } })
})

async function runDag() {
  const pdfPath = path.join(root, "fixture.pdf")
  fs.writeFileSync(pdfPath, "stub; extraction is not exercised by this executor probe")
  await runFullPipeline({ label, booksRoot: root, pdfPath, promptsDir: prompts, templatesDir: path.resolve("templates"), configPath }, { emit() {} })
}

it("AC-40: evidence written by either runner is accepted by the other on unchanged inputs", async () => {
  seed(["Chapter one", "Chapter two"])
  await runDag()
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(evidenceWrites()).toBe(1)
  await run()
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(versions()).toBe(1)

  writePage(2, "Chapter two, revised")
  await run()
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(versions()).toBe(2)
  await runDag()
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(versions()).toBe(2)
  // Both runners log exactly the calls made.
  expect((await json("debug/llm-logs?step=toc-generation")).logs).toHaveLength(2)
})
