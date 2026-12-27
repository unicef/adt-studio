import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, readSectioningLifecycle, writeSectioningLifecycle } from "@adt/storage"
import { extractPDF, getRenderSectioning, readStoryboardProtection } from "@adt/pipeline"
import { createPageRoutes } from "../routes/pages.js"
import { createStageRoutes } from "../routes/stages.js"
import { errorHandler } from "../middleware/error-handler.js"
import { storyboardInputSources } from "./storyboard-input-sources.js"
import { createStageRunner } from "./stage-runner.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createTaskService } from "./task-service.js"
import { createStageService } from "./stage-service.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"

const repository = path.resolve(import.meta.dirname, "../../../..")
const label = "fixed-book"
let root: string, dir: string, configPath: string
let transport: ReturnType<typeof vi.spyOn>
const store = () => createBookStorage(label, root)
const history = () => {
  const s = store()
  try {
    return ["pg001", "pg002"].map((pageId) => Object.fromEntries(
      ["page-sectioning", "fixed-layout-sectioning", "web-rendering"].map((node) => [node, s.getAllNodeVersions(node, pageId)]),
    ))
  } finally { s.close() }
}
const semantic = (page: number) => ({ reasoning: "retained", source: "manual", sections: [{
  sectionId: `pg00${page}_sec009`, sectionType: "text_only", pageNumber: page,
  backgroundColor: "white", textColor: "black", isPruned: false,
  nodes: [{ nodeId: `pg00${page}_t001`, text: "Manual text", role: "text", isPruned: false }],
}] })
const request = (app: Hono, suffix: string, body = {}) => app.request(`/books/${label}/pages/${suffix}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
})
function changedViewport(pageId: string) {
  const storage = store()
  try {
    const prior = storage.getLatestNodeData("positioned-text", pageId)!.data as { pageWidth: number }
    storage.putNodeData("positioned-text", pageId, { ...prior, pageWidth: prior.pageWidth + 1 })
  } finally { storage.close() }
}
function mergeConsent() {
  const storage = store()
  try {
    const snapshot = readStoryboardProtection(storage, label, root, configPath, storyboardInputSources(path.join(repository, "prompts"), configPath, root, label))
    return { action: "merge", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => page.pageId === "pg001"), sectionIds: ["pg001_sec009", "pg001_sec010"] }
  } finally { storage.close() }
}
function routes(tasks?: ReturnType<typeof createTaskService>) {
  return new Hono().onError(errorHandler).route("/", createPageRoutes(root, path.join(repository, "prompts"), "", configPath, tasks))
}

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-fixed-"))
  dir = path.join(root, label)
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\npage_sectioning:\n  mode: page\ndefault_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  transport = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected provider call"))
  const s = store()
  try {
    await extractPDF({ pdfPath: path.join(repository, "tests/fixtures/raven.pdf"), startPage: 1, endPage: 2, fixedLayout: true }, s, { emit() {} })
    for (const n of [1, 2]) {
      s.putNodeData("page-sectioning", `pg00${n}`, semantic(n))
      s.putNodeData("image-filtering", `pg00${n}`, { images: s.getPageImages(`pg00${n}`).map((image) => ({ imageId: image.imageId, isPruned: image.imageId.endsWith("_page") })) })
    }
  } finally { s.close() }
  writeSectioningLifecycle(dir, "page", true)
  await createStageRunner().run(label, { booksDir: root, configPath, promptsDir: path.join(repository, "prompts"), credentials: {}, fromStage: "storyboard", toStage: "storyboard" }, { emit() {} })
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

it.each([false, true])("publishes an actual targeted fixed page through HTTP (background task: %s) without provider calls", async (background) => {
  changedViewport("pg001")
  const before = history()
  const tasks = background ? createTaskService(createBookEventBus(), root) : undefined
  const response = await request(routes(tasks), "pg001/re-render")
  expect(response.status, await response.clone().text()).toBe(200)
  if (tasks) await vi.waitFor(() => expect(tasks.getActiveTasks(label)[0]?.status).toBe("completed"))
  else expect(await response.json()).toMatchObject({ version: 2 })
  const after = history()
  expect(after[1]).toEqual(before[1])
  expect(after[0]["page-sectioning"]).toEqual(before[0]["page-sectioning"])
  expect(after[0]["fixed-layout-sectioning"][0]).toEqual(before[0]["fixed-layout-sectioning"][0])
  expect(after[0]["fixed-layout-sectioning"][1].version).toBe(2)
  expect(after[0]["fixed-layout-sectioning"][1].data).not.toEqual(before[0]["fixed-layout-sectioning"][0].data)
  expect(after[0]["web-rendering"][0]).toEqual(before[0]["web-rendering"][0])
  expect(after[0]["web-rendering"][0].data).toMatchObject({ source: "ai", renderTreeVersion: 1 })
  const next = after[0]["web-rendering"][1]
  expect(next.version).toBe(2)
  expect(next.data).toMatchObject({ source: "ai", renderTreeVersion: 2 })
  expect(next.data).not.toEqual(before[0]["web-rendering"][0].data)
  const s = store()
  try {
    expect(getRenderSectioning(s, "pg001")?.sections[0].sectionType).toBe("fixed-layout-page")
    expect(s.getSelectedNodeVersion("fixed-layout-sectioning", "pg001")).toBe(2)
    const snapshot = readStoryboardProtection(s, label, root, configPath, storyboardInputSources(path.join(repository, "prompts"), configPath, root, label))
    expect(snapshot.pages.find(page => page.pageId === "pg001")?.classification).toBe("ai")
  }
  finally { s.close() }
  expect(transport).not.toHaveBeenCalled()
})

it("runs fixed Storyboard through HTTP without requiring the unused LLM or visual refinement", async () => {
  fs.appendFileSync(configPath, "  unused:\n    render_type: llm\n    config:\n      visual_refinement:\n        enabled: true\n")
  const bus = createBookEventBus()
  const decisions = createPageErrorDecisions(bus)
  const service = createStageService(createStageRunner(), bus, decisions)
  let terminal: string | undefined
  const published: string[] = []
  bus.addListener(label, event => {
    if (event.type === "progress" && event.data.type === "step-progress" && event.data.publishedPageId) published.push(event.data.publishedPageId)
    if (event.type === "stage-run-complete" || event.type === "stage-run-cancelled") terminal = event.type
    if (event.type === "stage-run-error") terminal = event.error
  })
  const app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, path.join(repository, "prompts"), path.join(repository, "assets/adt"), configPath))
  const send = (fromStage: string) => app.request(`/books/${label}/stages/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromStage, toStage: "storyboard" }) })
  expect((await send("sectioning")).status).toBe(400)
  expect((await send("storyboard")).status).toBe(200)
  await vi.waitFor(() => expect(terminal, JSON.stringify(service.getStatus(label))).toBeDefined(), { timeout: 10_000 })
  expect(terminal).toBe("stage-run-complete")
  expect(published).toEqual([])
  expect(history()[0]["web-rendering"]).toHaveLength(1)
  // Existing accepted pages are current; actual geometry changes create work.
  changedViewport("pg001")
  changedViewport("pg002")
  terminal = undefined
  expect((await send("storyboard")).status).toBe(200)
  await vi.waitFor(() => expect(terminal, JSON.stringify(service.getStatus(label))).toBeDefined(), { timeout: 10_000 })
  expect(terminal).toBe("stage-run-complete")
  expect(published).toEqual(["pg001", "pg002"])
  expect(history()[0]["web-rendering"]).toHaveLength(2)
  expect(transport).not.toHaveBeenCalled()
})

it("retains the image-bearing page on an omitted decision, then permits explicit all-pruned output", async () => {
  const s = store()
  const decision = (s.getLatestNodeData("image-filtering", "pg001")!.data as { images: { imageId: string; isPruned: boolean }[] }).images
  expect(decision.filter(image => !image.isPruned).length).toBeGreaterThan(0)
  s.putNodeData("image-filtering", "pg001", { images: [] })
  s.close()
  const before = history()
  const app = routes()
  expect((await request(app, "pg001/re-render")).status).toBe(409)
  expect(history()).toEqual(before)
  const restored = store()
  try { restored.putNodeData("image-filtering", "pg001", { images: decision.map(image => ({ ...image, isPruned: true })) }) } finally { restored.close() }
  expect((await request(app, "pg001/re-render")).status).toBe(200)
  expect(history()[1]).toEqual(before[1])
  expect(history()[0]["web-rendering"]).toHaveLength(2)
  expect(transport).not.toHaveBeenCalled()
})

it("targeted publication ignores historical lifecycle flags and retains unrelated pages", async () => {
  writeSectioningLifecycle(dir, "page", true, true)
  const app = routes()
  expect((await request(app, "pg001/re-render")).status).toBe(200)
  expect(readSectioningLifecycle(dir)?.storyboardPending).toBe(true)
  expect((await request(app, "re-render", { pageIds: ["pg001", "pg002"] })).status).toBe(200)
  expect(readSectioningLifecycle(dir)?.storyboardPending).toBe(true)
  expect(transport).not.toHaveBeenCalled()
})

it("manual section counts on an unselected page do not block targeted fixed rendering", async () => {
  const s = store()
  const invalid = semantic(2)
  invalid.sections.push({ ...invalid.sections[0], sectionId: "pg002_sec010" })
  s.putNodeData("page-sectioning", "pg002", invalid)
  s.close()
  changedViewport("pg001")
  const before = history()
  const response = await request(routes(), "pg001/re-render")
  expect(response.status).toBe(200)
  expect(history()[1]).toEqual(before[1])
  expect(history()[0]["web-rendering"]).toHaveLength(2)
  expect(transport).not.toHaveBeenCalled()
})

it.each([
  { suffix: "pg001/re-render?sectionIndex=0", body: {} },
  { suffix: "pg001/re-render", body: { prompt: "Rewrite the page" } },
])("rejects unsupported fixed-layout instructions without replacing output: $suffix $body", async ({ suffix, body }) => {
  const before = history()
  const requestBody = suffix.includes("sectionIndex") ? { ...body, origin: { kind: "section-rerender", scope: "section" }, targetSectionId: "pg001_sec009", consent: { ...mergeConsent(), action: "section", sectionIds: ["pg001_sec009"] } } : body
  const response = await request(routes(), suffix, requestBody)
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ code: "STORYBOARD_INPUT_CHANGED" })
  expect(history()).toEqual(before)
  expect(transport).not.toHaveBeenCalled()
})

it("uses the active part window for targeted fixed publication and retains the outside page", async () => {
  fs.writeFileSync(path.join(dir, "part.json"), JSON.stringify({ adtPart: 1, sourceLabel: "source", title: null,
    range: { startPage: 2, endPage: 2 }, pageCount: 3, fingerprint: {}, identityHash: "i", semanticsHash: "s", createdAt: "now", partLabelSuggestion: "part" }))
  const s = store(); s.putNodeData("page-sectioning", "pg001", null); s.close()
  writeSectioningLifecycle(dir, "page", true, true)
  changedViewport("pg002")
  const before = history()
  expect((await request(routes(), "pg002/re-render")).status).toBe(200)
  expect(history()[0]).toEqual(before[0])
  expect(history()[1]["web-rendering"]).toHaveLength(2)
  expect(readSectioningLifecycle(dir)?.storyboardPending).toBe(true)
  expect(transport).not.toHaveBeenCalled()
})

// REVIEWER-DESIGNED, NOT RUN. Append to:
// apps/api/src/services/sectioning-targeted-fixed.test.ts
// beforeEach already performs real raven.pdf extraction + fixed rendering.
// Reuses real routes, history(), store(), transport and repository fixture.
it.each(["clone", "split", "merge", "delete"] as const)("active fixed output permits semantic %s without confusing positioned ownership", async (operation) => {
  const { PageSectioningOutput } = await import("@adt/types")
  const s = store()
  let baseVersion: number
  try {
    const source = semantic(1)
    source.sections[0].nodes.push({ nodeId: "pg001_t002", text: "Second manual node", role: "text", isPruned: false })
    source.sections.push({ ...source.sections[0], sectionId: "pg001_sec010", nodes: [
      { nodeId: "pg001_t003", text: "Neighbor semantic section", role: "text", isPruned: false },
    ] })
    baseVersion = s.putNodeData("page-sectioning", "pg001", source)
  } finally { s.close() }
  const before = history()
  const originalImages = Object.fromEntries(fs.readdirSync(path.join(dir, "images")).map(file => [file, fs.readFileSync(path.join(dir, "images", file))]))
  const app = routes()
  const act = (index: number, version: number) => app.request(`/books/${label}/pages/pg001/sections/${index}${operation === "delete" ? "" : `/${operation}`}`, {
    method: operation === "delete" ? "DELETE" : "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseVersion: version, ...(operation === "split" ? { beforeNodeIndex: 1 } : {}), ...(operation === "merge" ? { storyboardConsent: mergeConsent() } : {}) }),
  })
  // Existing version and bounds protections remain effective.
  expect((await act(0, baseVersion! - 1)).status).toBe(409)
  expect(history()).toEqual(before)
  const invalidIndex = await act(99, baseVersion!)
  expect.soft(invalidIndex.status, await invalidIndex.clone().text()).toBe(400)
  expect(history()).toEqual(before)
  const response = await act(0, baseVersion!)
  expect(response.status, await response.clone().text()).toBe(200)
  const after = history()
  expect(after[1]).toEqual(before[1])
  // Semantic edits do not transform fixed PDF geometry or reset its usable pair.
  expect(after[0]["fixed-layout-sectioning"]).toEqual(before[0]["fixed-layout-sectioning"])
  expect(after[0]["web-rendering"]).toEqual(before[0]["web-rendering"])
  expect(after[0]["page-sectioning"].slice(0, before[0]["page-sectioning"].length)).toEqual(before[0]["page-sectioning"])
  const current = store()
  let saved: ReturnType<typeof PageSectioningOutput.parse>
  try { saved = PageSectioningOutput.parse(current.getLatestNodeData("page-sectioning", "pg001")?.data) }
  finally { current.close() }
  expect(saved!.sections).toHaveLength(operation === "clone" || operation === "split" ? 3 : 1)
  expect(new Set(saved!.sections.map(section => section.sectionId)).size).toBe(saved!.sections.length)
  const survivors = operation === "delete" ? ["pg001_sec010"] : operation === "merge" ? ["pg001_sec009"] : ["pg001_sec009", "pg001_sec010"]
  expect(saved!.sections.map(section => section.sectionId)).toEqual(expect.arrayContaining(survivors))
  expect(transport).not.toHaveBeenCalled()
  // The next normal targeted action still works and never changes semantic IDs.
  const rerender = await request(app, "pg001/re-render")
  expect(rerender.status, await rerender.clone().text()).toBe(200)
  expect(history()[1]).toEqual(before[1])
  expect(history()[0]["page-sectioning"]).toEqual(after[0]["page-sectioning"])
  for (const [file, bytes] of Object.entries(originalImages)) expect(fs.readFileSync(path.join(dir, "images", file)).equals(bytes)).toBe(true)
  expect(transport).not.toHaveBeenCalled()
})
