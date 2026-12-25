import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createServer, type Server } from "node:http"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage, openBookDb, writeSectioningLifecycle, type Storage } from "@adt/storage"
import { PIPELINE, PageSectioningOutput, ResumePagesIdleResponse, StoryboardGenerationEvidence, type StoryboardConsent, type StoryboardProtectionSnapshot } from "@adt/types"
import { createStageRoutes } from "./stages.js"
import { createStageRunner } from "../services/stage-runner.js"
import { createStageService } from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"

// Real routes, stage service/runner, HTTP synthetic provider and SQLite. The
// @adt/pipeline exports used by the route are wrapped for counting and for
// deterministic interleaving only; every wrapper calls the real function.
const hooks = vi.hoisted(() => ({
  observed: 0, prepared: 0,
  afterPrepare: undefined as (() => Promise<void>) | undefined,
  beforeAdmit: undefined as (() => void) | undefined,
}))
vi.mock("@adt/pipeline", async original => {
  const real = await original<typeof import("@adt/pipeline")>()
  return { ...real,
    observeStoryboardProtection: (...args: Parameters<typeof real.observeStoryboardProtection>) => { hooks.observed++; return real.observeStoryboardProtection(...args) },
    prepareStoryboardContextEvidence: async (...args: Parameters<typeof real.prepareStoryboardContextEvidence>) => {
      hooks.prepared++
      const result = await real.prepareStoryboardContextEvidence(...args)
      await hooks.afterPrepare?.()
      return result
    },
    prepareAndAdmitStoryboardGeneration: (...args: Parameters<typeof real.prepareAndAdmitStoryboardGeneration>) => {
      hooks.beforeAdmit?.()
      return real.prepareAndAdmitStoryboardGeneration(...args)
    },
  }
})

const label = "book"
let root: string, promptsDir: string, configPath: string, server: Server, baseUrl: string
let calls: string[], targets: string[], sectioned: number[] = [], onRequest: (kind: string) => Promise<void>
let app: Hono, service: ReturnType<typeof createStageService>, decisions: ReturnType<typeof createPageErrorDecisions>
const errors: Array<{ error: string; code?: string }> = []

const read = <T>(fn: (storage: Storage) => T) => { const s = createBookStorage(label, root); try { return fn(s) } finally { s.close() } }
const post = (route: string, body: unknown) => app.request(`/books/${label}/${route}`, { method: "POST",
  headers: { "Content-Type": "application/json", "X-Custom-Base-URL": baseUrl }, body: JSON.stringify(body) })
const settled = () => vi.waitFor(() => expect(["running", "cancelling", "queued"]).not.toContain(service.getStatus(label).active?.status ?? "settled"), { timeout: 15_000 })
const skips = () => read(s => (s.getLatestNodeData("page-skips", "book")?.data as { pageIds: string[] } | undefined)?.pageIds)
const setSkips = (pageIds: string[]) => read(s => { s.putNodeData("page-skips", "book", { pageIds }) })
const versions = (pageId: string) => read(s => s.getAllNodeVersions("web-rendering", pageId)).length
const nodeRows = () => { const db = openBookDb(path.join(root, label, `${label}.db`)); try { return db.all("SELECT node, item_id, version FROM node_data ORDER BY node, item_id, version") } finally { db.close() } }
const addPage = (pageId: string, pageNumber: number, sectioning = true) => read(s => {
  s.putExtractedPage({ pageId, pageNumber, text: `Text ${pageId}`, images: [], positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 },
    pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from(`px-${pageId}`), hash: `px-${pageId}`, width: 100, height: 100, format: "png" } })
  if (sectioning) s.putNodeData("page-sectioning", pageId, PageSectioningOutput.parse({ reasoning: "", sections: [{
    sectionId: `${pageId}_sec001`, sectionType: "text", pageNumber, isPruned: false, backgroundColor: "white", textColor: "black",
    nodes: [{ nodeId: `${pageId}_t1`, role: "text", text: `Text ${pageId}`, isPruned: false }] }] }))
  s.putNodeData("image-filtering", pageId, { images: [] })
})
const changeInput = (pageId: string) => read(s => {
  const data = PageSectioningOutput.parse(s.getLatestNodeData("page-sectioning", pageId)!.data)
  data.sections[0].nodes[0].text = `Changed ${pageId}`
  s.putNodeData("page-sectioning", pageId, data)
})
const makeManual = (pageId: string) => read(s => {
  const row = s.getLatestNodeData("web-rendering", pageId)!
  s.putNodeData("web-rendering", pageId, { ...(row.data as object), source: "manual" })
})
const ordinary = async () => {
  const response = await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", pageErrorPolicy: "stop" })
  expect(response.status, await response.clone().text()).toBe(200)
  await settled()
}
const plan = async (body: Record<string, unknown>) => {
  const response = await post("stages/resume-pages", body)
  const text = await response.text()
  return { status: response.status, text, body: response.status === 200 ? JSON.parse(text) : undefined }
}
const idlePlan = async (body: Record<string, unknown>) => {
  const result = await plan(body)
  expect(result.status, result.text).toBe(200)
  return ResumePagesIdleResponse.parse(result.body)
}
const consentFrom = (snapshot: StoryboardProtectionSnapshot, action: StoryboardConsent["action"], pageIds: string[]): StoryboardConsent =>
  ({ action, inputReceipt: snapshot.inputReceipt, configurationReceipt: snapshot.configurationReceipt,
    pages: snapshot.pages.filter(page => pageIds.includes(page.pageId)), sectionIds: [] })
const canonicalStatus = async () => (await (await app.request(`/books/${label}/step-status?storyboardProtection=true`,
  { headers: { "X-Custom-Base-URL": baseUrl } })).json() as { storyboardProtection: StoryboardProtectionSnapshot & { workPageIds: string[] } }).storyboardProtection
const ids = (items: readonly { pageId: string }[]) => items.map(item => item.pageId)

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "resume-wire-"))
  promptsDir = path.join(root, "prompts"); fs.mkdirSync(promptsDir)
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, "role_types: {}\nstructure_types: {}\ndefault_model: custom:fixture\nconcurrency: 1\npage_sectioning:\n  mode: page\ndefault_render_strategy: llm\nrender_strategies:\n  llm:\n    render_type: llm\n    config:\n      prompt: render\n      max_retries: 0\n")
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), '{% chat role: "user" %}render fixture target=[{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]{% endchat %}')
  for (const [index, pageId] of ["p1", "p2", "p3"].entries()) addPage(pageId, index + 1)
  writeSectioningLifecycle(path.join(root, label), "page", true)
  calls = []; targets = []; sectioned = []; onRequest = async () => {}; errors.length = 0
  hooks.observed = 0; hooks.prepared = 0; hooks.afterPrepare = undefined; hooks.beforeAdmit = undefined
  server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString()) as { messages: Array<{ content: unknown }> }
    const text = body.messages.map(message => typeof message.content === "string" ? message.content : JSON.stringify(message.content)).join("\n")
    const sectioningPage = /sectioning fixture page=\[(\d+)\|([^\]]*)\]/.exec(text)
    const kind = sectioningPage ? "sectioning" : "render"
    calls.push(kind)
    if (sectioningPage) sectioned.push(Number(sectioningPage[1]))
    await onRequest(kind)
    if (sectioningPage) {
      const structure = { reasoning: "sectioned", sections: [{ section_type: "text", background_color: "#ffffff", text_color: "#000000",
        page_number: Number(sectioningPage[1]), nodes: [{ role: "text", text: sectioningPage[2] }] }] }
      response.writeHead(200, { "Content-Type": "application/json" })
      response.end(JSON.stringify({ id: "fixture", object: "chat.completion", created: 0, model: "fixture",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(structure) } }],
        usage: { prompt_tokens: 5, completion_tokens: 8, total_tokens: 13 } }))
      return
    }
    const target = /target=\[([^|]*)\|([^\]]*)\]/.exec(text)
    if (target) targets.push(target[1])
    const html = target ? `<section data-section-id="${target[1]}" data-section-type="text">${target[2].split(";").filter(Boolean).map(leaf => {
      const [id, value] = leaf.split("~"); return `<p data-id="${id}">${value}</p>` }).join("")}</section>` : ""
    response.writeHead(200, { "Content-Type": "application/json" })
    response.end(JSON.stringify({ id: "fixture", object: "chat.completion", created: 0, model: "fixture",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify({ reasoning: "rendered", content: html }) } }],
      usage: { prompt_tokens: 5, completion_tokens: 8, total_tokens: 13 } }))
  })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Missing HTTP listener")
  baseUrl = `http://127.0.0.1:${address.port}/v1`
  const bus = createBookEventBus()
  decisions = createPageErrorDecisions(bus)
  service = createStageService(createStageRunner(), bus, decisions)
  bus.addGlobalListener((_label, event) => { if (event.type === "stage-run-error") errors.push({ error: event.error, code: (event as { code?: string }).code }) })
  app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, promptsDir, "", configPath))
  // Real accepted current AI output for every page.
  await ordinary()
  expect(targets.sort()).toEqual(["p1_sec001", "p2_sec001", "p3_sec001"])
  calls = []; targets = []
})
afterEach(async () => {
  server.closeAllConnections()
  await new Promise<void>(resolve => server.close(() => resolve()))
  fs.rmSync(root, { recursive: true, force: true })
})

/** Hold an ordinary run inside its provider call: the book is actively running. */
async function holdActiveRun(...stalePages: string[]) {
  for (const pageId of stalePages) changeInput(pageId)
  let entered!: () => void, release!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const held = new Promise<void>(resolve => { release = resolve })
  onRequest = async () => { entered(); await held }
  const response = await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", pageErrorPolicy: "stop" })
  expect(response.status).toBe(200)
  await started
  expect(service.getStatus(label).active?.status).toBe("running")
  return async () => { onRequest = async () => {}; release(); await settled() }
}

it("WIRE-1: plain active Resume keeps the original admission callback; retry:true while active is 409 with no capture, resume or queue", async () => {
  // p2 is held in its provider call; p3 waits in its original queue slot.
  const release = await holdActiveRun("p2", "p3")
  try {
    expect((await post("stages/skip-pages", { pageIds: ["p3"] })).status).toBe(200)
    expect(decisions.isPageSkipped(label, "p3")).toBe(true)
    const observed = hooks.observed, prepared = hooks.prepared
    // Expected-idle Retry while running: refused before any active Resume path.
    const refused = await plan({ pageIds: ["p3"], retry: true })
    expect(refused.status, refused.text).toBe(409)
    expect(decisions.isPageSkipped(label, "p3")).toBe(true)
    // Plain request: exact {ok:true} from the original admission, no new capture or queue.
    const resumed = await plan({ pageIds: ["p3"] })
    expect(resumed.status, resumed.text).toBe(200)
    expect(resumed.body).toEqual({ ok: true })
    expect(decisions.isPageSkipped(label, "p3")).toBe(false)
    expect([hooks.observed, hooks.prepared]).toEqual([observed, prepared])
    expect(service.getStatus(label).queue).toEqual([])
  } finally { await release() }
  // The resumed page rendered in the original run; no durable skip remains.
  expect(targets).toEqual(["p2_sec001", "p3_sec001"])
  expect(skips() ?? []).toEqual([])
})

it("WIRE-2: an idle Retry whose preparation is overtaken by a newly active run is refused after the await", async () => {
  makeManual("p1"); setSkips(["p1"])
  const initial = await idlePlan({ pageIds: ["p1"], retry: true })
  const chosen = consentFrom(initial.storyboardProtection, "stage", ["p1"])
  let release: (() => Promise<void>) | undefined
  hooks.afterPrepare = async () => { hooks.afterPrepare = undefined; release = await holdActiveRun("p3") }
  try {
    const raced = await plan({ pageIds: ["p1"], retry: true, storyboardConsent: chosen })
    expect(hooks.prepared).toBe(1)
    expect(raced.status, raced.text).toBe(409)
    expect(raced.text).toContain("current run ends")
  } finally { await release?.() }
  expect(skips()).toEqual(["p1"])
})

it("WIRE-3: same-layout scope excludes unrelated pages; a current-only page restores with 0 work and the queued Retry clears only after proof", async () => {
  changeInput("p2"); makeManual("p3"); setSkips(["p1", "p2"])
  const canonical = await canonicalStatus()
  // Unscoped canonical plan: p2 is work, p3 is protected manual.
  expect(canonical.workPageIds).toEqual(["p2"])
  expect(ids(canonical.workProjection!.manual)).toEqual(["p3"])
  const rows = nodeRows()
  const result = await idlePlan({ pageIds: ["p1"], retry: true })
  expect(result.restored).toEqual(["p1"])
  expect([result.fromStage, result.toStage]).toEqual(["storyboard", "storyboard"])
  const scoped = result.storyboardProtection
  expect(ids(scoped.pages)).toEqual(["p1"])
  expect(scoped.pages[0]).toEqual(canonical.pages.find(page => page.pageId === "p1"))
  expect([scoped.inputReceipt, scoped.configurationReceipt]).toEqual([canonical.inputReceipt, canonical.configurationReceipt])
  expect(scoped.workProjection.work).toEqual([])
  expect([scoped.workProjection.manual, scoped.workProjection.unknown, scoped.workProjection.replacementWork.manual]).toEqual([[], [], []])
  expect([scoped.workCount, scoped.workProjection.workCount, scoped.workPageIds]).toEqual([0, 0, []])
  // Plan data only: no write and no provider call.
  expect(nodeRows()).toEqual(rows)
  expect(calls).toEqual([])
  expect(skips()).toEqual(["p1", "p2"])
  const evidenceBefore = read(s => s.getLatestNodeData("storyboard-generation-evidence", JSON.stringify(["p1", 1]))?.data)
  expect(StoryboardGenerationEvidence.parse(evidenceBefore).page).toBeDefined()
  const run = await post("stages/run", { fromStage: result.fromStage, toStage: result.toStage, restorePageIds: result.restored, pageErrorPolicy: "stop" })
  expect(run.status, await run.clone().text()).toBe(200)
  await settled()
  expect(errors).toEqual([])
  expect(calls).toEqual([])
  expect(versions("p1")).toBe(1)
  expect(skips()).toEqual(["p2"])
})

it("WIRE-4: protected Keep returns an empty restored scope that still exposes the requested protected page, and writes nothing", async () => {
  makeManual("p1"); setSkips(["p1", "p2"])
  const rows = nodeRows()
  const result = await idlePlan({ pageIds: ["p1"], retry: true })
  expect(result.restored).toEqual([])
  expect(ids(result.storyboardProtection.pages)).toEqual(["p1"])
  expect(result.storyboardProtection.pages[0].classification).toBe("manual")
  expect(ids(result.storyboardProtection.workProjection.manual)).toEqual(["p1"])
  expect(result.storyboardProtection.workProjection.replacementWork.manual).toEqual([{ pageId: "p1" }])
  expect(result.storyboardProtection.workCount).toBe(0)
  expect(nodeRows()).toEqual(rows)
  expect(calls).toEqual([])
  expect(skips()).toEqual(["p1", "p2"])
})

it("WIRE-5: the original chosen consent prepares from its own pair and queues only the consented requested page", async () => {
  // Protected and stale: replacing either would need a fresh provider call.
  for (const pageId of ["p1", "p2", "p3"]) { makeManual(pageId); changeInput(pageId) }
  setSkips(["p1", "p2", "p3"])
  const initial = await idlePlan({ pageIds: ["p1", "p2"], retry: true })
  expect(initial.restored).toEqual([])
  expect(ids(initial.storyboardProtection.pages)).toEqual(["p1", "p2"])
  const chosen = consentFrom(initial.storyboardProtection, "stage", ["p1"])
  const prepared = hooks.prepared
  const confirmed = await idlePlan({ pageIds: ["p1", "p2"], retry: true, storyboardConsent: chosen })
  expect(hooks.prepared).toBe(prepared + 1)
  expect(confirmed.restored).toEqual(["p1"])
  expect(confirmed.storyboardProtection.pages).toEqual(initial.storyboardProtection.pages)
  expect(confirmed.storyboardProtection.contextClosures ?? []).toEqual([])
  const run = await post("stages/run", { fromStage: confirmed.fromStage, toStage: confirmed.toStage, restorePageIds: confirmed.restored,
    storyboardConsent: { ...chosen, ...(confirmed.storyboardProtection.contextClosures?.length ? { contextClosures: confirmed.storyboardProtection.contextClosures } : {}) }, pageErrorPolicy: "stop" })
  expect(run.status, await run.clone().text()).toBe(200)
  await settled()
  expect(errors).toEqual([])
  expect(targets).toEqual(["p1_sec001"])
  expect([versions("p1"), versions("p2"), versions("p3")]).toEqual([3, 2, 2])
  expect(skips()).toEqual(["p2", "p3"])
})

it("WIRE-6: forged, out-of-scope, other-action, retry-less and stale consent are refused without writes", async () => {
  makeManual("p1"); makeManual("p3"); setSkips(["p1"])
  const initial = await idlePlan({ pageIds: ["p1"], retry: true })
  const chosen = consentFrom(initial.storyboardProtection, "stage", ["p1"])
  const rows = nodeRows()
  // Other action and consent without retry: schema refusals.
  expect((await plan({ pageIds: ["p1"], retry: true, storyboardConsent: { ...chosen, action: "section" } })).status).toBe(400)
  expect((await plan({ pageIds: ["p1"], storyboardConsent: chosen })).status).toBe(400)
  // Valid canonical consent for a page outside the requested saved scope.
  const outside = consentFrom(await canonicalStatus(), "stage", ["p3"])
  const outOfScope = await plan({ pageIds: ["p1"], retry: true, storyboardConsent: outside })
  expect(outOfScope.status, outOfScope.text).toBe(409)
  expect(outOfScope.text).toContain("STORYBOARD_INPUT_CHANGED")
  // Forged page facts.
  const forged = await plan({ pageIds: ["p1"], retry: true, storyboardConsent: { ...chosen, pages: [{ ...chosen.pages[0], classification: "ai" }] } })
  expect(forged.status).toBe(409)
  // Stale after an input change.
  changeInput("p1")
  const stale = await plan({ pageIds: ["p1"], retry: true, storyboardConsent: chosen })
  expect(stale.status).toBe(409)
  expect(stale.text).toContain("STORYBOARD_INPUT_CHANGED")
  expect(nodeRows().filter(row => (row as { node: string }).node !== "page-sectioning")).toEqual(rows.filter(row => (row as { node: string }).node !== "page-sectioning"))
  expect(calls).toEqual([])
  expect(skips()).toEqual(["p1"])
})

it("WIRE-7: a layout switch returns the complete window; only explicit full-window switch consent selects executable scope", async () => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("default_render_strategy: llm", "default_render_strategy: fixed") + "  fixed:\n    render_type: fixed_layout\n")
  read(s => { for (const pageId of ["p1", "p2", "p3"]) s.putNodeData("positioned-text", pageId, { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 }) })
  setSkips(["p1"])
  const initial = await idlePlan({ pageIds: ["p1"], retry: true })
  expect(initial.storyboardProtection.layoutSwitch).toBe(true)
  expect(initial.restored).toEqual([])
  expect(ids(initial.storyboardProtection.pages)).toEqual(["p1", "p2", "p3"])
  expect(initial.storyboardProtection.workPageIds).toEqual(["p1", "p2", "p3"])
  const snapshot = initial.storyboardProtection
  expect((await plan({ pageIds: ["p1"], retry: true, storyboardConsent: consentFrom(snapshot, "layout-switch", ["p1"]) })).status).toBe(409)
  expect((await plan({ pageIds: ["p1"], retry: true, storyboardConsent: consentFrom(snapshot, "stage", ["p1"]) })).status).toBe(409)
  const full = consentFrom(snapshot, "layout-switch", ["p1", "p2", "p3"])
  const confirmed = await idlePlan({ pageIds: ["p1"], retry: true, storyboardConsent: full })
  expect(confirmed.restored).toEqual(["p1", "p2", "p3"])
  expect([confirmed.fromStage, confirmed.toStage]).toEqual(["storyboard", "storyboard"])
  expect(calls).toEqual([])
  expect(skips()).toEqual(["p1"])
})

it("WIRE-8: a missing-Sectioning page plans through Sectioning; an injected Sectioning commit at the runner admission boundary invalidates original consent", async () => {
  addPage("p4", 4, false)
  setSkips(["p4"])
  const missing = await idlePlan({ pageIds: ["p4"], retry: true })
  expect(missing.restored).toEqual(["p4"])
  expect([missing.fromStage, missing.toStage]).toEqual(["sectioning", "storyboard"])
  expect(missing.storyboardProtection.pages[0]).toMatchObject({ pageId: "p4", exists: false, sourceVersion: 0, sectionIds: [] })
  expect(missing.storyboardProtection.workPageIds).toEqual(["p4"])
  // Protected page with consent: the upstream Sectioning commit that a
  // prerequisite run makes after stages/run admission changes the consented
  // page facts, so the runner's own admission refuses; nothing is reminted.
  makeManual("p1"); setSkips(["p1"])
  const initial = await idlePlan({ pageIds: ["p1"], retry: true })
  const chosen = consentFrom(initial.storyboardProtection, "stage", ["p1"])
  const confirmed = await idlePlan({ pageIds: ["p1"], retry: true, storyboardConsent: chosen })
  expect(confirmed.restored).toEqual(["p1"])
  const manual = read(s => s.getLatestNodeData("web-rendering", "p1"))
  hooks.beforeAdmit = () => { hooks.beforeAdmit = undefined; changeInput("p1") }
  const run = await post("stages/run", { fromStage: confirmed.fromStage, toStage: confirmed.toStage, restorePageIds: confirmed.restored, storyboardConsent: chosen, pageErrorPolicy: "stop" })
  expect(run.status, await run.clone().text()).toBe(200)
  await settled()
  expect(errors).toEqual([expect.objectContaining({ code: "STORYBOARD_INPUT_CHANGED" })])
  expect(calls).toEqual([])
  expect(read(s => s.getLatestNodeData("web-rendering", "p1"))).toEqual(manual)
  expect(skips()).toEqual(["p1"])
  // The original consent stays stale on the plan endpoint too (no remint).
  expect((await plan({ pageIds: ["p1"], retry: true, storyboardConsent: chosen })).status).toBe(409)
})

/** Real Sectioning prerequisites: configured types and a prompt the synthetic
 * provider recognizes, a recorded outline and completed Extract steps. Then
 * re-establish current Storyboard output under that configuration. */
async function enableRealSectioning() {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8")
    .replace("role_types: {}\nstructure_types: {}\n", "role_types:\n  text: Text\nstructure_types:\n  group: Group\nsection_types:\n  text: Text section\n")
    .replace("page_sectioning:\n  mode: page\n", "page_sectioning:\n  mode: page\n  prompt: sectioning\n  max_retries: 0\n"))
  fs.writeFileSync(path.join(promptsDir, "sectioning.liquid"), '{% chat role: "user" %}sectioning fixture page=[{{ page.pageNumber }}|{{ page.text }}]{% endchat %}')
  read(s => {
    s.putNodeData("book-outline", "book", { reasoning: "", entries: [], styleClusters: [] })
    for (const step of PIPELINE.find(stage => stage.name === "extract")!.steps) s.markStepCompleted(step.name)
  })
  await ordinary()
  expect(errors).toEqual([])
  calls = []; targets = []
}

it("WIRE-9: actual Sectioning prerequisite: a missing-Sectioning AI page queues the returned range, publishes Storyboard, and its skip clears only after acceptance", async () => {
  await enableRealSectioning()
  addPage("p4", 4, false)
  setSkips(["p2", "p4"])
  const result = await idlePlan({ pageIds: ["p4"], retry: true })
  expect(result.restored).toEqual(["p4"])
  expect([result.fromStage, result.toStage]).toEqual(["sectioning", "storyboard"])
  expect(calls).toEqual([])
  const seen: Array<{ kind: string; skips: string[] | undefined; sectioning: number | null; rendering: number | null }> = []
  onRequest = async kind => { seen.push({ kind, skips: skips(),
    sectioning: read(s => s.getSelectedNodeVersion("page-sectioning", "p4")), rendering: read(s => s.getSelectedNodeVersion("web-rendering", "p4")) }) }
  const run = await post("stages/run", { fromStage: result.fromStage, toStage: result.toStage, restorePageIds: result.restored, pageErrorPolicy: "stop" })
  expect(run.status, await run.clone().text()).toBe(200)
  await settled()
  expect(errors).toEqual([])
  // Distinct provider roles: one real Sectioning call, then one Storyboard render.
  expect(calls).toEqual(["sectioning", "render"])
  expect(targets).toEqual(["p4_sec001"])
  // The skip is still saved during both calls: before Sectioning commits and
  // after it, while the render is pending and nothing is published.
  expect(seen).toEqual([
    { kind: "sectioning", skips: ["p2", "p4"], sectioning: null, rendering: null },
    { kind: "render", skips: ["p2", "p4"], sectioning: 1, rendering: null },
  ])
  const sectioning = PageSectioningOutput.parse(read(s => s.getLatestNodeData("page-sectioning", "p4"))!.data)
  expect(sectioning.sections.map(section => section.sectionId)).toEqual(["p4_sec001"])
  expect(versions("p4")).toBe(1)
  expect(read(s => s.getLatestNodeData("web-rendering", "p4"))!.data).toMatchObject({ sections: [{ sectionId: "p4_sec001" }] })
  // p4 is the book's only page without selected Sectioning, so the existing
  // book-level missing-fill sections only p4 here (WIRE-13 shows it is not
  // limited by restorePageIds). Only p4 rendered; its sibling skip remains.
  expect([versions("p1"), versions("p2"), versions("p3")]).toEqual([1, 1, 1])
  expect(skips()).toEqual(["p2"])
})

it("WIRE-10: protected output without selected Sectioning: the confirmed plan returns the honest prerequisite-only Sectioning range; original consent is refused on it and stale after actual Sectioning; a fresh second choice replaces it", async () => {
  await enableRealSectioning()
  // Protected manual output whose selected Sectioning is absent.
  addPage("p5", 5, false)
  read(s => { s.putNodeData("web-rendering", "p5", { source: "manual", sections: [{ sectionIndex: 0, sectionType: "text", reasoning: "manual",
    sectionId: "p5_manual", html: '<section data-section-id="p5_manual"><p>Manual p5</p></section>' }] }) })
  setSkips(["p5"])
  const initial = await idlePlan({ pageIds: ["p5"], retry: true })
  expect(initial.restored).toEqual([])
  expect(initial.storyboardProtection.pages).toEqual([expect.objectContaining({ pageId: "p5", classification: "manual", exists: true, sourceVersion: 0 })])
  const original = consentFrom(initial.storyboardProtection, "stage", ["p5"])
  const confirmed = await idlePlan({ pageIds: ["p5"], retry: true, storyboardConsent: original })
  // Honest prerequisite-only range in the existing fields; selection, snapshot,
  // receipts and the saved skip are unchanged.
  expect(confirmed.restored).toEqual(["p5"])
  expect([confirmed.fromStage, confirmed.toStage]).toEqual(["sectioning", "sectioning"])
  expect(confirmed.storyboardProtection.pages).toEqual(initial.storyboardProtection.pages)
  expect([confirmed.storyboardProtection.inputReceipt, confirmed.storyboardProtection.configurationReceipt])
    .toEqual([initial.storyboardProtection.inputReceipt, initial.storyboardProtection.configurationReceipt])
  expect(calls).toEqual([])
  expect(skips()).toEqual(["p5"])
  const manual = read(s => s.getLatestNodeData("web-rendering", "p5")), rows = nodeRows()
  const renderingRows = () => nodeRows().filter(row => (row as { node: string }).node === "web-rendering")
  const renderingBefore = renderingRows()
  // The original consent sent with the prerequisite run is refused by the
  // unchanged stages/run guard, before any work.
  const withConsent = await post("stages/run", { fromStage: confirmed.fromStage, toStage: confirmed.toStage, restorePageIds: confirmed.restored, storyboardConsent: original, pageErrorPolicy: "stop" })
  expect(withConsent.status).toBe(400)
  expect(await withConsent.text()).toContain("STORYBOARD_REQUEST_INVALID")
  expect(calls).toEqual([])
  expect(nodeRows()).toEqual(rows)
  expect(skips()).toEqual(["p5"])
  // The exact returned prerequisite range, without consent. This stands in for
  // the UI's explicit prerequisite acknowledgment (owned by the UI); HTTP tests
  // do not establish that acknowledgment. Actual Sectioning only: no render,
  // no rendering row, and the saved skip is retained throughout.
  const seen: Array<{ kind: string; skips: string[] | undefined }> = []
  onRequest = async kind => { seen.push({ kind, skips: skips() }) }
  const sectioned = await post("stages/run", { fromStage: confirmed.fromStage, toStage: confirmed.toStage, restorePageIds: confirmed.restored, pageErrorPolicy: "stop" })
  expect(sectioned.status, await sectioned.clone().text()).toBe(200)
  await settled()
  onRequest = async () => {}
  expect(errors).toEqual([])
  expect(calls).toEqual(["sectioning"])
  expect(seen).toEqual([{ kind: "sectioning", skips: ["p5"] }])
  expect(targets).toEqual([])
  expect(read(s => s.getSelectedNodeVersion("page-sectioning", "p5"))).toBe(1)
  expect(renderingRows()).toEqual(renderingBefore)
  expect(read(s => s.getLatestNodeData("web-rendering", "p5"))).toEqual(manual)
  expect(skips()).toEqual(["p5"])
  // The real prerequisite mutation invalidates the ORIGINAL consent: no remint.
  expect((await plan({ pageIds: ["p5"], retry: true, storyboardConsent: original })).status).toBe(409)
  const stale = await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", restorePageIds: ["p5"], storyboardConsent: original, pageErrorPolicy: "stop" })
  expect(stale.status).toBe(409)
  expect(await stale.text()).toContain("STORYBOARD_INPUT_CHANGED")
  expect(read(s => s.getLatestNodeData("web-rendering", "p5"))).toEqual(manual)
  expect(calls).toEqual(["sectioning"])
  // Existing contract: a fresh second plan over the post-Sectioning facts.
  calls = []
  const second = await idlePlan({ pageIds: ["p5"], retry: true })
  expect(second.restored).toEqual([])
  expect(second.storyboardProtection.pages[0]).toMatchObject({ pageId: "p5", classification: "manual", sourceVersion: 1, sectionIds: ["p5_sec001"] })
  const fresh = consentFrom(second.storyboardProtection, "stage", ["p5"])
  const reconfirmed = await idlePlan({ pageIds: ["p5"], retry: true, storyboardConsent: fresh })
  expect(reconfirmed.restored).toEqual(["p5"])
  expect([reconfirmed.fromStage, reconfirmed.toStage]).toEqual(["storyboard", "storyboard"])
  const replaced = await post("stages/run", { fromStage: reconfirmed.fromStage, toStage: reconfirmed.toStage, restorePageIds: reconfirmed.restored, storyboardConsent: fresh, pageErrorPolicy: "stop" })
  expect(replaced.status, await replaced.clone().text()).toBe(200)
  await settled()
  expect(errors).toEqual([])
  expect(calls).toEqual(["render"])
  expect(targets).toEqual(["p5_sec001"])
  expect(versions("p5")).toBe(2)
  expect(skips()).toEqual([])
})

it("WIRE-11: dynamic prompt preparation returns closures for the original selected scope; stages/run accepts the original consent plus only those closures, refuses omitted or stale ones", async () => {
  // Canonical dynamic fixture: a variable include makes the render prompt's
  // dependencies context-dependent (as in storyboard-stage-reuse's RAC-4 dynamic case).
  fs.writeFileSync(path.join(promptsDir, "render_rules.liquid"), "rules fixture")
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), `{% chat role: "user" %}{% assign chosen = 'render_rules' %}{% include chosen %} render fixture target=[{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]{% endchat %}`)
  await ordinary()
  expect(errors).toEqual([])
  for (const pageId of ["p1", "p2"]) { makeManual(pageId); changeInput(pageId) }
  setSkips(["p1", "p2"])
  calls = []; targets = []
  const initial = await idlePlan({ pageIds: ["p1", "p2"], retry: true })
  expect(initial.restored).toEqual([])
  expect(initial.storyboardProtection.contextClosures).toBeUndefined()
  const original = consentFrom(initial.storyboardProtection, "stage", ["p1"])
  const confirmed = await idlePlan({ pageIds: ["p1", "p2"], retry: true, storyboardConsent: original })
  expect(confirmed.restored).toEqual(["p1"])
  const closures = confirmed.storyboardProtection.contextClosures ?? []
  // Nonempty and only for the original selected scope (p1), never for p2.
  expect(closures.map(closure => closure.pageId)).toEqual(["p1"])
  expect(closures[0]).toMatchObject({ definition: "storyboard-context-closure-v1" })
  expect(confirmed.storyboardProtection.pages).toEqual(initial.storyboardProtection.pages)
  expect(calls).toEqual([])
  const runWith = async (consent: StoryboardConsent) => {
    errors.length = 0
    const response = await post("stages/run", { fromStage: confirmed.fromStage, toStage: confirmed.toStage, restorePageIds: confirmed.restored, storyboardConsent: consent, pageErrorPolicy: "stop" })
    const status = response.status, text = await response.text()
    if (status === 200) await settled()
    return { status, text }
  }
  const manual = read(s => s.getLatestNodeData("web-rendering", "p1"))
  // Omitted closures: the run starts, the runner's admission refuses it; nothing replaced.
  const omitted = await runWith(original)
  expect(omitted.status, omitted.text).toBe(200)
  expect(errors).toEqual([expect.objectContaining({ code: "STORYBOARD_INPUT_CHANGED" })])
  expect(read(s => s.getLatestNodeData("web-rendering", "p1"))).toEqual(manual)
  expect(skips()).toEqual(["p1", "p2"])
  // Stale closure digest (schema-valid receipt): the plan endpoint refuses it (409),
  // and stages/run admission refuses it too; no remint.
  const tampered = { ...original, contextClosures: [{ ...closures[0], closureDigest: "0".repeat(64) }] }
  expect((await plan({ pageIds: ["p1", "p2"], retry: true, storyboardConsent: tampered })).status).toBe(409)
  const staleRun = await runWith(tampered)
  expect(staleRun.status, staleRun.text).toBe(200)
  expect(errors).toEqual([expect.objectContaining({ code: "STORYBOARD_INPUT_CHANGED" })])
  expect(read(s => s.getLatestNodeData("web-rendering", "p1"))).toEqual(manual)
  expect([versions("p1"), skips()]).toEqual([2, ["p1", "p2"]])
  expect(calls).toEqual([])
  // The original consent plus ONLY the returned closures is accepted.
  const accepted = await runWith({ ...original, contextClosures: closures })
  expect(accepted.status, accepted.text).toBe(200)
  expect(errors).toEqual([])
  expect(targets).toEqual(["p1_sec001"])
  expect([versions("p1"), versions("p2")]).toEqual([3, 2])
  expect(skips()).toEqual(["p2"])
})

it("WIRE-12: a configured provider without its required credential gets the canonical conservative (work) identity from the read-only idle plan, never a fabricated current, and no provider call", async () => {
  // Isolate the environment fallbacks for the custom provider's credentials; values are never logged.
  const envKeys = ["CUSTOM_OPENAI_BASE_URL", "CUSTOM_OPENAI_API_KEY"] as const
  const saved = Object.fromEntries(envKeys.map(key => [key, process.env[key]]))
  for (const key of envKeys) delete process.env[key]
  try {
    setSkips(["p2"])
    calls = []; targets = []
    const before = nodeRows()
    const withoutCredential = async (route: string, body?: unknown) => app.request(`/books/${label}/${route}`, body === undefined ? {} :
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    // Positive control with the credential: p2 is current, no Storyboard work.
    const credentialed = await idlePlan({ pageIds: ["p2"], retry: true })
    expect(credentialed.storyboardProtection.workPageIds).toEqual([])
    // Missing credential: canonical step-status and the idle plan agree on conservative work.
    const canonical = ((await (await withoutCredential("step-status?storyboardProtection=true")).json()) as { storyboardProtection: { workPageIds: string[] } }).storyboardProtection
    expect(canonical.workPageIds).toEqual(["p1", "p2", "p3"])
    const response = await withoutCredential("stages/resume-pages", { pageIds: ["p2"], retry: true })
    const text = await response.text()
    expect(response.status, text).toBe(200)
    const missing = ResumePagesIdleResponse.parse(JSON.parse(text))
    expect(missing.storyboardProtection.workPageIds).toEqual(["p2"])
    expect(missing.storyboardProtection.workCount).toBe(1)
    expect(ids(missing.storyboardProtection.pages)).toEqual(["p2"])
    expect({ restored: missing.restored, fromStage: missing.fromStage, toStage: missing.toStage })
      .toEqual({ restored: ["p2"], fromStage: "storyboard", toStage: "storyboard" })
    // Read-only: no provider call, no row, no skip change, no run.
    expect(calls).toEqual([])
    expect(nodeRows()).toEqual(before)
    expect(skips()).toEqual(["p2"])
    expect(service.getStatus(label).active).toBeNull()
  } finally {
    for (const key of envKeys) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]
  }
})

it("WIRE-13: the prerequisite Sectioning-only run is the existing book-level missing-fill: an unrelated page lacking Sectioning is sectioned too, while the Retry selection, its snapshot and the unrelated page's rendering, evidence, cache and skip stay unchanged", async () => {
  await enableRealSectioning()
  const manualRendering = (pageId: string) => read(s => { s.putNodeData("web-rendering", pageId, { source: "manual", sections: [{ sectionIndex: 0, sectionType: "text", reasoning: "manual",
    sectionId: `${pageId}_manual`, html: `<section data-section-id="${pageId}_manual"><p>Manual ${pageId}</p></section>` }] }) })
  // p5: the original protected saved page. p6: an unrelated active page that also lacks Sectioning, with its own manual output and saved skip.
  addPage("p5", 5, false); addPage("p6", 6, false)
  manualRendering("p5"); manualRendering("p6")
  setSkips(["p5", "p6"])
  const dbAll = (sql: string, ...params: string[]) => { const db = openBookDb(path.join(root, label, `${label}.db`)); try { return db.all(sql, params) } finally { db.close() } }
  const cacheDir = path.join(root, label, ".cache")
  const cacheFiles = () => Object.fromEntries((fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir) : []).sort().map(name => [name, fs.readFileSync(path.join(cacheDir, name), "utf8")]))
  const p6Rows = () => dbAll("SELECT node, item_id, version, data FROM node_data WHERE item_id = ? AND node <> 'page-sectioning' ORDER BY node, version", "p6")
  const p6Current = () => dbAll("SELECT node, item_id, version FROM node_current WHERE item_id = ? AND node <> 'page-sectioning' ORDER BY node", "p6")
  const llmLog = () => dbAll("SELECT id, step, item_id, success, data FROM llm_log ORDER BY id") as Array<{ step: string; item_id: string }>
  // Request and confirm ONLY p5.
  const initial = await idlePlan({ pageIds: ["p5"], retry: true })
  expect(initial.restored).toEqual([])
  const original = consentFrom(initial.storyboardProtection, "stage", ["p5"])
  const confirmed = await idlePlan({ pageIds: ["p5"], retry: true, storyboardConsent: original })
  expect(confirmed.restored).toEqual(["p5"])
  expect([confirmed.fromStage, confirmed.toStage]).toEqual(["sectioning", "sectioning"])
  expect(ids(confirmed.storyboardProtection.pages)).toEqual(["p5"])
  expect(confirmed.storyboardProtection.pages).toEqual(initial.storyboardProtection.pages)
  expect(JSON.stringify(confirmed)).not.toContain('"p6"')
  expect(calls).toEqual([])
  const before = { rows: p6Rows(), current: p6Current(), log: llmLog(), cache: cacheFiles(), p5: read(s => s.getLatestNodeData("web-rendering", "p5")) }
  // Acknowledged prerequisite: the exact returned range without consent (HTTP surrogate for the UI acknowledgment).
  const sectioning = await post("stages/run", { fromStage: confirmed.fromStage, toStage: confirmed.toStage, restorePageIds: confirmed.restored, pageErrorPolicy: "stop" })
  expect(sectioning.status, await sectioning.clone().text()).toBe(200)
  await settled()
  expect(errors).toEqual([])
  // Existing book-level missing-fill: two actual Sectioning calls, pinned to pages 5 and 6; no render.
  expect(calls).toEqual(["sectioning", "sectioning"])
  expect([...sectioned].sort((a, b) => a - b)).toEqual([5, 6])
  expect(targets).toEqual([])
  expect([read(s => s.getSelectedNodeVersion("page-sectioning", "p5")), read(s => s.getSelectedNodeVersion("page-sectioning", "p6"))]).toEqual([1, 1])
  // Unrelated p6: rendering/manual rows and current pointers unchanged; skip retained.
  expect(p6Rows()).toEqual(before.rows)
  expect(p6Current()).toEqual(before.current)
  // Evidence: earlier llm_log rows unchanged; exactly the two Sectioning calls appended.
  const log = llmLog()
  expect(log.slice(0, before.log.length)).toEqual(before.log)
  expect(log.slice(before.log.length).map(row => [row.step, row.item_id]).sort()).toEqual([["page-sectioning", "p5"], ["page-sectioning", "p6"]])
  // Cache: every existing entry byte-identical; only two new entries.
  const cache = cacheFiles()
  for (const [name, content] of Object.entries(before.cache)) expect(cache[name]).toBe(content)
  expect(Object.keys(cache).length - Object.keys(before.cache).length).toBe(2)
  // The selected page stays protected with no rendering.
  expect(read(s => s.getLatestNodeData("web-rendering", "p5"))).toEqual(before.p5)
  expect([versions("p5"), versions("p6")]).toEqual([1, 1])
  expect(skips()).toEqual(["p5", "p6"])
  // Second fresh Retry choice, still scoped to p5 only.
  calls = []; sectioned = []
  const second = await idlePlan({ pageIds: ["p5"], retry: true })
  expect(second.restored).toEqual([])
  expect(ids(second.storyboardProtection.pages)).toEqual(["p5"])
  const fresh = consentFrom(second.storyboardProtection, "stage", ["p5"])
  const reconfirmed = await idlePlan({ pageIds: ["p5"], retry: true, storyboardConsent: fresh })
  expect([reconfirmed.restored, reconfirmed.fromStage, reconfirmed.toStage]).toEqual([["p5"], "storyboard", "storyboard"])
  const replaced = await post("stages/run", { fromStage: reconfirmed.fromStage, toStage: reconfirmed.toStage, restorePageIds: reconfirmed.restored, storyboardConsent: fresh, pageErrorPolicy: "stop" })
  expect(replaced.status, await replaced.clone().text()).toBe(200)
  await settled()
  expect(errors).toEqual([])
  expect(calls).toEqual(["render"])
  expect(targets).toEqual(["p5_sec001"])
  expect([versions("p5"), versions("p6")]).toEqual([2, 1])
  expect(p6Rows()).toEqual(before.rows)
  expect(skips()).toEqual(["p6"])
})
