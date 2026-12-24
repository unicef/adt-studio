import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { z } from "zod"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import { StoryboardProtectionSnapshot, type StoryboardConsent } from "@adt/types"
import type { StructuredTextRequest } from "@adt/llm"
import { createBookRoutes } from "./books.js"
import { createStageRoutes } from "./stages.js"
import { createStageRunner } from "../services/stage-runner.js"
import { createStageService } from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"

const provider = vi.hoisted(() => ({ calls: [] as string[], fail: "", published: () => {} }))
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  return { ...real, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => real.createLLMModel({ ...options,
    registry: real.createProviderRegistry().register({
      manifest: { id: "ollama", displayName: "fixture", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "fixture" }, capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
      credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "1", configurableOrigin: true }),
      createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
        const sent = JSON.stringify([request.system, request.messages])
        const id = /PAGE=(p\d+)_sec001/.exec(sent)?.[1]
        if (!id) throw new Error(`Unexpected request ${sent}`)
        provider.calls.push(id); provider.published()
        if (provider.fail === id) throw new real.AiProviderError("unsupported-capability", "Controlled provider capability refusal", { providerId: "ollama" })
        return { object: { reasoning: "fixture", content: `<div id="content"><section data-section-type="text_only" data-section-id="${id}_sec001"><p data-id="${id}_text">Words</p></section></div>` } as T, usage: { inputTokens: 1, outputTokens: 1 } }
      } }),
    }).freeze(),
  }) }
})
let root: string, prompts: string, config: string, app: Hono
let service: ReturnType<typeof createStageService>
const label = "book"
const store = () => createBookStorage(label, root)
const source = (id: string, n: number) => ({ reasoning: "source", sections: [{ sectionId: `${id}_sec001`, sectionType: "text_only", pageNumber: n, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: `${id}_text`, role: "text", text: "Words", isPruned: false }] }] })
const history = (id: string) => { const s = store(); try { return s.getAllNodeVersions("web-rendering", id) } finally { s.close() } }
const post = (route: string, body: unknown, signal?: AbortSignal) => app.request(`/books/${label}/${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal })
async function observed() { const r = await app.request(`/books/${label}/step-status?storyboardProtection=true`); expect(r.status, await r.clone().text()).toBe(200); return StoryboardProtectionSnapshot.parse((await r.json() as { storyboardProtection: unknown }).storyboardProtection) }
function consent(snapshot: ReturnType<typeof StoryboardProtectionSnapshot.parse>, ids: string[], action: StoryboardConsent["action"] = "stage"): StoryboardConsent {
  return { action, inputReceipt: snapshot.inputReceipt, configurationReceipt: snapshot.configurationReceipt, pages: snapshot.pages.filter(p => ids.includes(p.pageId)), sectionIds: [], contextClosures: snapshot.contextClosures }
}
async function prepared(original: StoryboardConsent) {
  const response = await post("storyboard-protection", { intent: { kind: "stage", priorConsent: original } })
  expect(response.status, await response.clone().text()).toBe(200)
  const snapshot = StoryboardProtectionSnapshot.parse(await response.json())
  expect(snapshot.inputReceipt).toBe(original.inputReceipt)
  expect(snapshot.pages.filter(p => original.pages.some(q => q.pageId === p.pageId))).toEqual(original.pages)
  return { ...original, contextClosures: snapshot.contextClosures }
}
async function run(storyboardConsent?: StoryboardConsent) {
  const response = await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", ...(storyboardConsent ? { storyboardConsent } : {}) })
  expect(response.status, await response.clone().text()).toBe(200)
  await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status), { timeout: 10000 })
  return service.getStatus(label).active
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "stage-consent-http-")); prompts = path.join(root, "prompts"); fs.mkdirSync(prompts)
  config = path.join(root, "config.yaml")
  fs.writeFileSync(config, "default_model: ollama:fixture\nstructure_types: {}\nrole_types: {}\nconcurrency: 1\nrender_strategies:\n  default:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      max_retries: 0\n")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), '{% chat role: "system" %}{% assign target = "detail" %}{% include target %} PAGE={{ section_id }}{% endchat %}')
  fs.writeFileSync(path.join(prompts, "detail.liquid"), "Initial held body")
  const s = store()
  for (const n of [1, 2, 3]) {
    const id = `p${n}`
    s.putExtractedPage({ pageId: id, pageNumber: n, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: id, imageId: `${id}_page`, buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
    s.putNodeData("page-sectioning", id, n === 3 ? { reasoning: "empty", sections: [] } : source(id, n))
    s.putNodeData("image-filtering", id, { images: [] })
    s.putNodeData("web-rendering", id, { ...(n === 1 ? { source: "manual" } : {}), sections: n === 3 ? [] : [{ sectionId: `${id}_sec001`, sectionIndex: 0, sectionType: "text_only", reasoning: "retained", html: `<section data-section-id="${id}_sec001">Retained</section>` }] })
  }
  s.close(); writeSectioningLifecycle(path.join(root, label), "page", true)
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus)
  service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().onError(errorHandler).route("/", createBookRoutes(root, undefined, config, undefined, undefined, prompts)).route("/", createStageRoutes(service, bus, decisions, root, prompts, "", config))
  provider.calls = []; provider.fail = ""; provider.published = () => {}
})
afterEach(async () => { service.cancelStageRun(label); await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status)); vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

it("ordinary status has no prompt capture; explicit unknown readable/no-content choices retain zero ordinary work", async () => {
  const read = vi.spyOn(fs, "readFileSync")
  const response = await app.request(`/books/${label}/step-status`)
  expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ storyboardProtection: null })
  expect(read.mock.calls.filter(([p]) => String(p).startsWith(prompts))).toEqual([])
  const snapshot = await observed()
  expect(snapshot.workCount).toBe(0)
  expect(snapshot.pages.find(p => p.pageId === "p2")).toMatchObject({ classification: "unknown", exists: true })
  expect(snapshot.pages.find(p => p.pageId === "p3")).toMatchObject({ classification: "unknown", legacyBlank: "no-content" })
  const before = [history("p1"), history("p2"), history("p3")]
  expect(await run()).toBeNull(); expect(provider.calls).toEqual([])
  expect([history("p1"), history("p2"), history("p3")]).toEqual(before)
})
it("accepts a stage intent without replacement consent without granting protected work", async () => {
  const original = await observed(), before = [history("p1"), history("p2"), history("p3")]
  const response = await post("storyboard-protection", { intent: { kind: "stage" } })
  expect(response.status, await response.clone().text()).toBe(200)
  const snapshot = StoryboardProtectionSnapshot.parse(await response.json())
  expect(snapshot.inputReceipt).toBe(original.inputReceipt); expect(snapshot.pages).toEqual(original.pages)
  expect(snapshot.workCount).toBe(0); expect(provider.calls).toEqual([])
  expect([history("p1"), history("p2"), history("p3")]).toEqual(before)
})
it.each(["p1", "p2"])("original scoped preparation and actual stage execute only selected protected %s", async id => {
  const snapshot = await observed(), original = consent(snapshot, [id]), before = [history("p1"), history("p2"), history("p3")]
  const confirmed = await prepared(original)
  expect(confirmed.contextClosures?.map(c => c.pageId)).toEqual([id]); expect(provider.calls).toEqual([])
  expect([history("p1"), history("p2"), history("p3")]).toEqual(before)
  expect(await run(confirmed)).toBeNull(); expect(provider.calls).toEqual([id])
  for (let n = 1; n <= 3; n++) {
    if (id === `p${n}`) { expect(history(id)).toHaveLength(before[n - 1].length + 1); expect(JSON.stringify(history(id).at(-1)?.data)).toContain("Words") }
    else expect(history(`p${n}`)).toEqual(before[n - 1])
  }
})
it.each(["before-prepare", "before-execution"])("stale original evidence %s refuses without silently refreshing receipts", async phase => {
  const original = consent(await observed(), ["p1"])
  const confirmed = phase === "before-execution" ? await prepared(original) : original
  const s = store(); try { s.putNodeData("web-rendering", "p1", { source: "manual", sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text_only", reasoning: "changed", html: "New manual work" }] }) } finally { s.close() }
  const before = history("p1")
  const r = phase === "before-prepare" ? await post("storyboard-protection", { intent: { kind: "stage", priorConsent: confirmed } }) : await post("stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: confirmed })
  expect(r.status).toBe(409); expect(await r.json()).not.toHaveProperty("contextClosures"); expect(provider.calls).toEqual([]); expect(history("p1")).toEqual(before)
})
it.each([false, true])("full-window layout confirmation is required and replacement remains atomic (failure=%s)", async fail => {
  const s = store(); try { for (const n of [1, 2]) { const id = `p${n}`; const v = s.putNodeData("fixed-layout-sectioning", id, { reasoning: "old", sections: [{ ...source(id, n).sections[0], sectionType: "fixed-layout-page", viewport: { width: 10, height: 20 }, placement: {} }] }); s.putNodeData("web-rendering", id, { source: n === 1 ? "manual" : "ai", renderTreeVersion: v, sections: [{ sectionId: `${id}_sec001`, sectionIndex: 0, sectionType: "fixed-layout-page", reasoning: "old", html: "Old fixed" }] }) } } finally { s.close() }
  const before = [history("p1"), history("p2"), history("p3")], snapshot = await observed()
  expect(snapshot.layoutSwitch).toBe(true)
  expect((await post("stages/run", { fromStage: "storyboard", toStage: "storyboard" })).status).toBe(409)
  expect((await post("storyboard-protection", { intent: { kind: "stage", priorConsent: consent(snapshot, ["p1"], "layout-switch") } })).status).toBe(409)
  const confirmed = await prepared(consent(snapshot, snapshot.pages.map(p => p.pageId), "layout-switch"))
  provider.fail = fail ? "p2" : ""
  provider.published = () => { expect([history("p1"), history("p2"), history("p3")]).toEqual(before) }
  const result = await run(confirmed)
  expect(result?.status ?? "complete").toBe(fail ? "failed" : "complete")
  expect(provider.calls).toEqual(["p1", "p2"])
  for (let n = 1; n <= 3; n++) {
    if (fail || n === 3) expect(history(`p${n}`)).toEqual(before[n - 1])
    else expect(history(`p${n}`)).toHaveLength(before[n - 1].length + 1)
  }
})
it("rejects malformed/unsupported intent and missing dynamic input without partial evidence", async () => {
  for (const intent of [{}, { kind: "targeted" }, { kind: "targeted", request: { pageId: "p1", origin: { kind: "assistant", scope: "page" }, sectionIds: [] } }]) expect((await post("storyboard-protection", { intent })).status).toBe(400)
  const original = consent(await observed(), ["p1"]), before = [history("p1"), history("p2"), history("p3")]
  // Targeted preparation is now a supported arm; it still uses the original
  // selected page receipt rather than acquiring replacement authority.
  const targeted = await post("storyboard-protection", { intent: { kind: "targeted", request: { pageId: "p1", origin: { kind: "page-rerender", scope: "page" }, sectionIds: [] }, priorConsent: original } })
  expect(targeted.status, await targeted.clone().text()).toBe(200)
  const evidence = StoryboardProtectionSnapshot.parse(await targeted.json())
  expect(evidence.inputReceipt).toBe(original.inputReceipt)
  expect(evidence.pages.filter(page => page.pageId === "p1")).toEqual(original.pages)
  expect(evidence.contextClosures?.map(closure => closure.pageId)).toEqual(["p1"])
  expect([history("p1"), history("p2"), history("p3")]).toEqual(before); expect(provider.calls).toEqual([])
  fs.unlinkSync(path.join(prompts, "detail.liquid"))
  const current = consent(await observed(), ["p1"])
  const r = await post("storyboard-protection", { intent: { kind: "stage", priorConsent: current } })
  expect(r.status).toBe(409); expect(await r.json()).not.toHaveProperty("contextClosures"); expect(provider.calls).toEqual([])
  expect(original.pages[0].renderingVersion).toBe(history("p1").length)
})
it("forwards cancellation to real preparation and returns no closure authority", async () => {
  const original = consent(await observed(), ["p1"]), controller = new AbortController()
  const read = fs.readFileSync; let aborted = false
  vi.spyOn(fs, "readFileSync").mockImplementation((...args) => { const result = read(...args); if (!aborted && String(args[0]) === path.join(prompts, "detail.liquid")) { aborted = true; queueMicrotask(() => controller.abort(new Error("cancelled"))) } return result })
  const before = history("p1"), r = await post("storyboard-protection", { intent: { kind: "stage", priorConsent: original } }, controller.signal)
  expect(aborted).toBe(true); expect(r.status).not.toBe(200); expect(await r.json()).not.toHaveProperty("contextClosures"); expect(history("p1")).toEqual(before); expect(provider.calls).toEqual([])
})
