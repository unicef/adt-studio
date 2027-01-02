import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { outputEvidence, reconcileTextCatalog } from "@adt/pipeline"
import { PIPELINE } from "@adt/types"
import type { OutputStatus, TextCatalogOutput } from "@adt/types"
import { createPageRoutes } from "./pages.js"
import { createOutputRoutes } from "./outputs.js"
import { createTaskService } from "../services/task-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { bookWriterMiddleware } from "../middleware/book-writer.js"
import { errorHandler } from "../middleware/error-handler.js"

// Only the external model is replaced. The queued route, task service, edit
// service, writer gate and storage publication all run for real.
const { generateObject, retireSectionIds } = vi.hoisted(() => ({ generateObject: vi.fn(), retireSectionIds: vi.fn() }))
vi.mock("@adt/llm", async (original) => ({ ...await original<typeof import("@adt/llm")>(), createLLMModel: () => ({ generateObject }) }))
vi.mock("@adt/pipeline", async (original) => {
  const actual = await original<typeof import("@adt/pipeline")>()
  retireSectionIds.mockImplementation(actual.retireSectionIds)
  return { ...actual, retireSectionIds }
})

const label = "ai-edit-history"
const prompts = path.resolve("prompts")
const pageId = "pg001"
const sectionId = "pg001_sec001"
const currentHtml = `<section data-section-id="${sectionId}"><p data-id="pg001_t001">Saved page text</p><p data-id="pg001_t002">Neighbor text</p></section>`
const sectioning = (source: "ai" | "manual") => ({ source, reasoning: "", sections: [{ sectionId, sectionType: "text_only", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [{ nodeId: "pg001_t001", role: "section_text", text: "Saved page text", isPruned: false }, { nodeId: "pg001_t002", role: "section_text", text: "Neighbor text", isPruned: false }] }] })
const storyboardSteps: string[] = PIPELINE.find((stage) => stage.name === "storyboard")!.steps.map((step) => step.name)

let root: string, configPath: string, app: Hono
let bus: ReturnType<typeof createBookEventBus>
const book = () => createBookStorage(label, root)

/** Every persisted version and the selected pointer for both histories. */
function snapshot() {
  const db = book()
  try {
    const node = (name: "page-sectioning" | "web-rendering") => ({
      selected: db.getSelectedNodeVersion(name, pageId),
      latest: db.getLatestNodeData(name, pageId),
      versions: db.getAllNodeVersions(name, pageId).map((row) => ({ version: row.version, data: row.data })),
    })
    return {
      sectioning: node("page-sectioning"),
      rendering: node("web-rendering"),
      steps: db.getStepRuns().filter((run) => storyboardSteps.includes(run.step)).map(({ step, status }) => ({ step, status })),
      catalog: db.getLatestNodeData("text-catalog", "book"),
    }
  } finally { db.close() }
}

/** Downstream persisted outputs and their derived freshness, read through the
 * real outputs route (current input signatures, not completion rows). */
async function downstream() {
  const response = await app.request(`/books/${label}/outputs`)
  expect(response.status).toBe(200)
  const outputs = ((await response.json()) as { outputs: OutputStatus[] }).outputs
    .filter((item) => item.identity.kind === "translation" && item.identity.language === "fr")
    .map(({ identity, text, current, updateNeeded, signature }) => ({ id: identity.id, text, current, updateNeeded, signature }))
    .sort((a, b) => a.id.localeCompare(b.id))
  const db = book()
  try {
    return {
      outputs,
      translations: db.getAllNodeVersions("text-catalog-translation", "fr").map((row) => ({ version: row.version, data: row.data })),
      assessment: db.getAllNodeVersions("accessibility-assessment", "book").map((row) => ({ version: row.version, data: row.data })),
      translationStep: db.getStepRuns().find((run) => run.step === "catalog-translation")?.status,
    }
  } finally { db.close() }
}

/** Submit through the real route and wait for the queued job's terminal event. */
async function aiEdit(): Promise<{ status: "complete"; result: unknown } | { status: "error"; error: string }> {
  const before = snapshot()
  let settle!: (outcome: { status: "complete"; result: unknown } | { status: "error"; error: string }) => void
  const terminal = new Promise<{ status: "complete"; result: unknown } | { status: "error"; error: string }>((resolve) => { settle = resolve })
  const dispose = bus.addListener(label, (event) => {
    if (event.type !== "task") return
    if (event.data.type === "task-complete") settle({ status: "complete", result: event.data.result })
    if (event.data.type === "task-error") settle({ status: "error", error: event.data.error })
  })
  try {
    const response = await app.request(`/books/${label}/pages/${pageId}/sections/0/ai-edit`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseVersion: before.sectioning.latest!.version, renderingBaseVersion: before.rendering.selected, instruction: "Edit the text" }),
    })
    expect(response.status, await response.clone().text()).toBe(200)
    expect(await response.json()).toMatchObject({ status: "submitted", taskId: expect.any(String) })
    // The queued job's own terminal event, within the normal test deadline.
    return await terminal
  } finally { dispose() }
}

const modelReturns = (content: string) => generateObject.mockResolvedValueOnce({ object: { content, reasoning: "Edited", feasible: true, unsupported_reason: "" } })

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-ai-edit-history-"))
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, "default_model: ollama:tinyllama\nrole_types:\n  section_text: Text\nstructure_types: {}\noutput_languages: [en, fr]\n")
  const db = book()
  db.putExtractedPage({ pageId, pageNumber: 1, text: "Source", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [], pageImage: { imageId: `${pageId}_page`, pageId, buffer: Buffer.from("image"), format: "png", hash: "image", width: 1, height: 1 } })
  db.putNodeData("page-sectioning", pageId, sectioning("ai"))
  db.putNodeData("web-rendering", pageId, { source: "ai", sections: [{ sectionIndex: 0, sectionId, sectionType: "text_only", reasoning: "", html: currentHtml }] })
  db.putNodeData("metadata", "book", { language_code: "en", title: "Fixture" })
  reconcileTextCatalog(db)
  db.putNodeData("text-catalog-translation", "fr", { entries: [{ id: "pg001_t001", text: "Texte enregistré", source: "ai" }, { id: "pg001_t002", text: "Texte voisin", source: "ai" }], generatedAt: "before" })
  // An existing assessment of the rendered book; rendering edits invalidate it.
  db.putNodeData("accessibility-assessment", "book", { generatedAt: "before", tool: "axe-core", runOnlyTags: [], disabledRules: [], pages: [], summary: {} })
  for (const step of [...storyboardSteps, "catalog-translation"]) db.markStepCompleted(step)
  db.close()
  generateObject.mockReset()
  retireSectionIds.mockClear()
  bus = createBookEventBus()
  // No web assets: the edit service skips browser screenshots and verification.
  app = new Hono().use("/books/:label/*", bookWriterMiddleware(root))
    .route("/", createPageRoutes(root, prompts, "", configPath, createTaskService(bus, root)))
    .route("/", createOutputRoutes(root, prompts, configPath))
    .onError(errorHandler)
  // Record each translation as generated from its current input signature.
  const initial = await downstream()
  const seeded = book()
  try {
    const previous = seeded.getLatestNodeData("text-catalog-translation", "fr")!.data as TextCatalogOutput
    seeded.putNodeData("text-catalog-translation", "fr", { ...previous, entries: previous.entries.map((entry) => {
      const output = initial.outputs.find((item) => item.id === entry.id)!
      return { ...entry, input: outputEvidence(output.signature, entry.text) }
    }) })
  } finally { seeded.close() }
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const edited = (text: string) => currentHtml.replace("Saved page text", text)
const versions = (node: { versions: Array<{ version: number }> }) => node.versions.map((row) => row.version)
/** The page's AI-authored sectioning tree with only its authorship changed. */
const stampedManual = () => ({ ...sectioning("ai"), source: "manual" })
/** The edited text's translation is kept but flagged; its neighbor stays current. */
function expectAffectedTranslationStale(before: Awaited<ReturnType<typeof downstream>>, after: Awaited<ReturnType<typeof downstream>>) {
  expect(after.translations).toEqual(before.translations)
  expect(after.translationStep).toBe("done")
  expect(after.outputs.find((item) => item.id === "pg001_t001")).toMatchObject({ text: "Texte enregistré", current: false, updateNeeded: true })
  expect(after.outputs.find((item) => item.id === "pg001_t002")).toEqual(before.outputs.find((item) => item.id === "pg001_t002"))
  // The assessment of the previous rendering is invalidated by a new empty
  // version; its history is retained.
  expect(after.assessment.slice(0, before.assessment.length)).toEqual(before.assessment)
  expect(after.assessment.at(-1)).toMatchObject({ data: null })
}
function expectNoSectionRetirement() {
  for (const [, ids] of retireSectionIds.mock.calls) expect([...ids]).toEqual([])
}

describe("queued AI edit publication history (SPEC-0002 D4)", () => {
  it("unchanged AI output keeps both histories, selected rows, authorship and freshness", async () => {
    const before = snapshot(), downstreamBefore = await downstream()
    expect(downstreamBefore.outputs.map(({ id, current }) => ({ id, current }))).toEqual([{ id: "pg001_t001", current: true }, { id: "pg001_t002", current: true }])
    expect(downstreamBefore.assessment).toHaveLength(1)
    modelReturns(currentHtml)
    expect(await aiEdit()).toMatchObject({ status: "complete", result: { status: "applied", sectionIndex: 0 } })
    expect(generateObject).toHaveBeenCalledTimes(1)
    expect(snapshot()).toEqual(before)
    expect(await downstream()).toEqual(downstreamBefore)
    expect(before.sectioning.latest!.data).toMatchObject({ source: "ai" })
    expectNoSectionRetirement()
  })

  it("changed AI output on an AI-owned page stamps the owner manual once, publishes the rendering and flags only affected downstream output", async () => {
    const before = snapshot(), downstreamBefore = await downstream()
    modelReturns(edited("AI edited text"))
    expect(await aiEdit()).toMatchObject({ status: "complete", result: { status: "applied" } })
    const after = snapshot()
    expectAffectedTranslationStale(downstreamBefore, await downstream())
    // One new sectioning version: the same tree, now manually owned.
    expect(versions(after.sectioning)).toEqual([1, 2])
    expect(after.sectioning.selected).toBe(2)
    expect(after.sectioning.versions[0]).toEqual(before.sectioning.versions[0])
    expect(after.sectioning.latest!.data).toEqual(stampedManual())
    expect(versions(after.rendering)).toEqual([1, 2])
    expect(after.rendering.selected).toBe(2)
    expect(after.rendering.versions[0]).toEqual(before.rendering.versions[0])
    expect(after.rendering.latest!.data).toMatchObject({ source: "manual", sections: [{ sectionId, html: edited("AI edited text") }] })
    // The edit is the storyboard output: the stage stays current.
    expect(after.steps).toEqual(before.steps)
    expectNoSectionRetirement()
    // The stamped save reached the retirement step (the spy is live) and retired nothing.
    expect(retireSectionIds).toHaveBeenCalled()
  })

  it.each(["an already-manual", "a repeatedly edited"])("changed AI output on %s page publishes the rendering without a duplicate sectioning version", async (setup) => {
    if (setup === "an already-manual") {
      const db = book(); db.putNodeData("page-sectioning", pageId, stampedManual()); db.close()
    } else {
      modelReturns(edited("First edit"))
      expect(await aiEdit()).toMatchObject({ status: "complete" })
    }
    const before = snapshot()
    expect(versions(before.sectioning)).toEqual([1, 2])
    expect(before.sectioning.latest!.data).toEqual(stampedManual())
    const downstreamBefore = await downstream()
    modelReturns(edited("Second edit"))
    expect(await aiEdit()).toMatchObject({ status: "complete", result: { status: "applied" } })
    const after = snapshot()
    expectAffectedTranslationStale(downstreamBefore, await downstream())
    expect(after.sectioning).toEqual(before.sectioning)
    expect(versions(after.rendering)).toEqual([...versions(before.rendering), before.rendering.selected! + 1])
    expect(after.rendering.selected).toBe(before.rendering.selected! + 1)
    expect(after.rendering.versions.slice(0, -1)).toEqual(before.rendering.versions)
    expect(after.rendering.latest!.data).toMatchObject({ source: "manual", sections: [{ sectionId, html: edited("Second edit") }] })
    expect(after.steps).toEqual(before.steps)
    expectNoSectionRetirement()
  })

  it("a model failure before publication leaves both histories and downstream outputs untouched", async () => {
    const before = snapshot(), downstreamBefore = await downstream()
    generateObject.mockRejectedValueOnce(new Error("Model unavailable"))
    expect(await aiEdit()).toMatchObject({ status: "error", error: expect.stringContaining("Model unavailable") })
    expect(snapshot()).toEqual(before)
    expect(await downstream()).toEqual(downstreamBefore)
  })

  it("a source change during model work refuses publication and keeps only the external version", async () => {
    let finish!: (value: unknown) => void
    let started!: () => void
    const modelStarted = new Promise<void>((resolve) => { started = resolve })
    generateObject.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; started() }))
    const pending = aiEdit()
    await modelStarted
    // Model work runs outside the writer: a concurrent source save lands first.
    const db = book(); db.putNodeData("page-sectioning", pageId, sectioning("ai")); db.close()
    const before = snapshot(), downstreamBefore = await downstream()
    finish({ object: { content: edited("Stale result"), reasoning: "", feasible: true, unsupported_reason: "" } })
    expect(await pending).toMatchObject({ status: "error", error: expect.stringContaining("Content changed") })
    expect(snapshot()).toEqual(before)
    expect(await downstream()).toEqual(downstreamBefore)
    expect(versions(before.sectioning)).toEqual([1, 2])
    expect(versions(before.rendering)).toEqual([1])
  })

  it("a refused rendering save rolls back the manual sectioning stamp written in the same transaction", async () => {
    const before = snapshot(), downstreamBefore = await downstream()
    expect(downstreamBefore.assessment).toEqual([{ version: 1, data: expect.objectContaining({ tool: "axe-core" }) }])
    // A new blank content ID is refused by the rendering save, after the
    // owner's sectioning stamp has been written inside the publication.
    modelReturns(`<section data-section-id="${sectionId}"><p data-id="pg001_t001">Changed text</p><p data-id="pg001_t002">Neighbor text</p><p data-id="">New</p></section>`)
    expect(await aiEdit()).toMatchObject({ status: "error", error: expect.stringContaining("nonblank data ID") })
    expect(snapshot()).toEqual(before)
    // The stamp's assessment invalidation is rolled back with it.
    expect(await downstream()).toEqual(downstreamBefore)
    expect(before.sectioning.latest!.data).toMatchObject({ source: "ai" })
    expectNoSectionRetirement()
  })
})
