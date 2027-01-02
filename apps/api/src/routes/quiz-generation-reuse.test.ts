// SPEC-0001 B6 (#1205) quiz group reuse, through the real run route and worker.
// Only the provider adapter is replaced by an offline recorder; batching,
// generation, prompt capture, backend fingerprint, identity allocation, the
// generate-one route, C1 and storage are real.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { buildTextCatalog, runFullPipeline, withSourceGenerationTracking } from "@adt/pipeline"
import { QUIZ_GENERATION_EVIDENCE_NODE, type Quiz, type QuizGenerationOutput } from "@adt/types"
import type { LlmLogEntry } from "@adt/llm"
import { createQuizRoutes } from "./quizzes.js"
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

type Request = { context: { page_texts: Array<{ pageId: string; text: string }> } }
const { generateObject, dag } = vi.hoisted(() => ({ generateObject: vi.fn(), dag: { beforeQuiz: undefined as undefined | (() => Promise<void>) } }))
vi.mock("@adt/llm", async (original) => ({
  ...await original<typeof import("@adt/llm")>(),
  createLLMModel: (options: { modelId: string; promptEngine?: { renderPrompt: (name: string, context: object, opts: { modelId: string }) => Promise<unknown> }; onLog?: (entry: LlmLogEntry) => void }) => ({
    generateObject: async (request: Request & { prompt: string }) => {
      // The second argument exposes the admitted operation: its model and a
      // render through the engine the run was given (rendered only on demand).
      const result = await generateObject(request, { modelId: options.modelId, render: () => options.promptEngine!.renderPrompt(request.prompt, request.context, { modelId: options.modelId }) })
      options.onLog?.({ requestId: `r${generateObject.mock.calls.length}`, timestamp: new Date().toISOString(), taskType: "quiz-generation",
        promptName: request.prompt, modelId: options.modelId, cacheHit: false, success: true, errorCount: 0, attempt: 0, durationMs: 1, messages: [] })
      return result
    },
  }),
}))

// The supported DAG executor, run directly: scheduling and extraction admission
// are stubbed (as in the TOC reuse test). No CLI resume is claimed.
vi.mock("../../../../packages/pipeline/dist/dag.js", async (actual) => ({ ...await actual<object>(),
  // `dag.beforeQuiz` runs after pipeline admission and before the quiz operation, where an earlier operation would run.
  runPipelineDAG: async (executors: Map<string, (p: unknown) => Promise<void>>, progress: unknown) => { await dag.beforeQuiz?.(); await executors.get("quiz-generation")!(progress); return { status: "completed" } } }))
vi.mock("../../../../packages/pipeline/dist/extraction-admission.js", async (actual) => ({ ...await actual<object>(), prepareExtractionAdmission: () => ({ outcome: "fresh" }) }))

let root: string, app: Hono, configPath: string
let bus: ReturnType<typeof createBookEventBus>
const label = "quiz-reuse"
const prompts = path.resolve("prompts"), assets = path.resolve("assets/adt")
const baseConfig = "default_model: ollama:tinyllama\nediting_language: en\nrole_types:\n  section_text: Text\nstructure_types: {}\n"
const book = () => createBookStorage(label, root)
function current(): { version: number; data: QuizGenerationOutput } {
  const db = book()
  try { const row = db.getLatestNodeData("quiz-generation", "book")!; return { version: row.version, data: row.data as QuizGenerationOutput } }
  finally { db.close() }
}
const ids = () => current().data.quizzes.map((q) => q.quizId)
const byId = (id: string) => current().data.quizzes.find((q) => q.quizId === id)
function versions() { const db = book(); try { return db.getAllNodeVersions("quiz-generation", "book").length } finally { db.close() } }
function historyIds() {
  const db = book()
  try { return new Set(db.getAllNodeVersions("quiz-generation", "book").flatMap((row) => ((row.data as QuizGenerationOutput | null)?.quizzes ?? []).map((q) => q.quizId))) }
  finally { db.close() }
}
function evidenceWrites() {
  const db = book()
  try { return db.getNodeItemIds(QUIZ_GENERATION_EVIDENCE_NODE).reduce((sum, item) => sum + db.getAllNodeVersions(QUIZ_GENERATION_EVIDENCE_NODE, item).length, 0) }
  finally { db.close() }
}
function sourceState() { const db = book(); try { return db.getLatestNodeData("source-generation-state", "quiz-generation")?.data } finally { db.close() } }
function setConfig(extra: string) { fs.writeFileSync(configPath, baseConfig + extra) }
async function json(url: string) { const response = await app.request(`/books/${label}/${url}`); expect(response.status, await response.clone().text()).toBe(200); return response.json() }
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
    const response = await send("stages/run", { fromStage: "quizzes", toStage: "quizzes" }, "POST")
    expect(response.status, await response.clone().text()).toBe(200)
    await vi.waitFor(() => expect(done).toBeDefined(), { timeout: 5000 })
    return done!
  } finally { dispose() }
}
async function runDag() {
  const pdfPath = path.join(root, "fixture.pdf")
  fs.writeFileSync(pdfPath, "stub; extraction is not exercised by this executor probe")
  await runFullPipeline({ label, booksRoot: root, pdfPath, promptsDir: prompts, templatesDir: path.resolve("templates"), configPath }, { emit() {} })
}
async function addQuiz(body: { pageIds: string[]; afterPageId: string; placement: "after" | "replace"; replaceQuizIds?: string[] }) {
  const response = await send("quizzes/generate-one", { baseVersion: current().version, ...body }, "POST")
  expect(response.status, await response.clone().text()).toBe(200)
  return (await response.json()).quiz as Quiz
}
const pageId = (n: number) => `pg00${n}`
function writePage(n: number, text: string, pruned = false) {
  const id = pageId(n)
  const db = book()
  try {
    withSourceGenerationTracking(db, () => {
      db.putNodeData("page-sectioning", id, { source: "ai", reasoning: "", sections: [{ sectionId: `${id}_sec001`, sectionType: "content", backgroundColor: "#fff", textColor: "#000", pageNumber: n, isPruned: pruned,
        nodes: [{ nodeId: `${id}_t001`, role: "section_text", text, isPruned: false }] }] })
      db.putNodeData("web-rendering", id, { sections: [{ sectionId: `${id}_sec001`, sectionIndex: 0, sectionType: "content", reasoning: "", html: `<p data-id="${id}_t001">${text}</p>` }] })
    })
  } finally { db.close() }
}
function seed(pageCount: number, pruned: number[] = []) {
  const db = book()
  try {
    for (let n = 1; n <= pageCount; n++) {
      db.putExtractedPage({ pageId: pageId(n), pageNumber: n, text: "", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 10, renderWidth: 10, renderHeight: 10 }, images: [],
        pageImage: { pageId: pageId(n), imageId: `${pageId(n)}_page`, buffer: Buffer.from("x"), format: "png", hash: `h${n}`, width: 10, height: 10 } })
    }
    db.putNodeData("metadata", "book", { language_code: "en", title: "Fixture" })
  } finally { db.close() }
  for (let n = 1; n <= pageCount; n++) writePage(n, `Lesson ${n}`, pruned.includes(n))
}
const pagesOf = (call: number) => (generateObject.mock.calls[call][0] as Request).context.page_texts.map((p) => p.pageId)

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-quiz-reuse-"))
  configPath = path.join(root, "config.yaml")
  setConfig("quiz_generation:\n  pages_per_quiz: 1\n")
  generateObject.mockReset().mockImplementation(async ({ context }: Request) => ({
    object: { reasoning: "fixture", question: `About ${context.page_texts.map((p) => p.pageId).join("+")}?`, answer_index: 0,
      options: ["a", "b", "c"].map((text) => ({ text, explanation: `${text}-why` })) },
  }))
  mount(prompts)
})
function mount(promptsDir: string) {
  bus = createBookEventBus()
  const decisions = createPageErrorDecisions(bus)
  const service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().use("/books/:label/*", bookWriterMiddleware(root))
    .route("/", createQuizRoutes(root, promptsDir, configPath))
    .route("/", createDebugRoutes(root, promptsDir, configPath))
    .route("/", createPageRoutes(root, promptsDir, assets, configPath))
    .route("/", createStageRoutes(service, bus, decisions, root, promptsDir, assets, configPath))
    .route("/", createPromptRoutes(promptsDir, root, configPath))
    .route("/", createPresetRoutes(configPath, root))
  app.onError(errorHandler)
}
afterEach(() => { dag.beforeQuiz = undefined; fs.rmSync(root, { recursive: true, force: true }) })

it("AC-29: an unchanged ordinary rerun reuses every evidenced quiz group with no provider request and no version", async () => {
  seed(2)
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(2)
  const first = current()
  expect(first.data.quizzes.map((q) => [q.source, q.pageIds])).toEqual([["ai", ["pg001"]], ["ai", ["pg002"]]])
  expect(evidenceWrites()).toBe(2)

  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(current()).toEqual(first)
  expect(versions()).toBe(1)
  expect(evidenceWrites()).toBe(2)
  // AC-38 (C1): with no protected group the reuse run records the baseline as a publication would.
  expect(sourceState()).toMatchObject({ needsUpdate: false })
  // AC-40: the LLM log shows exactly the provider calls made.
  expect((await json("debug/llm-logs?step=quiz-generation")).logs).toHaveLength(2)
})

it("B6.5 item 12 / AC-41: an Add-after AI quiz is kept unchanged by an ordinary run and Add writes no evidence", async () => {
  seed(2)
  expect(await run()).toEqual({ status: "completed" })
  const writesAfterRun = evidenceWrites()
  // Pages pg001+pg002 form no batch at pages_per_quiz 1: the result is an extra.
  const extra = await addQuiz({ pageIds: ["pg001", "pg002"], afterPageId: "pg002", placement: "after" })
  expect(evidenceWrites()).toBe(writesAfterRun)

  expect(await run()).toEqual({ status: "completed" })
  expect(byId(extra.quizId!)).toEqual(extra)
})

it("AC-31: a text change on one page regenerates only its group with a never-used ID; the others keep identity", async () => {
  seed(3)
  await run()
  const before = current().data.quizzes
  writePage(2, "Lesson 2, revised")
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(4)
  expect(pagesOf(3)).toEqual(["pg002"])
  expect(ids()).toEqual(["qz001", "qz004", "qz003"])
  expect(byId("qz001")).toEqual(before[0])
  expect(byId("qz003")).toEqual(before[2])
  expect(versions()).toBe(2)
  // The retired evidenced quiz stays in history only.
  expect(historyIds().has("qz002")).toBe(true)
})

it("AC-29/AC-31: a reused evidenced AI quiz keeps its catalog keys, stored translation and recording through unchanged and mixed runs", async () => {
  seed(2)
  expect(await run()).toEqual({ status: "completed" })
  expect(current().data.quizzes.map((q) => [q.quizId, q.source, q.pageIds])).toEqual([["qz001", "ai", ["pg001"]], ["qz002", "ai", ["pg002"]]])
  expect(evidenceWrites()).toBe(2)
  // The real catalog builder derives the keys of group 1's quiz (question, options, explanations).
  async function catalog() { const db = book(); try { return (await buildTextCatalog(db, [])).entries } finally { db.close() } }
  const quizKeys = <E extends { id: string }>(entries: E[], quizId: string) => entries.filter((e) => e.id === `${quizId}_que` || e.id.startsWith(`${quizId}_o`))
  const reusedKeys = quizKeys(await catalog(), "qz001")
  expect(reusedKeys.map((e) => e.id)).toEqual(["qz001_que", "qz001_o0", "qz001_o0_exp", "qz001_o1", "qz001_o1_exp", "qz001_o2", "qz001_o2_exp"])
  // Stored assets bound to those keys, written through existing storage interfaces; the quiz itself is untouched.
  const audioDir = path.join(root, label, "audio/en")
  fs.mkdirSync(audioDir, { recursive: true })
  fs.writeFileSync(path.join(audioDir, "qz001_que.mp3"), "MANUAL RECORDING qz001")
  {
    const db = book()
    try {
      db.putNodeData("text-catalog-translation", "fr", { entries: [{ id: "qz001_que", text: "À propos de pg001 ?", source: "ai" }], generatedAt: "t1" })
      db.putNodeData("text-catalog-translation", "fr", { entries: reusedKeys.map((e) => ({ id: e.id, text: `fr: ${e.text}`, source: "manual" })), generatedAt: "t2" })
      db.putNodeData("tts", "en", { entries: [{ textId: "qz001_que", language: "en", fileName: "qz001_que.mp3", voice: "manual", model: "manual", provider: "manual", voiceSlot: "primary", cached: false }] })
    } finally { db.close() }
  }
  const assets = () => {
    const db = book()
    try {
      return { translation: db.getAllNodeVersions("text-catalog-translation", "fr"), translationCurrent: db.getLatestNodeData("text-catalog-translation", "fr"),
        tts: db.getAllNodeVersions("tts", "en"), ttsCurrent: db.getLatestNodeData("tts", "en"), audio: fs.readFileSync(path.join(audioDir, "qz001_que.mp3")) }
    } finally { db.close() }
  }
  const evidence = () => { const db = book(); try { return Object.fromEntries(db.getNodeItemIds(QUIZ_GENERATION_EVIDENCE_NODE).map((item) => [item, db.getAllNodeVersions(QUIZ_GENERATION_EVIDENCE_NODE, item)])) } finally { db.close() } }
  const reused = byId("qz001")!, assetsBefore = assets(), evidenceBefore = evidence(), output = current()
  expect(reused.source).toBe("ai")
  expect(assetsBefore.translation).toHaveLength(2)

  // Unchanged ordinary run: no provider call, no quiz version, no evidence; everything bound stays as stored.
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(current()).toEqual(output)
  expect(versions()).toBe(1)
  expect(evidence()).toEqual(evidenceBefore)
  expect(quizKeys(await catalog(), "qz001")).toEqual(reusedKeys)
  expect(assets()).toEqual(assetsBefore)

  // Source change in group 2 only: exactly that group regenerates with a never-used ID; group 1 is reused.
  writePage(2, "Lesson 2, revised")
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(3)
  expect(pagesOf(2)).toEqual(["pg002"])
  expect(ids()).toEqual(["qz001", "qz003"])
  expect(byId("qz001")).toEqual(reused)
  expect(versions()).toBe(2)
  // Prior receipts stay; one receipt is appended for the regenerated group. The old quiz stays in history.
  const evidenceAfter = evidence()
  for (const [item, rows] of Object.entries(evidenceBefore)) expect(evidenceAfter[item].slice(0, rows.length)).toEqual(rows)
  expect(evidenceWrites()).toBe(3)
  expect(historyIds().has("qz002")).toBe(true)
  // Only the reused subset is compared exactly; the neighbour's keys legitimately change.
  const entries = await catalog()
  expect(quizKeys(entries, "qz001")).toEqual(reusedKeys)
  expect(quizKeys(entries, "qz002")).toEqual([])
  expect(quizKeys(entries, "qz003").map((e) => e.id)).toContain("qz003_que")
  // Translation rows (current and history), speech manifest and recording bytes are unchanged and still bound to active keys.
  expect(assets()).toEqual(assetsBefore)
  const active = new Set(entries.map((e) => e.id))
  const translated = (assetsBefore.translationCurrent!.data as { entries: Array<{ id: string }> }).entries
  expect(translated.every((e) => active.has(e.id))).toBe(true)
  const recorded = (assetsBefore.ttsCurrent!.data as { entries: Array<{ textId: string }> }).entries
  expect(recorded.every((e) => active.has(e.textId))).toBe(true)
})

it("AC-31: making a page eligible before group k regenerates groups k and later; earlier groups are reused", async () => {
  setConfig("quiz_generation:\n  pages_per_quiz: 2\n")
  seed(5, [3])
  await run()
  expect(current().data.quizzes.map((q) => q.pageIds)).toEqual([["pg001", "pg002"], ["pg004", "pg005"]])
  const before = current().data.quizzes
  writePage(3, "Lesson 3")
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(4)
  expect([pagesOf(2), pagesOf(3)]).toEqual([["pg003", "pg004"], ["pg005"]])
  expect(byId("qz001")).toEqual(before[0])
  // The old [pg004, pg005] quiz is unedited and evidenced, but its captured
  // group is no current batch: it retires to history (B6.5 item 12).
  expect(current().data.quizzes.map((q) => [q.quizId, q.pageIds])).toEqual([
    ["qz001", ["pg001", "pg002"]], ["qz003", ["pg003", "pg004"]], ["qz004", ["pg005"]],
  ])
  expect(historyIds().has("qz002")).toBe(true)
})

it.each([
  ["prompt bytes", () => {
    const dir = path.join(root, label, "prompts")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "quiz_generation.liquid"), fs.readFileSync(path.join(prompts, "quiz_generation.liquid"), "utf8") + "\nBe brief.")
  }, true],
  ["model", () => setConfig("quiz_generation:\n  pages_per_quiz: 1\n  model: ollama:other\n"), true],
  ["retry limit", () => setConfig("quiz_generation:\n  pages_per_quiz: 1\n  max_retries: 7\n"), true],
  ["language", () => fs.writeFileSync(configPath, baseConfig.replace("editing_language: en", "editing_language: fr") + "quiz_generation:\n  pages_per_quiz: 1\n"), true],
  ["section types", () => setConfig("quiz_generation:\n  pages_per_quiz: 1\n  quiz_section_types: [content]\n"), true],
  ["an equal-value config save (default retry limit written explicitly)", () => setConfig("quiz_generation:\n  pages_per_quiz: 1\n  max_retries: 5\n"), false],
  ["a timeout-only change", () => setConfig("quiz_generation:\n  pages_per_quiz: 1\n  timeout: 300\n"), false],
] as const)("AC-30: %s", async (_name, change, regenerates) => {
  seed(2)
  await run()
  change()
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(regenerates ? 4 : 2)
  expect(versions()).toBe(regenerates ? 2 : 1)
})

it("AC-33: an author edit of one quiz and a reorder of others leave a following unchanged run at zero calls and versions", async () => {
  seed(3)
  await run()
  const loaded = await json("quizzes")
  const [a, b, c] = loaded.quizzes.quizzes
  const evidence = evidenceWrites()
  const response = await send("quizzes", { ...loaded.quizzes, quizzes: [{ ...a, question: "My own question" }, c, b], baseVersion: loaded.version })
  expect(response.status, await response.clone().text()).toBe(200)
  const saved = current()
  expect(saved.data.quizzes.find((q) => q.quizId === "qz001")).toMatchObject({ source: "manual" })
  expect(evidenceWrites()).toBe(evidence)
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(3)
  expect(current()).toEqual(saved)
})

it("AC-41 / B6.5 items 5, 10, 12: a mixed run keeps protected, reused and extra quizzes, replaces only the retiring evidenced quiz in place", async () => {
  seed(3)
  await run()
  // An Add-after quiz on exactly group 2's pages: several current AI quizzes now
  // have pageIds ["pg002"], but only the receipt selects qz002.
  const extra = await addQuiz({ pageIds: ["pg002"], afterPageId: "pg002", placement: "after" })
  expect(ids()).toEqual(["qz001", "qz002", "qz004", "qz003"])
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(4)
  // Protect group 1 by an author edit.
  const loaded = await json("quizzes")
  loaded.quizzes.quizzes[0].question = "My own question"
  expect((await send("quizzes", { ...loaded.quizzes, baseVersion: loaded.version })).status).toBe(200)
  const before = current().data.quizzes
  const evidence = evidenceWrites()

  writePage(2, "Lesson 2, revised")
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(5)
  expect(pagesOf(4)).toEqual(["pg002"])
  // Retained relative order; the regenerated quiz takes qz002's place before the
  // shared-anchor extra; the stable anchor sort is unchanged.
  expect(ids()).toEqual(["qz001", "qz005", "qz004", "qz003"])
  expect(byId("qz001")).toEqual(before[0])
  expect(byId("qz004")).toEqual({ ...extra, quizIndex: 2 })
  expect(byId("qz003")).toEqual(before[3])
  expect(evidenceWrites()).toBe(evidence + 1)
  // B6.6: with a protected group the C1 baseline is left for an explicit Keep.
  expect(sourceState()).toMatchObject({ needsUpdate: true })
})

const groups = () => current().data.quizzes.map((q) => q.pageIds)

it("B6.5 item 12 (narrow retirement): membership changes retire obsolete evidenced quizzes with fresh IDs; an old receipt never resurrects a retired ID", async () => {
  setConfig("quiz_generation:\n  pages_per_quiz: 2\n")
  seed(6)
  await run()
  expect(groups()).toEqual([["pg001", "pg002"], ["pg003", "pg004"], ["pg005", "pg006"]])
  const seen = new Set(ids())
  const expectFresh = () => { for (const id of ids()) { expect(seen.has(id)).toBe(false); seen.add(id) } }

  setConfig("quiz_generation:\n  pages_per_quiz: 3\n")
  expect(await run()).toEqual({ status: "completed" })
  expect(groups()).toEqual([["pg001", "pg002", "pg003"], ["pg004", "pg005", "pg006"]])
  expectFresh()
  // Back to 2: the former receipts name retired quizzes, which stay in history only.
  setConfig("quiz_generation:\n  pages_per_quiz: 2\n")
  expect(await run()).toEqual({ status: "completed" })
  expect(groups()).toEqual([["pg001", "pg002"], ["pg003", "pg004"], ["pg005", "pg006"]])
  expectFresh()
  setConfig("quiz_generation:\n  pages_per_quiz: 4\n")
  expect(await run()).toEqual({ status: "completed" })
  expect(groups()).toEqual([["pg001", "pg002", "pg003", "pg004"], ["pg005", "pg006"]])
  expectFresh()
  expect(generateObject).toHaveBeenCalledTimes(3 + 2 + 3 + 2)
  expect(versions()).toBe(4)
  for (const id of seen) expect(historyIds().has(id)).toBe(true)
  // The same inputs again: zero calls and no version.
  expect(await run()).toEqual({ status: "completed" })
  expect([generateObject.mock.calls.length, versions()]).toEqual([10, 4])
})

it("B6.5 item 12 (narrow retirement): pruning a page retires its evidenced quiz in one publication with zero provider calls", async () => {
  seed(4)
  await run()
  const before = current().data.quizzes
  const evidence = evidenceWrites()
  writePage(2, "Lesson 2", true)
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(4)
  expect(versions()).toBe(2)
  expect(ids()).toEqual(["qz001", "qz003", "qz004"])
  expect(current().data.quizzes).toEqual([before[0], before[2], before[3]].map((q, quizIndex) => ({ ...q, quizIndex })))
  expect(historyIds().has("qz002")).toBe(true)
  // Retirement mints no receipt for the retained quizzes; prior receipts stay.
  expect(evidenceWrites()).toBe(evidence)
  expect(sourceState()).toMatchObject({ needsUpdate: false })
  expect(await run()).toEqual({ status: "completed" })
  expect([generateObject.mock.calls.length, versions()]).toEqual([4, 2])
})

it("B6.5 item 12 (narrow retirement): manual, Add-after and receipt-less extras stay through a membership change", async () => {
  seed(4)
  const db = book()
  // A legacy AI quiz with no receipt on pages 3+4.
  db.putNodeData("quiz-generation", "book", { generatedAt: "legacy", language: "en", pagesPerQuiz: 1, quizzes: [{
    quizId: "qz001", quizIndex: 0, afterPageId: "pg004", pageIds: ["pg003", "pg004"], question: "Legacy?", answerIndex: 0, reasoning: "legacy", source: "ai",
    options: ["a", "b", "c"].map((text) => ({ text, explanation: `${text}-why` })) }] })
  db.close()
  await run()
  const legacy = byId("qz001")!
  const added = await addQuiz({ pageIds: ["pg001", "pg002"], afterPageId: "pg002", placement: "after" })
  const loaded = await json("quizzes") as { version: number; quizzes: QuizGenerationOutput }
  const manualId = loaded.quizzes.quizzes.find((q) => q.pageIds[0] === "pg001" && q.pageIds.length === 1)!.quizId!
  loaded.quizzes.quizzes = loaded.quizzes.quizzes.map((q) => q.quizId === manualId ? { ...q, question: "My own question" } : q)
  expect((await send("quizzes", { ...loaded.quizzes, baseVersion: loaded.version })).status).toBe(200)
  const manual = byId(manualId)!
  expect(manual.source).toBe("manual")

  setConfig("quiz_generation:\n  pages_per_quiz: 2\n")
  expect(await run()).toEqual({ status: "completed" })
  const after = current().data.quizzes
  expect(after.find((q) => q.quizId === manualId)).toEqual({ ...manual, quizIndex: expect.any(Number) })
  expect(after.find((q) => q.quizId === added.quizId)).toEqual({ ...added, quizIndex: expect.any(Number) })
  expect(after.find((q) => q.quizId === "qz001")).toEqual({ ...legacy, quizIndex: expect.any(Number) })
  // The unedited evidenced single-page quizzes for pages 2-4 retired; [1,2] and [3,4] were generated.
  const ordinary = after.filter((q) => q.source === "ai" && ![added.quizId, "qz001"].includes(q.quizId))
  expect(ordinary.map((q) => q.pageIds)).toEqual([["pg001", "pg002"], ["pg003", "pg004"]])
})

it("AC-40: the DAG runner applies the same retirement-only publication", async () => {
  seed(4)
  await runDag()
  writePage(2, "Lesson 2", true)
  await runDag()
  expect(generateObject).toHaveBeenCalledTimes(4)
  expect([ids(), versions()]).toEqual([["qz001", "qz003", "qz004"], 2])
  await run()
  expect([generateObject.mock.calls.length, versions()]).toEqual([4, 2])
})

it("AC-41: Add Quiz → Replace writes no evidence; the group then has no receipt and is generated beside the added quiz", async () => {
  seed(2)
  await run()
  const evidence = evidenceWrites()
  const replaced = await addQuiz({ pageIds: ["pg001"], afterPageId: "pg001", placement: "replace" })
  expect(replaced.quizId).toBe("qz003")
  expect(evidenceWrites()).toBe(evidence)
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(4)
  expect(pagesOf(3)).toEqual(["pg001"])
  // Appended after the quiz already at its anchor; no retired ID is current.
  expect(ids()).toEqual(["qz003", "qz004", "qz002"])
  expect(byId("qz003")).toEqual({ ...replaced, quizIndex: 0 })
})

it("AC-37: legacy AI quizzes without receipts are regenerated beside, kept as extras, then reused", async () => {
  seed(2)
  const db = book()
  db.putNodeData("quiz-generation", "book", { generatedAt: "legacy", language: "en", pagesPerQuiz: 1, quizzes: [1, 2].map((n, index) => ({
    quizId: `qz00${n}`, quizIndex: index, afterPageId: pageId(n), pageIds: [pageId(n)], question: `Legacy ${n}?`, answerIndex: 0, reasoning: "legacy", source: "ai",
    options: ["a", "b", "c"].map((text) => ({ text, explanation: `${text}-why` })),
  })) })
  db.close()
  const legacy = (await json("quizzes")).quizzes.quizzes
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(ids()).toEqual(["qz001", "qz003", "qz002", "qz004"])
  expect(byId("qz001")).toEqual({ ...legacy[0], quizIndex: 0 })
  expect(evidenceWrites()).toBe(2)
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(versions()).toBe(2)
})

it("AC-36: legacy empty output without proof is published once (no call), then the evidenced empty run is reused; one eligible page regenerates", async () => {
  seed(2, [1, 2])
  // Legacy empty output with no empty receipt: looking empty certifies nothing.
  const db = book(); db.putNodeData("quiz-generation", "book", { generatedAt: "legacy", language: "en", pagesPerQuiz: 1, quizzes: [] }); db.close()
  expect(await run()).toEqual({ status: "completed" })
  expect(current()).toMatchObject({ version: 2, data: { quizzes: [] } })
  expect(evidenceWrites()).toBe(1)
  expect(await run()).toEqual({ status: "completed" })
  expect([versions(), evidenceWrites()]).toEqual([2, 1])
  expect(generateObject).not.toHaveBeenCalled()
  writePage(2, "Lesson 2")
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(ids()).toEqual(["qz001"])
})

it("AC-33 / AC-36: an evidenced empty run stays reused after an author PUT and an HTTP restore; an invalidated selection is not", async () => {
  seed(2, [1, 2])
  expect(await run()).toEqual({ status: "completed" })
  expect([versions(), evidenceWrites()]).toEqual([1, 1])
  const loaded = await json("quizzes")
  const added = { quizIndex: 0, afterPageId: "pg001", pageIds: ["pg001"], question: "My own?", answerIndex: 0, reasoning: "",
    options: ["a", "b", "c"].map((text) => ({ text, explanation: `${text}-why` })) }
  const saved = await send("quizzes", { ...loaded.quizzes, quizzes: [added], baseVersion: loaded.version })
  expect(saved.status, await saved.clone().text()).toBe(200)
  expect(current()).toMatchObject({ version: 2, data: { quizzes: [{ source: "manual", question: "My own?" }] } })
  expect(evidenceWrites()).toBe(1)
  expect(await run()).toEqual({ status: "completed" })
  expect([versions(), current().version, evidenceWrites()]).toEqual([2, 2, 1])

  const restored = await send("versions/quiz-generation/book/restore", { version: 1, baseVersion: 2 }, "POST")
  expect(restored.status, await restored.clone().text()).toBe(200)
  expect([versions(), current().version, evidenceWrites()]).toEqual([2, 1, 1])
  expect(await run()).toEqual({ status: "completed" })
  expect([versions(), current().version, evidenceWrites()]).toEqual([2, 1, 1])
  expect(generateObject).not.toHaveBeenCalled()

  // An invalidated selection is absent output: the old proof does not certify it.
  const db = book(); db.clearNodesByType(["quiz-generation"]); db.close()
  expect(await run()).toEqual({ status: "completed" })
  expect([versions(), current().version, evidenceWrites()]).toEqual([4, 4, 2])
  expect(generateObject).not.toHaveBeenCalled()
})

it("AC-38: after a restore reuse follows only the binding, and the restore writes no evidence", async () => {
  seed(2)
  await run()
  writePage(2, "Lesson 2, revised")
  await run()
  expect(ids()).toEqual(["qz001", "qz003"])
  const evidence = evidenceWrites()
  const db = book(); expect(db.setCurrentNodeVersion("quiz-generation", "book", 1)).toBe(true); db.close()
  expect(evidenceWrites()).toBe(evidence)
  expect(await run()).toEqual({ status: "completed" })
  // qz001 still matches its receipt; restored qz002's recipe names the old text.
  expect(generateObject).toHaveBeenCalledTimes(4)
  expect(pagesOf(3)).toEqual(["pg002"])
  expect(ids()).toEqual(["qz001", "qz004"])
})

it("AC-38: a failed generation keeps the prior output and evidence", async () => {
  seed(2)
  await run()
  const before = current()
  writePage(2, "Lesson 2, revised")
  generateObject.mockRejectedValueOnce(new Error("provider unavailable"))
  expect((await run()).status).toBe("failed")
  expect(current()).toEqual(before)
  expect(evidenceWrites()).toBe(2)
})

it("AC-38: cancelling before publication keeps the prior output, evidence and history", async () => {
  seed(2)
  await run()
  const before = current()
  writePage(2, "Lesson 2, revised")
  let finish: (() => void) | undefined
  generateObject.mockImplementationOnce(({ context }: Request) => new Promise((resolve) => {
    finish = () => resolve({ object: { reasoning: "", question: `About ${context.page_texts[0].pageId}?`, answer_index: 0, options: ["a", "b", "c"].map((text) => ({ text, explanation: text })) } })
  }))
  const cancelled = run()
  await vi.waitFor(() => expect(finish).toBeDefined())
  expect((await send("stages/cancel", {}, "POST")).status).toBe(202)
  finish?.()
  expect(await cancelled).toEqual({ status: "cancelled" })
  expect(current()).toEqual(before)
  expect([versions(), evidenceWrites()]).toEqual([1, 2])
  // The next run regenerates only the changed group.
  expect(await run()).toEqual({ status: "completed" })
  expect(generateObject).toHaveBeenCalledTimes(4)
  expect(pagesOf(3)).toEqual(["pg002"])
})

it("AC-38: inputs changed during the call fail without publishing reused or generated units", async () => {
  seed(2)
  await run()
  writePage(2, "Lesson 2, revised")
  generateObject.mockImplementationOnce(async ({ context }: Request) => {
    writePage(1, "Lesson 1, changed during the call")
    return { object: { reasoning: "", question: `About ${context.page_texts[0].pageId}?`, answer_index: 0, options: ["a", "b", "c"].map((text) => ({ text, explanation: text })) } }
  })
  const result = await run()
  expect(result.status).toBe("failed")
  expect(result.error).toContain("Source inputs changed")
  expect(versions()).toBe(1)
  expect(evidenceWrites()).toBe(2)
})

it("AC-38 / B6.11: an admitted operation keeps its captured prompt, model and settings through global saves; the next requested run uses the saved inputs", async () => {
  // Global prompt saves write the prompts directory, so it is a disposable copy outside the books root.
  const globalPrompts = fs.mkdtempSync(path.join(os.tmpdir(), "adt-quiz-global-prompts-"))
  try {
    fs.cpSync(prompts, globalPrompts, { recursive: true })
    mount(globalPrompts)
    seed(1)
    const original = fs.readFileSync(path.join(prompts, "quiz_generation.liquid"), "utf8")
    const marker = "GLOBAL SAVE DURING THE RUN"
    type Admitted = { modelId: string; render: () => Promise<unknown> }
    let finish: (() => void) | undefined, admitted: { modelId: string; rendered: string } | undefined
    generateObject.mockImplementationOnce((request: Request, operation: Admitted) => new Promise((resolve) => {
      finish = async () => {
        admitted = { modelId: operation.modelId, rendered: JSON.stringify(await operation.render()) }
        resolve({ object: { reasoning: "", question: "About pg001?", answer_index: 0, options: ["a", "b", "c"].map((text) => ({ text, explanation: text })) } })
      }
    }))
    const first = run()
    await vi.waitFor(() => expect(finish).toBeDefined())
    // Global saves while the operation is in flight: the prompt and the default
    // model through their real routes, a consumed setting in the global config.
    const saved = await app.request("/prompts/quiz_generation", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: original.replace(/\{% endchat %\}\s*$/, `${marker}\n{% endchat %}\n`) }) })
    expect(saved.status, await saved.clone().text()).toBe(200)
    setConfig("quiz_generation:\n  pages_per_quiz: 1\n  max_retries: 7\n")
    // Saves carry the revision they were read at, as the Studio sends it.
    const { choices } = await (await app.request("/config/default-model")).json() as { choices: { revision: number } }
    const model = await app.request("/config/default-model", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: "ollama:other", expectedRevision: choices.revision }) })
    expect(model.status, await model.clone().text()).toBe(200)
    finish!()
    // The admitted operation generated and published with the values captured at admission.
    expect(await first).toEqual({ status: "completed" })
    const request = generateObject.mock.calls[0][0] as { maxRetries?: number }
    expect([admitted!.modelId, request.maxRetries, admitted!.rendered.includes(marker)]).toEqual(["ollama:tinyllama", 5, false])
    expect([versions(), evidenceWrites()]).toEqual([1, 1])
    // Its receipt names the admitted inputs, so the next requested operation does not reuse it:
    // it captures the saved prompt, model and setting and publishes a new version.
    let next: { modelId: string; rendered: string } | undefined
    generateObject.mockImplementationOnce(async (_request: Request, operation: Admitted) => {
      next = { modelId: operation.modelId, rendered: JSON.stringify(await operation.render()) }
      return { object: { reasoning: "", question: "About pg001 again?", answer_index: 0, options: ["a", "b", "c"].map((text) => ({ text, explanation: text })) } }
    })
    expect(await run()).toEqual({ status: "completed" })
    expect(generateObject).toHaveBeenCalledTimes(2)
    expect([next!.modelId, (generateObject.mock.calls[1][0] as { maxRetries?: number }).maxRetries, next!.rendered.includes(marker)]).toEqual(["ollama:other", 7, true])
    expect([versions(), evidenceWrites()]).toEqual([2, 2])
    // The new receipt names the saved inputs: an unchanged run reuses it.
    expect(await run()).toEqual({ status: "completed" })
    expect([generateObject.mock.calls.length, versions()]).toEqual([2, 2])
  } finally { fs.rmSync(globalPrompts, { recursive: true, force: true }) }
})

it("AC-38: Keep writes no evidence and does not certify the changed group", async () => {
  seed(2)
  await run()
  writePage(2, "Lesson 2, revised")
  expect(sourceState()).toMatchObject({ needsUpdate: true })
  expect((await send("source-generation/quizzes/keep", {}, "POST")).status).toBe(200)
  expect(sourceState()).toMatchObject({ needsUpdate: false })
  expect(evidenceWrites()).toBe(2)
  await run()
  expect(generateObject).toHaveBeenCalledTimes(3)
  expect(pagesOf(2)).toEqual(["pg002"])
})

it("AC-38 / B6.5 item 10 (DAG): a global save after pipeline admission and before the quiz operation is captured at that operation's admission and used for its request and receipt", async () => {
  seed(1)
  dag.beforeQuiz = async () => {
    // The pipeline has already read its configuration; this operation has not been admitted yet.
    setConfig("quiz_generation:\n  pages_per_quiz: 1\n  max_retries: 7\n")
    // Saves carry the revision they were read at, as the Studio sends it.
    const { choices } = await (await app.request("/config/default-model")).json() as { choices: { revision: number } }
    const model = await app.request("/config/default-model", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: "ollama:other", expectedRevision: choices.revision }) })
    expect(model.status, await model.clone().text()).toBe(200)
  }
  await runDag()
  expect(generateObject).toHaveBeenCalledTimes(1)
  const [request, operation] = generateObject.mock.calls[0] as [{ maxRetries?: number }, { modelId: string }]
  expect([operation.modelId, request.maxRetries]).toEqual(["ollama:other", 7])
  expect([versions(), evidenceWrites()]).toEqual([1, 1])
  // The receipt names the same captured values: an API run on the same global inputs reuses it.
  expect(await run()).toEqual({ status: "completed" })
  expect([generateObject.mock.calls.length, versions()]).toEqual([1, 1])
})

it("AC-40: receipts written by either runner are accepted by the other on unchanged inputs", async () => {
  seed(2)
  await runDag()
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(evidenceWrites()).toBe(2)
  await run()
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(versions()).toBe(1)

  writePage(2, "Lesson 2, revised")
  await run()
  expect(generateObject).toHaveBeenCalledTimes(3)
  expect(versions()).toBe(2)
  await runDag()
  expect(generateObject).toHaveBeenCalledTimes(3)
  expect(versions()).toBe(2)
  expect((await json("debug/llm-logs?step=quiz-generation")).logs).toHaveLength(3)
})
