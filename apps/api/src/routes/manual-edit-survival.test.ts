import { storyboardInputSources } from "../services/storyboard-input-sources.js"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, openBookDb, withBookWriter } from "@adt/storage"
import { reconcileTextCatalog, packageAdtWeb, loadBookConfig, readStoryboardProtection } from "@adt/pipeline"
import { PIPELINE, QuizGenerationOutput } from "@adt/types"
import { z } from "zod"
import { createPageRoutes } from "./pages.js"
import { createTextCatalogRoutes } from "./text-catalog.js"
import { createTocRoutes } from "./toc.js"
import { createQuizRoutes } from "./quizzes.js"
import { createGlossaryRoutes } from "./glossary.js"
import { createStageRoutes } from "./stages.js"
import { createDebugRoutes } from "./debug.js"
import { createOutputRoutes } from "./outputs.js"
import type { AuthoredReplacement, OutputStatus, TextCatalogOutput } from "@adt/types"
import { createAdtPreviewRoutes } from "./adt-preview.js"
import { createTaskService } from "../services/task-service.js"
import { createStageRunner } from "../services/stage-runner.js"
import { createStageService } from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { bookWriterMiddleware } from "../middleware/book-writer.js"
import { errorHandler } from "../middleware/error-handler.js"

const { sectionPage, generateToc, generateAllQuizzes, generateObject, renderPage } = vi.hoisted(() => ({ sectionPage: vi.fn(), generateToc: vi.fn(), generateAllQuizzes: vi.fn(), generateObject: vi.fn(), renderPage: vi.fn() }))
vi.mock("@adt/pipeline", async (original) => ({ ...await original<typeof import("@adt/pipeline")>(), sectionPage, generateToc, generateAllQuizzes, renderPage }))
vi.mock("@adt/llm", async (original) => ({ ...await original<typeof import("@adt/llm")>(), createLLMModel: () => ({ generateObject }) }))

let root: string, app: Hono, configPath: string
let service: ReturnType<typeof createStageService>
let bus: ReturnType<typeof createBookEventBus>
const label = "manual-fixture"
const prompts = path.resolve("prompts"), assets = path.resolve("assets/adt")
const book = () => createBookStorage(label, root)
const section = (id: string, text: string) => ({ sectionId: `${id}_sec001`, sectionType: "text_only", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [{ nodeId: `${id}_t001`, role: "section_text", text, isPruned: false }] })
const quiz = (question = "AI question") => ({ quizIndex: 0, afterPageId: "pg001", pageIds: ["pg001"], question, answerIndex: 0, reasoning: "", options: [{ text: "One", explanation: "Correct" }, { text: "Two", explanation: "No" }, { text: "Three", explanation: "No" }] })
async function send(url: string, body: unknown, method = "PUT") {
  const page = /^pages\/([^/]+)\/rendering$/.exec(url)
  if (page && method === "PUT") {
    const db = book()
    try { body = { baseVersion: db.getSelectedNodeVersion("web-rendering", page[1]) ?? 0, ...(body as object) } }
    finally { db.close() }
  }
  const restore = /^versions\/web-rendering\/([^/]+)\/restore$/.exec(url)
  if (restore && method === "POST") {
    const storage = book()
    try {
      const state = readStoryboardProtection(storage, label, root, configPath, storyboardInputSources(prompts, configPath, root, label), undefined, [restore[1]])
      body = { storyboardConsent: { action: "restore", inputReceipt: state.inputReceipt, pages: state.pages, sectionIds: [] }, ...(body as object) }
    } finally { storage.close() }
  }
  return app.request(`/books/${label}/${url}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
}
async function json(url: string) { const response = await app.request(`/books/${label}/${url}`); expect(response.status, await response.clone().text()).toBe(200); return response.json() }
function mergeConsent(pageIds: string[], sectionIds: string[]) {
  const storage = book()
  try {
    const snapshot = readStoryboardProtection(storage, label, root, configPath, storyboardInputSources(prompts, configPath, root, label))
    return { action: "merge", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => pageIds.includes(page.pageId)), sectionIds }
  } finally { storage.close() }
}
async function sectioningConsent() {
  return (await json("step-status")).protectedWork.filter((record: { node: string }) => record.node === "page-sectioning")
    .map(({ pageNumber: _, ...record }: Record<string, unknown>) => record)
}
function read(node: string, itemId = "book") { const db = book(); try { return db.getLatestNodeData(node, itemId) } finally { db.close() } }
async function run(stage: string, extra = {}, timeout = 5000) {
  let done: { status: string; error?: string } | undefined
  const dispose = bus.addListener(label, (event) => {
    if (event.type === "stage-run-complete") done = { status: "completed" }
    if (event.type === "stage-run-error") done = { status: "failed", error: event.error }
    if (event.type === "stage-run-cancelled") done = { status: "cancelled" }
  })
  try {
    const response = await send("stages/run", { fromStage: stage, toStage: stage, ...extra }, "POST")
    expect(response.status, await response.clone().text()).toBe(200)
    await vi.waitFor(() => expect(done).toBeDefined(), { timeout })
    return done!
  } finally { dispose() }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-manual-survival-"))
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, 'default_model: ollama:tinyllama\nrole_types:\n  section_text: Text\nstructure_types: {}\noutput_languages: [en, fr]\ncore_tts:\n  latex_to_speech: false\n  language_normalization: false\n')
  const db = book()
  for (let n = 1; n <= 3; n++) {
    const id = `pg00${n}`
    db.putExtractedPage({ pageId: id, pageNumber: n, text: "Source", images: n === 1 ? [{ imageId: "pg001_im001", buffer: Buffer.from("image"), format: "png", hash: "image", width: 1, height: 1 }] : [], pageImage: { imageId: `${id}_page`, buffer: Buffer.from("image"), format: "png", hash: "image", width: 1, height: 1 } })
    db.putNodeData("page-sectioning", id, { source: "ai", reasoning: "", sections: [section(id, "Saved page text")] })
    db.putNodeData("web-rendering", id, { sections: [{ sectionIndex: 0, sectionType: "text_only", reasoning: "", html: `<section data-section-id="${id}_sec001"><p data-id="${id}_t001">Saved page text</p>${n === 1 ? '<img data-id="pg001_im001" />' : ""}</section>` }] })
  }
  db.putNodeData("metadata", "book", { language_code: "en", title: "Fixture" })
  db.putNodeData("toc-generation", "book", { source: "ai", entries: [{ id: "toc1", title: "AI TOC", sectionId: "pg001_sec001", href: "pg001_sec001.html", chapterId: "ch1", level: 1 }], pageCount: 3, generatedAt: "before" })
  db.putNodeData("quiz-generation", "book", { generatedAt: "before", language: "en", pagesPerQuiz: 1, quizzes: [{ ...quiz(), quizId: "qz001", source: "ai" }] })
  reconcileTextCatalog(db)
  db.close()
  sectionPage.mockReset().mockResolvedValue({ reasoning: "new", sections: [] })
  generateToc.mockReset().mockResolvedValue({ entries: [], pageCount: 3, generatedAt: "new" })
  generateAllQuizzes.mockReset().mockResolvedValue({ generatedAt: "new", language: "en", pagesPerQuiz: 1, quizzes: [quiz("New AI question")] })
  generateObject.mockReset().mockImplementation(async ({ context, prompt }: { context: { texts?: Array<{ text: string }> }; prompt: string }) => ({ object: prompt.includes("glossary") ? { items: [], reasoning: "fixture" } : { translations: (context.texts ?? []).map((t) => `French ${t.text}`) } }))
  renderPage.mockReset().mockImplementation(async ({ sectioning, pageId }: { sectioning: import("@adt/types").PageSectioningOutput; pageId: string }) => ({ sections: sectioning.sections.map((section, sectionIndex) => ({ sectionIndex, sectionId: section.sectionId, sectionType: section.sectionType, reasoning: "fixture", html: `<section data-section-id="${section.sectionId}">${section.nodes.map((node) => `<p data-id="${node.nodeId}">${node.text ?? ""}</p>`).join("")}${pageId === "pg001" ? '<img data-id="pg001_im001" />' : ""}</section>` })) }))
  bus = createBookEventBus()
  const decisions = createPageErrorDecisions(bus)
  service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().use("/books/:label/*", bookWriterMiddleware(root))
    .route("/", createPageRoutes(root, prompts, assets, configPath))
    .route("/", createTextCatalogRoutes(root, prompts, configPath))
    .route("/", createTocRoutes(root))
    .route("/", createQuizRoutes(root, prompts, configPath))
    .route("/", createGlossaryRoutes(root, prompts, configPath))
    .route("/", createDebugRoutes(root, prompts, configPath))
    .route("/", createOutputRoutes(root, prompts, configPath))
    .route("/", createAdtPreviewRoutes(root, assets, configPath, prompts))
    .route("/", createStageRoutes(service, bus, decisions, root, prompts, assets, configPath))
  app.onError(errorHandler)
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

// Regression adapted from the final independent Codex review's HTTP probe.
it.each([false, true])("retains raw protected translation groups through Save, next run and output (unrelated edit=%s)", async edit => {
  const catalog = await json("text-catalog")
  const entries = catalog.entries.map((entry: { id: string }) => ({
    id: entry.id, text: `Saved ${entry.id}`, source: "manual" as const,
    legacyNote: { annotation: `note-${entry.id}`, order: [2, 1] },
  }))
  const first = entries.find((entry: { id: string }) => entry.id === "pg001_t001")!
  const protectedEntries = [...entries, { id: first.id, text: "Unknown duplicate correction", legacyNote: { annotation: "hidden-copy", order: [7, 3] } }]
  const storage = book()
  storage.putNodeData("text-catalog-translation", "fr", { entries: protectedEntries })
  storage.close()
  const prior = read("text-catalog-translation", "fr")!
  const neighbors = [read("page-sectioning", "pg002"), read("web-rendering", "pg002")]
  const loaded = await json("text-catalog")
  const response = await send("text-catalog-translation/fr", {
    entries: protectedEntries.map(({ id, text }) => ({ id, text: edit && id === "pg002_t001" ? "Unrelated correction" : text,
      // Neither authorship nor opaque metadata is trusted from the caller.
      source: "ai", legacyNote: { annotation: "forged" },
    })),
    baseVersion: loaded.translations.fr.version, sourceVersion: loaded.version,
    sourceSignature: loaded.translations.fr.sourceSignature,
  })
  expect(response.status, await response.clone().text()).toBe(200)
  const receipt = await response.json()
  const saved = read("text-catalog-translation", "fr")!
  const expected = protectedEntries.map(entry => edit && entry.id === "pg002_t001"
    ? expect.objectContaining({ ...entry, text: "Unrelated correction", source: "manual" }) : entry)
  expect(receipt).toEqual({ version: prior.version + 1, entries: expected })
  expect((saved.data as TextCatalogOutput).entries).toEqual(expected)
  expect((await json("text-catalog")).translations.fr.entries).toEqual(receipt.entries)
  expect((await run("translate")).status).toBe("completed")
  expect(generateObject).not.toHaveBeenCalled()
  expect(read("text-catalog-translation", "fr")).toEqual(saved)
  expect([read("page-sectioning", "pg002"), read("web-rendering", "pg002")]).toEqual(neighbors)
  expect((await json("debug/versions/text-catalog-translation/fr?includeData=true")).versions)
    .toEqual(expect.arrayContaining([expect.objectContaining({ version: prior.version, data: prior.data })]))
  expect(JSON.stringify(await json("adt-preview/content/i18n/fr/texts.json"))).toContain(first.text)
  const db = book()
  try {
    await packageAdtWeb(db, { bookDir: db.bookDir!, booksRoot: path.dirname(db.bookDir!), label, language: "en", outputLanguages: ["en", "fr"], title: "Fixture", webAssetsDir: assets, promptsDir: prompts, configDir: path.resolve("config"), config: loadBookConfig(label, root, configPath) })
    expect(fs.readFileSync(path.join(db.bookDir!, "adt/content/i18n/fr/texts.json"), "utf8")).toContain(first.text)
  } finally { db.close() }
}, 30_000)

async function saveProtected() {
  for (const id of ["pg001", "pg002", "pg003"]) {
    expect((await send(`pages/${id}/sectioning`, { ...read("page-sectioning", id)!.data as object, sections: [{ ...section(id, "Saved page text"), textColor: "#111111" }], baseVersion: 1 })).status).toBe(200)
  }
  const toc = await json("toc")
  expect((await send("toc", { ...toc, entries: [{ ...toc.entries[0], title: "Manual contents" }], baseVersion: toc.version })).status).toBe(200)
  const quizzes = await json("quizzes")
  expect((await send("quizzes", { ...quizzes.quizzes, quizzes: [{ ...quizzes.quizzes.quizzes[0], question: "Manual question" }], baseVersion: quizzes.version })).status).toBe(200)
  const page = await json("pages/pg001")
  expect((await send("pages/pg001/image-captioning", { captions: [{ imageId: "pg001_im001", caption: "Manual caption", reasoning: "" }], baseVersion: 0, sourceSignature: page.captionSourceSignature })).status).toBe(200)
  expect((await send("glossary", { items: [{ id: "gl001", word: "Term", definition: "Manual definition", variations: [], emojis: [], source: "manual" }], pageCount: 3, generatedAt: "fixture" })).status).toBe(200)
  const catalog = await json("text-catalog")
  expect((await send("text-catalog-translation/fr", { entries: catalog.entries.map((e: { id: string }) => ({ id: e.id, text: `Manual French ${e.id}` })), baseVersion: 0, sourceVersion: catalog.version, sourceSignature: catalog.translationSourceSignatures.fr })).status).toBe(200)
}

it.each([false, true])("combined Sectioning to Storyboard honors the named default-off consent (replace=%s)", async replace => {
  await saveProtected()
  const prepared = book()
  for (const stage of PIPELINE.filter(stage => stage.name === "extract")) for (const step of stage.steps) prepared.markStepCompleted(step.name)
  prepared.putNodeData("book-outline", "book", { entries: [], styleClusters: [], reasoning: "fixture" })
  prepared.close()
  const prior = ["pg001", "pg002", "pg003"].map(id => ({ id, row: read("page-sectioning", id)! }))
  const consent = await sectioningConsent()
  expect((await run("sectioning", { toStage: "storyboard", replaceManual: replace, protectedReplacements: replace ? consent : [] })).status).toBe("completed")
  expect(sectionPage).toHaveBeenCalledTimes(replace ? 3 : 0)
  for (const { id, row } of prior) {
    if (replace) {
      expect(read("page-sectioning", id)!.data).toMatchObject({ source: "ai" })
      expect(read("page-sectioning", id)!.version).toBeGreaterThan(row.version)
    } else expect(read("page-sectioning", id)).toEqual(row)
    expect((await json(`debug/versions/page-sectioning/${id}?includeData=true`)).versions)
      .toEqual(expect.arrayContaining([expect.objectContaining({ version: row.version, data: row.data })]))
  }
})

it("saves, runs real admission/preparation/workers, reads history, previews and exports protected content", async () => {
  await saveProtected()
  const manualQuizId = (await json("quizzes")).quizzes.quizzes[0].quizId
  for (const stage of ["sectioning", "toc", "quizzes", "captions", "glossary", "translate"]) expect((await run(stage)).status).toBe("completed")
  expect(sectionPage).not.toHaveBeenCalled()
  expect(generateToc).not.toHaveBeenCalled()
  expect(read("page-sectioning", "pg001")!.version).toBe(2)
  expect((await json("toc")).entries[0].title).toBe("Manual contents")
  expect((await json("quizzes")).quizzes.quizzes).toEqual(expect.arrayContaining([expect.objectContaining({ quizId: manualQuizId, source: "manual", question: "Manual question" })]))
  // The stub returns an alternative for the protected group. Publication must
  // reject it too, even if an adapter supplies a retained/generated candidate.
  expect((await json("quizzes")).quizzes.quizzes).toHaveLength(1)
  expect((await run("sectioning", { toStage: "translate" })).status).toBe("completed")
  expect(read("image-captioning", "pg001")!.data).toMatchObject({ captions: [expect.objectContaining({ source: "manual", caption: "Manual caption" })] })
  expect(read("glossary")!.data).toMatchObject({ items: [expect.objectContaining({ source: "manual", definition: "Manual definition" })] })
  for (const [node, itemId] of [["page-sectioning", "pg001"], ["toc-generation", "book"], ["quiz-generation", "book"], ["text-catalog-translation", "fr"], ["image-captioning", "pg001"], ["glossary", "book"]]) {
    const history = await json(`debug/versions/${node}/${itemId}?includeData=true`)
    expect(JSON.stringify(history)).toContain('"manual"')
  }
  expect(JSON.stringify(await json("adt-preview/content/toc.json"))).toContain("Manual contents")
  expect(JSON.stringify(await json("adt-preview/content/i18n/fr/texts.json"))).toContain("Manual French pg001_t001")
  const preview = await app.request(`/books/${label}/adt-preview/pg001_sec001.html`)
  expect(preview.status).toBe(200)
  expect(await preview.text()).toContain("Saved page text")
  const quizPreview = await app.request(`/books/${label}/adt-preview/${manualQuizId}.html`)
  expect(quizPreview.status).toBe(200)
  expect(await quizPreview.text()).toContain("Manual question")
  const db = book()
  try {
    await packageAdtWeb(db, { bookDir: db.bookDir!, booksRoot: path.dirname(db.bookDir!), label, language: "en", outputLanguages: ["en", "fr"], title: "Fixture", webAssetsDir: assets, promptsDir: prompts, configDir: path.resolve("config"), config: loadBookConfig(label, root, configPath) })
    expect(fs.readFileSync(path.join(db.bookDir!, "adt/content/toc.json"), "utf8")).toContain("Manual contents")
    expect(fs.readFileSync(path.join(db.bookDir!, "adt/content/i18n/fr/texts.json"), "utf8")).toContain("Manual French pg001_t001")
    expect(fs.readFileSync(path.join(db.bookDir!, `adt/${manualQuizId}.html`), "utf8")).toContain("Manual question")
    expect(fs.readFileSync(path.join(db.bookDir!, "adt/pg001_sec001.html"), "utf8")).toContain("Saved page text")
  } finally { db.close() }
}, 60_000)

it("SPEC-0003 refinement of AC-12: restored AI pages remain unchanged until separately confirmed", async () => {
  const db = book()
  for (const stage of PIPELINE.filter((s) => s.name === "extract")) for (const step of stage.steps) db.markStepCompleted(step.name)
  db.putNodeData("book-outline", "book", { entries: [], styleClusters: [], reasoning: "fixture" })
  db.close()
  const generated = read("page-sectioning", "pg001")!
  await saveProtected()
  const edited = { ...read("page-sectioning", "pg001")!.data as object, sections: [section("pg001", "My correction")] }
  expect((await send("pages/pg001/sectioning", { ...edited, baseVersion: 2 })).status).toBe(200)
  const neighbors = [read("page-sectioning", "pg002"), read("page-sectioning", "pg003")]

  expect((await send("versions/page-sectioning/pg001/restore", { version: generated.version, baseVersion: 3 }, "POST")).status).toBe(200)
  expect(read("page-sectioning", "pg001")).toEqual(generated)
  expect([read("page-sectioning", "pg002"), read("page-sectioning", "pg003")]).toEqual(neighbors)
  const history = await json("debug/versions/page-sectioning/pg001?includeData=true")
  expect(history.versions).toEqual(expect.arrayContaining([expect.objectContaining({ version: 3, data: expect.objectContaining({ source: "manual", sections: edited.sections }) })]))
  expect(sectionPage).not.toHaveBeenCalled()

  expect((await run("sectioning")).status).toBe("completed")
  expect(sectionPage).not.toHaveBeenCalled()
  expect(read("page-sectioning", "pg001")).toEqual(generated)
  const consent = await json("step-status")
  const protectedReplacements = consent.protectedWork.filter((r: { node: string; itemId: string }) => r.node === "page-sectioning" && r.itemId === "pg001").map(({ pageNumber: _, ...record }: Record<string, unknown>) => record)
  expect((await run("sectioning", { replaceManual: true, protectedReplacements })).status).toBe("completed")
  expect(sectionPage).toHaveBeenCalledTimes(1)
  expect(read("page-sectioning", "pg001")!.version).toBeGreaterThan(3)
  expect([read("page-sectioning", "pg002"), read("page-sectioning", "pg003")]).toEqual(neighbors)
})

it("requires versions, returns the current version on conflict, rejects a concurrent writer and keeps restored authorship", async () => {
  await saveProtected()
  const cases = [
    ["toc", { ...await json("toc") }, "toc-generation", "book"],
    ["quizzes", (await json("quizzes")).quizzes, "quiz-generation", "book"],
    ["pages/pg001/sectioning", read("page-sectioning", "pg001")!.data, "page-sectioning", "pg001"],
  ] as const
  for (const [url, value, node, itemId] of cases) {
    const version = read(node, itemId)!.version
    expect((await send(url, value)).status).toBe(400)
    const stale = await send(url, { ...value as object, baseVersion: version - 1 })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ code: "VERSION_CONFLICT", currentVersion: version })
    const db = book(); db.markStepStarted(node === "quiz-generation" ? "quiz-generation" : node === "toc-generation" ? "toc-generation" : "page-sectioning"); db.close()
    expect((await send(url, { ...value as object, baseVersion: version })).status).toBe(409)
    const clear = book(); clear.markStepCompleted(node === "quiz-generation" ? "quiz-generation" : node === "toc-generation" ? "toc-generation" : "page-sectioning"); clear.close()
    expect(read(node, itemId)!.version).toBe(version)
  }
  let release!: () => void
  const holding = withBookWriter(path.join(root, label), () => new Promise<void>((resolve) => { release = resolve }))
  await vi.waitFor(() => expect(release).toBeDefined())
  expect((await send("toc", { ...await json("toc"), baseVersion: 2 })).status).toBe(409)
  release()
  await holding

  expect((await send("versions/toc-generation/book/restore", { version: 1, baseVersion: 1 }, "POST")).status).toBe(409)
  expect((await send("versions/toc-generation/book/restore", { version: 1, baseVersion: 2 }, "POST")).status).toBe(200)
  expect((await json("toc")).source).toBe("ai")
  expect((await run("toc")).status).toBe("completed")
  expect(generateToc).toHaveBeenCalledTimes(1)

  // Restoring protected content must not convert it to AI or authorize a rerun.
  expect((await send("versions/toc-generation/book/restore", { version: 2, baseVersion: 3 }, "POST")).status).toBe(200)
  generateToc.mockClear()
  expect((await run("toc")).status).toBe("completed")
  expect((await json("toc"))).toMatchObject({ source: "manual", version: 2 })
  expect(generateToc).not.toHaveBeenCalled()

  const db = book()
  const legacyVersion = db.putNodeData("toc-generation", "book", { entries: [], pageCount: 3, generatedAt: "legacy" })
  db.close()
  const save = await send("toc", { ...await json("toc"), baseVersion: legacyVersion })
  expect(save.status).toBe(200)
  const saved = await save.json()
  expect((await send("versions/toc-generation/book/restore", { version: legacyVersion, baseVersion: saved.version }, "POST")).status).toBe(200)
  expect((await run("toc")).status).toBe("completed")
  expect((await json("toc")).source).toBeUndefined()
  expect(read("toc-generation")!.version).toBe(legacyVersion)
  expect(generateToc).not.toHaveBeenCalled()
})

it("protects the empty page after deletion and both pages after a cross-page merge", async () => {
  expect((await send("pages/pg001/sections/0/merge-cross-page?direction=next", { baseVersion: 1, targetBaseVersion: 1, storyboardConsent: mergeConsent(["pg001", "pg002"], ["pg001_sec001", "pg002_sec001"]) }, "POST")).status).toBe(200)
  expect(read("page-sectioning", "pg001")!.data).toMatchObject({ source: "manual", sections: [] })
  expect(read("page-sectioning", "pg002")!.data).toMatchObject({ source: "manual" })
  const moved = JSON.stringify([read("page-sectioning", "pg001")!.data, read("page-sectioning", "pg002")!.data])
  expect(moved.match(/pg001_t001/g)).toHaveLength(1)
  expect((await send("pages/pg003/sections/0", { baseVersion: 1 }, "DELETE")).status).toBe(200)
  expect((await run("sectioning")).status).toBe("completed")
  expect(sectionPage).not.toHaveBeenCalled()
  expect(read("page-sectioning", "pg003")!.data).toMatchObject({ source: "manual", sections: [] })
})

it("names protected replacement snapshots and leaves them current on failed or cancelled generation", async () => {
  await saveProtected()
  expect((await send("stages/run", { fromStage: "sectioning", toStage: "sectioning", replaceManual: true }, "POST")).status).toBe(409)
  const status = await json("step-status")
  const beforeOutline = { replaceManual: true, protectedReplacements: status.protectedWork.filter((r: { node: string }) => r.node === "page-sectioning").map(({ pageNumber: _, ...record }: Record<string, unknown>) => record) }
  const db = book()
  for (const stage of PIPELINE.filter((s) => s.name === "extract")) for (const step of stage.steps) db.markStepCompleted(step.name)
  // Valid outline so no unrelated LLM prerequisite is involved.
  db.putNodeData("book-outline", "book", { entries: [], styleClusters: [], reasoning: "fixture" })
  db.close()
  const stale = await send("stages/run", { fromStage: "sectioning", toStage: "sectioning", ...beforeOutline }, "POST")
  expect(stale.status).toBe(409)
  expect(await stale.json()).toMatchObject({ code: "REPLACEMENT_CONFIRMATION_INVALID" })
  expect(sectionPage).not.toHaveBeenCalled()
  const replacement = { replaceManual: true, protectedReplacements: await sectioningConsent() }
  sectionPage.mockRejectedValue(new Error("provider unavailable"))
  expect((await run("sectioning", replacement)).status).toBe("failed")
  expect(sectionPage).toHaveBeenCalled()
  expect(read("page-sectioning", "pg001")!.version).toBe(2)
  expect((await json("toc")).entries[0].sectionId).toBe("pg001_sec001")
})

it("publishes a confirmed TOC replacement only on success and retains the manual history on cancellation", async () => {
  await saveProtected()
  const replacement = { replaceManual: true, protectedReplacements: [{ node: "toc-generation", itemId: "book", version: 2 }] }
  let finish!: (value: unknown) => void
  generateToc.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  const cancelled = run("toc", replacement)
  await vi.waitFor(() => expect(finish).toBeDefined())
  expect((await send("stages/cancel", {}, "POST")).status).toBe(202)
  finish({ entries: [], pageCount: 3, generatedAt: "cancelled" })
  expect((await cancelled).status).toBe("cancelled")
  expect(read("toc-generation")!.version).toBe(2)
  expect((await run("toc", replacement)).status).toBe("completed")
  expect(read("toc-generation")!.data).toMatchObject({ source: "ai", entries: [] })
  expect(JSON.stringify(await json("debug/versions/toc-generation/book?includeData=true"))).toContain("Manual contents")
  // A duplicate confirmation cannot replace a newer document.
  expect((await send("stages/run", { fromStage: "toc", toStage: "toc", ...replacement }, "POST")).status).toBe(409)
})

it("retires sections and TOC references only when replacement publishes, with fresh section identities", async () => {
  await saveProtected()
  const db = book()
  for (const stage of PIPELINE.filter((s) => s.name === "extract")) for (const step of stage.steps) db.markStepCompleted(step.name)
  db.putNodeData("book-outline", "book", { entries: [], styleClusters: [], reasoning: "fixture" })
  db.close()
  const protectedReplacements = await sectioningConsent()
  let release!: () => void
  sectionPage.mockImplementation(async ({ pageId }: { pageId: string }) => {
    if (pageId === "pg001") await new Promise<void>((resolve) => { release = resolve })
    return { reasoning: "new", sections: [section(pageId, "New generated text")] }
  })
  const pending = run("sectioning", { replaceManual: true, protectedReplacements })
  await vi.waitFor(() => expect(release).toBeDefined())
  expect(read("page-sectioning", "pg001")!.version).toBe(2)
  expect((await json("toc")).entries[0].sectionId).toBe("pg001_sec001")
  release()
  expect((await pending).status).toBe("completed")
  expect(read("page-sectioning", "pg001")!.data).toMatchObject({ source: "ai", sections: [expect.objectContaining({ sectionId: "pg001_sec002" })] })
  expect((await json("toc"))).toMatchObject({ source: "manual", entries: [] })
  expect(JSON.stringify(await json("debug/versions/toc-generation/book?includeData=true"))).toContain("pg001_sec001")
})

it("removes inactive translation entries, recovers the same IDs after restore and never borrows their corrections for new IDs", async () => {
  await saveProtected()
  const rendering = read("web-rendering", "pg001")!
  expect((await send("pages/pg001/rendering", { sections: [] })).status).toBe(200)
  expect((await run("translate")).status).toBe("completed")
  expect(read("text-catalog-translation", "fr")!.data).toMatchObject({ entries: expect.not.arrayContaining([expect.objectContaining({ id: "pg001_t001" })]) })
  expect(JSON.stringify(await json("debug/versions/text-catalog-translation/fr?includeData=true"))).toContain("Manual French pg001_t001")
  expect((await send("versions/web-rendering/pg001/restore", { version: rendering.version, baseVersion: 2 }, "POST")).status).toBe(200)
  expect((await run("translate")).status).toBe("completed")
  expect(read("text-catalog-translation", "fr")!.data).toMatchObject({ entries: expect.arrayContaining([expect.objectContaining({ id: "pg001_t001", source: "manual", text: "Manual French pg001_t001" })]) })
})

it("protects unknown page and TOC provenance without adding a version", async () => {
  const db = book()
  for (const id of ["pg001", "pg002", "pg003"]) db.putNodeData("page-sectioning", id, { reasoning: "legacy", sections: [] })
  db.putNodeData("toc-generation", "book", { entries: [], pageCount: 3, generatedAt: "legacy" })
  db.close()
  expect((await run("sectioning")).status).toBe("completed")
  expect((await run("toc")).status).toBe("completed")
  expect(read("page-sectioning", "pg001")!.version).toBe(2)
  expect(read("toc-generation")!.version).toBe(2)
  expect(sectionPage).not.toHaveBeenCalled()
  expect(generateToc).not.toHaveBeenCalled()
})

it.each(["manual", "unknown"] as const)("AC-4: repeated HTTP reruns skip the %s pages 6–8 quiz without appending its original generated version", async (authorship) => {
  const db = book()
  db.clearNodesByType(["web-rendering"])
  for (let n = 6; n <= 11; n++) {
    const id = `pg${String(n).padStart(3, "0")}`
    db.putExtractedPage({ pageId: id, pageNumber: n, text: "Source", images: [], pageImage: { imageId: `${id}_page`, buffer: Buffer.from("image"), format: "png", hash: id, width: 1, height: 1 } })
    db.putNodeData("page-sectioning", id, { source: "ai", reasoning: "", sections: [section(id, `Page ${n}`)] })
    db.putNodeData("web-rendering", id, { sections: [{ sectionIndex: 0, sectionType: "text_only", reasoning: "", html: `<section data-section-id="${id}_sec001"><p>Page ${n}</p></section>` }] })
  }
  const covered = { ...quiz("Original pages 6–8"), afterPageId: "pg008", pageIds: ["pg006", "pg007", "pg008"] }
  db.putNodeData("quiz-generation", "book", { generatedAt: "fixture", language: "en", pagesPerQuiz: 3, quizzes: [
    { ...covered, quizId: "qz001", ...(authorship === "manual" ? { source: "ai" } : {}) },
    { ...quiz("Unprotected neighbor"), quizId: "qz002", source: "ai", afterPageId: "pg011", pageIds: ["pg009", "pg010", "pg011"] },
    // An alternative created by the old behavior has no generation receipt. As
    // amended by SPEC-0001 B6 (AC-4/AC-41) it stays active and unchanged.
    { ...covered, quizId: "qz003", source: "ai" },
  ] })
  db.close()
  if (authorship === "manual") {
    const loaded = await json("quizzes")
    loaded.quizzes.quizzes[0].question = "My pages 6–8 correction"
    loaded.quizzes.quizzes[0].options[1].text = "My corrected answer"
    loaded.quizzes.quizzes[0].answerIndex = 1
    expect((await send("quizzes", { ...loaded.quizzes, baseVersion: loaded.version })).status).toBe(200)
  }
  const QuizzesResponse = z.object({ quizzes: QuizGenerationOutput }).passthrough()
  const before = QuizzesResponse.parse(await json("quizzes")).quizzes.quizzes
  const protectedQuiz = before[0]
  const actual = await vi.importActual<typeof import("@adt/pipeline")>("@adt/pipeline")
  generateAllQuizzes.mockImplementation(actual.generateAllQuizzes)
  generateObject.mockImplementation(async () => ({ object: { question: "Generated neighbor", options: quiz().options, answer_index: 0, reasoning: "fixture" } }))

  // The neighbor qz002 has no receipt, so its group is generated beside it once;
  // the protected group is skipped and gains no alternative.
  generateObject.mockClear()
  expect((await run("quizzes")).status).toBe("completed")
  const first: unknown = await json("quizzes")
  const current = QuizzesResponse.parse(first).quizzes.quizzes
  expect(current.map((q) => q.quizId)).toEqual(["qz001", "qz003", "qz002", "qz004"])
  expect(current[0]).toEqual(protectedQuiz)
  expect(current[1]).toEqual({ ...before[2], quizIndex: 1 })
  expect(current[2]).toEqual({ ...before[1], quizIndex: 2 })
  expect(current[3]).toMatchObject({ source: "ai", pageIds: ["pg009", "pg010", "pg011"] })
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(generateObject.mock.calls[0][0].context.page_texts.map((page: { pageId: string }) => page.pageId)).toEqual(["pg009", "pg010", "pg011"])
  // Repeated rerun: the protected group is still skipped without an alternative,
  // and the evidenced 9–11 quiz is reused (B6 AC-29): no request, no version.
  generateObject.mockClear()
  expect((await run("quizzes")).status).toBe("completed")
  expect(await json("quizzes")).toEqual(first)
  expect(generateObject).not.toHaveBeenCalled()

  // Protect the last AI group: rerunning still needs zero model requests.
  const loaded = await json("quizzes")
  loaded.quizzes.quizzes[3].question = "My neighboring correction"
  expect((await send("quizzes", { ...loaded.quizzes, baseVersion: loaded.version })).status).toBe(200)
  const allProtected = (await json("quizzes")).quizzes.quizzes
  generateObject.mockClear()
  expect((await run("quizzes")).status).toBe("completed")
  expect((await json("quizzes")).quizzes.quizzes).toEqual(allProtected)
  expect(generateObject).not.toHaveBeenCalled()
})

it("keeps protected quiz and option identities, translations and recordings beside AI neighbors, including no eligible pages", async () => {
  fs.appendFileSync(configPath, "quiz_generation:\n  pages_per_quiz: 1\n")
  generateAllQuizzes.mockResolvedValue({ generatedAt: "new", language: "en", pagesPerQuiz: 1, quizzes: [{ ...quiz("New AI question"), afterPageId: "pg003", pageIds: ["pg003"] }] })
  const db = book()
  db.putNodeData("quiz-generation", "book", { generatedAt: "before", language: "en", pagesPerQuiz: 1, quizzes: [
    { ...quiz("Manual question"), quizId: "qz001", source: "manual", options: quiz().options.map((o, i) => ({ ...o, optionId: `qz001_o${i}` })) },
    { ...quiz("Legacy question"), quizId: "qz002", afterPageId: "pg002", pageIds: ["pg002"] },
    { ...quiz("Old AI question"), quizId: "qz003", source: "ai", afterPageId: "pg003", pageIds: ["pg003"] },
  ] })
  db.putNodeData("tts", "en", { entries: [{ textId: "qz001_que", language: "en", fileName: "qz001_que.mp3", provider: "manual", model: "manual", voice: "manual", voiceSlot: "primary", cached: false }] })
  // The editor is deferred, but stored ordering already has a public schema.
  // Quiz generation must leave that independent user-owned record untouched.
  db.putNodeData("reading-order", "book", { schemaVersion: 1, updatedAt: "before", items: [
    { kind: "section", id: "pg003_sec001" }, { kind: "quiz", id: "qz001" },
    { kind: "section", id: "pg001_sec001" }, { kind: "quiz", id: "qz002" },
    { kind: "section", id: "pg002_sec001" },
  ] })
  fs.mkdirSync(path.join(db.bookDir!, "audio/en"), { recursive: true })
  fs.writeFileSync(path.join(db.bookDir!, "audio/en/qz001_que.mp3"), "UNCHANGED RECORDING")
  reconcileTextCatalog(db)
  db.close()
  const prior = (await json("quizzes")).quizzes.quizzes
  const priorOrder = read("reading-order")
  expect((await run("quizzes")).status).toBe("completed")
  expect(read("reading-order")).toEqual(priorOrder)
  const current = (await json("quizzes")).quizzes.quizzes
  expect(current.find((q: { quizId: string }) => q.quizId === "qz001")).toEqual(prior[0])
  expect(current.find((q: { quizId: string }) => q.quizId === "qz002")).toMatchObject({ question: "Legacy question" })
  // SPEC-0001 B6 item 12: the old AI qz003 has no receipt, so it stays unchanged
  // and its group is generated beside it.
  expect(current.find((q: { quizId: string }) => q.quizId === "qz003")).toEqual({ ...prior[2], quizIndex: 2 })
  expect(current.map((q: { quizId: string }) => q.quizId)).toEqual(["qz001", "qz002", "qz003", "qz004"])
  expect(fs.readFileSync(path.join(root, label, "audio/en/qz001_que.mp3"), "utf8")).toBe("UNCHANGED RECORDING")
  expect(read("tts", "en")!.data).toMatchObject({ entries: [expect.objectContaining({ textId: "qz001_que", provider: "manual" })] })
  const noPages = book(); noPages.clearNodesByType(["web-rendering"]); noPages.close()
  generateAllQuizzes.mockClear()
  expect((await run("quizzes")).status).toBe("completed")
  expect(generateAllQuizzes).not.toHaveBeenCalled()
  // No group remains. The evidenced, unedited qz004 has a captured group that is
  // no current batch, so it retires to history (SPEC-0001 B6.5 item 12); the
  // protected qz001, unknown qz002 and receipt-less qz003 are kept unchanged.
  expect((await json("quizzes")).quizzes.quizzes.map((q: { quizId: string }) => q.quizId)).toEqual(["qz001", "qz002", "qz003"])
  expect(read("reading-order")).toEqual(priorOrder)
})

it("requires named quiz replacement, keeps protected work on failure/cancellation and publishes a fresh AI identity only on success", async () => {
  await saveProtected()
  const body = { pageIds: ["pg001"], afterPageId: "pg001", placement: "replace", baseVersion: 2 }
  expect((await send("quizzes/generate-one", body, "POST")).status).toBe(409)
  expect(generateObject).not.toHaveBeenCalled()
  generateObject.mockRejectedValueOnce(new Error("provider unavailable"))
  const named = { ...body, replaceQuizIds: ["qz001"] }
  expect((await send("quizzes/generate-one", named, "POST")).status).toBe(500)
  expect(read("quiz-generation")!.version).toBe(2)
  let finish!: (value: unknown) => void
  generateObject.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  const controller = new AbortController()
  const pending = app.request(`/books/${label}/quizzes/generate-one`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(named), signal: controller.signal })
  await vi.waitFor(() => expect(finish).toBeDefined())
  controller.abort()
  const generated = { object: { question: "Replacement", options: quiz().options, answer_index: 0, reasoning: "Generated" } }
  finish(generated)
  expect((await pending).status).toBeGreaterThanOrEqual(400)
  expect(read("quiz-generation")!.version).toBe(2)
  generateObject.mockResolvedValueOnce(generated)
  const success = await send("quizzes/generate-one", named, "POST")
  expect(success.status, await success.clone().text()).toBe(200)
  expect((await success.json()).quiz).toMatchObject({ quizId: "qz002", source: "ai", question: "Replacement" })
  expect(JSON.stringify(await json("debug/versions/quiz-generation/book?includeData=true"))).toContain("Manual question")
  expect((await send("quizzes/generate-one", named, "POST")).status).toBe(409)
})

it("stamps only changed translations and rejects stale, missing and running-step saves without losing history", async () => {
  const db = book()
  db.putNodeData("text-catalog-translation", "fr", { entries: [{ id: "pg001_t001", text: "AI", source: "ai" }, { id: "pg002_t001", text: "Legacy" }, { id: "pg003_t001", text: "Manual", source: "manual" }], generatedAt: "before" })
  db.close()
  const catalog = await json("text-catalog")
  const content = { entries: [{ id: "pg001_t001", text: "Corrected", source: "ai" }, { id: "pg002_t001", text: "Legacy", source: "ai" }, { id: "pg003_t001", text: "Manual", source: "ai" }], sourceVersion: catalog.version, sourceSignature: catalog.translationSourceSignatures.fr }
  expect((await send("text-catalog-translation/fr", content)).status).toBe(400)
  expect((await send("text-catalog-translation/fr", { ...content, baseVersion: 1 })).status).toBe(200)
  expect(read("text-catalog-translation", "fr")!.data).toMatchObject({ entries: [{ id: "pg001_t001", source: "manual" }, { id: "pg002_t001", text: "Legacy" }, { id: "pg003_t001", source: "manual" }] })
  expect((read("text-catalog-translation", "fr")!.data as { entries: object[] }).entries[1]).not.toHaveProperty("source")
  const stale = await send("text-catalog-translation/fr", { ...content, baseVersion: 1 })
  expect(stale.status).toBe(409)
  expect(await stale.json()).toMatchObject({ currentVersion: 2, code: "VERSION_CONFLICT" })
  const busy = book(); busy.markStepStarted("text-catalog-translation"); busy.close()
  expect((await send("text-catalog-translation/fr", { ...content, baseVersion: 2 })).status).toBe(409)
  expect((await send("versions/text-catalog-translation/fr/restore", { version: 1, baseVersion: 2 }, "POST")).status).toBe(409)
  const stopped = book(); stopped.markStepCompleted("text-catalog-translation"); stopped.close()
  expect(read("text-catalog-translation", "fr")!.version).toBe(2)
  expect((await run("translate")).status).toBe("completed")
  expect((read("text-catalog-translation", "fr")!.data as { entries: object[] }).entries).toEqual(expect.arrayContaining([expect.objectContaining({ id: "pg001_t001", text: "Corrected", source: "manual" }), { id: "pg002_t001", text: "Legacy" }]))
})

it("allows an active translation correction when an untouched saved entry has lost its source", async () => {
  await saveProtected()
  const db = book()
  db.putNodeData("web-rendering", "pg002", { sections: [] })
  reconcileTextCatalog(db)
  db.close()
  const catalog = await json("text-catalog")
  expect(catalog.entries.some((entry: { id: string }) => entry.id === "pg002_t001")).toBe(false)
  const body = {
    baseVersion: catalog.translations.fr.version, sourceVersion: catalog.version,
    sourceSignature: catalog.translationSourceSignatures.fr,
    entries: catalog.translations.fr.entries.map((entry: { id: string; text: string }) => ({ id: entry.id, text: entry.id === "pg001_t001" ? "New active correction" : entry.text })),
  }
  const save = await send("text-catalog-translation/fr", body)
  expect(save.status, await save.clone().text()).toBe(200)
  const latest = await json("text-catalog")
  const removedEdit = await send("text-catalog-translation/fr", { ...body, baseVersion: latest.translations.fr.version, entries: [{ id: "pg002_t001", text: "Cannot edit retired source" }] })
  expect(removedEdit.status).toBe(409)
  expect((await run("translate")).status).toBe("completed")
  const active = read("text-catalog-translation", "fr")!.data as { entries: { id: string; text: string }[] }
  expect(active.entries.find((entry) => entry.id === "pg001_t001")?.text).toBe("New active correction")
  expect(active.entries.some((entry) => entry.id === "pg002_t001")).toBe(false)
  expect(JSON.stringify(await json("debug/versions/text-catalog-translation/fr?includeData=true"))).toContain("Manual French pg002_t001")
})

it("guards the same saved translation version through canonical and legacy language aliases", async () => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("[en, fr]", "[en, fr-CA]"))
  const db = book()
  db.putNodeData("text-catalog-translation", "fr_CA", { entries: [{ id: "pg001_t001", text: "Protected correction", source: "manual" }], generatedAt: "fixture" })
  db.close()
  const catalog = await json("text-catalog")
  const body = { entries: [{ id: "pg001_t001", text: "New correction" }], sourceVersion: catalog.version, sourceSignature: catalog.translations.fr_CA.sourceSignature }
  const stale = await send("text-catalog-translation/fr-CA", { ...body, baseVersion: 0 })
  expect(stale.status).toBe(409)
  expect(await stale.json()).toMatchObject({ code: "VERSION_CONFLICT", currentVersion: 1 })
  expect((await send("text-catalog-translation/fr-CA", { ...body, baseVersion: 1 })).status).toBe(200)
  expect(read("text-catalog-translation", "fr-CA")).toBeNull()
  expect(read("text-catalog-translation", "fr_CA")!.data).toMatchObject({ entries: [{ text: "New correction", source: "manual" }] })
  expect((await send("text-catalog-translation/fr_CA", { ...body, baseVersion: 1 })).status).toBe(409)
})

it.each(["clone", "split", "merge"])("guards and stamps %s as a whole manual page and preserves it on rerun", async (operation) => {
  const db = book()
  db.putNodeData("page-sectioning", "pg001", { source: "ai", reasoning: "", sections: [
    { ...section("pg001", "First"), nodes: [...section("pg001", "First").nodes, { nodeId: "pg001_t002", role: "section_text", text: "Second", isPruned: false }] },
    { ...section("pg001", "Last"), sectionId: "pg001_sec002", nodes: [{ nodeId: "pg001_t003", role: "section_text", text: "Last", isPruned: false }] },
  ] })
  db.close()
  for (const id of ["pg002", "pg003"]) expect((await send(`pages/${id}/sectioning`, { ...read("page-sectioning", id)!.data as object, sections: [{ ...section(id, "Saved page text"), textColor: "#111111" }], baseVersion: 1 })).status).toBe(200)
  const url = `pages/pg001/sections/0/${operation}${operation === "merge" ? "?direction=next" : ""}`
  const details = operation === "split" ? { beforeNodeIndex: 1 } : operation === "merge"
    ? { storyboardConsent: mergeConsent(["pg001"], ["pg001_sec001", "pg001_sec002"]) } : {}
  expect((await send(url, details, "POST")).status).toBe(400)
  expect((await send(url, { ...details, baseVersion: 1 }, "POST")).status).toBe(409)
  expect(read("page-sectioning", "pg001")!.version).toBe(2)
  const response = await send(url, { ...details, baseVersion: 2 }, "POST")
  expect(response.status, await response.clone().text()).toBe(200)
  const saved = read("page-sectioning", "pg001")!
  expect(saved.data).toMatchObject({ source: "manual" })
  expect((await run("sectioning")).status).toBe("completed")
  expect(read("page-sectioning", "pg001")).toEqual(saved)
  expect(sectionPage).not.toHaveBeenCalled()
})

it("rejects a stale target page before a cross-page merge mutates either page", async () => {
  const before = [read("page-sectioning", "pg001"), read("page-sectioning", "pg002")]
  const response = await send("pages/pg001/sections/0/merge-cross-page?direction=next", { baseVersion: 1, targetBaseVersion: 0, storyboardConsent: mergeConsent(["pg001", "pg002"], ["pg001_sec001", "pg002_sec001"]) }, "POST")
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ currentVersion: 1 })
  expect([read("page-sectioning", "pg001"), read("page-sectioning", "pg002")]).toEqual(before)
})

it("rolls retirement and reference writes back if publishing a replacement page fails in SQLite", async () => {
  await saveProtected()
  const db = book()
  for (const stage of PIPELINE.filter((s) => s.name === "extract")) for (const step of stage.steps) db.markStepCompleted(step.name)
  db.putNodeData("book-outline", "book", { entries: [], styleClusters: [], reasoning: "fixture" })
  db.close()
  const sql = openBookDb(path.join(root, label, `${label}.db`))
  sql.exec("CREATE TRIGGER reject_generated_page BEFORE INSERT ON node_data WHEN NEW.node = 'page-sectioning' BEGIN SELECT RAISE(ABORT, 'injected publication failure'); END")
  sql.close()
  const previousToc = read("toc-generation")
  sectionPage.mockImplementation(async ({ pageId }: { pageId: string }) => ({ reasoning: "new", sections: [section(pageId, "New")] }))
  const protectedReplacements = await sectioningConsent()
  expect((await run("sectioning", { replaceManual: true, protectedReplacements })).status).toBe("failed")
  expect(read("toc-generation")).toEqual(previousToc)
  for (const id of ["pg001", "pg002", "pg003"]) expect(read("page-sectioning", id)!.version).toBe(2)
  expect((await json("debug/versions/page-sectioning/pg001?includeData=true")).versions).toHaveLength(2)
})

it.each([1, 3])("cancels section replacement before publication at concurrency %s", async concurrency => {
  fs.appendFileSync(configPath, `concurrency: ${concurrency}\n`)
  await saveProtected()
  const db = book()
  for (const stage of PIPELINE.filter((s) => s.name === "extract")) for (const step of stage.steps) db.markStepCompleted(step.name)
  db.putNodeData("book-outline", "book", { entries: [], styleClusters: [], reasoning: "fixture" })
  db.close()
  const releases: Array<() => void> = []
  sectionPage.mockImplementation(async () => { await new Promise<void>((resolve) => releases.push(resolve)); return { reasoning: "new", sections: [] } })
  const protectedReplacements = await sectioningConsent()
  const cancelled = run("sectioning", { replaceManual: true, protectedReplacements }, 15000)
  try {
    // Wait for observable provider admission, not a scheduler-dependent number
    // of concurrent starts. At concurrency 1, waiting for three cannot complete.
    await vi.waitFor(() => expect(releases.length).toBeGreaterThan(0), { timeout: 5000 })
    expect((await send("stages/cancel", {}, "POST")).status).toBe(202)
    releases.forEach(release => release())
    expect((await cancelled).status).toBe("cancelled")
    for (const id of ["pg001", "pg002", "pg003"]) expect(read("page-sectioning", id)!.version).toBe(2)
    expect((await json("toc")).entries[0].sectionId).toBe("pg001_sec001")
  } finally {
    // Never delete the real fixture database while a failed assertion leaves
    // the worker awaiting its stubbed response.
    await send("stages/cancel", {}, "POST")
    releases.forEach(release => release())
    await cancelled
  }
}, 20000)

it("rejects a queued stale TOC confirmation before a second generation call", async () => {
  await saveProtected()
  // Queue a TOC replacement behind another run of the same document. Admission
  // must check again after the first run publishes, before preparation/model work.
  let finish!: () => void
  generateToc.mockImplementationOnce(async () => { await new Promise<void>((resolve) => { finish = resolve }); return { entries: [], pageCount: 3, generatedAt: "new" } })
  const body = { fromStage: "toc", toStage: "toc", replaceManual: true, protectedReplacements: [{ node: "toc-generation", itemId: "book", version: 2 }] }
  const errors: string[] = []
  const dispose = bus.addListener(label, (event) => { if (event.type === "stage-run-error") errors.push(event.error) })
  expect((await send("stages/run", body, "POST")).status).toBe(200)
  await vi.waitFor(() => expect(finish).toBeDefined())
  expect((await send("stages/run", body, "POST")).status).toBe(200)
  finish()
  await vi.waitFor(() => expect(errors.join(" ")).toContain("Content changed"))
  dispose()
  expect(generateToc).toHaveBeenCalledTimes(1)
  expect(read("toc-generation")!.version).toBe(3)
})

it("keeps every existing page on an ordinary run and replaces only explicitly named AI neighbors", async () => {
  expect((await send("pages/pg001/sectioning", { ...read("page-sectioning", "pg001")!.data as object, sections: [section("pg001", "Manual source")], baseVersion: 1 })).status).toBe(200)
  const protectedPage = read("page-sectioning", "pg001")
  const db = book()
  for (const stage of PIPELINE.filter((s) => s.name === "extract")) for (const step of stage.steps) db.markStepCompleted(step.name)
  db.putNodeData("book-outline", "book", { entries: [], styleClusters: [], reasoning: "fixture" })
  db.close()
  sectionPage.mockImplementation(async ({ pageId }: { pageId: string }) => ({ reasoning: "new", sections: [section(pageId, "New")] }))
  expect((await run("sectioning")).status).toBe("completed")
  expect(sectionPage).not.toHaveBeenCalled()
  const consent = await json("step-status")
  const protectedReplacements = consent.protectedWork.filter((r: { node: string; itemId: string }) => r.node === "page-sectioning" && r.itemId !== "pg001").map(({ pageNumber: _, ...record }: Record<string, unknown>) => record)
  expect((await run("sectioning", { replaceManual: true, protectedReplacements })).status).toBe("completed")
  expect(sectionPage.mock.calls.map(([input]) => input.pageId).sort()).toEqual(["pg002", "pg003"])
  expect(read("page-sectioning", "pg001")).toEqual(protectedPage)
  expect(read("page-sectioning", "pg002")!.data).toMatchObject({ source: "ai", sections: [expect.objectContaining({ sectionId: "pg002_sec002" })] })
})

it("guards the queued AI edit at admission and publication and stamps its owning page manual", async () => {
  const tasks = createTaskService(bus, root)
  // Rendering screenshots are optional; use the real edit service and provider
  // adapter, without browser screenshots for this persistence regression.
  const taskApp = new Hono().use("/books/:label/*", bookWriterMiddleware(root))
    .route("/", createPageRoutes(root, prompts, "", configPath, tasks))
    .onError(errorHandler)
  const request = (baseVersion: number) => taskApp.request(`/books/${label}/pages/pg001/sections/0/ai-edit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ baseVersion, renderingBaseVersion: read("web-rendering", "pg001")!.version, instruction: "Change text" }) })
  let complete = false
  const errors: string[] = []
  const dispose = bus.addListener(label, (event) => {
    if (event.type !== "task") return
    if (event.data.type === "task-complete") complete = true
    if (event.data.type === "task-error") errors.push(event.data.error)
  })
  generateObject.mockResolvedValueOnce({ object: { content: '<section><p data-id="pg001_t001">User requested edit</p></section>', reasoning: "Edited", feasible: true, unsupported_reason: "" } })
  expect((await request(0)).status).toBe(409)
  expect((await request(1)).status).toBe(200)
  await vi.waitFor(() => expect(complete).toBe(true))
  expect(errors).toEqual([])
  expect(read("page-sectioning", "pg001")!.data).toMatchObject({ source: "manual" })
  expect(JSON.stringify(read("web-rendering", "pg001")!.data)).toContain("User requested edit")
  const before = read("web-rendering", "pg001")
  let finish!: (value: unknown) => void
  generateObject.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  expect((await request(2)).status).toBe(200)
  await vi.waitFor(() => expect(finish).toBeDefined())
  // A writer outside this process is detected by the publication version check.
  const external = book(); external.putNodeData("page-sectioning", "pg001", read("page-sectioning", "pg001")!.data); external.close()
  finish({ object: { content: '<section><p>Stale model result</p></section>', reasoning: "", feasible: true, unsupported_reason: "" } })
  await vi.waitFor(() => expect(errors.join(" ")).toContain("Content changed"))
  expect(read("web-rendering", "pg001")).toEqual(before)
  dispose()
})

function finishExtract() {
  const db = book()
  for (const stage of PIPELINE.filter((s) => s.name === "extract")) for (const step of stage.steps) db.markStepCompleted(step.name)
  db.putNodeData("book-outline", "book", { entries: [], styleClusters: [], reasoning: "fixture" })
  db.close()
}

it("F1: a replaced section URL never borrows retained HTML; restore recovers the actual owner", async () => {
  await saveProtected()
  finishExtract()
  const oldRendering = read("web-rendering", "pg001")
  sectionPage.mockImplementation(async ({ pageId }: { pageId: string }) => ({ reasoning: "replacement", sections: [section(pageId, "Replacement source")] }))
  const status = await json("step-status")
  const protectedReplacements = status.protectedWork.filter((r: { node: string }) => r.node === "page-sectioning").map(({ pageNumber: _, ...record }: Record<string, unknown>) => record)
  expect((await run("sectioning", { replaceManual: true, protectedReplacements })).status).toBe("completed")
  expect(read("web-rendering", "pg001")?.data).toBeNull()
  const replacement = await app.request(`/books/${label}/adt-preview/pg001_sec002.html`)
  expect(replacement.status).toBe(404)
  expect((await app.request(`/books/${label}/adt-preview/pg001_sec001.html`)).status).toBe(404)
  expect((await send("versions/page-sectioning/pg001/restore", { version: 2, baseVersion: 3 }, "POST")).status).toBe(200)
  // Restoring source alone does not undo an explicitly confirmed output reset.
  expect((await app.request(`/books/${label}/adt-preview/pg001_sec001.html`)).status).toBe(404)
  expect((await send("versions/web-rendering/pg001/restore", { version: oldRendering!.version, baseVersion: read("web-rendering", "pg001")!.version }, "POST")).status).toBe(200)
  const restored = await app.request(`/books/${label}/adt-preview/pg001_sec001.html`)
  expect(restored.status).toBe(200)
  expect(await restored.text()).toContain("Saved page text")
  expect(read("web-rendering", "pg001")).toEqual(oldRendering)
})

it.each(["success", "failure", "cancellation"])("F3: %s on a neighboring page retains the protected fixed-layout HTML/tree pair across reopen and export", async (outcome) => {
  // The rendered positioned owner deliberately differs from the semantic one.
  const db = book()
  db.putNodeData("page-sectioning", "pg001", { source: "manual", reasoning: "semantic", sections: [section("pg001", "Semantic text")] })
  db.putNodeData("fixed-layout-sectioning", "pg001", { reasoning: "positioned", sections: [{ ...section("pg001", "Positioned text"), sectionId: "pg001_sec009" }] })
  db.putNodeData("web-rendering", "pg001", { sections: [{ sectionIndex: 0, sectionType: "text_only", reasoning: "fixed", html: '<section data-section-id="pg001_sec009"><p data-id="pg001_t001">Positioned text</p></section>' }] })
  db.close()
  finishExtract()
  const pair = [read("fixed-layout-sectioning", "pg001"), read("web-rendering", "pg001")]
  expect((await app.request(`/books/${label}/adt-preview/pg001_sec009.html`)).status).toBe(200)
  if (outcome === "failure") sectionPage.mockRejectedValue(new Error("Provider failure"))
  let release: (() => void) | undefined
  if (outcome === "cancellation") sectionPage.mockImplementation(async () => { await new Promise<void>((resolve) => { release = resolve }); return { reasoning: "", sections: [] } })
  // Serial generation makes cancellation deterministic, without sleeping.
  fs.appendFileSync(configPath, "concurrency: 1\n")
  const consent = await json("step-status")
  const protectedReplacements = consent.protectedWork.filter((r: { node: string; itemId: string }) => r.node === "page-sectioning" && r.itemId !== "pg001").map(({ pageNumber: _, ...record }: Record<string, unknown>) => record)
  const running = run("sectioning", { replaceManual: true, protectedReplacements })
  if (outcome === "cancellation") {
    await vi.waitFor(() => expect(release).toBeDefined())
    expect((await send("stages/cancel", {}, "POST")).status).toBe(202)
    release!()
  }
  expect((await running).status).toBe(outcome === "success" ? "completed" : outcome === "failure" ? "failed" : "cancelled")
  expect([read("fixed-layout-sectioning", "pg001"), read("web-rendering", "pg001")]).toEqual(pair)
  // Every read opens a new SQLite connection; package from another reopened one.
  expect((await app.request(`/books/${label}/adt-preview/pg001_sec009.html`)).status).toBe(200)
  const reopened = book()
  try {
    await packageAdtWeb(reopened, { bookDir: reopened.bookDir!, booksRoot: path.dirname(reopened.bookDir!), label, language: "en", outputLanguages: ["en"], title: "Fixed", webAssetsDir: assets, promptsDir: prompts, configDir: path.resolve("config"), config: loadBookConfig(label, root, configPath) })
    expect(fs.readFileSync(path.join(reopened.bookDir!, "adt/pg001_sec009.html"), "utf8")).toContain("Positioned text")
  } finally { reopened.close() }
}, 60_000)

it("F4: combined confirmed Sectioning to TOC replaces the consented document after same-run retirement and rejects an external writer", async () => {
  await saveProtected()
  finishExtract()
  const before = read("toc-generation")!
  let release!: () => void
  fs.appendFileSync(configPath, "concurrency: 1\n")
  sectionPage.mockImplementation(async ({ pageId }: { pageId: string }) => {
    if (pageId === "pg001") await new Promise<void>((resolve) => { release = resolve })
    return { reasoning: "new", sections: [section(pageId, "New source")] }
  })
  generateToc.mockImplementation(async () => ({ entries: [{ id: "toc_001", title: "New chapter", sectionId: "pg001_sec002", href: "pg001_sec002.html", chapterId: "ch1", level: 1 }], pageCount: 3, generatedAt: "new" }))
  const status = await json("step-status")
  const running = run("sectioning", { toStage: "toc", replaceManual: true, protectedReplacements: status.protectedWork.map(({ pageNumber: _, ...record }: Record<string, unknown>) => record) })
  await vi.waitFor(() => expect(release).toBeDefined())
  expect((await send("toc", { ...before.data as object, baseVersion: before.version })).status).toBe(409)
  release()
  expect((await running).status).toBe("completed")
  expect(generateToc).toHaveBeenCalledTimes(1)
  expect(read("toc-generation")!.data).toMatchObject({ source: "ai", entries: [expect.objectContaining({ title: "New chapter", sectionId: "pg001_sec002" })] })
  const history = await json("debug/versions/toc-generation/book?includeData=true")
  expect(history.versions).toEqual(expect.arrayContaining([expect.objectContaining({ version: before.version, data: before.data })]))
})

it.each(["ai", "manual", undefined] as const)("no-op whole-record saves preserve %s authorship, ignoring forged client provenance", async (source) => {
  const db = book()
  const page = { source, reasoning: "", sections: [section("pg001", "Saved page text")] }
  const toc = { source, entries: [], pageCount: 3, generatedAt: "before" }
  const pageVersion = db.putNodeData("page-sectioning", "pg001", page)
  const tocVersion = db.putNodeData("toc-generation", "book", toc)
  db.close()
  expect((await send("pages/pg001/sectioning", { ...page, source: source === "ai" ? "manual" : "ai", baseVersion: pageVersion })).status).toBe(200)
  expect((await send("toc", { ...toc, source: source === "ai" ? "manual" : "ai", baseVersion: tocVersion })).status).toBe(200)
  expect((read("page-sectioning", "pg001")!.data as { source?: string }).source).toBe(source)
  expect((read("toc-generation")!.data as { source?: string }).source).toBe(source)
  expect(sectionPage).not.toHaveBeenCalled()
  expect(generateToc).not.toHaveBeenCalled()
})

it("preserves unchanged legacy translation duplicates during an unrelated guarded save and ordinary rerun", async () => {
  const db = book()
  const entries = [
    { id: "pg001_t001", text: "First manual correction", source: "manual" },
    { id: "pg001_t001", text: "Second manual correction", source: "manual" },
    { id: "retired_text", text: "Retired correction", source: "manual" },
  ]
  db.putNodeData("text-catalog-translation", "fr", { entries, generatedAt: "legacy" })
  db.close()
  const catalog = await json("text-catalog")
  const saved = await send("text-catalog-translation/fr", {
    entries: [...entries.map(({ id, text }) => ({ id, text })), { id: "pg002_t001", text: "Independent correction" }],
    baseVersion: 1, sourceVersion: catalog.version, sourceSignature: catalog.translationSourceSignatures.fr,
  })
  expect(saved.status, await saved.clone().text()).toBe(200)
  expect(generateObject).not.toHaveBeenCalled()
  expect((await json("text-catalog")).translations.fr.entries).toEqual(expect.arrayContaining(entries))
  expect((await run("translate")).status).toBe("completed")
  const current = (await json("text-catalog")).translations.fr.entries
  expect(current.filter((entry: { id: string }) => entry.id === "pg001_t001")).toEqual(entries.slice(0, 2))
  expect(current.find((entry: { id: string }) => entry.id === "pg002_t001")).toMatchObject({ text: "Independent correction", source: "manual" })
  expect(current.some((entry: { id: string }) => entry.id === "retired_text")).toBe(false)
  const history = await json("debug/versions/text-catalog-translation/fr?includeData=true")
  expect(history.versions.find((version: { version: number }) => version.version === 1).data.entries).toEqual(entries)
})

it("F1: HTTP source reorder/prune/restore preserves activity owners, corrections, physical audio and neighboring output", async () => {
  const db = book()
  const sections = [section("pg001", "Question A"), { ...section("pg001", "Question B"), sectionId: "pg001_sec002", nodes: [{ nodeId: "pg001_t002", role: "section_text", text: "Question B", isPruned: false }] }]
  db.putNodeData("page-sectioning", "pg001", { source: "ai", reasoning: "", sections })
  db.putNodeData("web-rendering", "pg001", { sections: sections.map((s, sectionIndex) => ({ sectionIndex, sectionType: "activity_fill_in_the_blank", reasoning: "", html: `<section data-section-id="${s.sectionId}"><p>${sectionIndex ? "Owner B" : "Owner A"}</p><input data-activity-item="item-1" /></section>`, activityAnswers: { "item-1": sectionIndex ? "moon" : "sun" } })) })
  const ids = sections.map((s) => `${s.sectionId}_ans_item-1`)
  db.putNodeData("text-catalog-translation", "fr", { generatedAt: "manual", entries: ids.map((id, index) => ({ id, text: index ? "Lune corrigée" : "Soleil corrigé", source: "manual" })) })
  db.putNodeData("tts", "en", { entries: ids.map((textId) => ({ textId, language: "en", fileName: `${textId}.mp3`, provider: "manual", model: "manual", voice: "manual", voiceSlot: "primary", cached: false })) })
  fs.mkdirSync(path.join(db.bookDir!, "audio/en"), { recursive: true })
  for (const id of ids) fs.writeFileSync(path.join(db.bookDir!, `audio/en/${id}.mp3`), `RECORDING ${id}`)
  db.close()
  const retained = [read("web-rendering", "pg001"), read("text-catalog-translation", "fr"), read("tts", "en"), read("page-sectioning", "pg002")]
  expect((await send("pages/pg001/sectioning", { reasoning: "", sections: [...sections].reverse(), baseVersion: 2 })).status).toBe(200)
  for (const [index, s] of sections.entries()) {
    const response = await app.request(`/books/${label}/adt-preview/${s.sectionId}.html`)
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain(index ? "Owner B" : "Owner A")
    expect(html).toContain(index ? '"item-1":"moon"' : '"item-1":"sun"')
  }
  expect([read("web-rendering", "pg001"), read("text-catalog-translation", "fr"), read("tts", "en"), read("page-sectioning", "pg002")]).toEqual(retained)
  expect((await send("pages/pg001/sectioning", { reasoning: "", sections: [...sections].reverse().map((s) => ({ ...s, isPruned: s.sectionId === sections[0].sectionId })), baseVersion: 3 })).status).toBe(200)
  expect((await app.request(`/books/${label}/adt-preview/pg001_sec001.html`)).status).toBe(404)
  expect((await app.request(`/books/${label}/adt-preview/pg001_sec002.html`)).status).toBe(200)
  expect((await send("versions/page-sectioning/pg001/restore", { version: 3, baseVersion: 4 }, "POST")).status).toBe(200)
  const reopened = book()
  try {
    await packageAdtWeb(reopened, { bookDir: reopened.bookDir!, booksRoot: path.dirname(reopened.bookDir!), label, language: "en", outputLanguages: ["en", "fr"], title: "Owners", webAssetsDir: assets, promptsDir: prompts, configDir: path.resolve("config"), config: loadBookConfig(label, root, configPath) })
    expect(fs.readFileSync(path.join(reopened.bookDir!, "adt/pg001_sec001.html"), "utf8")).toContain('"item-1":"sun"')
    expect(fs.readFileSync(path.join(reopened.bookDir!, "adt/pg001_sec002.html"), "utf8")).toContain('"item-1":"moon"')
    for (const id of ids) expect(fs.readFileSync(path.join(reopened.bookDir!, `audio/en/${id}.mp3`), "utf8")).toBe(`RECORDING ${id}`)
    expect(reopened.getAllNodeVersions("page-sectioning", "pg001")).toHaveLength(4)
  } finally { reopened.close() }
}, 60_000)

it.each(["unknown", "conflicting"])("F1: %s rendered ownership stays inspectable in history but cannot be served under a guessed URL", async (kind) => {
  const db = book()
  const html = kind === "unknown" ? '<section><p>Unverifiable owner</p></section>' : '<section data-section-id="pg001_sec001"><p>Contradictory owner</p></section>'
  const data = { sections: [{ sectionIndex: 0, sectionType: "text_only", reasoning: "", html, ...(kind === "conflicting" ? { sectionId: "pg001_sec999" } : {}) }] }
  db.putNodeData("web-rendering", "pg001", data)
  db.close()
  expect((await app.request(`/books/${label}/adt-preview/pg001_sec001.html`)).status).toBe(404)
  expect(read("web-rendering", "pg001")!.data).toEqual(data)
  expect((await json("debug/versions/web-rendering/pg001?includeData=true")).versions).toHaveLength(2)
  expect((await app.request(`/books/${label}/adt-preview/pg002_sec001.html`)).status).toBe(200)
})

it("F4: exact combined consent refuses a separate SQLite writer instead of refreshing to their new TOC", async () => {
  const seed = book()
  for (const id of ["pg001", "pg002", "pg003"]) {
    seed.putNodeData("page-sectioning", id, { source: "manual", reasoning: "Protected", sections: [section(id, "Protected text")] })
  }
  const originalToc = read("toc-generation")!.data
  seed.putNodeData("toc-generation", "book", { ...originalToc, source: "manual" })
  for (const stage of PIPELINE.filter((s) => s.name === "extract")) for (const step of stage.steps) seed.markStepCompleted(step.name)
  seed.putNodeData("book-outline", "book", { entries: [], styleClusters: [], reasoning: "fixture" })
  seed.close()
  const originalPage = read("page-sectioning", "pg001")
  fs.appendFileSync(configPath, "concurrency: 1\n")
  const status = await json("step-status")
  let release!: () => void
  sectionPage.mockImplementation(async ({pageId}: {pageId: string}) => {
    if (pageId === "pg001") await new Promise<void>(resolve => { release = resolve })
    return { reasoning: "New", sections: [section(pageId, "Generated")] }
  })
  const running = run("sectioning", { toStage: "toc", replaceManual: true, protectedReplacements: status.protectedWork.map(({ pageNumber: _, ...record }: Record<string, unknown>) => record) })
  await vi.waitFor(() => expect(release).toBeDefined())
  const external = book()
  const changed = { ...originalToc, source: "manual", entries: [{ ...originalToc.entries[0], title: "Independent writer's chapter" }] }
  const version = external.putNodeData("toc-generation", "book", changed)
  external.close()
  release()
  const result = await running
  expect(result.status).toBe("failed")
  expect(generateToc).not.toHaveBeenCalled()
  expect(read("toc-generation")).toMatchObject({ version, data: changed })
  expect(read("page-sectioning", "pg001")).toEqual(originalPage)
  expect((await json("debug/versions/toc-generation/book?includeData=true")).versions).toHaveLength(3)
})

it("rejects ambiguous TOC edits without losing raw chapters and permits recovery by restoring distinct identities", async () => {
  const original = await json("toc")
  const db = book()
  const entries = [{ ...original.entries[0], title: "Chapter A" }, { ...original.entries[0], title: "Chapter B", sectionId: "pg002_sec001", href: "pg002_sec001.html" }]
  db.putNodeData("toc-generation", "book", { ...original, entries })
  db.close()
  const previous = await json("toc")
  expect(previous.entries).toEqual(entries)
  expect((await send("toc", { ...previous, baseVersion: 2, entries: [entries[0]] })).status).toBe(409)
  expect((await json("toc")).entries).toEqual(entries)
  expect((await send("versions/toc-generation/book/restore", { version: 1, baseVersion: 2 }, "POST")).status).toBe(200)
  expect((await send("toc", { ...original, baseVersion: 1, entries })).status).toBe(400)
  expect((await send("toc", { ...original, baseVersion: 1, entries: [{ ...original.entries[0], title: "Recovered chapter" }] })).status).toBe(200)
  expect((await json("toc")).entries[0].title).toBe("Recovered chapter")
  expect((await json("debug/versions/toc-generation/book?includeData=true")).versions).toHaveLength(3)
})


it("does not let a retired JSON-null positioned record hide current semantic rendering in preview or export", async () => {
  const db = book()
  const semantic = read("page-sectioning", "pg001")!
  const rendering = read("web-rendering", "pg001")!
  const oldPositioned = db.putNodeData("fixed-layout-sectioning", "pg001", {
    reasoning: "old positioned tree", sections: [{ ...section("pg001", "Old fixed text"), sectionId: "pg001_sec009" }],
  })
  db.putNodeData("fixed-layout-sectioning", "pg001", null)
  db.close()
  const preview = await app.request(`/books/${label}/adt-preview/pg001_sec001.html`)
  expect(preview.status).toBe(200)
  expect(await preview.text()).toContain("Saved page text")
  const reopened = book()
  try {
    await packageAdtWeb(reopened, { bookDir: reopened.bookDir!, booksRoot: path.dirname(reopened.bookDir!), label, language: "en", outputLanguages: ["en"], title: "Fixture", webAssetsDir: assets, promptsDir: prompts, configDir: path.resolve("config"), config: loadBookConfig(label, root, configPath) })
    expect(fs.readFileSync(path.join(reopened.bookDir!, "adt/pg001_sec001.html"), "utf8")).toContain("Saved page text")
    expect(reopened.getAllNodeVersions("fixed-layout-sectioning", "pg001").find(row => row.version === oldPositioned)?.data).toMatchObject({ reasoning: "old positioned tree" })
    expect(reopened.getLatestNodeData("fixed-layout-sectioning", "pg001")?.data).toBeNull()
    expect(reopened.getLatestNodeData("page-sectioning", "pg001")).toEqual(semantic)
    expect(reopened.getLatestNodeData("web-rendering", "pg001")).toEqual(rendering)
  } finally { reopened.close() }
  expect(sectionPage).not.toHaveBeenCalled()
  expect(generateObject).not.toHaveBeenCalled()
})

it("protected quiz rerun must not accept its changed input basis", async () => {
  const db = book()
  const previous = db.getLatestNodeData("quiz-generation", "book")!
  db.putNodeData("quiz-generation", "book", { ...previous.data as object, quizzes: [{ ...quiz("Manual preserved question"), quizId: "qz001", source: "manual", pageIds: ["pg001", "pg002", "pg003"] }] })
  db.putNodeData("source-generation-state", "quiz-generation", { version: 1, needsUpdate: true, policy: {} })
  db.close()
  const actualPipeline = await vi.importActual<typeof import("@adt/pipeline")>("@adt/pipeline")
  generateAllQuizzes.mockImplementation(actualPipeline.generateAllQuizzes)
  expect((await run("quizzes")).status).toBe("completed")
  expect(read("quiz-generation")?.data).toMatchObject({ quizzes: [expect.objectContaining({ question: "Manual preserved question", source: "manual" })] })
  expect(generateObject).not.toHaveBeenCalled()
  expect(read("source-generation-state", "quiz-generation")?.data).toMatchObject({ needsUpdate: true })
})

it("partial protected generation keeps actual source-change warning until explicit HTTP Keep", async () => {
  fs.appendFileSync(configPath, "quiz_generation:\n  pages_per_quiz: 1\n")
  const db = book()
  const previous = db.getLatestNodeData("quiz-generation", "book")!
  db.putNodeData("quiz-generation", "book", { ...previous.data as object, quizzes: [{ ...quiz("Protected question"), quizId: "qz001", source: "manual" }] })
  db.close()
  const oldRendering = read("web-rendering", "pg001")!.data as import("@adt/types").WebRenderingOutput
  expect((await send("pages/pg001/rendering", { ...oldRendering, sections: oldRendering.sections.map((s) => ({ ...s, html: s.html.replace("Saved page text", "Source changed after quiz") })) })).status).toBe(200)
  expect(read("source-generation-state", "quiz-generation")?.data).toMatchObject({ needsUpdate: true })
  const actualPipeline = await vi.importActual<typeof import("@adt/pipeline")>("@adt/pipeline")
  generateAllQuizzes.mockImplementation(actualPipeline.generateAllQuizzes)
  generateObject.mockResolvedValue({ object: { question: "Generated question", reasoning: "Generated", answer_index: 0, options: quiz().options } })
  expect((await run("quizzes")).status).toBe("completed")
  expect(generateObject).toHaveBeenCalledTimes(2)
  expect(read("quiz-generation")?.data).toMatchObject({ quizzes: expect.arrayContaining([expect.objectContaining({ quizId: "qz001", source: "manual", question: "Protected question" })]) })
  expect(read("source-generation-state", "quiz-generation")?.data).toMatchObject({ needsUpdate: true })
  const beforeKeep = read("quiz-generation")
  expect((await send("source-generation/quizzes/keep", {}, "POST")).status).toBe(200)
  expect(read("source-generation-state", "quiz-generation")?.data).toMatchObject({ needsUpdate: false })
  expect(read("quiz-generation")).toEqual(beforeKeep)
  expect(generateObject).toHaveBeenCalledTimes(2)
})

it("incomplete publication still rejects a competing source mutation atomically", async () => {
  const db = book()
  const actualPipeline = await vi.importActual<typeof import("@adt/pipeline")>("@adt/pipeline")
  const receipt = actualPipeline.captureSourceGeneration(db, "quiz-generation")
  const oldRendering = db.getLatestNodeData("web-rendering", "pg001")!.data as import("@adt/types").WebRenderingOutput
  actualPipeline.putSourceNodeData(db, "web-rendering", "pg001", { ...oldRendering, sections: oldRendering.sections.map((s) => ({ ...s, html: s.html.replace("Saved page text", "Competing text") })) })
  const before = db.getNodeVersionFingerprint()
  const publisher = vi.fn(() => db.putNodeData("quiz-generation", "book", { broken: true }))
  expect(() => actualPipeline.publishSourceGeneration(db, receipt, publisher, false)).toThrow("Source inputs changed")
  expect(publisher).not.toHaveBeenCalled()
  expect(db.getNodeVersionFingerprint()).toEqual(before)
  db.close()
})

it("replaces a nonempty protected TOC from its source notice only with named current consent", async () => {
 const { captureSourceGeneration, publishSourceGeneration, getSourceGenerationUpdates } = await import("@adt/pipeline")
 const initial = book()
 publishSourceGeneration(initial, captureSourceGeneration(initial, "toc-generation"), () => undefined)
 initial.close()
 const toc = await json("toc")
 expect((await send("toc", { ...toc, entries: [{ ...toc.entries[0], title: "My protected chapter" }], baseVersion: toc.version })).status).toBe(200)
 const page = read("page-sectioning", "pg001")!
 const changed = JSON.parse(JSON.stringify(page.data))
 changed.sections[0].nodes[0].role = "heading"
 changed.sections[0].nodes[0].text = "Changed source chapter"
 expect((await send("pages/pg001/sectioning", { ...changed, baseVersion: page.version })).status).toBe(200)
 const before = book()
 expect(getSourceGenerationUpdates(before)).toContain("toc-generation")
 const prior = before.getLatestNodeData("toc-generation", "book")
 const priorHistory = before.getAllNodeVersions("toc-generation", "book")
 before.close()
 // Ordinary unconfirmed control: no named replacement consent.
 const result = await run("toc")
 expect(result.status).toBe("completed")
 expect(generateToc).not.toHaveBeenCalled()
 const after = book()
 expect(getSourceGenerationUpdates(after)).toContain("toc-generation")
 expect(after.getLatestNodeData("toc-generation", "book")).toEqual(prior)
 expect(after.getAllNodeVersions("toc-generation", "book")).toEqual(priorHistory)
 after.close()
 const status = await json("step-status")
 const protectedReplacements = status.protectedWork.filter((record: { node: string }) => record.node === "toc-generation").map(({ node, itemId, version }: import("@adt/types").AuthoredReplacement) => ({ node, itemId, version }))
 expect(protectedReplacements).toEqual([{ node: "toc-generation", itemId: "book", version: prior!.version }])
 expect((await run("toc", { replaceManual: true, protectedReplacements })).status).toBe("completed")
 expect(generateToc).toHaveBeenCalledTimes(1)
 const published = book()
 expect(getSourceGenerationUpdates(published)).not.toContain("toc-generation")
 expect(published.getLatestNodeData("toc-generation", "book")).toMatchObject({ version: prior!.version + 1, data: { source: "ai" } })
 expect(published.getAllNodeVersions("toc-generation", "book").find(entry => entry.version === prior!.version)?.data).toEqual(prior!.data)
 published.close()
})

it("does not fabricate feedback ownership for a legacy section with no ID", async () => {
  const storage = book()
  const data = JSON.parse(JSON.stringify(read("page-sectioning", "pg001")!.data))
  delete data.sections[0].sectionId
  storage.putNodeData("page-sectioning", "pg001", data)
  storage.close()
  const pages = await json("pages")
  expect(pages.find((page: { pageId: string }) => page.pageId === "pg001").sections[0]).toMatchObject({ sectionId: "", sectionIndex: 0, textPreview: "Saved page text" })
  expect(pages.find((page: { pageId: string }) => page.pageId === "pg002").sections[0].sectionId).toBe("pg002_sec001")
})

it("restores a different manual translation when another current ID has legacy duplicates", async () => {
  const catalog = await json("text-catalog")
  const edits = catalog.entries.map((entry: { id: string }) => ({ id: entry.id, text: `Protected ${entry.id}` }))
  expect((await send("text-catalog-translation/fr", {
    entries: edits, baseVersion: 0, sourceVersion: catalog.version,
    sourceSignature: catalog.translationSourceSignatures.fr,
  })).status).toBe(200)
  const stored = read("text-catalog-translation", "fr")!.data as { entries: Array<{ id: string; text: string; source: string }> }
  const duplicate = { ...stored.entries.find((entry) => entry.id === "pg001_t001")!, text: "Other legacy protected correction" }
  const db = book()
  db.putNodeData("text-catalog-translation", "fr", { ...stored, entries: [...stored.entries, duplicate] })
  db.close()

  const sourceBefore = read("page-sectioning", "pg002")!
  const source = JSON.parse(JSON.stringify(sourceBefore.data))
  source.sections[0].isPruned = true
  expect((await send("pages/pg002/sectioning", { ...source, baseVersion: sourceBefore.version })).status).toBe(200)
  expect((await run("translate")).status).toBe("completed")
  const retired = read("text-catalog-translation", "fr")!.data as typeof stored
  expect(retired.entries.filter((entry) => entry.id === "pg001_t001")).toHaveLength(2)
  expect(retired.entries.some((entry) => entry.id === "pg002_t001")).toBe(false)

  expect((await send("versions/page-sectioning/pg002/restore", {
    version: sourceBefore.version, baseVersion: sourceBefore.version + 1,
  }, "POST")).status).toBe(200)
  generateObject.mockClear()
  expect((await run("translate")).status).toBe("completed")
  const restored = read("text-catalog-translation", "fr")!.data as typeof stored
  expect(restored.entries.filter((entry) => entry.id === "pg001_t001"))
    .toEqual(retired.entries.filter((entry) => entry.id === "pg001_t001"))
  expect(restored.entries.find((entry) => entry.id === "pg002_t001"))
    .toMatchObject({ id: "pg002_t001", text: "Protected pg002_t001", source: "manual" })
  expect(generateObject).not.toHaveBeenCalled()
  const preview = await app.request(`/books/${label}/adt-preview/content/i18n/fr/texts.json`)
  expect(preview.status).toBe(200)
  expect(await preview.text()).toContain("Protected pg002_t001")
  const history = await json("debug/versions/text-catalog-translation/fr?includeData=true")
  expect(history.versions.some((version: { data: typeof stored }) =>
    version.data.entries.some((entry) => entry.id === "pg002_t001" && entry.text === "Protected pg002_t001"),
  )).toBe(true)
})


it.each(["manual", "unknown"] as const)("reports restored %s translations missing until protected history is republished by the actual scoped run", async (authorship) => {
  await saveProtected()
  if (authorship === "unknown") {
    const db = book()
    const current = read("text-catalog-translation", "fr")!.data as TextCatalogOutput
    db.putNodeData("text-catalog-translation", "fr", { ...current, entries: current.entries.map(({ source: _source, ...entry }) => entry) })
    db.close()
  }
  const identity = { kind: "translation", id: "pg001_t001", language: "fr" }
  const getOutput = async () => (await json("outputs")).outputs.find((output: OutputStatus) => output.identity.kind === identity.kind && output.identity.id === identity.id && output.identity.language === identity.language) as OutputStatus
  const beforeReview = await getOutput()
  expect((await send("outputs/review", { identity, signature: beforeReview.signature, contentHash: beforeReview.contentHash, action: "keep" }, "POST")).status).toBe(200)
  expect(await getOutput()).toMatchObject({ current: true, missing: false })
  const prior = read("text-catalog-translation", "fr")!
  const protectedEntry = (prior.data as TextCatalogOutput).entries.find(entry => entry.id === identity.id)!
  const rendering = read("web-rendering", "pg001")!
  const neighbors = [read("page-sectioning", "pg002"), read("web-rendering", "pg002")]
  expect((await send("pages/pg001/rendering", { sections: [] })).status).toBe(200)
  expect((await run("translate")).status).toBe("completed")
  const retired = read("text-catalog-translation", "fr")!
  expect((retired.data as TextCatalogOutput).entries.some(entry => entry.id === identity.id)).toBe(false)
  expect((await send("versions/web-rendering/pg001/restore", { version: rendering.version, baseVersion: 2 }, "POST")).status).toBe(200)
  const status = await getOutput()
  expect(status).toMatchObject({ current: false, missing: true, usable: false })
  expect(status.text).toBeUndefined()
  expect((await json("outputs")).missingStages).toContain("translate")
  expect(JSON.stringify(await json("adt-preview/content/i18n/fr/texts.json"))).not.toContain(protectedEntry.text)
  expect(read("text-catalog-translation", "fr")).toEqual(retired)
  generateObject.mockClear()
  expect((await run("translate", { outputScope: { selection: { identities: [identity] } } })).status).toBe("completed")
  expect(generateObject).not.toHaveBeenCalled()
  const recovered = read("text-catalog-translation", "fr")!
  expect((recovered.data as TextCatalogOutput).entries.find(entry => entry.id === identity.id)).toEqual(protectedEntry)
  expect((recovered.data as TextCatalogOutput).entries.filter(entry => !entry.id.startsWith("pg001_"))).toEqual((retired.data as TextCatalogOutput).entries.filter(entry => !entry.id.startsWith("pg001_")))
  expect(await getOutput()).toMatchObject({ current: true, missing: false, text: protectedEntry.text })
  expect(JSON.stringify(await json("adt-preview/content/i18n/fr/texts.json"))).toContain(protectedEntry.text)
  expect([read("page-sectioning", "pg002"), read("web-rendering", "pg002")]).toEqual(neighbors)
  expect((await json("debug/versions/text-catalog-translation/fr?includeData=true")).versions).toEqual(expect.arrayContaining([expect.objectContaining({ version: prior.version, data: prior.data }), expect.objectContaining({ version: retired.version, data: retired.data })]))
  const db = book()
  try {
    await packageAdtWeb(db, { bookDir: db.bookDir!, booksRoot: path.dirname(db.bookDir!), label, language: "en", outputLanguages: ["en", "fr"], title: "Fixture", webAssetsDir: assets, promptsDir: prompts, configDir: path.resolve("config"), config: loadBookConfig(label, root, configPath) })
    expect(fs.readFileSync(path.join(db.bookDir!, "adt", "content", "i18n", "fr", "texts.json"), "utf8")).toContain(protectedEntry.text)
  } finally { db.close() }
}, 30_000)

it.each(["manual", "unknown"] as const)("protects a readable legacy %s translation document without generatedAt during an ordinary HTTP run and history recovery", async authorship => {
  const catalog = await json("text-catalog")
  const entries = catalog.entries.map((entry: { id: string }) => ({
    id: entry.id, text: `Legacy correction ${entry.id}`,
    ...(authorship === "manual" ? { source: "manual" } : {}),
    legacyNote: "Keep the complete entry",
  }))
  const db = book()
  db.putNodeData("text-catalog-translation", "fr", { entries })
  db.close()
  const prior = read("text-catalog-translation", "fr")!
  expect((await json("text-catalog")).translations.fr.entries).toEqual(entries)
  const neighbors = [read("page-sectioning", "pg002"), read("web-rendering", "pg002")]
  generateObject.mockClear()
  expect((await run("translate")).status).toBe("completed")
  expect(generateObject).not.toHaveBeenCalled()
  expect(read("text-catalog-translation", "fr")).toEqual(prior)
  const rendering = read("web-rendering", "pg001")!
  expect((await send("pages/pg001/rendering", { sections: [] })).status).toBe(200)
  expect((await run("translate")).status).toBe("completed")
  expect((await send("versions/web-rendering/pg001/restore", { version: rendering.version, baseVersion: 2 }, "POST")).status).toBe(200)
  expect((await run("translate")).status).toBe("completed")
  expect(generateObject).not.toHaveBeenCalled()
  const recovered = (read("text-catalog-translation", "fr")!.data as TextCatalogOutput).entries
  // Recovery appends retired identities; display order still comes from sources.
  expect(recovered).toHaveLength(entries.length)
  for (const entry of entries) expect(recovered.find(candidate => candidate.id === entry.id)).toEqual(entry)
  expect(recovered.filter(entry => entry.id !== "pg001_t001")).toEqual(entries.filter((entry: { id: string }) => entry.id !== "pg001_t001"))
  expect((await json("debug/versions/text-catalog-translation/fr?includeData=true")).versions).toEqual(expect.arrayContaining([expect.objectContaining({ version: prior.version, data: prior.data })]))
  expect([read("page-sectioning", "pg002"), read("web-rendering", "pg002")]).toEqual(neighbors)
  expect(JSON.stringify(await json("adt-preview/content/i18n/fr/texts.json"))).toContain("Legacy correction pg001_t001")
}, 30_000)

it.each(["missing", "ai", "manual", "unknown"] as const)("#1041: a %s TOC keeps its stored emptiness until a named replacement publishes", async (kind) => {
  const generated = { entries: [{ id: "toc1", title: "Generated chapter", sectionId: "pg001_sec001", href: "pg001_sec001.html", chapterId: "ch1", level: 1 }], pageCount: 3, generatedAt: "new" }
  generateToc.mockResolvedValue(generated)
  const db = book()
  if (kind === "missing") db.clearNodesByType(["toc-generation"])
  else for (const generatedAt of ["older", "saved"]) db.putNodeData("toc-generation", "book", { entries: [], pageCount: 3, generatedAt, ...(kind === "unknown" ? {} : { source: kind }) })
  db.close()
  const before = read("toc-generation")
  const listed = async () => ((await json("step-status")) as { protectedWork: AuthoredReplacement[] }).protectedWork.filter((record) => record.node === "toc-generation")
  if (kind === "missing") expect(before).toBeNull()
  // Every stored empty TOC projects as empty: no inferred headings (owner decision 2026-11-01).
  else expect(await json("adt-preview/content/toc.json")).toEqual([])
  if (kind === "manual" || kind === "unknown") {
    expect(await listed()).toEqual([{ node: "toc-generation", itemId: "book", version: before!.version }])
    // An ordinary run is not consent: no model call, no write, still empty in Preview.
    expect((await run("toc")).status).toBe("completed")
    expect(generateToc).not.toHaveBeenCalled()
    expect(read("toc-generation")!.version).toBe(before!.version)
    expect(await json("adt-preview/content/toc.json")).toEqual([])
    // A consent naming an older saved version is rejected before any work.
    const stale = { fromStage: "toc", toStage: "toc", replaceManual: true, protectedReplacements: [{ node: "toc-generation", itemId: "book", version: before!.version - 1 }] }
    expect((await send("stages/run", stale, "POST")).status).toBe(409)
    expect(generateToc).not.toHaveBeenCalled()
    const named = { replaceManual: true, protectedReplacements: await listed() }
    expect((await run("toc", named)).status).toBe("completed")
  } else {
    expect(await listed()).toEqual([])
    expect((await run("toc")).status).toBe("completed")
  }
  expect(generateToc).toHaveBeenCalledOnce()
  const after = read("toc-generation")!
  // A missing current TOC still has invalidated history, so only compare stored ones.
  if (before) expect(after.version).toBe(before.version + 1)
  expect(after.data).toMatchObject({ source: "ai", entries: generated.entries })
  if (before) {
    const history = await json("debug/versions/toc-generation/book?includeData=true")
    expect(JSON.stringify(history)).toContain('"generatedAt":"saved"')
  }
})
