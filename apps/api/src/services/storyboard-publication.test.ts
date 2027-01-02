import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { PositionedTextOutput } from "@adt/types"
import { createBookStorage, openBookDb, writeSectioningLifecycle } from "@adt/storage"
import { createStoryboardPublication, getRenderSectioning, readStoryboardProtection, storyboardSourceDifferences, captureStoryboardSource } from "@adt/pipeline"
import { storyboardInputSources } from "./storyboard-input-sources.js"
import { createStageRunner } from "./stage-runner.js"
import { reRenderPages } from "./page-edit-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { createStageService } from "./stage-service.js"
import { createStageRoutes } from "../routes/stages.js"
import { createPageRoutes } from "../routes/pages.js"
import { errorHandler } from "../middleware/error-handler.js"

const render = vi.hoisted(() => vi.fn<typeof import("@adt/pipeline").renderPage>(async () => ({ sections: [] })))
vi.mock("@adt/pipeline", async (original) => ({
  ...await original<typeof import("@adt/pipeline")>(), renderPage: render,
  renderOrdinaryStoryboardPage: async (_accepted: unknown, ...args: Parameters<typeof render>) =>
    ({ rendering: await render(...args), reused: false, retainedSectionIds: [] }),
}))

let root: string
let configPath: string
const label = "book"
const config = "structure_types: {}\nrole_types: {}\ndefault_model: ollama:llama3\npage_sectioning:\n  mode: page\n"
const fixedConfig = "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n"
const store = () => createBookStorage(label, root)
const options = () => ({ booksDir: root, promptsDir: root, configPath, fromStage: "storyboard", toStage: "storyboard", credentials: {} })
const run = (extra: Partial<Parameters<ReturnType<typeof createStageRunner>["run"]>[1]> = {},
  progress: Parameters<ReturnType<typeof createStageRunner>["run"]>[2] = { emit() {} }) => createStageRunner().run(label, { ...options(), ...extra }, progress)
function layoutSwitchConsent() {
  const s = store()
  try {
    const snapshot = readStoryboardProtection(s, label, root, configPath, storyboardInputSources(root, configPath, root, label))
    expect(snapshot.layoutSwitch).toBe(true)
    return { action: "layout-switch" as const, inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: [] }
  } finally { s.close() }
}
const semantic = (pageNumber: number) => ({
  reasoning: "semantic", sections: [{
    sectionId: `p${pageNumber}_sec009`, sectionType: "text", pageNumber,
    isPruned: false, nodes: [{ nodeId: `p${pageNumber}_t001`, role: "text", text: "Source", isPruned: false }], backgroundColor: "white", textColor: "black",
  }],
})

function rendered(input: Pick<Parameters<typeof import("@adt/pipeline").renderPage>[0], "sectioning">, text = "Generated output") {
  return { sections: input.sectioning.sections.map((section, sectionIndex) => ({ sectionId: section.sectionId, sectionIndex,
    sectionType: section.sectionType, reasoning: "generated", html: `<section data-section-id="${section.sectionId}">${text}</section>` })) }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-publication-"))
  configPath = path.join(root, "global.yaml")
  fs.writeFileSync(configPath, config + fixedConfig)
  fs.writeFileSync(path.join(root, "web_generation_html.liquid"), '{% chat role: "user" %}fixture render{% endchat %}')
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
  render.mockReset().mockImplementation(async input => rendered(input))
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

it("checks only the publishing page's inputs in a 150-page incremental run", () => {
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

it("SB-AC-10.1: a same-layout rerun page is committed and publicly readable when progress announces it", async () => {
  fs.writeFileSync(configPath, config)
  await run()
  const read = () => { const s = store(); try { return ["p2", "p7"].map(id => s.getLatestNodeData("web-rendering", id)!) } finally { s.close() } }
  const generated = read()
  expect(generated.map(row => JSON.stringify(row.data).includes("Generated output"))).toEqual([true, true])
  // A genuine same-layout input change, so the ordinary rerun has real work on both pages.
  const edit = store()
  try { for (const n of [2, 7]) { const source = semantic(n); source.sections[0].nodes[0].text = "Edited source"; edit.putNodeData("page-sectioning", `p${n}`, source) } }
  finally { edit.close() }
  // Published pair evidence for a reflowable page: the HTML row (with its classification) and the
  // source state publishStoryboardSource records for that rendering version in the same transaction.
  // Reflowable output writes no tree; its owners come from the existing semantic Sectioning input.
  // `recorded` reads the state stored for the selected version: absent (never recorded), stale or current.
  const recorded = (s: ReturnType<typeof store>, pageId: string) => {
    const captured = captureStoryboardSource(s, pageId)!
    const state = !captured.baseline ? "absent" : JSON.stringify([...captured.baseline.values()]) === JSON.stringify([...captured.sections.values()]) ? "current" : "stale"
    return { pageId, version: captured.version, state }
  }
  const evidence = (s: ReturnType<typeof store>) => ({
    recorded: ["p2", "p7"].map(pageId => recorded(s, pageId)),
    differences: storyboardSourceDifferences(s, ["p2", "p7"]),
    protection: readStoryboardProtection(s, label, root, configPath, storyboardInputSources(root, configPath, root, label)).pages
      .map(page => ({ pageId: page.pageId, exists: page.exists, classification: page.classification, renderingVersion: page.renderingVersion, sectionIds: page.sectionIds })),
  })
  const stale = (pageIds: string[]) => pageIds.map(pageId => ({ pageId, sectionId: `${pageId}_sec009`, layout: "reflowable" }))
  const baseline = store()
  try {
    // Before the rerun both pages' recorded source differs from the edited Sectioning.
    expect(evidence(baseline)).toEqual({ recorded: generated.map((row, index) => ({ pageId: ["p2", "p7"][index], version: row.version, state: "stale" })), differences: stale(["p2", "p7"]), protection: generated.map((row, index) => ({
      pageId: ["p2", "p7"][index], exists: true, classification: "ai", renderingVersion: row.version, sectionIds: [`${["p2", "p7"][index]}_sec009`] })) })
  } finally { baseline.close() }
  render.mockImplementation(async input => rendered(input, "Rerun output"))
  // Both public read handlers are synchronous (pages.ts:1226, stages.ts:544): Hono runs their reads
  // during the request call inside the announcement. That timing is source-verified, not asserted.
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus)
  const reads = new Hono().onError(errorHandler).route("/", createPageRoutes(root, root, "", configPath))
    .route("/", createStageRoutes(createStageService(createStageRunner(), bus, decisions), bus, decisions, root, root, "", configPath))
  type Announced = { pageId: string; version: number; html: string; other: string; evidence: ReturnType<typeof evidence>; page: Response | Promise<Response>; status: Response | Promise<Response> }
  const announced: Announced[] = []
  await run({}, { emit(event) {
    if (event.type !== "step-progress" || !event.publishedPageId) return
    const pageId = event.publishedPageId, other = pageId === "p2" ? "p7" : "p2"
    // A separate connection, read synchronously inside the announcement: only committed data is visible.
    const s = store()
    try {
      const row = s.getLatestNodeData("web-rendering", pageId)!
      announced.push({ pageId, version: row.version, html: JSON.stringify(row.data), other: JSON.stringify(s.getLatestNodeData("web-rendering", other)!.data), evidence: evidence(s),
        page: reads.request(`/books/${label}/pages/${pageId}`), status: reads.request(`/books/${label}/step-status?storyboardProtection=true`) })
    } finally { s.close() }
  } })
  expect(announced.map(entry => entry.pageId)).toEqual(["p2", "p7"])
  expect(render).toHaveBeenCalledTimes(4)
  for (const [index, entry] of announced.entries()) {
    const version = generated[index].version + 1
    expect(entry.version).toBe(version)
    expect(entry.html).toContain("Rerun output")
    expect(entry.html).toContain(`data-section-id=\\"${entry.pageId}_sec009\\"`)
    expect(entry.html).toContain('"source":"ai"')
    // The announced page's source state is current for its new version; an unpublished page still differs.
    const unpublished = index === 0 ? ["p7"] : []
    const protection = ["p2", "p7"].map((pageId, i) => ({ pageId, exists: true, classification: "ai", sectionIds: [`${pageId}_sec009`],
      renderingVersion: i <= index ? generated[i].version + 1 : generated[i].version }))
    const recordedNow = ["p2", "p7"].map((pageId, i) => i <= index ? { pageId, version: generated[i].version + 1, state: "current" } : { pageId, version: generated[i].version, state: "stale" })
    expect(entry.evidence).toEqual({ recorded: recordedNow, differences: stale(unpublished), protection })
    const page = await entry.page
    expect(page.status).toBe(200)
    const body = await page.json() as { versions: { rendering: number }; rendering: { sections: Array<{ sectionId: string; html: string }> } }
    expect(body.versions.rendering).toBe(version)
    expect(body.rendering.sections).toMatchObject([{ sectionId: `${entry.pageId}_sec009`, html: expect.stringContaining("Rerun output") }])
    const status = await entry.status
    expect(status.status).toBe(200)
    const projected = await status.json() as { storyboardSourceDifferences: unknown; storyboardProtection: { pages: Array<{ pageId: string; classification: string; renderingVersion: number; sectionIds: string[] }> } }
    expect(projected.storyboardSourceDifferences).toEqual(stale(unpublished))
    expect(projected.storyboardProtection.pages.map(p => ({ pageId: p.pageId, classification: p.classification, renderingVersion: p.renderingVersion, sectionIds: p.sectionIds })))
      .toEqual(protection.map(({ exists: _exists, ...p }) => p))
  }
  // Incremental: when p2 was announced, p7 still held its earlier generated output.
  expect(announced[0].other).toContain("Generated output")
  expect(announced[1].other).toContain("Rerun output")
})

it("allows a completed independent page but refuses the page changed during rendering", () => {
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
    const app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, root, root, configPath))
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
  const app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, root, root, configPath))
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
    await run({ storyboardConsent: layoutSwitchConsent() })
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
    await run({ storyboardConsent: layoutSwitchConsent() })
    fs.writeFileSync(configPath, config)
    await run({ storyboardConsent: layoutSwitchConsent() })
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
    await expect(reRenderPages([{ ...options(), label, pageId: "p7", consent: layoutSwitchConsent() }])).rejects.toThrow("STORYBOARD_PUBLICATION_INCOMPLETE")
    const retained = store()
    expect(retained.getLatestNodeData("web-rendering", "p2")).toEqual(before)
    expect(retained.getLatestNodeData("web-rendering", "p7")?.data).toBeNull()
    retained.close()
    fs.writeFileSync(configPath, config + fixedConfig)
    // The legacy pair keeps its recorded classification; no consent is supplied below.
    const traced = store()
    try {
      expect(readStoryboardProtection(traced, label, root, configPath, storyboardInputSources(root, configPath, root, label)).pages.find(page => page.pageId === "p2")?.classification).toBe("ai")
    } finally { traced.close() }
    // The fixed recipe re-sections positioned text, so the legacy tree representation alone leaves p2 current.
    const [current] = await reRenderPages([{ ...options(), label, pageId: "p2" }])
    expect(current.version).toBe(before.version)
    const unchanged = store()
    try { expect(unchanged.getLatestNodeData("web-rendering", "p2")).toEqual(before) } finally { unchanged.close() }
    // Changed page geometry is a consumed fixed input: the same-layout target renders a new version.
    const edited = store()
    try { edited.putNodeData("positioned-text", "p2", { drawItems: [], pageWidth: 5, pageHeight: 6, renderWidth: 8, renderHeight: 12 }) } finally { edited.close() }
    const [next] = await reRenderPages([{ ...options(), label, pageId: "p2" }])
    expect(next.version).toBe(before.version + 1)
    const after = store()
    try {
      expect(after.getLatestNodeData("web-rendering", "p2")?.data).not.toEqual(before.data)
      expect(getRenderSectioning(after, "p2")?.sections[0].sectionType).toBe("fixed-layout-page")
    } finally { after.close() }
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

  it("clears the saved skip of a page re-rendered by hand (#1336)", async () => {
    fs.writeFileSync(configPath, config)
    const seeded = store()
    seeded.putNodeData("page-skips", "book", { pageIds: ["p2", "p7"] })
    seeded.close()
    const skips = () => {
      const s = store()
      try { return (s.getLatestNodeData("page-skips", "book")?.data as { pageIds: string[] }).pageIds }
      finally { s.close() }
    }
    await reRenderPages([{ ...options(), label, pageId: "p2" }])
    expect(skips()).toEqual(["p7"])
    await reRenderPages([{ ...options(), label, pageId: "p7" }])
    expect(skips()).toEqual([])
  })

  it("flushes a catch-up event for a late subscriber even while the worker is silent", async () => {
    const bus = createBookEventBus()
    const decisions = createPageErrorDecisions(bus)
    const service = createStageService(createStageRunner(), bus, decisions)
    const app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, root, root, configPath))
    const response = await app.request(`/books/${label}/stages/status`, { headers: { accept: "text/event-stream" } })
    const reader = response.body!.getReader()
    try {
      const frame = await reader.read()
      expect(new TextDecoder().decode(frame.value)).toContain("event: ready")
    } finally { await reader.cancel() }
  })

  it("reports an outside-window target with a typed bounded diagnostic and no render call", async () => {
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

    const geometry = store()
    const positioned = geometry.getLatestNodeData("positioned-text", "p2")!.data as { pageWidth: number }
    geometry.putNodeData("positioned-text", "p2", { ...positioned, pageWidth: positioned.pageWidth + 1 })
    geometry.close()
    const [result] = await reRenderPages([{ ...options(), label, pageId: "p2" }])

    expect(render).not.toHaveBeenCalled()
    const after = store()
    try {
      expect(getRenderSectioning(after, "p2")?.sections[0].sectionType).toBe("fixed-layout-page")
      expect(after.getAllNodeVersions("fixed-layout-sectioning", "p2")[0]).toEqual(targetTree)
      expect(after.getLatestNodeData("fixed-layout-sectioning", "p2")?.version).toBe(2)
      expect(after.getLatestNodeData("fixed-layout-sectioning", "p2")?.data).not.toEqual(targetTree?.data)
      expect(after.getAllNodeVersions("web-rendering", "p2")[0]).toEqual(targetRendering)
      expect(targetRendering?.data).toMatchObject({ source: "ai", renderTreeVersion: 1 })
      expect(result.version).toBe(2)
      expect(result.rendering).toMatchObject({ source: "ai", renderTreeVersion: 2 })
      expect(result.rendering).not.toEqual(targetRendering!.data)
      expect(after.getLatestNodeData("web-rendering", "p2")).toEqual({ version: 2, data: result.rendering })
      expect(after.getSelectedNodeVersion("fixed-layout-sectioning", "p2")).toBe(2)
      expect(readStoryboardProtection(after, label, root, configPath, storyboardInputSources(root, configPath, root, label)).pages.find(page => page.pageId === "p2")?.classification).toBe("ai")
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
    if (entry === "stage") await run({ storyboardConsent: layoutSwitchConsent() })
    else {
      const consent = layoutSwitchConsent()
      await reRenderPages(["p2", "p7"].map((pageId) => ({ ...options(), label, pageId, consent })))
    }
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
    const storyboardConsent = layoutSwitchConsent()
    render.mockImplementationOnce(async () => {
      const concurrent = store()
      try { concurrent.putNodeData("fixed-layout-sectioning", "p2", { ...semantic(2), reasoning: "concurrent edit" }) }
      finally { concurrent.close() }
      return { sections: [] }
    })
    await expect(run({ storyboardConsent })).rejects.toThrow("STORYBOARD_INPUT_CHANGED: p2; total=1")
    expect(render).toHaveBeenCalled()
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
    const s = store(), snapshot = readStoryboardProtection(s, label, root, configPath, storyboardInputSources(root, configPath, root, label))
    const owner = semantic(2).sections[0].sectionId
    s.close()
    const consent = { action: "section" as const, inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => page.pageId === "p2"), sectionIds: [owner] }
    await expect(reRenderPages([{ ...options(), label, pageId: "p2", sectionIndex: 0, targetSectionId: owner, origin: { kind: "section-rerender", scope: "section" }, consent }])).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
    expect(render).not.toHaveBeenCalled()
    const after = store()
    try {
      expect(after.getAllNodeVersions("fixed-layout-sectioning", "p2")).toEqual(oldTree)
      expect(after.getAllNodeVersions("web-rendering", "p2")).toEqual(oldRendering)
    } finally { after.close() }
  })

  it("RAC-11: keeps both the positioned tree and rendering on cancellation during a layout switch", async () => {
    await run()
    const before = store()
    const oldTree = before.getAllNodeVersions("fixed-layout-sectioning", "p2")
    const oldRendering = before.getAllNodeVersions("web-rendering", "p2")
    before.close()
    fs.writeFileSync(configPath, config)
    const controller = new AbortController()
    render.mockImplementation(async () => { controller.abort(); return { sections: [] } })
    await expect(createStageRunner().run(label, { ...options(), storyboardConsent: layoutSwitchConsent(), signal: controller.signal }, { emit() {} })).rejects.toThrow()
    expect(render).toHaveBeenCalled()
    const after = store()
    try {
      expect(after.getAllNodeVersions("fixed-layout-sectioning", "p2")).toEqual(oldTree)
      expect(after.getAllNodeVersions("web-rendering", "p2")).toEqual(oldRendering)
    } finally { after.close() }
  })

  it("rolls back the tree switch and earlier pages when a later HTML insert fails", async () => {
    await run()
    const before = store()
    const histories = ["p2", "p7"].map((id) => [
      before.getAllNodeVersions("fixed-layout-sectioning", id),
      before.getAllNodeVersions("web-rendering", id),
    ])
    before.close()
    fs.writeFileSync(configPath, config)
    const storyboardConsent = layoutSwitchConsent()
    const db = openBookDb(path.join(root, label, `${label}.db`))
    db.exec("CREATE TRIGGER reject_render BEFORE INSERT ON node_data WHEN NEW.node = 'web-rendering' AND NEW.item_id = 'p7' BEGIN SELECT RAISE(ABORT, 'publication failure'); END")
    db.close()
    await expect(run({ storyboardConsent })).rejects.toThrow("publication failure")
    expect(render).toHaveBeenCalledTimes(2)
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
    if (layout === "fixed") {
      const positioned = PositionedTextOutput.parse(before.getLatestNodeData("positioned-text", "p7")!.data)
      before.putNodeData("positioned-text", "p7", { ...positioned, pageWidth: 12 })
    }
    before.close()
    fs.writeFileSync(path.join(root, label, "part.json"), JSON.stringify({
      adtPart: 1, sourceLabel: label, title: null, range: { startPage: 5, endPage: 10 },
      pageCount: 100, fingerprint: {}, identityHash: "id", semanticsHash: "sem",
      createdAt: "2026-01-01T00:00:00.000Z", partLabelSuggestion: "book-p005-010",
    }))
    const published: string[] = []
    await run(layout === "reflowable" ? { storyboardConsent: layoutSwitchConsent() } : {}, { emit(event) { if (event.type === "step-progress" && event.publishedPageId) published.push(event.publishedPageId) } })
    expect(published).toEqual(layout === "fixed" ? ["p7"] : [])
    const after = store()
    try {
      expect([after.getAllNodeVersions("web-rendering", "p2"), after.getAllNodeVersions("fixed-layout-sectioning", "p2")]).toEqual(outside)
      expect(after.getAllNodeVersions("web-rendering", "p7")).toHaveLength(2)
      expect(getRenderSectioning(after, "p7")?.sections[0].sectionType).toBe(layout === "fixed" ? "fixed-layout-page" : "text")
    } finally { after.close() }
    expect(render).toHaveBeenCalledTimes(layout === "fixed" ? 0 : 1)
  })

  it("does not publish a partial fixed layout when a requested page has no viewport", async () => {
    fs.writeFileSync(configPath, config)
    render.mockImplementation(async (input) => {
      const source = input.sectioning
      return { sections: source.sections.map((section, sectionIndex) => ({ sectionId: section.sectionId, sectionIndex, sectionType: section.sectionType, reasoning: "published", html: `<main data-section-id="${section.sectionId}">Retained output</main>` })) }
    })
    await run()
    const before = store()
    const old = ["p2", "p7"].map((id) => before.getAllNodeVersions("web-rendering", id))
    before.close()
    const db = openBookDb(path.join(root, label, `${label}.db`))
    db.run("UPDATE node_data SET data = NULL WHERE node = 'positioned-text' AND item_id = ?", ["p7"])
    db.close()
    fs.writeFileSync(configPath, config + fixedConfig)
    await expect(run({ storyboardConsent: layoutSwitchConsent() })).rejects.toThrow(/every active page/)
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
    const app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, root, root, configPath))
    let finish!: () => void
    render.mockImplementation(async input => rendered(input, `Run ${render.mock.calls.length}`))
    render.mockImplementationOnce(input => new Promise((resolve) => { finish = () => resolve(rendered(input, "First run")) }))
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
    // The queued run observes the first run's accepted state and performs no duplicate rendering.
    expect(render).toHaveBeenCalledTimes(2)
  })

  it("keeps the real CLI's existing-book fallback non-destructive", () => {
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
  // Give the available neighbor a genuine changed viewport; an identical
  // protected fixed render correctly does not create another output version.
  s.putNodeData("positioned-text", "p7", { drawItems: [], pageWidth: 9, pageHeight: 6, renderWidth: 8, renderHeight: 12 })
  s.close()
  const image = fs.readFileSync(path.join(root, label, "images", "p2_page.png"))
  await expect(run()).rejects.toThrow("STORYBOARD_PAGE_INPUT_MISSING")
  const after = store()
  try {
    expect(after.getLatestNodeData("web-rendering", "p2")).toEqual(before)
    expect(after.getLatestNodeData("fixed-layout-sectioning", "p2")).toEqual(tree)
    expect(after.getSelectedNodeVersion("web-rendering", "p7")).toBe(neighborVersion + 1)
  } finally { after.close() }
  expect(fs.readFileSync(path.join(root, label, "images", "p2_page.png"))).toEqual(image)
})

it("a reflowable-to-fixed switch cannot replace readable output with absent extraction", async () => {
  const s = store()
  for (const n of [2, 7]) s.putNodeData("web-rendering", `p${n}`, { sections: [{ sectionIndex: 0, sectionId: `p${n}_sec009`, sectionType: "text", reasoning: "retained", html: `<section data-section-id="p${n}_sec009">Retained</section>` }] })
  const before = [2, 7].map((n) => s.getAllNodeVersions("web-rendering", `p${n}`))
  s.putNodeData("positioned-text", "p2", null)
  s.close()
  const events: Array<{ type: string; error?: string }> = []
  await expect(createStageRunner().run(label, { ...options(), storyboardConsent: layoutSwitchConsent() }, { emit(event) { events.push(event) } })).rejects.toThrow("STORYBOARD_PUBLICATION_INCOMPLETE: p2; total=1")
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
    return rendered(args[0] as Parameters<typeof render>[0])
  })
  await expect(run({ storyboardConsent: layoutSwitchConsent() })).rejects.toThrow("STORYBOARD_PUBLICATION_INCOMPLETE: p7; total=1")
  expect(render).toHaveBeenCalledTimes(2)
  const reopened = store()
  try {
    expect(reopened.getStepRuns().find(step => step.step === "web-rendering")?.error).toContain("STORYBOARD_PUBLICATION_INCOMPLETE: p7; total=1")
    expect(["p2", "p7"].map(id => reopened.getLatestNodeData("web-rendering", id))).toEqual(prior)
  } finally { reopened.close() }
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus)
  const service = createStageService(createStageRunner(), bus, decisions)
  const app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, root, root, configPath))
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
  render.mockImplementationOnce(async input => {
    fs.appendFileSync(configPath, "speech:\n  batch_by_page: true\nepub_glossary:\n  mode: both\n")
    return rendered(input)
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
