import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { createBookStorage, openBookDb } from "@adt/storage"
import { readStoryboardProtection, classifyStoryboardRendering, selectStoryboardPages } from "@adt/pipeline"
import type { PageSectioningOutput, StoryboardConsent, StoryboardRenderOrigin, WebRenderingOutput } from "@adt/types"
import { createPageRoutes } from "./pages.js"
import { createStageRoutes } from "./stages.js"
import { createStageRunner } from "../services/stage-runner.js"
import { createStageService } from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"
import type { TaskExecutor, TaskService } from "../services/task-service.js"

const { renderPage } = vi.hoisted(() => ({ renderPage: vi.fn() }))
vi.mock("@adt/pipeline", async original => ({ ...await original<typeof import("@adt/pipeline")>(), renderPage, renderOrdinaryStoryboardPage: async (_state: unknown, ...args: Parameters<typeof import("@adt/pipeline")["renderPage"]>) => ({ rendering: await renderPage(...args), reused: false, retainedSectionIds: [] }) }))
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
const label = "preservation"
const store = () => createBookStorage(label, root)
const source = (id: string, n: number): PageSectioningOutput => ({ source: "ai", reasoning: "", sections: [1, 2, 3].map(i => ({ sectionId: `${id}_sec00${i}`, sectionType: "text_only", pageNumber: n, isPruned: false, nodes: [{ nodeId: `${id}_t${i}`, role: "text", text: `Text ${i}`, isPruned: false }], backgroundColor: "white", textColor: "black" })) })
const output = (id: string, n: number, text: string): WebRenderingOutput => ({ sections: source(id, n).sections.map((s, i) => ({ sectionId: s.sectionId, sectionIndex: i, sectionType: s.sectionType, reasoning: "", html: `<section data-section-id="${s.sectionId}">${text}</section>` })) })
function state() { const s = store(); try { return readStoryboardProtection(s, label, root, config, prompts) } finally { s.close() } }
function history(id: string) { const s = store(); try { return s.getAllNodeVersions("web-rendering", id) } finally { s.close() } }
function consent(action: StoryboardConsent["action"], ids: string[], sectionIds: string[] = []): StoryboardConsent {
  const snapshot = state()
  return { action, inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(p => ids.includes(p.pageId)), sectionIds }
}
const post = (route: string, body: unknown) => app.request(`/books/${label}/${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
async function merge(id: string, index: number, cross = false) {
  const current = state(), own = current.pages.find(p => p.pageId === id)!, other = cross ? current.pages[current.pages.indexOf(own) + 1] : own
  const response = await post(`pages/${id}/sections/${index}/${cross ? "merge-cross-page" : "merge"}?direction=next`, {
    baseVersion: own.sourceVersion, ...(cross ? { targetBaseVersion: other.sourceVersion } : {}),
    storyboardConsent: consent("merge", cross ? [id, other.pageId] : [id], [own.sectionIds[index], other.sectionIds[cross ? 0 : index + 1]]),
  })
  expect(response.status, await response.clone().text()).toBe(200)
  return response.json()
}
beforeEach(() => {
  fixedScheduling.pause = false; fixedScheduling.count = 0; fixedScheduling.pauseAt = 0; fixedScheduling.release = undefined
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-preservation-http-")); prompts = path.join(root, "prompts"); fs.mkdirSync(prompts)
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), "fixture prompt")
  config = path.join(root, "config.yaml"); fs.writeFileSync(config, "default_model: ollama:tinyllama\nstructure_types: {}\nrole_types: {}\nconcurrency: 1\n")
  const s = store()
  for (let n = 1; n <= 3; n++) {
    const id = `p${n}`
    s.putExtractedPage({ pageId: id, pageNumber: n, text: "Source", images: [], pageImage: { imageId: `${id}_page`, buffer: Buffer.from("fixture"), format: "png", hash: "fixture", width: 1, height: 1 } })
    s.putNodeData("page-sectioning", id, source(id, n))
    s.putNodeData("image-filtering", id, { images: [] })
    s.putNodeData("web-rendering", id, { ...output(id, n, "Retained"), ...(n === 1 ? { source: "manual" } : n === 3 ? { source: "ai" } : {}) })
  }
  s.close()
  renderPage.mockReset().mockImplementation(async ({ sectioning }: { sectioning: PageSectioningOutput }) => ({ sections: sectioning.sections.map((s, i) => ({ sectionId: s.sectionId, sectionIndex: i, sectionType: s.sectionType, reasoning: "", html: `<section data-section-id="${s.sectionId}">Generated</section>` })) }))
  bus = createBookEventBus()
  const decisions = createPageErrorDecisions(bus)
  service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().onError(errorHandler).route("/", createPageRoutes(root, prompts, undefined, config)).route("/", createStageRoutes(service, bus, decisions, root, prompts, undefined, config))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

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

it("AC-20h: SB-AC-8.3; SB-AC-8.4; SB-AC-9: cross-page merge, chained same-page merge, then continuation fills both pages from committed source", async () => {
  const before = [history("p1"), history("p2")]
  const cross = await merge("p1", 2, true)
  expect(cross.continuations).toHaveLength(2)
  const invalidated = history("p1")
  for (const instruction of [{ userInstruction: "Typed" }, { automaticInstruction: "Automatic" }]) {
    expect((await post("pages/p1/re-render", { origin: { ...cross.continuations[0].origin, ...instruction }, consent: cross.continuations[0].consent })).status).toBe(409)
    expect(history("p1")).toEqual(invalidated)
    expect(renderPage).not.toHaveBeenCalled()
  }
  const same = await merge("p1", 0)
  expect(state().pages.slice(0, 2).map(p => p.classification)).toEqual(["merge-invalidated", "merge-invalidated"])
  expect(selectStoryboardPages(state())).toEqual(["p1", "p2", "p3"])
  expect(same.continuations[0].origin).toEqual({ kind: "merge-render", scope: "page" })
  // First cross-page receipt is stale after the additional structural change.
  expect((await post("pages/re-render", { pageIds: ["p1", "p2"], requests: cross.continuations })).status).toBe(409)
  // The section-detail caller uses the single-page route for a returned page scope.
  const response = await post("pages/p1/re-render", { origin: same.continuations[0].origin, consent: same.continuations[0].consent })
  expect(response.status, await response.clone().text()).toBe(200)
  const neighbor = await post("pages/re-render", { pageIds: ["p2"], requests: [cross.continuations[1]] })
  expect(neighbor.status, await neighbor.clone().text()).toBe(200)
  for (const [i, id] of ["p1", "p2"].entries()) {
    expect(classifyStoryboardRendering(history(id).at(-1)!.data, id)).toBe("ai")
    expect(history(id).slice(0, before[i].length)).toEqual(before[i])
    expect((history(id).at(-1)!.data as WebRenderingOutput).mergeState).toBeUndefined()
  }
})

it("AC-20g: SB-AC-6.2; SB-AC-8.6: local same-page merge continuation retains imported protection and unrelated siblings", async () => {
  const s = store(); s.putNodeData("web-rendering", "p2", { ...output("p2", 2, "Imported"), imported: true }); s.close()
  const response = await merge("p2", 0)
  const request = response.continuations[0]
  const rendered = await post(`pages/p2/re-render?sectionIndex=0`, { origin: request.origin, consent: request.consent, targetSectionId: request.sectionIds[0] })
  expect(rendered.status, await rendered.clone().text()).toBe(200)
  const final = history("p2").at(-1)!.data as WebRenderingOutput
  expect(final.imported).toBe(true)
  expect(classifyStoryboardRendering(final)).toBe("unknown")
  expect(final.mergeState).toBeUndefined()
  expect(final.sections.find(s => s.sectionId === "p2_sec003")!.html).toContain("Imported")
})

it.each(["section-rerender", "activity-regenerate"] as const)("SB-AC-5; SB-AC-6.2: %s cannot replace schema-invalid saved output under section-only consent", async kind => {
  const s = store(); s.putNodeData("web-rendering", "p1", { source: "manual", sections: "damaged" }); s.close()
  const before = history("p1")
  const result = await post("pages/p1/re-render?sectionIndex=0", { origin: { kind, scope: "section" }, targetSectionId: "p1_sec001", consent: consent("section", ["p1"], ["p1_sec001"]) })
  expect(result.status).toBe(409)
  expect(renderPage).not.toHaveBeenCalled()
  expect(history("p1")).toEqual(before)
})

it("SB-AC-3; SB-AC-11: a complete project backup reopens with its actual saved classifications and history intact", async () => {
  const { exportProject } = await import("../services/export-service.js")
  const { importProject } = await import("../services/import-service.js")
  fs.writeFileSync(path.join(root, label, `${label}.pdf`), "%PDF-1.0 synthetic")
  const before = ["p1", "p2", "p3"].map(history)
  const originalConsent = consent("section", ["p1"], ["p1_sec001"])
  const exported = await exportProject(label, root)
  const bytes = Buffer.from(await new Response(exported.stream).arrayBuffer())
  const imported = await importProject(bytes, root)
  expect(imported.label).not.toBe(label)
  const reopened = createBookStorage(imported.label, root)
  try {
    expect(["p1", "p2", "p3"].map(id => reopened.getAllNodeVersions("web-rendering", id))).toEqual(before)
    expect(["p1", "p2", "p3"].map(id => classifyStoryboardRendering(reopened.getLatestNodeData("web-rendering", id)?.data, id))).toEqual(["manual", "unknown", "ai"])
    expect(fs.readFileSync(path.join(root, imported.label, "images/p1_page.png"))).toEqual(fs.readFileSync(path.join(root, label, "images/p1_page.png")))
  } finally { reopened.close() }
  const foreign = await app.request(`/books/${imported.label}/pages/p1/re-render?sectionIndex=0`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: "p1_sec001", consent: originalConsent }) })
  expect(foreign.status).toBe(409)
  expect(renderPage).not.toHaveBeenCalled()
})
it("SB-AC-3: exported-ADT projection stays imported-protected after closing and reopening storage", async () => {
  const { makeBundle, seedFromArchive } = await import("../services/adt-import/__tests__/fixtures.js")
  seedFromArchive(makeBundle(), root)
  const importedLabel = "hyena-and-raven"
  for (let reopen = 0; reopen < 2; reopen++) {
    const imported = createBookStorage(importedLabel, root)
    try {
      const rendering = imported.getLatestNodeData("web-rendering", "pg001")!.data as WebRenderingOutput
      expect(rendering.imported).toBe(true)
      expect(classifyStoryboardRendering(rendering)).toBe("unknown")
    } finally { imported.close() }
  }
})

it("SB-AC-7; SB-AC-11: generated history restore survives disposable cache removal without altering versions or referenced media", async () => {
  const s = store()
  const data = output("p1", 1, '<img data-id="p1_page" src="/api/books/preservation/images/p1_page.png" />')
  const generated = s.putNodeData("web-rendering", "p1", { ...data, source: "ai" })
  const manual = s.putNodeData("web-rendering", "p1", { ...data, source: "manual" })
  s.close()
  const before = history("p1"), asset = path.join(root, label, "images/p1_page.png"), bytes = fs.readFileSync(asset)
  const cache = path.join(root, label, ".cache")
  fs.mkdirSync(cache, { recursive: true }); fs.writeFileSync(path.join(cache, "disposable.json"), "{}"); fs.rmSync(cache, { recursive: true })
  const status = await app.request(`/books/${label}/pages/p1/storyboard-revert`)
  expect(status.status).toBe(200)
  expect(await status.json()).toEqual({ generatedVersion: generated, unavailable: null })
  const deliberate = await app.request(`/books/${label}/pages/p1/storyboard-revert?storyboardProtection=true`)
  expect(await deliberate.json()).toMatchObject({ generatedVersion: generated, protection: { pages: [expect.objectContaining({ pageId: "p1" })] } })
  const restored = await post("versions/web-rendering/p1/restore", { version: generated, baseVersion: manual, storyboardConsent: consent("restore", ["p1"]) })
  expect(restored.status, await restored.clone().text()).toBe(200)
  const reopened = store()
  try { expect(reopened.getLatestNodeData("web-rendering", "p1")).toMatchObject({ version: generated, data: { source: "ai" } }) } finally { reopened.close() }
  expect(history("p1")).toEqual(before)
  expect(fs.readFileSync(asset)).toEqual(bytes)
})

it("SB-AC-7; SB-AC-12: unsafe fixed history returns its own localizable refusal and keeps the selected pair", async () => {
  fs.appendFileSync(config, "end_page: 1\ndefault_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  const s = store(), id = "p1"
  const tree = s.putNodeData("fixed-layout-sectioning", id, { reasoning: "current", sections: [{ ...source(id, 1).sections[0], sectionType: "fixed-layout-page", viewport: { width: 1, height: 1 }, placement: {} }] })
  const unpaired = { source: "manual", sections: [{ ...output(id, 1, "Earlier manual fixed").sections[0], sectionType: "fixed-layout-page" }] }
  const old = s.putNodeData("web-rendering", id, unpaired)
  const current = s.putNodeData("web-rendering", id, { ...unpaired, renderTreeVersion: tree })
  s.close()
  const before = history(id)
  const response = await post("versions/web-rendering/p1/restore", { version: old, baseVersion: current, storyboardConsent: consent("restore", [id]) })
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ code: "STORYBOARD_RESTORE_UNSAFE" })
  expect(history(id)).toEqual(before)
  const after = store()
  try { expect(after.getSelectedNodeVersion("web-rendering", id)).toBe(current); expect(after.getSelectedNodeVersion("fixed-layout-sectioning", id)).toBe(tree) } finally { after.close() }
})


it("AC-21: AC-22e: SB-AC-5; SB-AC-6.3: absent indexed origin stays automatic while explicit user intent stays distinct", async () => {
  const { prepareStoryboardRenderRequests } = await import("../services/page-edit-service.js")
  const bound = consent("section", ["p1"], ["p1_sec001"])
  const s = store()
  const options = { label, booksDir: root, configPath: config, promptsDir: prompts, credentials: {}, pageId: "p1", sectionIndex: 0, targetSectionId: "p1_sec001", consent: bound }
  try {
    expect(prepareStoryboardRenderRequests(s, [options])[0].origin).toEqual({ kind: "automatic", scope: "section" })
    expect(prepareStoryboardRenderRequests(s, [{ ...options, origin: { kind: "section-rerender", scope: "section" } }])[0].origin).toEqual({ kind: "section-rerender", scope: "section" })
    expect(() => prepareStoryboardRenderRequests(s, [{ ...options, consent: undefined }])).toThrow(/INPUT_CHANGED/)
    expect(() => prepareStoryboardRenderRequests(s, [{ ...options, prompt: "Typed legacy prompt" }])).toThrow(/INPUT_CHANGED/)
  } finally { s.close() }
})

it.each([
  { kind: "automatic", scope: "section", userInstruction: "Rewrite it" },
  { kind: "stage", scope: "page", userInstruction: "Rewrite it" },
  { kind: "stage", scope: "page", automaticInstruction: "Carry over" },
  { kind: "unprune", scope: "section", userInstruction: "Rewrite it" },
  { kind: "unprune", scope: "section", automaticInstruction: "Carry over" },
  { kind: "merge-render", scope: "page", userInstruction: "Rewrite it" },
  { kind: "merge-render", scope: "section", automaticInstruction: "Carry over" },
  { kind: "editor", scope: "page" }, { kind: "assistant", scope: "section" },
  { kind: "automatic", scope: "page" }, { kind: "section-rerender", scope: "page" },
  { kind: "activity-regenerate", scope: "page" }, { kind: "page-rerender", scope: "section" },
  { kind: "stage", scope: "section" },
] satisfies StoryboardRenderOrigin[])("SB-AC-1; SB-AC-5; SB-AC-6.3: refuses inconsistent public rendering origin $kind/$scope before provider or history changes", async origin => {
  const section = origin.scope === "section", before = history("p1")
  const response = await post(`pages/p1/re-render${section ? "?sectionIndex=0" : ""}`, {
    origin, ...(section ? { targetSectionId: "p1_sec001" } : {}),
    consent: consent(section ? "section" : "stage", ["p1"], section ? ["p1_sec001"] : []),
  })
  expect(response.status).toBe(409)
  expect(renderPage).not.toHaveBeenCalled()
  expect(history("p1")).toEqual(before)
})

it.each([undefined, { kind: "section-rerender", scope: "section", userInstruction: "Same typed text" } satisfies StoryboardRenderOrigin])("SB-AC-5; SB-AC-6.3: nonempty legacy prompt is refused even alongside matching explicit intent", async origin => {
  const before = history("p1")
  const response = await post("pages/p1/re-render?sectionIndex=0", { prompt: "Same typed text", origin, targetSectionId: "p1_sec001", consent: consent("section", ["p1"], ["p1_sec001"]) })
  expect(response.status).toBe(409)
  expect(renderPage).not.toHaveBeenCalled()
  expect(history("p1")).toEqual(before)
})

it.each(["automatic", "section-rerender", "activity-regenerate", "page-rerender"] as const)("SB-AC-1; SB-AC-6.3: valid %s intent uses separate instruction fields and honest authorship", async kind => {
  const whole = kind === "page-rerender", automatic = kind === "automatic"
  const before = history("p3")
  const response = await post(`pages/p3/re-render${whole ? "" : "?sectionIndex=0"}`, {
    prompt: "  ", origin: { kind, scope: whole ? "page" : "section", automaticInstruction: "Carry over saved styles", ...(!automatic ? { userInstruction: "Make the explanation shorter" } : {}) },
    ...(!whole ? { targetSectionId: "p3_sec001" } : {}), consent: consent(whole ? "stage" : "section", ["p3"], whole ? [] : ["p3_sec001"]),
  })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(renderPage).toHaveBeenCalledTimes(1)
  expect(renderPage.mock.calls[0][0].userPrompt).toBe(automatic ? "Carry over saved styles" : "Carry over saved styles\n\nMake the explanation shorter")
  const latest = history("p3").at(-1)!.data as WebRenderingOutput
  expect(latest.source).toBe(automatic ? "ai" : "manual")
  if (!whole) expect(latest.sections.slice(1)).toEqual((before.at(-1)!.data as WebRenderingOutput).sections.slice(1))
})

it.each(["page-rerender", "merge-render", "editor", "automatic"] as const)("SB-AC-5; SB-AC-10.3: %s cannot borrow complete-window layout-switch authority", async kind => {
  fs.appendFileSync(config, "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  const before = ["p1", "p2", "p3"].map(history)
  const response = await post("pages/p1/re-render", { origin: { kind, scope: "page" }, consent: consent("layout-switch", ["p1", "p2", "p3"]) })
  expect(response.status).toBe(409)
  expect(renderPage).not.toHaveBeenCalled()
  expect(["p1", "p2", "p3"].map(history)).toEqual(before)
})

it.each(["legacy prompt", "ignored owner subset", "typed automatic", "duplicate pages"])("SB-AC-5: batch route refuses %s rather than dropping request intent", async kind => {
  const before = history("p1")
  const response = await post("pages/re-render", {
    pageIds: kind === "duplicate pages" ? ["p1", "p1"] : ["p1"], ...(kind === "legacy prompt" ? { prompt: "Do not silently ignore" } : {}),
    requests: [{ pageId: "p1", origin: { kind: kind === "typed automatic" ? "automatic" : "stage", scope: "page", ...(kind === "typed automatic" ? { userInstruction: "Rewrite" } : {}) }, sectionIds: kind === "ignored owner subset" ? ["p1_sec001"] : [], consent: consent("stage", ["p1"]) }],
  })
  expect(response.status).toBe(kind === "typed automatic" ? 409 : 400)
  expect(renderPage).not.toHaveBeenCalled()
  expect(history("p1")).toEqual(before)
})

it("SB-AC-7: an empty current page cannot restore an old-layout baseline after target settings change", async () => {
  const s = store()
  const baseline = s.putNodeData("web-rendering", "p1", { ...output("p1", 1, "Generated reflowable"), source: "ai" })
  const current = s.putNodeData("web-rendering", "p1", null)
  s.close()
  fs.appendFileSync(config, "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  const before = history("p1")
  const status = await app.request(`/books/${label}/pages/p1/storyboard-revert?storyboardProtection=true`)
  const result = await status.json()
  expect(result).toMatchObject({ generatedVersion: null, unavailable: "unsafe" })
  const response = await post("versions/web-rendering/p1/restore", { version: baseline, baseVersion: current, storyboardConsent: { action: "restore", inputReceipt: result.protection.inputReceipt, pages: result.protection.pages, sectionIds: [] } })
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ code: "STORYBOARD_RESTORE_UNSAFE" })
  expect(history("p1")).toEqual(before)
  const after = store(); try { expect(after.getSelectedNodeVersion("web-rendering", "p1")).toBe(current) } finally { after.close() }
})

it("SB-AC-6.8: queued missing-only fill refuses content saved after its server admission receipt", async () => {
  const s = store(), id = "p4"
  s.putExtractedPage({ pageId: id, pageNumber: 4, text: "Source", images: [], pageImage: { imageId: id + "_page", buffer: Buffer.from("fixture"), format: "png", hash: "fixture", width: 1, height: 1 } })
  s.putNodeData("page-sectioning", id, source(id, 4))
  s.putNodeData("image-filtering", id, { images: [] })
  s.close()
  let queued: TaskExecutor | undefined
  const tasks: TaskService = { submitTask(_label, _kind, _description, execute) { queued = execute; return { taskId: "held-for-admission-test" } }, getActiveTasks() { return [] } }
  const queuedApp = new Hono().onError(errorHandler).route("/", createPageRoutes(root, prompts, undefined, config, tasks))
  const submitted = await queuedApp.request(`/books/${label}/pages/${id}/re-render?sectionIndex=0`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ origin: { kind: "unprune", scope: "section" }, targetSectionId: id + "_sec001" }) })
  expect(submitted.status).toBe(200)
  expect(queued).toBeDefined()
  expect(renderPage).not.toHaveBeenCalled()
  const external = store(); external.putNodeData("web-rendering", id, { ...output(id, 4, "Saved while queued"), source: "manual" }); external.close()
  const before = history(id)
  await expect(queued!(() => {})).rejects.toThrow(/INPUT_CHANGED/)
  expect(renderPage).not.toHaveBeenCalled()
  expect(history(id)).toEqual(before)
})

it("SB-AC-6.8: a stale optional unprune receipt refuses even while output remains genuinely missing", async () => {
  const s = store(), id = "p4"
  s.putExtractedPage({ pageId: id, pageNumber: 4, text: "Source", images: [], pageImage: { imageId: id + "_page", buffer: Buffer.from("fixture"), format: "png", hash: "fixture", width: 1, height: 1 } })
  s.putNodeData("page-sectioning", id, source(id, 4))
  s.putNodeData("image-filtering", id, { images: [] }); s.close()
  const old = consent("unprune", [id], [id + "_sec001"])
  const external = store(); external.putNodeData("page-sectioning", id, { ...source(id, 4), reasoning: "Updated source version" }); external.close()
  const request = { origin: { kind: "unprune", scope: "section" }, targetSectionId: id + "_sec001" }
  expect((await post(`pages/${id}/re-render?sectionIndex=0`, { ...request, consent: old })).status).toBe(409)
  expect(renderPage).not.toHaveBeenCalled()
  expect(history(id)).toEqual([])
  const fresh = await post(`pages/${id}/re-render?sectionIndex=0`, request)
  expect(fresh.status, await fresh.clone().text()).toBe(200)
  expect(renderPage).toHaveBeenCalledTimes(1)
})

it.each(["missing", "intentional blank", "changed during render"].flatMap(kind => [false, true].map(supplied => ({ kind, supplied }))))("SB-AC-6.6; SB-AC-6.7; SB-AC-6.8: unprune $kind validates optional client receipt=$supplied and preserves actual siblings", async ({ kind, supplied }) => {
  const s = store(), id = "p4"
  s.putExtractedPage({ pageId: id, pageNumber: 4, text: "Source", images: [], pageImage: { imageId: id + "_page", buffer: Buffer.from("fixture"), format: "png", hash: "fixture", width: 1, height: 1 } })
  s.putNodeData("page-sectioning", id, source(id, 4))
  s.putNodeData("image-filtering", id, { images: [] })
  const siblings = output(id, 4, "Retained sibling").sections.slice(1)
  const prior: WebRenderingOutput = { source: "manual", sections: kind === "intentional blank" ? [{ ...output(id, 4, "").sections[0], html: "" }, ...siblings] : siblings }
  s.putNodeData("web-rendering", id, prior); s.close()
  const before = history(id)
  renderPage.mockImplementation(async ({ sectioning }: { sectioning: PageSectioningOutput }) => {
    if (kind === "changed during render") {
      const external = store()
      try { external.putNodeData("web-rendering", id, { source: "manual", sections: [{ ...output(id, 4, "Concurrent manual").sections[0] }, ...siblings] }) } finally { external.close() }
    }
    return { sections: sectioning.sections.flatMap((section, index) => section.isPruned ? [] : [{ sectionId: section.sectionId, sectionIndex: index, sectionType: section.sectionType, reasoning: "", html: `<section data-section-id="${section.sectionId}">Filled missing owner</section>` }]) }
  })
  const receipt = supplied ? consent("unprune", [id], [id + "_sec001"]) : undefined
  if (kind === "missing") {
    for (const instruction of [{ userInstruction: "Typed" }, { automaticInstruction: "Automatic" }]) {
      const invalid = await post(`pages/${id}/re-render?sectionIndex=0`, { origin: { kind: "unprune", scope: "section", ...instruction }, targetSectionId: id + "_sec001", consent: receipt })
      expect(invalid.status).toBe(409)
    }
    if (supplied) expect((await post(`pages/${id}/re-render?sectionIndex=0`, { origin: { kind: "unprune", scope: "section" }, consent: receipt })).status).toBe(409)
    expect(renderPage).not.toHaveBeenCalled()
    expect(history(id)).toEqual(before)
  }
  const response = await post(`pages/${id}/re-render?sectionIndex=0`, { origin: { kind: "unprune", scope: "section" }, targetSectionId: id + "_sec001", consent: receipt })
  expect(response.status, await response.clone().text()).toBe(kind === "missing" ? 200 : 409)
  expect(history(id).slice(0, before.length)).toEqual(before)
  const latest = history(id).at(-1)!.data as WebRenderingOutput
  expect(latest.source).toBe("manual")
  expect(latest.sections.filter(section => section.sectionId !== id + "_sec001")).toEqual(siblings)
  if (kind === "intentional blank") { expect(renderPage).not.toHaveBeenCalled(); expect(history(id)).toEqual(before) }
  else if (kind === "changed during render") expect(latest.sections[0].html).toContain("Concurrent manual")
  else {
    expect(renderPage).toHaveBeenCalledTimes(1)
    expect(latest.sections[0].html).toContain("Filled missing owner")
    expect((await post(`pages/${id}/re-render?sectionIndex=0`, { origin: { kind: "unprune", scope: "section" }, targetSectionId: id + "_sec001" })).status).toBe(409)
    expect(renderPage).toHaveBeenCalledTimes(1)
  }
})


it.each(["reflowable", "fixed"].flatMap(layout => ["historical", "restored", "sql"].map(selected => ({ layout, selected }))))("SB-AC-9: default $layout run fills $selected selected null while keeping non-null unknown/imported empties", async ({ layout, selected }) => {
  if (layout === "fixed") fs.appendFileSync(config, "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  const s = store()
  const nullVersion = s.putNodeData("web-rendering", "p1", null)
  if (selected === "restored") {
    s.putNodeData("web-rendering", "p1", { source: "manual", sections: [] })
    s.setCurrentNodeVersion("web-rendering", "p1", nullVersion)
  }
  s.putNodeData("web-rendering", "p2", { sections: [] })
  s.putNodeData("web-rendering", "p3", { source: "ai", imported: true, sections: [] })
  if (layout === "fixed") s.putNodeData("positioned-text", "p1", { drawItems: [], pageWidth: 2, pageHeight: 3, renderWidth: 4, renderHeight: 6 })
  s.close()
  if (selected === "sql") {
    const db = openBookDb(path.join(root, label, `${label}.db`))
    db.run("UPDATE node_data SET data = NULL WHERE node = 'web-rendering' AND item_id = 'p1' AND version = ?", [nullVersion])
    db.close()
  }
  const before = [history("p1"), history("p2"), history("p3")]
  const snapshot = state()
  expect(snapshot.pages.map(p => [p.pageId, p.exists])).toEqual([["p1", false], ["p2", true], ["p3", true]])
  expect(snapshot.workCount).toBe(1)
  expect(selectStoryboardPages(snapshot)).toEqual(["p1"])
  const detail = await app.request(`/books/${label}/pages/p1`)
  expect(detail.status).toBe(200)
  expect(await detail.json()).toMatchObject({ storyboardExists: false, rendering: null, versions: { rendering: selected === "sql" ? null : nullVersion } })
  const response = await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", pageErrorPolicy: "stop" })
  expect(response.status, await response.clone().text()).toBe(200)
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10_000 })
  expect(history("p1").slice(0, -1)).toEqual(before[0])
  expect(history("p1").at(-1)?.data).toMatchObject({ source: "ai", sections: expect.any(Array) })
  expect(history("p1").at(-1)?.data).not.toBeNull()
  expect(history("p2")).toEqual(before[1])
  expect(history("p3")).toEqual(before[2])
  expect(renderPage.mock.calls.map(([input]) => input.pageId)).toEqual(layout === "fixed" ? [] : ["p1"])
})

it("SB-AC-9: malformed selected rendering stays protected rather than becoming null missing work", async () => {
  const s = store()
  s.putNodeData("web-rendering", "p2", { sections: [] })
  s.putNodeData("web-rendering", "p3", { source: "manual", sections: [] })
  s.close()
  const db = openBookDb(path.join(root, label, `${label}.db`))
  db.run("UPDATE node_data SET data = ? WHERE node = 'web-rendering' AND item_id = 'p1'", ["{broken json"])
  const before = db.all("SELECT * FROM node_data WHERE node = 'web-rendering' ORDER BY item_id, version")
  db.close()
  const snapshot = state()
  expect(snapshot.pages[0]).toMatchObject({ exists: true, classification: "unknown" })
  expect(snapshot.workCount).toBe(0)
  let outcome: string | undefined
  const dispose = bus.addListener(label, event => { if (["stage-run-complete", "stage-run-error", "stage-run-cancelled"].includes(event.type)) outcome = event.type })
  try {
    const response = await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", pageErrorPolicy: "stop" })
    expect(response.status, await response.clone().text()).toBe(200)
    await vi.waitFor(() => expect(outcome).toBeDefined(), { timeout: 10_000 })
    expect(outcome).toBe("stage-run-complete")
  } finally { dispose() }
  expect(renderPage).not.toHaveBeenCalled()
  const after = openBookDb(path.join(root, label, `${label}.db`))
  try { expect(after.all("SELECT * FROM node_data WHERE node = 'web-rendering' ORDER BY item_id, version")).toEqual(before) }
  finally { after.close() }
})


it.each(["null", "absent"].flatMap(missing => ["automatic", "unprune", "typed"].map(action => ({ missing, action }))))("SB-AC-6.6; SB-AC-9: $action fill from $missing output stays scoped and does not strand remaining content unless deliberately manual", async ({ missing, action }) => {
  const s = store(), id = "p4"
  s.putExtractedPage({ pageId: id, pageNumber: 4, text: "Source", images: [], pageImage: { imageId: id + "_page", buffer: Buffer.from("fixture"), format: "png", hash: "fixture", width: 1, height: 1 } })
  s.putNodeData("page-sectioning", id, source(id, 4))
  s.putNodeData("image-filtering", id, { images: [] })
  if (missing === "null") s.putNodeData("web-rendering", id, null)
  s.putNodeData("web-rendering", "p3", { source: "manual", sections: [] })
  s.close()
  const prior = history(id), neighbors = [history("p1"), history("p2"), history("p3")]
  renderPage.mockImplementation(async ({ sectioning }: { sectioning: PageSectioningOutput }) => ({ sections: sectioning.sections.flatMap((section, index) => section.isPruned ? [] : [{ sectionId: section.sectionId, sectionIndex: index, sectionType: section.sectionType, reasoning: "", html: `<section data-section-id="${section.sectionId}">Generated owner</section>` }]) }))
  const request = action === "unprune"
    ? { origin: { kind: "unprune", scope: "section" }, targetSectionId: id + "_sec001" }
    : { ...(action === "typed" ? { origin: { kind: "section-rerender", scope: "section", userInstruction: "My wording" } } : {}), targetSectionId: id + "_sec001", consent: consent("section", [id], [id + "_sec001"]) }
  const response = await post(`pages/${id}/re-render?sectionIndex=0`, request)
  expect(response.status, await response.clone().text()).toBe(200)
  const partialHistory = history(id), partial = partialHistory.at(-1)!.data as WebRenderingOutput
  expect(partialHistory.slice(0, -1)).toEqual(prior)
  expect(partial.source).toBe(action === "typed" ? "manual" : "ai")
  expect(partial.sections.map(section => section.sectionId)).toEqual([id + "_sec001"])
  expect(renderPage).toHaveBeenCalledTimes(1)
  expect(selectStoryboardPages(state())).toEqual(action === "typed" ? [] : [id])
  const run = await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", pageErrorPolicy: "stop" })
  expect(run.status, await run.clone().text()).toBe(200)
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10_000 })
  expect([history("p1"), history("p2"), history("p3")]).toEqual(neighbors)
  if (action === "typed") {
    expect(history(id)).toEqual(partialHistory)
    expect(renderPage).toHaveBeenCalledTimes(1)
  } else {
    expect(history(id).slice(0, -1)).toEqual(partialHistory)
    expect((history(id).at(-1)!.data as WebRenderingOutput).sections.map(section => section.sectionId)).toEqual(source(id, 4).sections.map(section => section.sectionId))
    expect(renderPage).toHaveBeenCalledTimes(2)
  }
})


it.each([{ legacy: false, allPruned: false }, { legacy: true, allPruned: false }, { legacy: false, allPruned: true }])("SB-AC-6.6; SB-AC-6.10: prune, ordinary rerun, unprune fills selected missing owner despite old HTML (legacy=$legacy allPruned=$allPruned)", async ({ legacy, allPruned }) => {
  const id = "p3"
  if (legacy) {
    const s = store()
    s.putNodeData("web-rendering", id, { source: "ai", sections: output(id, 3, "Historical ownerless").sections.map(({ sectionId: _id, ...section }) => ({ ...section, html: "<section>Historical</section>" })) })
    s.close()
  }
  const initial = history(id)
  const save = (tree: PageSectioningOutput, baseVersion: number) => app.request(`/books/${label}/pages/${id}/storyboard`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sectioning: tree, baseVersion, renderingInSync: true }) })
  const pruned = source(id, 3)
  pruned.sections.forEach((section, i) => { section.isPruned = allPruned || i === 1 })
  expect((await save(pruned, 1)).status).toBe(200)
  renderPage.mockImplementation(async ({ sectioning }: { sectioning: PageSectioningOutput }) => ({ sections: sectioning.sections.flatMap((section, index) => section.isPruned ? [] : [{ sectionId: section.sectionId, sectionIndex: index, sectionType: section.sectionType, reasoning: "", html: `<section data-section-id="${section.sectionId}">Generated ${section.sectionId}</section>` }]) }))
  expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", pageErrorPolicy: "stop" })).status).toBe(200)
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10_000 })
  const selected = history(id).at(-1)!.data as WebRenderingOutput
  expect(selected.sections.map(s => s.sectionId)).toEqual(allPruned ? [] : ["p3_sec001", "p3_sec003"])
  expect(selected.source).toBe("ai")
  const unpruned = structuredClone(pruned)
  unpruned.sections[1].isPruned = false
  expect((await save(unpruned, state().pages.find(p => p.pageId === id)!.sourceVersion)).status).toBe(200)
  const beforeFill = history(id)
  renderPage.mockClear()
  const response = await post(`pages/${id}/re-render?sectionIndex=1`, { origin: { kind: "unprune", scope: "section" }, targetSectionId: "p3_sec002" })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(renderPage).toHaveBeenCalledTimes(1)
  const final = history(id).at(-1)!.data as WebRenderingOutput
  expect(final.sections.find(s => s.sectionId === "p3_sec002")!.html).toContain("Generated p3_sec002")
  expect(final.sections.filter(s => s.sectionId !== "p3_sec002")).toEqual(selected.sections)
  expect(final.source).toBe(selected.source)
  expect(history(id).slice(0, beforeFill.length)).toEqual(beforeFill)
  expect(history(id).slice(0, initial.length)).toEqual(initial)
})

it("SB-AC-5; SB-AC-7: restore without storyboardConsent refuses before changing the selected output or history", async () => {
  const s = store()
  const generated = s.putNodeData("web-rendering", "p1", { ...output("p1", 1, "Generated"), source: "ai" })
  const manual = s.putNodeData("web-rendering", "p1", { ...output("p1", 1, "Manual"), source: "manual" })
  s.close()
  const before = history("p1")
  const response = await post("versions/web-rendering/p1/restore", { version: generated, baseVersion: manual })
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ error: expect.stringContaining("STORYBOARD_INPUT_CHANGED") })
  const reopened = store()
  try { expect(reopened.getSelectedNodeVersion("web-rendering", "p1")).toBe(manual) } finally { reopened.close() }
  expect(history("p1")).toEqual(before)
})

it.each([false, true].flatMap(cross => ["baseVersion", "storyboardConsent"].map(field => ({ cross, field }))))("SB-AC-5: $cross merge names missing $field without mutating output", async ({ cross, field }) => {
  const before = [history("p1"), history("p2")]
  const payload: Record<string, unknown> = { baseVersion: 1, targetBaseVersion: 1, storyboardConsent: consent("merge", cross ? ["p1", "p2"] : ["p1"], cross ? ["p1_sec003", "p2_sec001"] : ["p1_sec001", "p1_sec002"]) }
  delete payload[field]
  const response = await post(`pages/p1/sections/${cross ? 2 : 0}/${cross ? "merge-cross-page" : "merge"}?direction=next`, payload)
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({ error: expect.stringContaining(field) })
  expect([history("p1"), history("p2")]).toEqual(before)
})

it.each(["ownerless", "duplicate", "malformed", "blank", "manual page blank", "unknown page blank", "imported AI page blank"])("SB-AC-6.7: selected %s output refuses unprune without provider or history changes", async kind => {
  const s = store()
  const sibling = output("p3", 3, "Retained").sections[0]
  const sections = kind === "ownerless" ? [{ ...sibling, sectionId: undefined, html: "<section>Unowned</section>" }]
    : kind === "duplicate" ? [sibling, sibling]
    : kind === "blank" ? [sibling, { ...output("p3", 3, "").sections[1], html: "" }] : []
  s.putNodeData("web-rendering", "p3", kind === "malformed" ? { invalid: true } : { source: kind === "unknown page blank" ? undefined : kind === "imported AI page blank" ? "ai" : "manual", ...(kind === "imported AI page blank" ? { imported: true } : {}), sections })
  s.close()
  const before = history("p3")
  const response = await post("pages/p3/re-render?sectionIndex=1", { origin: { kind: "unprune", scope: "section" }, targetSectionId: "p3_sec002" })
  expect(response.status).toBe(409)
  expect(renderPage).not.toHaveBeenCalled()
  expect(history("p3")).toEqual(before)
})

it.each(["p1", "p2"])("SB-AC-3; SB-AC-4: explicit skipped-page retry admits %s only with frozen replacement consent and retains siblings", async id => {
  const s = store(); s.putNodeData("page-skips", "book", { pageIds: [id] }); s.close()
  const before = [history("p1"), history("p2"), history("p3")]
  const plan = await post("stages/resume-pages", { pageIds: [id] })
  expect(plan.status).toBe(200)
  const retry = await plan.json()
  const response = await post("stages/run", { fromStage: retry.fromStage, toStage: retry.toStage, restorePageIds: retry.restored, storyboardConsent: consent("stage", [id]) })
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
    const status = await (await app.request(`/books/${label}/step-status`)).json()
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
  let firstAttempts = 0
  renderPage.mockImplementation(async ({ pageId }, _strategy, _models, _templates, _visual, { signal }) => {
    if (pageId === "p1" && ++firstAttempts === 1) await new Promise<void>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }))
    if (pageId === "p3") await held
    return output(pageId, Number(pageId.slice(1)), "Retried")
  })
  const before = history("p1"), neighbor = history("p2")
  try {
    expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: consent("stage", ["p1"]) })).status).toBe(200)
    await vi.waitFor(() => expect(renderPage).toHaveBeenCalledTimes(2))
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
    expect((await (await app.request(`/books/${label}/step-status`)).json()).skippedPages).not.toContain("p1")
    const s = store(); try { expect((s.getLatestNodeData("page-skips", "book")?.data as { pageIds: string[] } | undefined)?.pageIds ?? []).not.toContain("p1") } finally { s.close() }
  } finally { release(); await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10_000 }) }
  expect(history("p1")).toHaveLength(before.length + 1); expect(history("p2")).toEqual(sibling)
  expect(renderPage).toHaveBeenCalledTimes(2)
  expect((await (await app.request(`/books/${label}/step-status`)).json()).skippedPages).not.toContain("p1")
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
      const status = await (await app.request(`/books/${label}/step-status`)).json()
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
      expect((await (await app.request(`/books/${label}/step-status`)).json()).skippedPages).not.toContain(skipped)
    }
  } finally {
    fixedScheduling.pause = false; fixedScheduling.pauseAt = 0
    fixedScheduling.release?.()
    await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status), { timeout: 10_000 })
    off()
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
  expect((await (await app.request(`/books/${label}/step-status`)).json()).skippedPages).toEqual(retainsSkip ? [skipped] : [])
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
  expect((await (await app.request(`/books/${label}/step-status`)).json()).skippedPages).toEqual(skipAgain ? ["p3"] : [])
})
