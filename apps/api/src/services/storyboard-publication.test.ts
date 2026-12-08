import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage, openBookDb, writeSectioningLifecycle } from "@adt/storage"
import { createStoryboardPublication as createGuardedStoryboardPublication, readStoryboardProtection, getRenderSectioning } from "@adt/pipeline"
import { createStageRunner } from "./stage-runner.js"
import { reRenderPages } from "./page-edit-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { createStageService } from "./stage-service.js"
import { createStageRoutes } from "../routes/stages.js"
import { errorHandler } from "../middleware/error-handler.js"

const render = vi.hoisted(() => vi.fn(async () => ({ sections: [] })))
vi.mock("@adt/pipeline", async (original) => ({
  ...await original<typeof import("@adt/pipeline")>(), renderPage: render,
}))

let root: string
let configPath: string
const label = "book"
const config = "structure_types: {}\nrole_types: {}\ndefault_model: ollama:llama3\npage_sectioning:\n  mode: page\n"
const fixedConfig = "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n"
const store = () => createBookStorage(label, root)
// These existing atomicity tests deliberately replace their selected output.
// Emulate the newly required dialog read; preservation refusal has separate tests.
function replacementConsent(s = store()) {
  try {
    const state = readStoryboardProtection(s, label, root, configPath, path.join(root, "prompts"))
    if (!state.layoutSwitch && !state.pages.some(p => p.exists && ["manual", "unknown"].includes(p.classification))) return undefined
    return { action: state.layoutSwitch ? "layout-switch" as const : "stage" as const, inputReceipt: state.inputReceipt, pages: state.pages, sectionIds: [] }
  } finally { s.close() }
}
const options = () => {
  const consent = replacementConsent()
  return { booksDir: root, promptsDir: path.join(root, "prompts"), configPath, fromStage: "storyboard", toStage: "storyboard", credentials: {}, storyboardConsent: consent, consent }
}
const createStoryboardPublication: typeof createGuardedStoryboardPublication = (s, name, books, file, extra = {}) => {
  const state = readStoryboardProtection(s, name, books, file, extra.promptsDir)
  const consent = { action: state.layoutSwitch ? "layout-switch" as const : "stage" as const, inputReceipt: state.inputReceipt, pages: state.pages, sectionIds: [] }
  return createGuardedStoryboardPublication(s, name, books, file, { consent, ...extra })
}
const run = () => createStageRunner().run(label, options(), { emit() {} })
const semantic = (pageNumber: number) => ({
  reasoning: "semantic", sections: [{
    sectionId: `p${pageNumber}_sec009`, sectionType: "text", pageNumber,
    isPruned: false, nodes: [], backgroundColor: "white", textColor: "black",
  }],
})

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-publication-"))
  fs.mkdirSync(path.join(root, "prompts"))
  configPath = path.join(root, "global.yaml")
  fs.writeFileSync(configPath, config + fixedConfig)
  const s = store()
  try {
    for (const n of [2, 7]) {
      s.putExtractedPage({
        pageId: `p${n}`, pageNumber: n, text: "retained text", images: [],
        pageImage: { imageId: `p${n}_page`, buffer: Buffer.from("retained image"), hash: "test", width: 4, height: 6, format: "png" },
      })
      s.putNodeData("page-sectioning", `p${n}`, semantic(n))
      s.putNodeData("positioned-text", `p${n}`, { drawItems: [], pageWidth: n === 7 ? 8 : 4, pageHeight: 6, renderWidth: 8, renderHeight: 12 })
      s.putNodeData("image-filtering", `p${n}`, { images: [] })
    }
  } finally { s.close() }
  writeSectioningLifecycle(path.join(root, label), "page", true)
  render.mockReset().mockResolvedValue({ sections: [] })
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

it("SB-AC-10.1: checks only the publishing page's inputs in a 150-page incremental run", () => {
  fs.writeFileSync(configPath, config)
  const s = store()
  try {
    s.transaction(() => {
      for (let n = 10; n < 158; n++) {
        s.putExtractedPage({ pageId: `p${n}`, pageNumber: n, text: "source", images: [], pageImage: { imageId: `p${n}_page`, buffer: Buffer.from("image"), hash: "fixture", format: "png", width: 4, height: 6 } })
        s.putNodeData("page-sectioning", `p${n}`, semantic(n))
      }
    })
    let unrelated = 0
    const observed = { ...s, getPageImages: (...args: Parameters<typeof s.getPageImages>) => { if (args[0] !== "p2") unrelated++; return s.getPageImages(...args) } }
    const publication = createStoryboardPublication(observed, label, root, configPath)
    expect(publication.layoutSwitch).toBe(false)
    publication.storage.putNodeData("web-rendering", "p2", { sections: [{ sectionId: "p2_sec009", sectionIndex: 0, sectionType: "text", reasoning: "", html: "<p>Fresh page 2</p>" }] })
    unrelated = 0
    const started = performance.now()
    publication.publishPage("p2")
    process.stdout.write(JSON.stringify({ pages: 150, publishOneMs: performance.now() - started, unrelatedImageReads: unrelated }) + "\n")
    expect(unrelated).toBe(0)
    expect(s.getLatestNodeData("web-rendering", "p2")).toBeTruthy()
    expect(s.getLatestNodeData("web-rendering", "p7")).toBeNull()
  } finally { s.close() }
})

it("AC-22c: SB-AC-10.1; SB-AC-10.2: allows a completed independent page but refuses the page changed during rendering", () => {
  fs.writeFileSync(configPath, config)
  const s = store()
  try {
    const publication = createStoryboardPublication(s, label, root, configPath)
    for (const id of ["p2", "p7"]) publication.storage.putNodeData("web-rendering", id, { sections: [{ sectionId: `${id}_sec009`, sectionIndex: 0, sectionType: "text", reasoning: "", html: "<p>Fresh</p>" }] })
    s.putNodeData("page-sectioning", "p7", { ...semantic(7), reasoning: "changed while rendering" })
    expect(() => publication.publishPage("p2")).not.toThrow()
    expect(() => publication.publishPage("p7")).toThrow("STORYBOARD_INPUT_CHANGED: p7; total=1")
    expect(s.getLatestNodeData("web-rendering", "p2")).toBeTruthy()
    expect(s.getLatestNodeData("web-rendering", "p7")).toBeNull()
  } finally { s.close() }
})

it.each(["direct", "targeted", "http"])("refuses lost history objects before %s renderer calls", async entry => {
  fs.writeFileSync(configPath, config)
  const snapshot = () => {
    const s = store()
    try { return ["p2", "p7"].map(id => [s.getAllNodeVersions("page-sectioning", id), s.getAllNodeVersions("web-rendering", id)]) }
    finally { s.close() }
  }
  const before = snapshot()
  const db = openBookDb(path.join(root, label, `${label}.db`))
  try { db.exec("DROP TRIGGER history_track_update") } finally { db.close() }
  if (entry === "http") {
    const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus)
    const service = createStageService(createStageRunner(), bus, decisions)
    const app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, path.join(root, "prompts"), root, configPath))
    const response = await app.request(`/books/${label}/stages/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromStage: "storyboard", toStage: "storyboard", pageErrorPolicy: "stop" }) })
    // Let the negative baseline settle before fixture disposal.
    if (response.status === 200) await vi.waitFor(() => expect(service.getStatus(label).active?.status).toBe("failed"), { timeout: 10_000 })
    expect.soft(response.status).toBe(409)
    expect.soft(await response.json()).toMatchObject({ code: "HISTORY_REPAIR_REQUIRED" })
  } else {
    const attempt = entry === "direct" ? run() : reRenderPages([{ ...options(), label, pageId: "p2" }])
    await expect(attempt).rejects.toThrow("HISTORY_REPAIR_REQUIRED")
  }
  expect.soft(render).not.toHaveBeenCalled()
  expect(snapshot()).toEqual(before)
})

it("rechecks lost history objects when queued Storyboard work reaches admission", async () => {
  fs.writeFileSync(configPath, config)
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus)
  let release!: () => void
  const runner = { run: vi.fn(async () => { await new Promise<void>(resolve => { release = resolve }) }) }
  const service = createStageService(runner, bus, decisions)
  const app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, path.join(root, "prompts"), root, configPath))
  const request = () => app.request(`/books/${label}/stages/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromStage: "storyboard", toStage: "storyboard" }) })
  const errors: string[] = []
  bus.addListener(label, event => { if (event.type === "stage-run-error") errors.push(event.error) })
  expect((await request()).status).toBe(200)
  await vi.waitFor(() => expect(release).toBeDefined())
  expect(await (await request()).json()).toMatchObject({ status: "queued" })
  const db = openBookDb(path.join(root, label, `${label}.db`))
  try { db.exec("DROP TRIGGER history_track_update") } finally { db.close() }
  // A baseline second invocation must not hang after revealing the defect.
  runner.run.mockImplementation(async () => undefined)
  release()
  await vi.waitFor(() => expect(service.getStatus(label).queue).toHaveLength(0))
  await vi.waitFor(() => expect(errors.some(error => error.includes("HISTORY_REPAIR_REQUIRED"))).toBe(true))
  expect(runner.run).toHaveBeenCalledTimes(1)
})

describe("Storyboard font-cache maintenance", () => {
  beforeEach(() => vi.stubEnv("FONTS_CACHE_DIR", path.join(root, ".fonts-cache")))
  afterEach(() => vi.unstubAllEnvs())
  const faces = [{ file: "stale.woff2", weight: 400, style: "normal", format: "woff2" }]
  function seed(stale: boolean) {
    const s = store()
    try { s.putNodeData("font-registry", "book", { fonts: [{ id: "lexend", family: "Lexend", source: "google", faces: stale ? faces : [] }] }) }
    finally { s.close() }
  }
  function fontFetch() {
    const fetch = vi.fn(async (input: string) => {
      if (input.startsWith("https://fonts.googleapis.com/")) return new Response("@font-face {font-family:'Lexend';font-style:normal;font-weight:400;src:url(https://fonts.gstatic.com/test.woff2) format('woff2');}")
      if (input === "https://fonts.gstatic.com/test.woff2") return new Response("fixture-font")
      throw new Error(`Unexpected network request: ${input}`)
    })
    vi.stubGlobal("fetch", fetch)
    return fetch
  }
  it.each([false, true])("updates %s stale font faces through base storage without loosening publication scope", async stale => {
    fs.writeFileSync(configPath, config)
    seed(stale)
    const fetch = fontFetch()
    await run()
    const s = store()
    try {
      const registry = s.getLatestNodeData("font-registry", "book")!
      expect(registry.version).toBe(2)
      expect(registry.data).toMatchObject({ fonts: [{ faces: [{ format: "woff2" }] }] })
      expect(s.getAllNodeVersions("font-registry", "book")[0].data).toMatchObject({ fonts: [{ faces: stale ? faces : [] }] })
      expect(() => createStoryboardPublication(s, label, root, configPath).storage.putNodeData("font-registry", "book", registry.data)).toThrow("STORYBOARD_INPUT_CHANGED")
    } finally { s.close() }
    expect(fetch).toHaveBeenCalledTimes(2)
    await run()
    expect(fetch).toHaveBeenCalledTimes(2)
    const after = store()
    try { expect(after.getLatestNodeData("font-registry", "book")?.version).toBe(2) }
    finally { after.close() }
  })
  it("preserves the registry on offline fetch and allows a later successful retry", async () => {
    fs.writeFileSync(configPath, config)
    seed(false)
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")))
    await run()
    const s = store()
    try { expect(s.getLatestNodeData("font-registry", "book")?.version).toBe(1) }
    finally { s.close() }
    fontFetch()
    await run()
    const after = store()
    try { expect(after.getLatestNodeData("font-registry", "book")?.version).toBe(2) }
    finally { after.close() }
  })
  it("allows cancellation during a current-page font retry without losing output or prior completion", async () => {
    fs.writeFileSync(configPath, config)
    seed(false)
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")))
    await run()
    const before = store()
    const outputs = ["p2", "p7"].map(id => before.getLatestNodeData("web-rendering", id))
    const registry = before.getLatestNodeData("font-registry", "book")
    const steps = before.getStepRuns()
    expect(steps).toContainEqual(expect.objectContaining({ step: "web-rendering", status: "done" }))
    before.close()
    let fetchSignal: AbortSignal | undefined
    const stalled = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      fetchSignal = init?.signal ?? undefined
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true })
    }))
    vi.stubGlobal("fetch", stalled)
    render.mockClear()
    const bus = createBookEventBus(), events: string[] = []
    bus.addListener(label, event => { events.push(event.type) })
    const service = createStageService(createStageRunner(), bus)
    expect(service.startStageRun(label, options()).status).toBe("started")
    await vi.waitFor(() => expect(stalled).toHaveBeenCalledTimes(1))
    expect(service.getStatus(label).active?.status).toBe("running")
    expect(fetchSignal).toBe(service.getStatus(label).active?.controller.signal)
    service.cancelStageRun(label)
    await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull())
    expect(events).toContain("stage-run-cancelled")
    const after = store()
    try {
      expect(["p2", "p7"].map(id => after.getLatestNodeData("web-rendering", id))).toEqual(outputs)
      expect(after.getLatestNodeData("font-registry", "book")).toEqual(registry)
      expect(after.getStepRuns()).toEqual(steps)
    } finally { after.close() }
    expect(render).not.toHaveBeenCalled()
    expect(stalled).toHaveBeenCalledTimes(1)
  })
  it("keeps positioned fixed-layout rendering independent of optional Google font maintenance", async () => {
    seed(false)
    const fetch = fontFetch()
    await run()
    expect(fetch).not.toHaveBeenCalled()
    expect(render).not.toHaveBeenCalled()
    const s = store()
    try { expect(s.getLatestNodeData("web-rendering", "p2")?.version).toBe(1) }
    finally { s.close() }
  })
})

describe("Storyboard layout publication", () => {
  it.each(["stage", "targeted"])("does not append fixed-tree deactivations during repeated reflowable %s rendering", async mode => {
    await run()
    fs.writeFileSync(configPath, config)
    await run()
    const snapshot = () => {
      const s = store()
      try { return ["p2", "p7"].map(id => ({ selected: s.getSelectedNodeVersion("fixed-layout-sectioning", id), versions: s.getAllNodeVersions("fixed-layout-sectioning", id) })) }
      finally { s.close() }
    }
    const deactivated = snapshot()
    expect(deactivated.map(row => row.versions.map(version => version.data === null))).toEqual([[false, true], [false, true]])
    for (let i = 0; i < 3; i++) {
      if (mode === "stage") await run()
      else await reRenderPages([{ ...options(), label, pageId: "p2" }])
      expect(snapshot()).toEqual(deactivated)
    }
    fs.writeFileSync(configPath, config + fixedConfig)
    await run()
    fs.writeFileSync(configPath, config)
    await run()
    expect(snapshot().map(row => row.versions.map(version => version.data === null))).toEqual([[false, true, false, true], [false, true, false, true]])
  })

  it("recognizes a legacy fixed pair, permits same-layout targeting and refuses a mixed-layout target", async () => {
    await run()
    const s = store()
    const legacy = s.getLatestNodeData("fixed-layout-sectioning", "p2")!
    s.putNodeData("page-sectioning", "p2", legacy.data)
    s.putNodeData("fixed-layout-sectioning", "p2", null)
    s.putNodeData("web-rendering", "p7", null)
    s.putNodeData("fixed-layout-sectioning", "p7", null)
    const before = s.getLatestNodeData("web-rendering", "p2")!
    s.close()
    // Targeting another page must see the legacy published layout on p2.
    fs.writeFileSync(configPath, config)
    await expect(reRenderPages([{ ...options(), label, pageId: "p7" }])).rejects.toThrow("STORYBOARD_PUBLICATION_INCOMPLETE")
    const retained = store()
    expect(retained.getLatestNodeData("web-rendering", "p2")).toEqual(before)
    expect(retained.getLatestNodeData("web-rendering", "p7")?.data).toBeNull()
    const history = retained.getAllNodeVersions("web-rendering", "p2")
    retained.close()
    fs.writeFileSync(configPath, config + fixedConfig)
    const [next] = await reRenderPages([{ ...options(), label, pageId: "p2" }])
    // The selected null neighbor is missing, not replacement consent or a reason
    // to duplicate this current page. Legacy tree placement is not a new input.
    expect(next.version).toBe(before.version)
    const current = store()
    expect(current.getLatestNodeData("web-rendering", "p2")).toEqual(before)
    expect(current.getAllNodeVersions("web-rendering", "p2")).toEqual(history)
    expect(getRenderSectioning(current, "p2")).toEqual(legacy.data)
    current.putNodeData("positioned-text", "p2", { drawItems: [], pageWidth: 5, pageHeight: 6, renderWidth: 8, renderHeight: 12 })
    current.close()
    // A real fixed-layout input change still permits the ordinary target to run.
    const [changed] = await reRenderPages([{ ...options(), label, pageId: "p2" }])
    expect(changed.version).toBe(before.version + 1)
  })

  it("does not treat a saved empty rendering as prior reflowable output", async () => {
    const s = store()
    s.putNodeData("web-rendering", "p7", { sections: [] })
    s.close()
    const [next] = await reRenderPages([{ ...options(), label, pageId: "p2" }])
    expect(next.version).toBe(1)
    const after = store()
    expect(after.getLatestNodeData("web-rendering", "p7")?.data).toEqual({ sections: [] })
    after.close()
  })

  it("flushes a catch-up event for a late subscriber even while the worker is silent", async () => {
    const bus = createBookEventBus()
    const decisions = createPageErrorDecisions(bus)
    const service = createStageService(createStageRunner(), bus, decisions)
    const app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, path.join(root, "prompts"), root, configPath))
    const response = await app.request(`/books/${label}/stages/status`, { headers: { accept: "text/event-stream" } })
    const reader = response.body!.getReader()
    try {
      const frame = await reader.read()
      expect(new TextDecoder().decode(frame.value)).toContain("event: ready")
    } finally { await reader.cancel() }
  })

  it("AC-22a: reports an outside-window target with a typed bounded diagnostic and no render call", async () => {
    fs.writeFileSync(configPath, config + "start_page: 7\nend_page: 7\n")
    await expect(reRenderPages([{ ...options(), label, pageId: "p2" }])).rejects.toThrow("STORYBOARD_PAGE_OUTSIDE_WINDOW: p2; total=1")
    expect(render).not.toHaveBeenCalled()
  })
  it("targeted fixed-layout rendering keeps the positioned renderer and leaves other pages untouched", async () => {
    const db = openBookDb(path.join(root, label, `${label}.db`))
    db.run("UPDATE images SET width = ? WHERE page_id = ?", [8, "p7"])
    db.close()
    await run()
    const before = store()
    const targetTree = before.getLatestNodeData("fixed-layout-sectioning", "p2")
    const targetRendering = before.getLatestNodeData("web-rendering", "p2")
    const other = [before.getAllNodeVersions("fixed-layout-sectioning", "p7"), before.getAllNodeVersions("web-rendering", "p7")]
    before.close()

    const [result] = await reRenderPages([{ ...options(), label, pageId: "p2" }])

    expect(render).not.toHaveBeenCalled()
    const after = store()
    try {
      expect(getRenderSectioning(after, "p2")?.sections[0].sectionType).toBe("fixed-layout-page")
      expect(after.getAllNodeVersions("fixed-layout-sectioning", "p2")).toEqual([targetTree])
      expect(after.getLatestNodeData("web-rendering", "p2")).toEqual(targetRendering)
      expect(result.version).toBe(targetRendering?.version)
      expect(result.rendering).toEqual(targetRendering?.data)
      expect([after.getAllNodeVersions("fixed-layout-sectioning", "p7"), after.getAllNodeVersions("web-rendering", "p7")]).toEqual(other)
    } finally { after.close() }
  })

  it.each(["stage", "targeted"])("switches the active tree with %s reflowable output and retains fixed history", async (entry) => {
    await run()
    const before = store()
    const fixed = before.getLatestNodeData("fixed-layout-sectioning", "p2")
    const other = before.getLatestNodeData("web-rendering", "p7")
    expect(getRenderSectioning(before, "p2")?.sections[0].sectionType).toBe("fixed-layout-page")
    before.close()
    fs.writeFileSync(configPath, config)
    if (entry === "stage") await run()
    else await reRenderPages(["p2", "p7"].map((pageId) => ({ ...options(), label, pageId })))
    const after = store()
    try {
      expect(getRenderSectioning(after, "p2")?.reasoning).toBe("semantic")
      expect(after.getAllNodeVersions("fixed-layout-sectioning", "p2")).toContainEqual(fixed)
      expect(after.getAllNodeVersions("web-rendering", "p2")).toHaveLength(2)
      expect(after.getAllNodeVersions("page-sectioning", "p2")).toHaveLength(1)
      expect(after.getLatestNodeData("web-rendering", "p7")?.version).toBe((other?.version ?? 0) + 1)
      expect(getRenderSectioning(after, "p7")?.reasoning).toBe("semantic")
    } finally { after.close() }
  })

  it("rejects a positioned-tree edit after preflight without replacing its HTML or tree", async () => {
    await run()
    const before = store()
    const oldRendering = before.getAllNodeVersions("web-rendering", "p2")
    before.close()
    fs.writeFileSync(configPath, config)
    render.mockImplementationOnce(async () => {
      const concurrent = store()
      try { concurrent.putNodeData("fixed-layout-sectioning", "p2", { ...semantic(2), reasoning: "concurrent edit" }) }
      finally { concurrent.close() }
      return { sections: [] }
    })
    await expect(run()).rejects.toThrow("STORYBOARD_INPUT_CHANGED: p2; total=1")
    const after = store()
    try {
      expect(after.getAllNodeVersions("web-rendering", "p2")).toEqual(oldRendering)
      expect(getRenderSectioning(after, "p2")?.reasoning).toBe("concurrent edit")
    } finally { after.close() }
  })

  it("requires a whole-page replacement instead of mixing positioned HTML with a semantic section", async () => {
    await run()
    const before = store()
    const oldTree = before.getAllNodeVersions("fixed-layout-sectioning", "p2")
    const oldRendering = before.getAllNodeVersions("web-rendering", "p2")
    before.close()
    fs.writeFileSync(configPath, config)
    await expect(reRenderPages([{ ...options(), label, pageId: "p2", sectionIndex: 0 }])).rejects.toThrow(/STORYBOARD_INPUT_CHANGED/)
    expect(render).not.toHaveBeenCalled()
    const after = store()
    try {
      expect(after.getAllNodeVersions("fixed-layout-sectioning", "p2")).toEqual(oldTree)
      expect(after.getAllNodeVersions("web-rendering", "p2")).toEqual(oldRendering)
    } finally { after.close() }
  })

  it("SB-AC-10.4: RAC-11: keeps both the positioned tree and rendering on cancellation during a layout switch", async () => {
    await run()
    const before = store()
    const oldTree = before.getAllNodeVersions("fixed-layout-sectioning", "p2")
    const oldRendering = before.getAllNodeVersions("web-rendering", "p2")
    before.close()
    fs.writeFileSync(configPath, config)
    const controller = new AbortController()
    render.mockImplementation(async () => { controller.abort(); return { sections: [] } })
    await expect(createStageRunner().run(label, { ...options(), signal: controller.signal }, { emit() {} })).rejects.toThrow()
    const after = store()
    try {
      expect(after.getAllNodeVersions("fixed-layout-sectioning", "p2")).toEqual(oldTree)
      expect(after.getAllNodeVersions("web-rendering", "p2")).toEqual(oldRendering)
    } finally { after.close() }
  })

  it("AC-22f: SB-AC-10.4: rolls back the tree switch and earlier pages when a later HTML insert fails", async () => {
    await run()
    const before = store()
    const histories = ["p2", "p7"].map((id) => [
      before.getAllNodeVersions("fixed-layout-sectioning", id),
      before.getAllNodeVersions("web-rendering", id),
    ])
    before.close()
    fs.writeFileSync(configPath, config)
    const db = openBookDb(path.join(root, label, `${label}.db`))
    db.exec("CREATE TRIGGER reject_render BEFORE INSERT ON node_data WHEN NEW.node = 'web-rendering' AND NEW.item_id = 'p7' BEGIN SELECT RAISE(ABORT, 'publication failure'); END")
    db.close()
    await expect(run()).rejects.toThrow("publication failure")
    const after = store()
    try {
      expect(["p2", "p7"].map((id) => [
        after.getAllNodeVersions("fixed-layout-sectioning", id),
        after.getAllNodeVersions("web-rendering", id),
      ])).toEqual(histories)
      for (const id of ["p2", "p7"]) expect(getRenderSectioning(after, id)?.sections[0].sectionType).toBe("fixed-layout-page")
    } finally { after.close() }
  })

  it.each(["fixed", "reflowable"])("publishes %s only inside a persisted part window", async (layout) => {
    await run()
    if (layout === "reflowable") fs.writeFileSync(configPath, config)
    const before = store()
    const outside = [before.getAllNodeVersions("web-rendering", "p2"), before.getAllNodeVersions("fixed-layout-sectioning", "p2")]
    // A malformed page outside the part is not an active preflight/render input.
    before.putNodeData("page-sectioning", "p2", null)
    before.close()
    fs.writeFileSync(path.join(root, label, "part.json"), JSON.stringify({
      adtPart: 1, sourceLabel: label, title: null, range: { startPage: 5, endPage: 10 },
      pageCount: 100, fingerprint: {}, identityHash: "id", semanticsHash: "sem",
      createdAt: "2026-01-01T00:00:00.000Z", partLabelSuggestion: "book-p005-010",
    }))
    await run()
    const after = store()
    try {
      expect([after.getAllNodeVersions("web-rendering", "p2"), after.getAllNodeVersions("fixed-layout-sectioning", "p2")]).toEqual(outside)
      expect(after.getAllNodeVersions("web-rendering", "p7")).toHaveLength(layout === "fixed" ? 1 : 2)
      expect(getRenderSectioning(after, "p7")?.sections[0].sectionType).toBe(layout === "fixed" ? "fixed-layout-page" : "text")
    } finally { after.close() }
    expect(render).toHaveBeenCalledTimes(layout === "fixed" ? 0 : 1)
  })

  it("SB-AC-10.4: does not publish a partial fixed layout when a requested page has no viewport", async () => {
    fs.writeFileSync(configPath, config)
    // Seed an existing publication; this fixture tests atomic layout switching,
    // not a mock renderer inventing output for an empty source owner set.
    const before = store()
    for (const n of [2, 7]) before.putNodeData("web-rendering", `p${n}`, {
      source: "ai", sections: [{ sectionId: `p${n}_sec009`, sectionIndex: 0, sectionType: "text", reasoning: "published", html: `<main data-section-id="p${n}_sec009">Retained output</main>` }],
    })
    const old = ["p2", "p7"].map((id) => before.getAllNodeVersions("web-rendering", id))
    before.markStepCompleted("web-rendering")
    before.close()
    const db = openBookDb(path.join(root, label, `${label}.db`))
    db.run("UPDATE node_data SET data = NULL WHERE node = 'positioned-text' AND item_id = ?", ["p7"])
    db.close()
    fs.writeFileSync(configPath, config + fixedConfig)
    await expect(run()).rejects.toThrow(/every active page/)
    const after = store()
    try {
      expect(["p2", "p7"].map((id) => after.getAllNodeVersions("web-rendering", id))).toEqual(old)
      expect(after.getAllNodeVersions("fixed-layout-sectioning", "p2")).toEqual([])
      expect(after.getStepRuns()).not.toContainEqual(expect.objectContaining({ step: "web-rendering", status: "done" }))
    } finally { after.close() }
  })

  it("publishes through HTTP and then executes a queued Storyboard run on the committed state", async () => {
    fs.writeFileSync(configPath, config)
    const bus = createBookEventBus()
    const completed = vi.fn()
    bus.addListener(label, (event) => { if (event.type === "stage-run-complete") completed() })
    const decisions = createPageErrorDecisions(bus)
    const service = createStageService(createStageRunner(), bus, decisions)
    const app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, path.join(root, "prompts"), root, configPath))
    let finish!: () => void
    render.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ sections: [] }) }))
    const request = () => app.request(`/books/${label}/stages/run`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fromStage: "storyboard", toStage: "storyboard" }),
    })
    const first = await request()
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ status: "started" })
    await vi.waitFor(() => expect(finish).toBeDefined())
    const queued = await request()
    expect(queued.status).toBe(200)
    expect(await queued.json()).toMatchObject({ status: "queued" })
    finish()
    await vi.waitFor(() => {
      expect(service.getStatus(label).queue).toHaveLength(0)
      expect(service.getStatus(label).active).toBeNull()
      expect(completed).toHaveBeenCalledTimes(2)
    }, { timeout: 10000 })
    const after = store()
    try {
      for (const id of ["p2", "p7"]) expect(after.getAllNodeVersions("web-rendering", id)).toHaveLength(1)
      expect(after.getStepRuns()).toContainEqual(expect.objectContaining({ step: "web-rendering", status: "done" }))
    } finally { after.close() }
    // The queued ordinary run sees the accepted receipt and skips both pages.
    expect(render).toHaveBeenCalledTimes(2)
  })

  it("AC-20j: keeps the real CLI's existing-book fallback non-destructive", () => {
    const source = path.join(root, label, `${label}.pdf`)
    const incoming = path.join(root, "incoming.pdf")
    fs.writeFileSync(source, "retained source bytes")
    fs.copyFileSync(path.resolve("tests/fixtures/raven.pdf"), incoming)
    const before = store()
    const history = before.getAllNodeVersions("page-sectioning", "p2")
    before.close()
    const child = spawnSync(process.execPath, [path.resolve("packages/pipeline/dist/cli.js"), label, incoming, "--books-dir", root], {
      encoding: "utf8", timeout: 15000, env: { PATH: process.env.PATH },
    })
    expect(child.status, child.stderr).toBe(1)
    expect(child.stderr).toContain("EXTRACTION_LEGACY")
    expect(fs.readFileSync(source, "utf8")).toBe("retained source bytes")
    const after = store()
    try { expect(after.getAllNodeVersions("page-sectioning", "p2")).toEqual(history) }
    finally { after.close() }
  })
})

it("bounds aggregate missing-input diagnostics while reporting every unavailable page", async () => {
  const s = store()
  for (let n = 20; n < 45; n++) {
    s.putExtractedPage({ pageId: `missing${n}`, pageNumber: n, text: "source", images: [], pageImage: { imageId: `missing${n}_page`, buffer: Buffer.from("unreadable"), hash: "fixture", format: "png", width: 0, height: 0 } })
  }
  s.close()
  const events: Array<{ type: string; message?: string; error?: string }> = []
  await expect(createStageRunner().run(label, options(), { emit(event) { events.push(event) } })).rejects.toThrow("STORYBOARD_PAGE_INPUT_MISSING")
  const aggregate = events.find((e) => e.type === "step-error" && e.error?.includes("STORYBOARD_PAGE_INPUT_MISSING"))?.error
  expect(aggregate).toContain("total=25")
  expect(aggregate).toContain("missing20")
  expect(aggregate).toContain("missing39")
  expect(aggregate).not.toContain("missing40")
  expect(events.filter((e) => e.type === "step-progress" && e.message?.startsWith("STORYBOARD_PAGE_INPUT_MISSING:"))).toHaveLength(25)
  const reopened = store()
  try { expect(reopened.getLatestNodeData("web-rendering", "p2")?.data).toBeTruthy() }
  finally { reopened.close() }
})

it.each(["positioned-text", "image-filtering"])("missing %s keeps old fixed output while another page publishes", async (node) => {
  await run()
  const s = store()
  const previous = s.getLatestNodeData("web-rendering", "p2")!
  s.putNodeData("web-rendering", "p2", { ...(previous.data as object), sections: [{ ...(previous.data as { sections: object[] }).sections[0], html: `<section data-section-id="${(previous.data as { sections: Array<{ sectionId: string }> }).sections[0].sectionId}"><p>Retained authored content</p></section>` }] })
  const before = s.getLatestNodeData("web-rendering", "p2")
  const tree = s.getLatestNodeData("fixed-layout-sectioning", "p2")
  const neighborVersion = s.getSelectedNodeVersion("web-rendering", "p7")!
  s.putNodeData(node, "p2", null)
  s.close()
  const image = fs.readFileSync(path.join(root, label, "images", "p2_page.png"))
  await expect(run()).rejects.toThrow("STORYBOARD_PAGE_INPUT_MISSING")
  const after = store()
  try {
    expect(after.getLatestNodeData("web-rendering", "p2")).toEqual(before)
    expect(after.getLatestNodeData("fixed-layout-sectioning", "p2")).toEqual(tree)
    expect(after.getSelectedNodeVersion("web-rendering", "p7")).toBe(neighborVersion)
  } finally { after.close() }
  expect(fs.readFileSync(path.join(root, label, "images", "p2_page.png"))).toEqual(image)
})

it("SB-AC-10.4: a reflowable-to-fixed switch cannot replace readable output with absent extraction", async () => {
  const s = store()
  for (const n of [2, 7]) s.putNodeData("web-rendering", `p${n}`, { sections: [{ sectionIndex: 0, sectionId: `p${n}_sec009`, sectionType: "text", reasoning: "retained", html: `<section data-section-id="p${n}_sec009">Retained</section>` }] })
  const before = [2, 7].map((n) => s.getAllNodeVersions("web-rendering", `p${n}`))
  s.putNodeData("positioned-text", "p2", null)
  s.close()
  const events: Array<{ type: string; error?: string }> = []
  await expect(createStageRunner().run(label, options(), { emit(event) { events.push(event) } })).rejects.toThrow("STORYBOARD_PUBLICATION_INCOMPLETE: p2; total=1")
  expect(events.some(event => event.type === "step-error" && event.error?.includes("STORYBOARD_PUBLICATION_INCOMPLETE: p2; total=1"))).toBe(true)
  const after = store()
  try {
    expect([2, 7].map((n) => after.getAllNodeVersions("web-rendering", `p${n}`))).toEqual(before)
    expect(after.getLatestNodeData("fixed-layout-sectioning", "p7")).toBeNull()
  } finally { after.close() }
})

it("names the failed page in a fixed-to-reflowable switch and keeps the diagnostic after reopen", async () => {
  await run()
  const s = store()
  const prior = ["p2", "p7"].map(id => s.getLatestNodeData("web-rendering", id))
  s.close()
  fs.writeFileSync(configPath, config)
  render.mockImplementation(async (...args: unknown[]) => {
    if ((args[0] as { pageId: string }).pageId === "p7") throw new Error("controlled page failure")
    return { sections: [] }
  })
  await expect(run()).rejects.toThrow("STORYBOARD_PUBLICATION_INCOMPLETE: p7; total=1")
  const reopened = store()
  try {
    expect(reopened.getStepRuns().find(step => step.step === "web-rendering")?.error).toContain("STORYBOARD_PUBLICATION_INCOMPLETE: p7; total=1")
    expect(["p2", "p7"].map(id => reopened.getLatestNodeData("web-rendering", id))).toEqual(prior)
  } finally { reopened.close() }
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus)
  const service = createStageService(createStageRunner(), bus, decisions)
  const app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, path.join(root, "prompts"), root, configPath))
  const status = await app.request(`/books/${label}/step-status`)
  expect(status.status).toBe(200)
  expect(await status.json()).toMatchObject({ stepErrors: { "web-rendering": expect.stringContaining("STORYBOARD_PUBLICATION_INCOMPLETE: p7; total=1") } })
})

it("bounds missing layout-switch identities to the active window", async () => {
  const s = store()
  try {
    for (let n = 20; n < 45; n++) {
      s.putExtractedPage({ pageId: `p${n}`, pageNumber: n, text: "source", images: [], pageImage: { imageId: `p${n}_page`, buffer: Buffer.from("image"), hash: "fixture", format: "png", width: 4, height: 6 } })
      s.putNodeData("page-sectioning", `p${n}`, semantic(n))
      s.putNodeData("web-rendering", `p${n}`, { sections: [{ sectionIndex: 0, sectionId: `p${n}_sec009`, sectionType: "text", reasoning: "", html: "<p>Retained</p>" }] })
    }
    fs.writeFileSync(path.join(root, label, "part.json"), JSON.stringify({
      adtPart: 1, sourceLabel: label, title: null, range: { startPage: 20, endPage: 44 },
      pageCount: 100, fingerprint: {}, identityHash: "id", semanticsHash: "sem",
      createdAt: "2026-01-01T00:00:00.000Z", partLabelSuggestion: "book-p020-044",
    }))
    const publication = createStoryboardPublication(s, label, root, configPath)
    for (const action of [() => publication.assertScope(["p20"]), () => publication.publish()]) {
      try { action(); expect.fail("must refuse incomplete switch") }
      catch (error) {
        const text = (error as Error).message
        expect(text).toContain("STORYBOARD_PUBLICATION_INCOMPLETE: p")
        expect(text).toMatch(/total=2[45]/)
        expect(text).not.toContain("p44")
        expect(text).not.toContain("p2,")
      }
    }
  } finally { s.close() }
})

it("RAC-6: completes Storyboard when unrelated global settings change between pages", async () => {
  fs.writeFileSync(configPath, config + "concurrency: 1\n")
  render.mockImplementationOnce(async () => {
    fs.appendFileSync(configPath, "speech:\n  batch_by_page: true\nepub_glossary:\n  mode: both\n")
    return { sections: [] }
  })
  await expect(run()).resolves.toBeUndefined()
  const s = store()
  try { for (const id of ["p2", "p7"]) expect(s.getSelectedNodeVersion("web-rendering", id)).not.toBeNull() }
  finally { s.close() }
})

it.each(["styleguide: different", "editing_language: fr", "start_page: 7", "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout"])(
  "RAC-6: retains output when a relevant Storyboard input changes: %s", changed => {
    fs.writeFileSync(configPath, config)
    const s = store()
    try {
      const publication = createStoryboardPublication(s, label, root, configPath)
      publication.storage.putNodeData("web-rendering", "p2", { sections: [] })
      fs.appendFileSync(configPath, changed + "\n")
      expect(() => publication.publishPage("p2")).toThrow("STORYBOARD_INPUT_CHANGED")
      expect(s.getLatestNodeData("web-rendering", "p2")).toBeNull()
    } finally { s.close() }
  },
)

it.each(["direct", "stage", "targeted"])("appends a reflowable replacement without parsing or overwriting malformed prior fixed output (%s)", async entry => {
  fs.writeFileSync(configPath, config)
  const s = store()
  s.putNodeData("fixed-layout-sectioning", "p2", { sections: [] }); s.close()
  const file = path.join(root, label, `${label}.db`)
  const db = openBookDb(file)
  db.run("UPDATE node_data SET data = ? WHERE node = ? AND item_id = ?", ["{broken-json", "fixed-layout-sectioning", "p2"])
  db.close()
  // A damaged positioned selection must never become consent for a partial edit.
  await expect(reRenderPages([{ ...options(), label, pageId: "p2", sectionIndex: 0 }]))
    .rejects.toMatchObject({ code: "STORYBOARD_INPUT_CHANGED" })
  if (entry === "direct") {
    const writer = store()
    try {
      const publication = createStoryboardPublication(writer, label, root, configPath)
      publication.storage.putNodeData("web-rendering", "p2", { sections: [] })
      expect(() => publication.publishPage("p2")).not.toThrow()
    } finally { writer.close() }
  } else if (entry === "stage") await expect(run()).resolves.toBeUndefined()
  else await expect(reRenderPages([{ ...options(), label, pageId: "p2" }])).resolves.toHaveLength(1)
  const check = openBookDb(file)
  try {
    expect(check.all("SELECT data FROM node_data WHERE node = ? AND item_id = ? ORDER BY version", ["fixed-layout-sectioning", "p2"]))
      .toEqual([{ data: "{broken-json" }, { data: "null" }])
  } finally { check.close() }
})
