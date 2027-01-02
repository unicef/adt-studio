import { z } from "zod"
import { storyboardInputSources } from "../services/storyboard-input-sources.js"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { createBookStorage, openBookDb } from "@adt/storage"
import { readStoryboardProtection } from "@adt/pipeline"
import type { PageSectioningOutput, StoryboardConsent, WebRenderingOutput } from "@adt/types"
import { createStageRoutes } from "./stages.js"
import { createStageRunner } from "../services/stage-runner.js"
import { createStageService } from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"

const { renderPage, fixedRenderer } = vi.hoisted(() => ({ renderPage: vi.fn(), fixedRenderer: vi.fn() }))
vi.mock("@adt/pipeline", async original => {
  const actual = await original<typeof import("@adt/pipeline")>()
  fixedRenderer.mockImplementation(actual.processFixedLayoutPages)
  return { ...actual, renderPage, processFixedLayoutPages: fixedRenderer,
    renderOrdinaryStoryboardPage: async (_accepted: unknown, ...args: Parameters<typeof actual.renderPage>) => ({
      rendering: await renderPage(...args), reused: false, retainedSectionIds: [],
    }),
  }
})
const fixedScheduling = vi.hoisted(() => ({ pause: false, count: 0, pauseAt: 0, release: undefined as (() => void) | undefined }))
vi.mock("node:timers/promises", async original => {
  const timers = await original<typeof import("node:timers/promises")>()
  return { ...timers, setImmediate: async (...args: Parameters<typeof timers.setImmediate>) => {
    await timers.setImmediate(...args)
    fixedScheduling.count++
    if ((fixedScheduling.pause || fixedScheduling.count === fixedScheduling.pauseAt) && !fixedScheduling.release) await new Promise<void>(resolve => { fixedScheduling.release = resolve })
  } }
})
let root: string, config: string, prompts: string, app: Hono
let service: ReturnType<typeof createStageService>
let bus: ReturnType<typeof createBookEventBus>
let releaseHeldRun: (() => void) | undefined
const label = "preservation"
const store = () => createBookStorage(label, root)
const source = (id: string, n: number): PageSectioningOutput => ({ source: "ai", reasoning: "", sections: [1, 2, 3].map(i => ({ sectionId: `${id}_sec00${i}`, sectionType: "text_only", pageNumber: n, isPruned: false, nodes: [{ nodeId: `${id}_t00${i}`, role: "text", text: `Source ${i}`, isPruned: false }], backgroundColor: "white", textColor: "black" })) })
const output = (id: string, n: number, text: string): WebRenderingOutput => ({ sections: source(id, n).sections.map((s, i) => ({ sectionId: s.sectionId, sectionIndex: i, sectionType: s.sectionType, reasoning: "", html: `<section data-section-id="${s.sectionId}">${text}</section>` })) })
function state() { const s = store(); try { return readStoryboardProtection(s, label, root, config, storyboardInputSources(prompts, config, root, label)) } finally { s.close() } }
function history(id: string) { const s = store(); try { return s.getAllNodeVersions("web-rendering", id) } finally { s.close() } }
function consent(action: StoryboardConsent["action"], ids: string[], sectionIds: string[] = []): StoryboardConsent {
  const snapshot = state()
  return { action, inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(p => ids.includes(p.pageId)), sectionIds }
}
const post = (route: string, body: unknown) => app.request(`/books/${label}/${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
async function readStatus() { return z.object({ skippedPages: z.array(z.string()).default([]), pendingDecisions: z.array(z.object({ decisionId: z.string() })).default([]) }).passthrough().parse(await (await app.request(`/books/${label}/step-status`)).json()) }
beforeEach(() => {
  releaseHeldRun = undefined
  fixedRenderer.mockClear()
  fixedScheduling.pause = false; fixedScheduling.count = 0; fixedScheduling.pauseAt = 0; fixedScheduling.release = undefined
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-preservation-http-")); prompts = path.join(root, "prompts"); fs.mkdirSync(prompts)
  config = path.join(root, "config.yaml"); fs.writeFileSync(config, "default_model: ollama:tinyllama\nstructure_types: {}\nrole_types: {}\nconcurrency: 1\n")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), "Initial {{ section_id }}")
  const s = store()
  for (let n = 1; n <= 3; n++) {
    const id = `p${n}`
    s.putExtractedPage({ pageId: id, pageNumber: n, text: "Source", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [], pageImage: { pageId: id, imageId: `${id}_page`, buffer: Buffer.from("fixture"), format: "png", hash: "fixture", width: 1, height: 1 } })
    s.putNodeData("page-sectioning", id, source(id, n))
    s.putNodeData("image-filtering", id, { images: [] })
    s.putNodeData("web-rendering", id, { ...output(id, n, "Retained"), ...(n === 1 ? { source: "manual" } : n === 3 ? { source: "ai" } : {}) })
  }
  s.close()
  renderPage.mockReset().mockImplementation(async ({ sectioning }: { sectioning: PageSectioningOutput }) => ({ sections: sectioning.sections.map((s, i) => ({ sectionId: s.sectionId, sectionIndex: i, sectionType: s.sectionType, reasoning: "", html: `<section data-section-id="${s.sectionId}">Generated</section>` })) }))
  bus = createBookEventBus()
  const decisions = createPageErrorDecisions(bus)
  service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, prompts, "", config))
})
afterEach(async () => {
  try {
    if (releaseHeldRun) {
      releaseHeldRun()
      await post("stages/cancel", {})
      await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status), { timeout: 10_000 })
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})


it.each(["reflowable", "fixed"].flatMap(layout => [[false, false], [true, false], [false, true], [true, true]].map(([manual, legacy]) => ({ layout, manual, legacy }))))("SB-AC-3; SB-AC-4: real $layout runner replaces only each selected protection group (manual=$manual legacy=$legacy)", async ({ layout, manual, legacy }) => {
  if (layout === "fixed") {
    fs.appendFileSync(config, "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
    const s = store()
    for (let n = 1; n <= 3; n++) {
      const id = `p${n}`
      const treeVersion = s.putNodeData("fixed-layout-sectioning", id, { reasoning: "previous", sections: [{ ...source(id, n).sections[0], sectionType: "fixed-layout-page", viewport: { width: 1, height: 1 }, placement: {} }] })
      s.putNodeData("positioned-text", id, { drawItems: [], pageWidth: 2, pageHeight: 3, renderWidth: 4, renderHeight: 6 })
      s.putNodeData("web-rendering", id, { ...(history(id).at(-1)!.data as WebRenderingOutput), renderTreeVersion: treeVersion, sections: [{ ...output(id, n, "Old fixed").sections[0], sectionType: "fixed-layout-page" }] })
    }
    s.close()
  }
  const before = [history("p1"), history("p2")]
  const generatedBefore = history("p3").length
  const selected = [...(manual ? ["p1"] : []), ...(legacy ? ["p2"] : [])]
  const response = await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", ...(selected.length ? { storyboardConsent: consent("stage", selected) } : {}), pageErrorPolicy: "stop" })
  expect(response.status, await response.clone().text()).toBe(200)
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10_000 })
  expect(renderPage.mock.calls.map(([input]) => input.pageId).sort()).toEqual(layout === "fixed" ? [] : [...selected, "p3"].sort())
  expect(history("p3")).toHaveLength(generatedBefore + 1)
  for (const [i, replace] of [manual, legacy].entries()) {
    expect(history(`p${i + 1}`).length).toBe(before[i].length + Number(replace))
    if (!replace) expect(history(`p${i + 1}`)).toEqual(before[i])
  }
})

it.each(["p1", "p2"])("SB-AC-3; SB-AC-4: explicit skipped-page retry admits %s only with frozen replacement consent and retains siblings", async id => {
  const s = store(); s.putNodeData("page-skips", "book", { pageIds: [id] }); s.close()
  const before = [history("p1"), history("p2"), history("p3")]
  // A protected page is excluded from the unconfirmed plan; the confirmed
  // Retry repeats the original requested IDs with the original consent.
  const unconfirmed = await post("stages/resume-pages", { pageIds: [id], retry: true })
  expect(unconfirmed.status).toBe(200)
  expect(z.object({ restored: z.array(z.string()) }).parse(await unconfirmed.json()).restored).toEqual([])
  const chosen = consent("stage", [id])
  const plan = await post("stages/resume-pages", { pageIds: [id], retry: true, storyboardConsent: chosen })
  expect(plan.status).toBe(200)
  const retry = z.object({ fromStage: z.string(), toStage: z.string(), restored: z.array(z.string()) }).parse(await plan.json())
  expect(retry.restored).toEqual([id])
  const response = await post("stages/run", { fromStage: retry.fromStage, toStage: retry.toStage, restorePageIds: retry.restored, storyboardConsent: chosen })
  expect(response.status).toBe(200)
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10_000 })
  expect(renderPage.mock.calls.map(([input]) => input.pageId)).toEqual([id])
  for (let n = 1; n <= 3; n++) expect(history(`p${n}`)).toHaveLength(before[n - 1].length + Number(`p${n}` === id))
  const after = store(); expect(after.getLatestNodeData("page-skips", "book")?.data).toEqual({ pageIds: [] }); after.close()
})

it("SB-AC-3; SB-AC-5: ordinary run does not hide a protected saved skip while unrelated AI work runs", async () => {
  const s = store(); s.putNodeData("page-skips", "book", { pageIds: ["p1"] }); s.close()
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  renderPage.mockImplementationOnce(async () => { await held; return output("p3", 3, "Generated") })
  try {
    expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard" })).status).toBe(200)
    await vi.waitFor(() => expect(renderPage).toHaveBeenCalledOnce())
    const status = await readStatus()
    expect(status.skippedPages).toContain("p1")
  } finally { release(); await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10_000 }) }
})

it("SB-AC-10.4: failed all-window layout replacement retains durable skips and every old rendering", async () => {
  const s = store()
  s.putNodeData("page-skips", "book", { pageIds: ["p1", "p2"] })
  for (let n = 1; n <= 3; n++) {
    const id = `p${n}`
    const version = s.putNodeData("fixed-layout-sectioning", id, { reasoning: "old", sections: [{ ...source(id, n).sections[0], sectionType: "fixed-layout-page", viewport: { width: 1, height: 1 }, placement: {} }] })
    s.putNodeData("web-rendering", id, { source: "ai", renderTreeVersion: version, sections: [{ ...output(id, n, "Old fixed").sections[0], sectionType: "fixed-layout-page" }] })
  }
  s.close()
  const before = [history("p1"), history("p2"), history("p3")]
  renderPage.mockImplementation(async ({ pageId }) => { if (pageId === "p2") throw new Error("fixture failure"); return output(pageId, Number(pageId.slice(1)), "replacement") })
  expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: consent("layout-switch", ["p1", "p2", "p3"]) })).status).toBe(200)
  await vi.waitFor(() => expect(service.getStatus(label).active?.status).toBe("failed"), { timeout: 10_000 })
  for (let n = 1; n <= 3; n++) expect(history(`p${n}`)).toEqual(before[n - 1])
  const after = store(); expect(after.getLatestNodeData("page-skips", "book")?.data).toEqual({ pageIds: ["p1", "p2"] }); after.close()
})

it("SB-AC-3; SB-AC-5: direct protected retry without consent is refused before a run starts", async () => {
  const s = store(); s.putNodeData("page-skips", "book", { pageIds: ["p1"] }); s.close()
  const before = history("p1")
  expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", restorePageIds: ["p1"] })).status).toBe(409)
  expect(service.getStatus(label).active).toBeNull(); expect(renderPage).not.toHaveBeenCalled()
  expect(history("p1")).toEqual(before)
  const after = store(); expect(after.getLatestNodeData("page-skips", "book")?.data).toEqual({ pageIds: ["p1"] }); after.close()
})

it.each(["same", "stale", "cancel", "unadmitted"])("SB-AC-5: same-run resume revalidates original admission (%s) and clears skip only at accepted publication", async mode => {
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace("concurrency: 1", "concurrency: 2"))
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  let ready!: () => void, refuseReady!: (error: Error) => void, abortFirst: (() => void) | undefined
  const renderersReady = new Promise<void>((resolve, reject) => { ready = resolve; refuseReady = reject })
  void renderersReady.catch(() => undefined) // Cleanup can precede the readiness await after an admission failure.
  const started = new Set<string>()
  releaseHeldRun = () => { refuseReady(new Error("Test ended before renderer readiness")); abortFirst?.(); release() }
  let firstAttempts = 0
  renderPage.mockImplementation(async ({ pageId }, _strategy, _models, _templates, _visual, { signal }) => {
    started.add(pageId)
    if (started.has("p1") && started.has("p3")) ready()
    if (pageId === "p1" && ++firstAttempts === 1) await new Promise<void>((_resolve, reject) => {
      abortFirst = () => reject(new DOMException("Fixture cleanup", "AbortError"))
      if (signal.aborted) reject(signal.reason)
      else signal.addEventListener("abort", () => reject(signal.reason), { once: true })
    })
    if (pageId === "p3") await held
    return output(pageId, Number(pageId.slice(1)), "Retried")
  })
  const before = history("p1"), neighbor = history("p2")
  try {
    expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: consent("stage", ["p1"]) })).status).toBe(200)
    // Assert the actual two-provider boundary, not a one-second scheduling
    // deadline. The unchanged overall test timeout still bounds readiness.
    await renderersReady
    expect(renderPage).toHaveBeenCalledTimes(2)
    expect((await post("stages/skip-pages", { pageIds: ["p1"] })).status).toBe(200)
    await new Promise(resolve => setTimeout(resolve, 0))
    const skipped = store(); expect(skipped.getLatestNodeData("page-skips", "book")?.data).toEqual({ pageIds: ["p1"] }); skipped.close()
    if (mode === "stale") { const s = store(); s.putNodeData("web-rendering", "p1", { ...output("p1", 1, "Concurrent manual"), source: "manual" }); s.close() }
    if (mode === "cancel") expect((await post("stages/cancel", {})).status).toBe(202)
    if (mode === "unadmitted") expect((await post("stages/skip-pages", { pageIds: ["p2"] })).status).toBe(200)
    const response = await post("stages/resume-pages", { pageIds: [mode === "unadmitted" ? "p2" : "p1"] })
    expect(response.status).toBe(mode === "same" ? 200 : 409)
    if (mode === "same") {
      await vi.waitFor(() => expect(firstAttempts).toBe(2))
      await vi.waitFor(() => { const s = store(); try { expect(s.getLatestNodeData("page-skips", "book")?.data).toEqual({ pageIds: [] }) } finally { s.close() } })
    } else expect(firstAttempts).toBe(1)
  } catch (error) {
    // A failed checkpoint must not leave the synthetic provider waiting for
    // an abort forever or replace its assertion with a cleanup timeout.
    try { await post("stages/cancel", {}) } catch { /* Preserve the initiating assertion. */ }
    throw error
  } finally {
    release()
    await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status), { timeout: 10_000 })
  }
  expect(history("p2")).toEqual(neighbor)
  expect(history("p1")).toHaveLength(before.length + Number(mode === "same" || mode === "stale"))
  const after = store(); expect(after.getLatestNodeData("page-skips", "book")?.data).toEqual({ pageIds: mode === "same" ? [] : ["p1"] }); after.close()
})

it("SB-AC-5: a late skip after accepted publication cannot mark fresh output durably skipped", async () => {
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace("concurrency: 1", "concurrency: 2"))
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  renderPage.mockImplementation(async ({ pageId }) => { if (pageId === "p3") await held; return output(pageId, Number(pageId.slice(1)), "Accepted") })
  const before = history("p1"), sibling = history("p2")
  try {
    expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: consent("stage", ["p1"]) })).status).toBe(200)
    await vi.waitFor(() => expect(history("p1")).toHaveLength(before.length + 1))
    expect((await post("stages/skip-pages", { pageIds: ["p1"] })).status).toBe(200)
    expect((await readStatus()).skippedPages).not.toContain("p1")
    const s = store(); try { expect((s.getLatestNodeData("page-skips", "book")?.data as { pageIds: string[] } | undefined)?.pageIds ?? []).not.toContain("p1") } finally { s.close() }
  } finally { release(); await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10_000 }) }
  expect(history("p1")).toHaveLength(before.length + 1); expect(history("p2")).toEqual(sibling)
  expect(renderPage).toHaveBeenCalledTimes(2)
  expect((await readStatus()).skippedPages).not.toContain("p1")
  const s = store(); try { expect((s.getLatestNodeData("page-skips", "book")?.data as { pageIds: string[] } | undefined)?.pageIds ?? []).not.toContain("p1") } finally { s.close() }
})

it("SB-AC-5: step Stop wins over an earlier Resume while the skipped attempt is still aborting", async () => {
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace("concurrency: 1", "concurrency: 2"))
  let abortFirst!: () => void, failOther!: () => void
  const first = new Promise<void>((_resolve, reject) => { abortFirst = () => reject(new DOMException("Skipped", "AbortError")) })
  const other = new Promise<void>((_resolve, reject) => { failOther = () => reject(new Error("fixture stop")) })
  let attempts = 0
  renderPage.mockImplementation(async ({ pageId }) => {
    if (pageId === "p1" && ++attempts === 1) await first
    if (pageId === "p3") await other
    return output(pageId, Number(pageId.slice(1)), "Must not resume after Stop")
  })
  const before = [history("p1"), history("p2"), history("p3")]
  const listen = bus.addListener(label, () => {})
  try {
    expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: consent("stage", ["p1"]), pageErrorPolicy: "ask" })).status).toBe(200)
    await vi.waitFor(() => expect(renderPage).toHaveBeenCalledTimes(2))
    expect((await post("stages/skip-pages", { pageIds: ["p1"] })).status).toBe(200)
    expect((await post("stages/resume-pages", { pageIds: ["p1"] })).status).toBe(200)
    failOther()
    let decisionId!: string
    await vi.waitFor(async () => {
      const status = await readStatus()
      decisionId = status.pendingDecisions[0]?.decisionId
      expect(decisionId).toBeTruthy()
    })
    expect((await post("stages/decision", { decisionId, action: "stop" })).status).toBe(200)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect((await post("stages/resume-pages", { pageIds: ["p1"] })).status).toBe(409)
  } finally {
    abortFirst(); failOther()
    await vi.waitFor(() => expect(service.getStatus(label).active?.status).toBe("failed"), { timeout: 10_000 })
    listen()
  }
  expect(attempts).toBe(1)
  expect([history("p1"), history("p2"), history("p3")]).toEqual(before)
  const s = store(); try { expect(s.getLatestNodeData("page-skips", "book")?.data).toEqual({ pageIds: ["p1"] }) } finally { s.close() }
})

it.each([false, true])("SB-AC-10.2; SB-AC-10.4: skip after layout staging retains the old window unless explicitly resumed (resume=%s)", async resume => {
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace("concurrency: 1", "concurrency: 2"))
  const s = store()
  for (let n = 1; n <= 3; n++) {
    const id = `p${n}`
    const version = s.putNodeData("fixed-layout-sectioning", id, { reasoning: "old", sections: [{ ...source(id, n).sections[0], sectionType: "fixed-layout-page", viewport: { width: 1, height: 1 }, placement: {} }] })
    s.putNodeData("web-rendering", id, { source: "ai", renderTreeVersion: version, sections: [{ ...output(id, n, "Old fixed").sections[0], sectionType: "fixed-layout-page" }] })
  }
  const before = [1, 2, 3].map(n => [s.getAllNodeVersions("web-rendering", `p${n}`), s.getAllNodeVersions("fixed-layout-sectioning", `p${n}`)]); s.close()
  let release!: () => void, staged = false
  const held = new Promise<void>(resolve => { release = resolve })
  const off = bus.addListener(label, event => { if (event.type === "progress" && event.data.type === "step-progress" && event.data.step === "web-rendering" && event.data.page === 1) staged = true })
  renderPage.mockImplementation(async ({ pageId }) => { if (pageId === "p2") await held; return output(pageId, Number(pageId.slice(1)), "New reflowable") })
  try {
    expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: consent("layout-switch", ["p1", "p2", "p3"]), pageErrorPolicy: "stop" })).status).toBe(200)
    await vi.waitFor(() => expect(staged).toBe(true))
    expect((await post("stages/skip-pages", { pageIds: ["p1"] })).status).toBe(200)
    if (resume) expect((await post("stages/resume-pages", { pageIds: ["p1"] })).status).toBe(200)
  } finally {
    release()
    await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status), { timeout: 10_000 })
    off()
  }
  expect(service.getStatus(label).active?.status).toBe(resume ? undefined : "failed")
  expect(renderPage).toHaveBeenCalledTimes(3 + Number(resume))
  const after = store()
  try {
    for (let n = 1; n <= 3; n++) {
      const rows = [after.getAllNodeVersions("web-rendering", `p${n}`), after.getAllNodeVersions("fixed-layout-sectioning", `p${n}`)]
      if (resume) for (let i = 0; i < 2; i++) expect(rows[i]).toHaveLength(before[n - 1][i].length + 1)
      else expect(rows).toEqual(before[n - 1])
    }
    expect((after.getLatestNodeData("page-skips", "book")?.data as { pageIds: string[] }).pageIds).toEqual(resume ? [] : ["p1"])
    if (!resume) expect(service.getStatus(label).active?.error).toContain("STORYBOARD_PUBLICATION_INCOMPLETE")
  } finally { after.close() }
})

it.each([
  ...[false, true].flatMap(switching => [false, true].map(resume => ({ switching, resume, phase: "render" }))),
  ...[false, true].map(switching => ({ switching, resume: false, phase: "prepare" })),
  { switching: false, resume: true, phase: "processed" },
  { switching: false, resume: false, phase: "accepted" },
])("SB-AC-5; SB-AC-10.4: real fixed renderer honors Skip/Resume at its yield boundary (switch=$switching resume=$resume phase=$phase)", async ({ switching, resume, phase }) => {
  fs.appendFileSync(config, "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  const s = store()
  for (let n = 1; n <= 3; n++) {
    const id = `p${n}`
    s.putNodeData("positioned-text", id, { drawItems: [], pageWidth: 2, pageHeight: 3, renderWidth: 4, renderHeight: 6 })
    const treeVersion = switching ? undefined : s.putNodeData("fixed-layout-sectioning", id, { reasoning: "old", sections: [{ ...source(id, n).sections[0], sectionType: "fixed-layout-page", viewport: { width: 1, height: 1 }, placement: {} }] })
    s.putNodeData("web-rendering", id, { source: "ai", ...(treeVersion ? { renderTreeVersion: treeVersion } : {}), sections: [{ ...output(id, n, "Old output").sections[0], sectionType: switching ? "text" : "fixed-layout-page" }] })
  }
  const before = [1, 2, 3].map(n => [s.getAllNodeVersions("web-rendering", `p${n}`), s.getAllNodeVersions("fixed-layout-sectioning", `p${n}`)]); s.close()
  fixedScheduling.pause = phase === "prepare"
  let renderedFirst = false
  const off = bus.addListener(label, event => {
    if (event.type === "progress" && event.data.type === "step-progress" && event.data.step === "web-rendering" && event.data.message === "p1") {
      renderedFirst = true
      if (phase !== "prepare") fixedScheduling.pause = true
    }
  })
  const skipped = phase === "accepted" || (switching && phase !== "prepare") ? "p1" : "p2"
  const retainsSkip = !resume && phase !== "accepted"
  try {
    expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", ...(switching ? { storyboardConsent: consent("layout-switch", ["p1", "p2", "p3"]) } : {}) })).status).toBe(200)
    await vi.waitFor(() => expect(fixedScheduling.release).toBeTypeOf("function"))
    if (phase === "prepare") expect(renderedFirst).toBe(false)
    expect((await post("stages/skip-pages", { pageIds: [skipped] })).status).toBe(200)
    if (phase === "processed") {
      // Advance exactly one renderer yield: p2 has now been skipped by onPage,
      // so Resume must use the processed-page rerender loop rather than pass 2.
      const releaseFirst = fixedScheduling.release!
      fixedScheduling.pause = false; fixedScheduling.release = undefined
      fixedScheduling.pauseAt = fixedScheduling.count + 1
      releaseFirst()
      await vi.waitFor(() => expect(fixedScheduling.release).toBeTypeOf("function"))
      expect(history(skipped)).toEqual(before[1][0])
    }
    if (resume) expect((await post("stages/resume-pages", { pageIds: [skipped] })).status).toBe(200)
    if (phase === "accepted") {
      expect((await readStatus()).skippedPages).not.toContain(skipped)
    }
  } catch (error) {
    await post("stages/cancel", {})
    throw error
  } finally {
    off()
    fixedScheduling.pause = false; fixedScheduling.pauseAt = 0
    fixedScheduling.release?.()
    await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status), { timeout: 10_000 })
  }
  expect(service.getStatus(label).active?.status).toBe(switching && retainsSkip ? "failed" : undefined)
  const after = store()
  try {
    for (let n = 1; n <= 3; n++) {
      const rows = [after.getAllNodeVersions("web-rendering", `p${n}`), after.getAllNodeVersions("fixed-layout-sectioning", `p${n}`)]
      if (retainsSkip && (switching || `p${n}` === skipped)) expect(rows).toEqual(before[n - 1])
      else for (let i = 0; i < 2; i++) expect(rows[i]).toHaveLength(before[n - 1][i].length + 1)
    }
    const savedSkips = after.getLatestNodeData("page-skips", "book")?.data
    expect(phase === "accepted" ? savedSkips ?? { pageIds: [] } : savedSkips).toEqual({ pageIds: retainsSkip ? [skipped] : [] })
  } finally { after.close() }
  expect(renderPage).not.toHaveBeenCalled()
  expect((await readStatus()).skippedPages).toEqual(retainsSkip ? [skipped] : [])
})

it.each([false, true])("SB-AC-5: queued Skip then Resume waits for its original turn and a later Skip preserves output (skipAgain=%s)", async skipAgain => {
  let releaseFirst!: () => void, releaseTarget!: () => void
  const first = new Promise<void>(resolve => { releaseFirst = resolve })
  const target = new Promise<void>(resolve => { releaseTarget = resolve })
  renderPage.mockImplementation(async ({ pageId }) => {
    if (pageId === "p1") await first
    if (pageId === "p3") await target
    return output(pageId, Number(pageId.slice(1)), "Queued once")
  })
  const before = [history("p1"), history("p2"), history("p3")]
  try {
    expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: consent("stage", ["p1"]) })).status).toBe(200)
    await vi.waitFor(() => expect(renderPage.mock.calls.map(([input]) => input.pageId)).toEqual(["p1"]))
    expect((await post("stages/skip-pages", { pageIds: ["p3"] })).status).toBe(200)
    expect((await post("stages/resume-pages", { pageIds: ["p3"] })).status).toBe(200)
    const resumed = store()
    try { expect(resumed.getLatestNodeData("page-skips", "book")?.data).toEqual({ pageIds: ["p3"] }) } finally { resumed.close() }
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(renderPage.mock.calls.map(([input]) => input.pageId)).toEqual(["p1"])
    releaseFirst()
    await vi.waitFor(() => expect(renderPage.mock.calls.map(([input]) => input.pageId)).toEqual(["p1", "p3"]))
    if (skipAgain) expect((await post("stages/skip-pages", { pageIds: ["p3"] })).status).toBe(200)
  } finally {
    releaseFirst(); releaseTarget()
    await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status), { timeout: 10_000 })
  }
  expect(service.getStatus(label).active).toBeNull()
  expect(renderPage.mock.calls.map(([input]) => input.pageId)).toEqual(["p1", "p3"])
  expect(history("p1")).toHaveLength(before[0].length + 1)
  expect(history("p2")).toEqual(before[1])
  if (skipAgain) expect(history("p3")).toEqual(before[2])
  else expect(history("p3")).toHaveLength(before[2].length + 1)
  const after = store()
  try { expect(after.getLatestNodeData("page-skips", "book")?.data).toEqual({ pageIds: skipAgain ? ["p3"] : [] }) } finally { after.close() }
  expect((await readStatus()).skippedPages).toEqual(skipAgain ? ["p3"] : [])
})

it("SB-AC-5: fixed page-scoped stage retry renders and accepts only its requested page, retaining an AI sibling's durable skip", async () => {
  seedGeneratedFixedPages()
  const s = store(); s.putNodeData("page-skips", "book", { pageIds: ["p1", "p2"] }); s.close()
  const before = [history("p1"), history("p2"), history("p3")]
  expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", restorePageIds: ["p1"] })).status).toBe(200)
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10_000 })
  expect(fixedRenderer).toHaveBeenCalledOnce()
  expect(fixedRenderer.mock.calls[0][2]).toEqual(["p1"])
  expect(history("p1")).toHaveLength(before[0].length + 1)
  expect(history("p2")).toEqual(before[1]); expect(history("p3")).toEqual(before[2])
  const after = store(); try { expect(after.getLatestNodeData("page-skips", "book")?.data).toEqual({ pageIds: ["p2"] }) } finally { after.close() }
  expect((await readStatus()).skippedPages).toEqual(["p2"])
  expect(renderPage).not.toHaveBeenCalled()
})

it("SB-AC-5: delayed reflowable Resume rechecks inputs after HTTP admission and before another provider call", async () => {
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace("concurrency: 1", "concurrency: 2"))
  let releaseAbort!: () => void, releaseSibling!: () => void
  const aborted = new Promise<void>(resolve => { releaseAbort = resolve })
  const sibling = new Promise<void>(resolve => { releaseSibling = resolve })
  let attempts = 0
  renderPage.mockImplementation(async ({ pageId }, _strategy, _models, _templates, _visual, { signal }) => {
    if (pageId === "p1" && ++attempts === 1) await new Promise<void>((_resolve, reject) => signal.addEventListener("abort", () => { void aborted.then(() => reject(signal.reason)) }, { once: true }))
    if (pageId === "p3") await sibling
    return output(pageId, Number(pageId.slice(1)), "Regenerated")
  })
  const before = history("p1")
  try {
    expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: consent("stage", ["p1"]) })).status).toBe(200)
    await vi.waitFor(() => expect(renderPage).toHaveBeenCalledTimes(2))
    expect((await post("stages/skip-pages", { pageIds: ["p1"] })).status).toBe(200)
    expect((await post("stages/resume-pages", { pageIds: ["p1"] })).status).toBe(200)
    // A live input: saved configuration is compared again at every boundary.
    fs.appendFileSync(config, "\nediting_language: fr\n")
    releaseAbort(); releaseSibling()
    await vi.waitFor(() => expect(service.getStatus(label).active?.status).toBe("failed"), { timeout: 10_000 })
  } finally { releaseAbort(); releaseSibling(); await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status), { timeout: 10_000 }) }
  expect(attempts).toBe(1)
  expect(history("p1")).toEqual(before)
  const after = store(); try { expect(after.getLatestNodeData("page-skips", "book")?.data).toEqual({ pageIds: ["p1"] }) } finally { after.close() }
})

it("SB-AC-5: delayed fixed Resume rechecks inputs after HTTP admission and before another renderer invocation", async () => {
  seedGeneratedFixedPages()
  let p3Published = false
  const off = bus.addListener(label, event => {
    if (event.type === "progress" && event.data.type === "step-progress" && event.data.step === "web-rendering") {
      if (event.data.message === "p1") fixedScheduling.pause = true
      if (event.data.message === "p3") { p3Published = true; fixedScheduling.pause = true }
    }
  })
  const before = history("p2")
  try {
    expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard" })).status).toBe(200)
    await vi.waitFor(() => expect(fixedScheduling.release).toBeTypeOf("function"))
    expect((await post("stages/skip-pages", { pageIds: ["p2"] })).status).toBe(200)
    const first = fixedScheduling.release!; fixedScheduling.pause = false; fixedScheduling.release = undefined; first()
    await vi.waitFor(() => { expect(p3Published).toBe(true); expect(fixedScheduling.release).toBeTypeOf("function") })
    expect((await post("stages/resume-pages", { pageIds: ["p2"] })).status).toBe(200)
    // A live input: saved configuration is compared again at every boundary.
    fs.appendFileSync(config, "\nediting_language: fr\n")
  } finally { fixedScheduling.pause = false; fixedScheduling.release?.(); await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status), { timeout: 10_000 }); off() }
  expect(fixedRenderer).toHaveBeenCalledOnce()
  expect(history("p2")).toEqual(before)
  expect(service.getStatus(label).active?.status).toBe("failed")
  const after = store(); try { expect(after.getLatestNodeData("page-skips", "book")?.data).toEqual({ pageIds: ["p2"] }) } finally { after.close() }
})

function seedGeneratedFixedPages() {
  fs.appendFileSync(config, "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  const s = store()
  try {
    for (let n = 1; n <= 3; n++) {
      const id = `p${n}`
      s.putNodeData("positioned-text", id, { drawItems: [], pageWidth: 2, pageHeight: 3, renderWidth: 4, renderHeight: 6 })
      const treeVersion = s.putNodeData("fixed-layout-sectioning", id, { reasoning: "old", sections: [{ ...source(id, n).sections[0], sectionType: "fixed-layout-page", viewport: { width: 1, height: 1 }, placement: {} }] })
      s.putNodeData("web-rendering", id, { source: "ai", renderTreeVersion: treeVersion, sections: [{ ...output(id, n, `Retained ${id}`).sections[0], sectionType: "fixed-layout-page" }] })
    }
  } finally { s.close() }
}

it("strict stage transport refuses wrong-stage, stale and outside selected-scope consent before work", async () => {
  const valid = consent("stage", ["p1"])
  expect((await post("stages/run", { fromStage: "sectioning", toStage: "storyboard", storyboardConsent: valid })).status).toBe(400)
  expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", restorePageIds: ["p2"], storyboardConsent: valid })).status).toBe(409)
  const s = store(); try { s.putNodeData("web-rendering", "p1", { ...output("p1", 1, "Changed manual"), source: "manual" }) } finally { s.close() }
  const before = [history("p1"), history("p2"), history("p3")]
  expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: valid })).status).toBe(409)
  expect(service.getStatus(label).active).toBeNull(); expect(renderPage).not.toHaveBeenCalled()
  expect([history("p1"), history("p2"), history("p3")]).toEqual(before)
})
it("queued protected work rechecks original consent at execution instead of treating preflight as a grant", async () => {
  let release!: () => void, announce!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { announce = resolve })
  renderPage.mockImplementationOnce(async () => { announce(); await held; return output("p3", 3, "First admitted") })
  try {
    expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard" })).status).toBe(200)
    await started
    const active = service.getStatus(label).active!
    expect(active.storyboardPageIds).toEqual(["p3"])
    expect(active.storyboardResumeAdmission).toBeTypeOf("function")
    const second = await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: consent("stage", ["p1"]) })
    expect(second.status, await second.clone().text()).toBe(200)
    const s = store(); try { s.putNodeData("web-rendering", "p1", { ...output("p1", 1, "Changed after queue"), source: "manual" }) } finally { s.close() }
    release()
    await vi.waitFor(() => expect(service.getStatus(label).active?.status).toBe("failed"))
    expect(active.storyboardPageIds).toEqual([])
    expect(active.storyboardResumeAdmission).toBeUndefined()
    expect(renderPage).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(history("p1").at(-1)?.data)).toContain("Changed after queue")
  } finally {
    release(); service.cancelStageRun(label)
    await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status))
  }
})

it("waits for a spawned HTTP-resumed renderer after the original worker queue settles", async () => {
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace("concurrency: 1", "concurrency: 2"))
  let releaseOther!: () => void, releaseResume!: () => void, announceFirst!: () => void, announceResume!: () => void, publishedOther!: () => void
  const other = new Promise<void>(resolve => { releaseOther = resolve })
  const resumed = new Promise<void>(resolve => { releaseResume = resolve })
  const firstStarted = new Promise<void>(resolve => { announceFirst = resolve })
  const resumeStarted = new Promise<void>(resolve => { announceResume = resolve })
  const otherPublished = new Promise<void>(resolve => { publishedOther = resolve })
  let attempts = 0
  renderPage.mockImplementation(async ({ pageId }, _strategy, _models, _templates, _visual, { signal }) => {
    if (pageId === "p1") {
      if (++attempts === 1) { announceFirst(); await new Promise<void>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })) }
      else { announceResume(); await resumed }
    } else await other
    return output(pageId, Number(pageId.slice(1)), "Settled resumed output")
  })
  const off = bus.addListener(label, event => { if (event.type === "progress" && event.data.type === "step-progress" && event.data.publishedPageId === "p3") publishedOther() })
  try {
    expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: consent("stage", ["p1"]) })).status).toBe(200)
    await firstStarted
    expect((await post("stages/skip-pages", { pageIds: ["p1"] })).status).toBe(200)
    expect((await post("stages/resume-pages", { pageIds: ["p1"] })).status).toBe(200)
    await resumeStarted
    releaseOther(); await otherPublished
    // One event-loop turn lets the now-settled original queue reach its drain.
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(service.getStatus(label).active?.status).toBe("running")
    expect(JSON.stringify(history("p1").at(-1)?.data)).toContain("Retained")
    releaseResume()
    await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull())
    expect(JSON.stringify(history("p1").at(-1)?.data)).toContain("Settled resumed output")
  } finally { off(); releaseOther(); releaseResume(); service.cancelStageRun(label); await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status)) }
})

it.each(["original", "resumed"])("drains every HTTP-resumed renderer when the %s queue rejects on cancellation", async failingQueue => {
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace("concurrency: 1", "concurrency: 3"))
  let releaseOriginal!: () => void, releaseResumed!: () => void
  const originalGate = new Promise<void>(resolve => { releaseOriginal = resolve })
  const resumedGate = new Promise<void>(resolve => { releaseResumed = resolve })
  const attempts = new Map<string, number>()
  const resumed = new Set<string>()
  let originalStarted = false, rejected = false
  const terminalEvents: string[] = []
  const off = bus.addListener(label, event => {
    if (["stage-run-cancelled", "stage-run-error", "stage-run-complete"].includes(event.type)) terminalEvents.push(event.type)
  })
  const onAbort = (signal: AbortSignal) => new Promise<void>((_resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return }
    signal.addEventListener("abort", () => reject(signal.reason), { once: true })
  })
  renderPage.mockImplementation(async ({ pageId }, _strategy, _models, _templates, _visual, { signal }) => {
    const attempt = (attempts.get(pageId) ?? 0) + 1
    attempts.set(pageId, attempt)
    if (pageId === "p3") {
      originalStarted = true
      if (failingQueue === "original") {
        try { await onAbort(signal) } finally { rejected = true }
      } else await originalGate
    } else if (attempt === 1) await onAbort(signal)
    else {
      resumed.add(pageId)
      if (failingQueue === "resumed" && pageId === "p1") {
        try { await onAbort(signal) } finally { rejected = true }
      } else await resumedGate
    }
    return output(pageId, Number(pageId.slice(1)), "Must not publish after cancel")
  })
  try {
    expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: consent("stage", ["p1", "p2"]) })).status).toBe(200)
    await vi.waitFor(() => expect(originalStarted).toBe(true))
    expect((await post("stages/skip-pages", { pageIds: ["p1", "p2"] })).status).toBe(200)
    expect((await post("stages/resume-pages", { pageIds: ["p1", "p2"] })).status).toBe(200)
    await vi.waitFor(() => expect([...resumed].sort()).toEqual(["p1", "p2"]))
    if (failingQueue === "resumed") {
      releaseOriginal()
      await vi.waitFor(() => expect(JSON.stringify(history("p3").at(-1)?.data)).toContain("Must not publish after cancel"))
    }
    expect((await post("stages/cancel", {})).status).toBe(202)
    await vi.waitFor(() => expect(rejected).toBe(true))
    // Let the rejection propagate through the original or resumed queue.
    await new Promise<void>(resolve => setImmediate(resolve))
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(service.getStatus(label).active?.status).toBe("cancelling")
    expect(terminalEvents).toEqual([])
    expect(fs.existsSync(path.join(root, label, ".book-writer.json"))).toBe(true)
    expect(JSON.stringify(history("p2").at(-1)?.data)).toContain("Retained")
    releaseOriginal(); releaseResumed()
    await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull())
    expect(fs.existsSync(path.join(root, label, ".book-writer.json"))).toBe(false)
    expect(terminalEvents).toEqual(["stage-run-cancelled"])
    expect(JSON.stringify(history("p1").at(-1)?.data)).toContain("Retained")
    expect(JSON.stringify(history("p2").at(-1)?.data)).toContain("Retained")
  } finally {
    releaseOriginal(); releaseResumed(); service.cancelStageRun(label)
    await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status), { timeout: 10_000 })
    off()
  }
})
