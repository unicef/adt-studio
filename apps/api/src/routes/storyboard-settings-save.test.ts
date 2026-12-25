import { observeStoryboardProtection, readStoryboardGenerationPlan } from "@adt/pipeline"
import { storyboardInputSources } from "../services/storyboard-input-sources.js"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { z } from "zod"
import { Hono } from "hono"
import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { createBookStorage, writeSectioningLifecycle, ownsBookWriter } from "@adt/storage"
import { BookConfigSaveReceipt, StoryboardSettingsPreview, StoryboardProtectionSnapshot, type StoryboardSettingsDraft, type StoryboardSettingsConfirmation } from "@adt/types"
import type { StructuredTextRequest } from "@adt/llm"
import { createBookRoutes } from "./books.js"
import { createStageRoutes } from "./stages.js"
import { createStageRunner } from "../services/stage-runner.js"
import { createStageService } from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"
const provider = vi.hoisted(() => ({ pages: [] as string[] }))
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  return { ...real, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => real.createLLMModel({ ...options,
    registry: real.createProviderRegistry().register({ manifest: { id: "ollama", displayName: "fixture", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "fixture" }, capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } }, credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "1", configurableOrigin: true }), createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
      const pageId = /PAGE=(p\d+)_sec001/.exec(JSON.stringify([request.system, request.messages]))?.[1]
      if (!pageId) throw new real.AiProviderError("unsupported-capability", "Unexpected fixture request")
      provider.pages.push(pageId)
      return { object: { reasoning: "fixture", content: `<div id="content"><section data-section-type="text_only" data-section-id="${pageId}_sec001"><p data-id="${pageId}_text">Words</p></section></div>` } as T, usage: { inputTokens: 1, outputTokens: 1 } }
    } }) }).freeze(),
  }) }
})
let root: string, prompts: string, configPath: string, app: Hono, service: ReturnType<typeof createStageService>
const label = "book", base = { default_model: "ollama:fixture" }
const bookDir = () => path.join(root, label)
const store = () => createBookStorage(label, root)
const history = (id = "p1") => { const s = store(); try { return s.getAllNodeVersions("web-rendering", id) } finally { s.close() } }
const body = (dynamic: boolean) => `{% chat role: "system" %}${dynamic ? '{% assign selected = "detail" %}{% include selected %}' : "Changed"} PAGE={{ section_id }}{% endchat %}`
const draft = (dynamic = true): StoryboardSettingsDraft => ({ config: { ...base }, prompts: [{ name: "web_generation_html", modelId: null, content: body(dynamic) }], templates: [] })
const request = (method: string, suffix: string, value: unknown, signal?: AbortSignal) => app.request(`/books/${label}/${suffix}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(value), signal })
async function preview(input: StoryboardSettingsDraft, confirmation?: StoryboardSettingsConfirmation) {
  const r = await request("POST", "storyboard-protection", { config: input.config, storyboardSettingsDraft: input, ...(confirmation ? { storyboardSettingsConfirmation: confirmation } : {}) })
  expect(r.status, await r.clone().text()).toBe(200); return StoryboardSettingsPreview.parse(await r.json())
}
async function selected(input: StoryboardSettingsDraft) {
  const p = await preview(input)
  const c: StoryboardSettingsConfirmation = { kind: p.protection.layoutSwitch ? "layout-switch" : "stage", beforeInputReceipt: p.beforeInputReceipt, configurationReceipt: p.protection.configurationReceipt, draftReceipt: p.draftReceipt, prospectiveEffectiveInputsDigest: p.prospectiveEffectiveInputsDigest, pages: p.protection.pages,
    replacement: { action: p.protection.layoutSwitch ? "layout-switch" : "stage", inputReceipt: p.protection.inputReceipt, configurationReceipt: p.protection.configurationReceipt, pages: p.protection.layoutSwitch ? p.protection.pages : p.protection.pages.filter(p => p.pageId === "p1"), sectionIds: [] } }
  const final = await preview(input, c); c.replacement!.contextClosures = final.protection.contextClosures
  return c
}
const save = (input: StoryboardSettingsDraft, confirmation?: StoryboardSettingsConfirmation, signal?: AbortSignal) => request("PUT", "config", { config: input.config, includeEffectiveConfig: true, storyboardSettingsDraft: input, ...(confirmation ? { storyboardSettingsConfirmation: confirmation } : {}) }, signal)
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "settings-aggregate-http-")); prompts = path.join(root, "prompts"); fs.mkdirSync(prompts); fs.mkdirSync(path.join(root, "templates"))
  configPath = path.join(root, "config.yaml"); fs.writeFileSync(configPath, "default_model: ollama:fixture\nstructure_types: {}\nrole_types: {}\nconcurrency: 1\n")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), '{% chat role: "system" %}Original PAGE={{ section_id }}{% endchat %}')
  fs.writeFileSync(path.join(prompts, "detail.liquid"), "Held detail")
  fs.writeFileSync(path.join(root, "templates", "page.liquid"), "Original template")
  const s = store()
  for (const n of [1, 2]) { const id = `p${n}`; s.putExtractedPage({ pageId: id, pageNumber: n, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: id, imageId: `${id}_page`, buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } }); s.putNodeData("page-sectioning", id, { reasoning: "source", sections: [{ sectionId: `${id}_sec001`, sectionType: "text_only", pageNumber: n, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: `${id}_text`, role: "text", text: "Words", isPruned: false }] }] }); s.putNodeData("positioned-text", id, { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }); s.putNodeData("image-filtering", id, { images: [] }); s.putNodeData("web-rendering", id, { source: "manual", sections: [{ sectionId: `${id}_sec001`, sectionIndex: 0, sectionType: "text_only", reasoning: "old", html: "Retained" }] }) }
  s.close(); writeSectioningLifecycle(bookDir(), "page", true)
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus); service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().onError(errorHandler).route("/", createBookRoutes(root, undefined, configPath, undefined, undefined, prompts)).route("/", createStageRoutes(service, bus, decisions, root, prompts, "", configPath)); provider.pages = []
})
afterEach(async () => { service.cancelStageRun(label); await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status)); vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

it.each([false, true])("SB-AC-10.5: prospective selected static/dynamic Save bridges only declared entry then executes exact ready scope (dynamic=%s)", async dynamic => {
  const input = draft(dynamic), confirmation = await selected(input), sibling = history("p2"), old = history()
  expect(fs.existsSync(path.join(bookDir(), "prompts"))).toBe(false); expect(provider.pages).toEqual([])
  const read = fs.readFileSync, write = fs.writeFileSync; let observedPreparation = false, observedWrite = false
  vi.spyOn(fs, "readFileSync").mockImplementation((...args) => { if (String(args[0]).includes("detail.liquid")) { expect(ownsBookWriter(bookDir())).toBe(true); observedPreparation = true } return read(...args) })
  vi.spyOn(fs, "writeFileSync").mockImplementation((...args) => { if (String(args[0]).startsWith(bookDir())) { expect(ownsBookWriter(bookDir())).toBe(true); observedWrite = true } return write(...args) })
  const r = await save(input, confirmation); expect(r.status, await r.clone().text()).toBe(200)
  const ack = BookConfigSaveReceipt.parse(await r.json()); expect(ack).toMatchObject({ storyboardSettingsDigest: confirmation.prospectiveEffectiveInputsDigest, storyboardContextTransition: { status: "ready", consent: { pages: [{ pageId: "p1" }] } } })
  expect(observedWrite).toBe(true); if (dynamic) expect(observedPreparation).toBe(true)
  expect(history()).toEqual(old); expect(history("p2")).toEqual(sibling); expect(provider.pages).toEqual([])
  if (!("storyboardContextTransition" in ack) || ack.storyboardContextTransition?.status !== "ready") throw new Error("Expected ready")
  const run = await request("POST", "stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: ack.storyboardContextTransition.consent }); expect(run.status).toBe(200)
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10000 }); expect(provider.pages).toEqual(["p1"]); expect(history()).toHaveLength(old.length + 1); expect(history("p2")).toEqual(sibling)
})
it("separates current saved A→B from identical target C and refuses stale beforeInputReceipt before writes", async () => {
  const input = { ...draft(false), config: { default_model: "ollama:target-c" } }, confirmation = await selected(input), prior = await preview(input)
  fs.writeFileSync(path.join(bookDir(), "config.yaml"), "default_model: ollama:saved-b\n")
  const changed = await preview(input)
  expect(changed.protection.inputReceipt).toBe(prior.protection.inputReceipt); expect(changed.beforeInputReceipt).not.toBe(prior.beforeInputReceipt)
  const r = await save(input, confirmation); expect(r.status).toBe(409); expect(fs.existsSync(path.join(bookDir(), "prompts"))).toBe(false); expect(provider.pages).toEqual([])
})
it("normalizes both configuration copies through the ordinary Save schema", async () => {
  const input = draft(false)
  const r = await request("POST", "storyboard-protection", { config: { default_model: "OLLAMA:fixture" }, storyboardSettingsDraft: input })
  expect(r.status, await r.clone().text()).toBe(200)
  expect(StoryboardSettingsPreview.parse(await r.json()).draftReceipt).toBe((await preview(input)).draftReceipt)
})
it.each(["mixed-post", "config-mismatch", "confirmation-without-draft", "legacy-and-confirmation", "invalid-model", "conflicting-duplicate"])("refuses %s before any aggregate write", async kind => {
  const input = draft(false), confirmation = await selected(input)
  const r = kind === "mixed-post" ? await request("POST", "storyboard-protection", { intent: { kind: "stage" }, config: input.config, storyboardSettingsDraft: input })
    : kind === "config-mismatch" ? await request("POST", "storyboard-protection", { config: { default_model: "ollama:other" }, storyboardSettingsDraft: input })
    : kind === "confirmation-without-draft" ? await request("PUT", "config", { config: input.config, includeEffectiveConfig: true, storyboardSettingsConfirmation: confirmation })
    : kind === "legacy-and-confirmation" ? await request("PUT", "config", { config: input.config, includeEffectiveConfig: true, storyboardSettingsDraft: input, storyboardSettingsConfirmation: confirmation, storyboardConsent: confirmation.replacement })
    : kind === "invalid-model" ? await save({ ...input, prompts: [{ ...input.prompts[0], modelId: "../escape" }] })
    : await save({ ...input, prompts: [...input.prompts, { ...input.prompts[0], content: "conflicting duplicate" }] })
  expect(r.status).toBe(kind === "conflicting-duplicate" ? 409 : 400); expect(fs.existsSync(path.join(bookDir(), "prompts"))).toBe(false); expect(fs.existsSync(path.join(bookDir(), "config.yaml"))).toBe(false); expect(provider.pages).toEqual([])
})
it("preserves plain Save without context evaluation and saves an irrelevant static draft", async () => {
  fs.writeFileSync(path.join(prompts, "unused.liquid"), "unused")
  const input = { config: { ...base }, prompts: [{ name: "unused", modelId: null, content: "new unused" }], templates: [] }
  const observed = await preview(input), bare = await preview({ ...input, prompts: [] })
  expect(observed.prospectiveEffectiveInputsDigest).toBe(bare.prospectiveEffectiveInputsDigest)
  const r = await save(input); expect(r.status, await r.clone().text()).toBe(200); const ack = BookConfigSaveReceipt.parse(await r.json())
  expect(ack).not.toHaveProperty("storyboardContextTransition"); expect(fs.existsSync(path.join(bookDir(), "prompts", ".versions", "unused", ".current"))).toBe(true); expect(provider.pages).toEqual([])
})
it.each(["readback", "protection", "dependency", "cancel"])("acknowledges completed config Save without authority after %s failure", async failure => {
  const input = draft(true), confirmation = await selected(input), controller = new AbortController(); let saved = false
  const rename = fs.renameSync, read = fs.readFileSync
  vi.spyOn(fs, "renameSync").mockImplementation((...args) => { const result = rename(...args); if (String(args[1]) === path.join(bookDir(), "config.yaml")) { saved = true; if (failure === "dependency") writeDetail(); if (failure === "cancel") controller.abort(new Error("cancel after Save")) } return result })
  function writeDetail() { fs.writeFileSync(path.join(prompts, "detail.liquid"), "Changed dependency after Save") }
  vi.spyOn(fs, "readFileSync").mockImplementation((...args) => { if (saved && (failure === "readback" && String(args[0]) === path.join(bookDir(), "config.yaml") || failure === "protection" && String(args[0]) === path.join(prompts, "detail.liquid"))) throw Object.assign(new Error("controlled read failure"), { code: "EACCES" }); return read(...args) })
  const r = await save(input, confirmation, controller.signal); expect(r.status, await r.clone().text()).toBe(200); expect(saved).toBe(true)
  const ack = BookConfigSaveReceipt.parse(await r.json())
  if (failure === "readback") expect(ack).toEqual({ savedState: "unavailable" })
  else if (failure === "protection" || failure === "cancel") { expect(ack).toMatchObject({ storyboardProtectionUnavailable: true }); expect(ack).not.toHaveProperty("storyboardContextTransition") }
  else { expect(ack).toHaveProperty("activeConfig"); expect(ack).toHaveProperty("storyboardContextTransition"); expect((ack as { storyboardContextTransition?: { status: string } }).storyboardContextTransition?.status).not.toBe("ready") }
  expect(JSON.stringify(ack)).not.toContain('"consent"'); expect(provider.pages).toEqual([])
})
it.each(["content", "config"])("partial %s write failure before completed config Save is an error, never a saved-config receipt", async failure => {
  const input = { ...draft(false), templates: [{ name: "page", content: "new template" }] }, confirmation = await selected(input)
  const write = fs.writeFileSync, rename = fs.renameSync
  if (failure === "content") vi.spyOn(fs, "writeFileSync").mockImplementation((...args) => { if (String(args[0]) === path.join(bookDir(), "templates", "page.liquid")) throw Object.assign(new Error("Controlled partial content failure"), { code: "EACCES" }); return write(...args) })
  else vi.spyOn(fs, "renameSync").mockImplementation((...args) => { if (String(args[1]) === path.join(bookDir(), "config.yaml")) throw Object.assign(new Error("Controlled config failure"), { code: "EACCES" }); return rename(...args) })
  const r = await save(input, confirmation); expect(r.status).toBeGreaterThanOrEqual(400); const result = await r.json(); expect(result).not.toHaveProperty("savedState"); expect(result).not.toHaveProperty("activeConfig"); expect(result).not.toHaveProperty("storyboardContextTransition")
  expect(fs.existsSync(path.join(bookDir(), "prompts", ".versions", "web_generation_html", ".current"))).toBe(true); expect(fs.existsSync(path.join(bookDir(), "config.yaml"))).toBe(false); expect(provider.pages).toEqual([])
})
it("cancellation during final evaluated preparation writes none of the aggregate draft", async () => {
  const input = draft(true), confirmation = await selected(input), controller = new AbortController(); const read = fs.readFileSync; let aborted = false
  vi.spyOn(fs, "readFileSync").mockImplementation((...args) => { const result = read(...args); if (!aborted && String(args[0]) === path.join(prompts, "detail.liquid")) { aborted = true; queueMicrotask(() => controller.abort(new Error("before write"))) } return result })
  const r = await save(input, confirmation, controller.signal); expect(aborted).toBe(true); expect(r.status).not.toBe(200); expect(fs.existsSync(path.join(bookDir(), "prompts"))).toBe(false); expect(fs.existsSync(path.join(bookDir(), "config.yaml"))).toBe(false); expect(provider.pages).toEqual([])
})

it.each(["target", "draft", "page-during-prepare", "dependency-during-prepare", "earlier-absence-after-save"])("original confirmation cannot silently advance across %s drift", async mode => {
  const input = draft(true), confirmation = await selected(input), old = history()
  let submitted = input
  if (mode === "target") submitted = { ...input, config: { default_model: "ollama:new-target" } }
  if (mode === "draft") submitted = { ...input, prompts: [{ ...input.prompts[0], content: body(false) }] }
  if (mode === "page-during-prepare" || mode === "dependency-during-prepare") {
    const read = fs.readFileSync; let changed = false
    vi.spyOn(fs, "readFileSync").mockImplementation((...args) => { const result = read(...args); if (!changed && String(args[0]) === path.join(prompts, "detail.liquid")) { changed = true; queueMicrotask(() => {
      if (mode === "dependency-during-prepare") fs.writeFileSync(path.join(prompts, "detail.liquid"), "Changed during preparation")
      else { const s = store(); try { const row = s.getLatestNodeData("page-sectioning", "p1")!; s.putNodeData("page-sectioning", "p1", { ...(row.data as object), reasoning: "Changed after original selection" }) } finally { s.close() } }
    }) } return result })
  }
  if (mode === "earlier-absence-after-save") {
    const rename = fs.renameSync
    vi.spyOn(fs, "renameSync").mockImplementation((...args) => { const result = rename(...args); if (String(args[1]) === path.join(bookDir(), "config.yaml")) fs.writeFileSync(path.join(bookDir(), "prompts", "detail.liquid"), "Unexpected earlier fallback with identical top-level prompt") ; return result })
  }
  const r = await save(submitted, confirmation)
  if (mode === "earlier-absence-after-save") {
    expect(r.status).toBe(200); const ack = BookConfigSaveReceipt.parse(await r.json()); expect(JSON.stringify(ack)).not.toContain('"consent"'); expect(ack).toHaveProperty("activeConfig")
  } else { expect(r.status).toBe(409); expect(fs.existsSync(path.join(bookDir(), "prompts"))).toBe(false); expect(fs.existsSync(path.join(bookDir(), "config.yaml"))).toBe(false) }
  expect(history()).toEqual(old); expect(provider.pages).toEqual([])
})
it("no replacement selected with ordinary AI work saves without manufacturing ready or empty consent", async () => {
  const s = store(); try { for (const id of ["p1", "p2"]) { const row = s.getLatestNodeData("web-rendering", id)!; s.putNodeData("web-rendering", id, { ...(row.data as object), source: "ai" }) } } finally { s.close() }
  const input = draft(false), p = await preview(input)
  expect(p.plan.workCount).toBe(2)
  const c: StoryboardSettingsConfirmation = { kind: "stage", beforeInputReceipt: p.beforeInputReceipt, configurationReceipt: p.protection.configurationReceipt, draftReceipt: p.draftReceipt, prospectiveEffectiveInputsDigest: p.prospectiveEffectiveInputsDigest, pages: p.protection.pages }
  const r = await save(input, c); expect(r.status, await r.clone().text()).toBe(200); const ack = BookConfigSaveReceipt.parse(await r.json())
  expect(ack).not.toHaveProperty("storyboardContextTransition"); expect(provider.pages).toEqual([])
  expect((await request("POST", "stages/run", { fromStage: "storyboard", toStage: "storyboard" })).status).toBe(200)
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10000 }); expect(provider.pages).toEqual(["p1", "p2"])
})
it("aggregate plain Save refuses a newly unsafe layout before any declared content write", async () => {
  const input = { ...draft(false), config: { ...base, default_render_strategy: "fixed", render_strategies: { fixed: { render_type: "fixed_layout" } } } }
  const p = await preview(input); expect(p.protection.layoutSwitch).toBe(true)
  const r = await save(input); expect(r.status).toBe(409); expect(await r.json()).toMatchObject({ error: expect.stringContaining("Save & Re-run") }); expect(fs.existsSync(path.join(bookDir(), "prompts"))).toBe(false); expect(fs.existsSync(path.join(bookDir(), "config.yaml"))).toBe(false)
})
it("plain Save may retain an already saved pending layout and fixed confirmation needs no LLM evaluation", async () => {
  const fixed = { ...base, default_render_strategy: "fixed", render_strategies: { fixed: { render_type: "fixed_layout" } } }
  fs.writeFileSync(path.join(bookDir(), "config.yaml"), JSON.stringify(fixed))
  const input = { config: fixed, prompts: [], templates: [] }
  expect((await preview(input)).protection.layoutSwitch).toBe(true)
  const r = await save(input); expect(r.status, await r.clone().text()).toBe(200)
  const confirmed = await selected(input); expect(confirmed.replacement?.contextClosures ?? []).toEqual([])
  const result = await save(input, confirmed); expect(result.status, await result.clone().text()).toBe(200)
  expect(BookConfigSaveReceipt.parse(await result.json())).toMatchObject({ storyboardContextTransition: { status: "ready", consent: { action: "layout-switch" } } }); expect(provider.pages).toEqual([])
})
it("all-no-content first-layout preference remains ordinary no-work without image materialization", async () => {
  const s = store(); try { for (const id of ["p1", "p2"]) { s.putNodeData("page-sectioning", id, { reasoning: "empty", sections: [] }); s.putNodeData("web-rendering", id, { sections: [] }) } } finally { s.close() }
  const input = { config: { ...base, default_render_strategy: "fixed", render_strategies: { fixed: { render_type: "fixed_layout" } } }, prompts: [], templates: [] }, old = history()
  const read = vi.spyOn(fs, "readFileSync"), p = await preview(input)
  expect(p.protection.layoutSwitch).toBe(false); expect(p.plan.workCount).toBe(0)
  const r = await save(input); expect(r.status, await r.clone().text()).toBe(200); expect(BookConfigSaveReceipt.parse(await r.json())).not.toHaveProperty("storyboardContextTransition")
  expect(read.mock.calls.filter(([file]) => String(file).includes(`${path.sep}images${path.sep}`))).toEqual([]); expect(history()).toEqual(old); expect(provider.pages).toEqual([])
})
it("equivalent normalized saved baseline remains valid under the unchanged proposed target", async () => {
  const input = { ...draft(false), config: { default_model: "ollama:target-c" } }, confirmation = await selected(input)
  fs.writeFileSync(path.join(bookDir(), "config.yaml"), "default_model: OLLAMA:fixture\n")
  const r = await save(input, confirmation); expect(r.status, await r.clone().text()).toBe(200)
  expect(BookConfigSaveReceipt.parse(await r.json())).toMatchObject({ storyboardContextTransition: { status: "ready" } })
})
it.each(["to-fixed", "to-reflowable"])("new %s layout requires aggregate confirmation and its exact ready scope publishes the full window", async direction => {
  const fixed = { ...base, default_render_strategy: "fixed", render_strategies: { fixed: { render_type: "fixed_layout" } } }
  if (direction === "to-reflowable") {
    fs.writeFileSync(path.join(bookDir(), "config.yaml"), JSON.stringify(fixed))
    const s = store(); try { for (const n of [1, 2]) { const id = `p${n}`, tree = s.getLatestNodeData("page-sectioning", id)!.data as { sections: Array<Record<string, unknown>> }; const version = s.putNodeData("fixed-layout-sectioning", id, { reasoning: "old fixed", sections: [{ ...tree.sections[0], sectionType: "fixed-layout-page", viewport: { width: 10, height: 20 }, placement: {} }] }); s.putNodeData("web-rendering", id, { source: "manual", renderTreeVersion: version, sections: [{ sectionId: `${id}_sec001`, sectionIndex: 0, sectionType: "fixed-layout-page", reasoning: "old fixed", html: "Retained fixed" }] }) } } finally { s.close() }
  }
  const input = direction === "to-fixed" ? { config: fixed, prompts: [], templates: [] } : draft(false)
  const old = [history("p1"), history("p2")], p = await preview(input)
  expect(p.protection.layoutSwitch).toBe(true)
  expect((await save(input)).status).toBe(409); expect([history("p1"), history("p2")]).toEqual(old)
  const confirmation = await selected(input), r = await save(input, confirmation); expect(r.status, await r.clone().text()).toBe(200)
  const ack = BookConfigSaveReceipt.parse(await r.json()); expect(ack).toMatchObject({ storyboardContextTransition: { status: "ready", consent: { action: "layout-switch" } } })
  if (!("storyboardContextTransition" in ack) || ack.storyboardContextTransition?.status !== "ready") throw new Error("Expected ready layout")
  expect(ack.storyboardContextTransition.consent.pages.map(p => p.pageId)).toEqual(["p1", "p2"])
  expect((await request("POST", "stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: ack.storyboardContextTransition.consent })).status).toBe(200)
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10000 })
  expect(history("p1")).toHaveLength(old[0].length + 1); expect(history("p2")).toHaveLength(old[1].length + 1)
  expect(provider.pages).toEqual(direction === "to-fixed" ? [] : ["p1", "p2"])
})
it.each([false, true])("declared flat template Save permits only equivalent inputs and refuses an unexpected earlier dependency (drift=%s)", async drift => {
  fs.writeFileSync(path.join(root, "templates", "partial.liquid"), "Shared partial")
  const input = { config: { ...base, default_render_strategy: "page", render_strategies: { page: { render_type: "template", config: { template: "page" } } } }, prompts: [], templates: [{ name: "page", content: "New {% include 'partial' %}" }] }
  const confirmation = await selected(input)
  if (drift) { const rename = fs.renameSync; vi.spyOn(fs, "renameSync").mockImplementation((...args) => { const result = rename(...args); if (String(args[1]) === path.join(bookDir(), "config.yaml")) fs.writeFileSync(path.join(bookDir(), "templates", "partial.liquid"), "Shared partial"); return result }) }
  const r = await save(input, confirmation); expect(r.status, await r.clone().text()).toBe(200); const ack = BookConfigSaveReceipt.parse(await r.json())
  expect(fs.readFileSync(path.join(bookDir(), "templates", "page.liquid"), "utf8")).toBe(input.templates[0].content)
  if (drift) expect(JSON.stringify(ack)).not.toContain('"consent"')
  else expect(ack).toMatchObject({ storyboardContextTransition: { status: "ready" } })
  expect(provider.pages).toEqual([])
})
it("later source changes refuse queue admission even after a matching ready Save acknowledgement", async () => {
  const input = draft(true), confirmation = await selected(input), r = await save(input, confirmation)
  expect(r.status).toBe(200); const ack = BookConfigSaveReceipt.parse(await r.json())
  if (!("storyboardContextTransition" in ack) || ack.storyboardContextTransition?.status !== "ready") throw new Error("Expected ready")
  fs.writeFileSync(path.join(prompts, "detail.liquid"), "Changed before queue admission")
  const run = await request("POST", "stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: ack.storyboardContextTransition.consent })
  expect(run.status).toBe(409); expect(service.getStatus(label).active).toBeNull(); expect(provider.pages).toEqual([])
})
it("returns unavailable instead of an inconsistent config/effective pair when persisted readback changes between reads", async () => {
  const input = draft(false), confirmation = await selected(input), rename = fs.renameSync, read = fs.readFileSync; let saved = false, changed = false
  vi.spyOn(fs, "renameSync").mockImplementation((...args) => { const result = rename(...args); if (String(args[1]) === path.join(bookDir(), "config.yaml")) saved = true; return result })
  vi.spyOn(fs, "readFileSync").mockImplementation((...args) => { const result = read(...args); if (saved && !changed && String(args[0]) === path.join(bookDir(), "config.yaml")) { changed = true; fs.writeFileSync(path.join(bookDir(), "config.yaml"), "default_model: ollama:readback-drift\n") } return result })
  const r = await save(input, confirmation); expect(r.status).toBe(200); expect(changed).toBe(true); expect(BookConfigSaveReceipt.parse(await r.json())).toEqual({ savedState: "unavailable" }); expect(provider.pages).toEqual([])
})
it("selected dynamic Settings scope stays executable while an unrelated protected page has a missing dynamic target", async () => {
  const input = draft(true)
  input.prompts[0].content = '{% chat role: "system" %}{% if section_id == "p1_sec001" %}{% assign selected = "detail" %}{% else %}{% assign selected = "unavailable_for_p2" %}{% endif %}{% include selected %} PAGE={{ section_id }}{% endchat %}'
  const oldSibling = history("p2"), confirmation = await selected(input)
  expect(confirmation.replacement?.contextClosures?.map(c => c.pageId)).toEqual(["p1"])
  const r = await save(input, confirmation); expect(r.status, await r.clone().text()).toBe(200); const ack = BookConfigSaveReceipt.parse(await r.json())
  if (!("storyboardContextTransition" in ack) || ack.storyboardContextTransition?.status !== "ready") throw new Error("Expected scoped ready")
  expect((await request("POST", "stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: ack.storyboardContextTransition.consent })).status).toBe(200)
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10000 }); expect(provider.pages).toEqual(["p1"]); expect(history("p2")).toEqual(oldSibling)
})
it("first generation saves the captured draft and queues ordinary missing output without a replacement grant", async () => {
  const first = "first-generation", s = createBookStorage(first, root)
  try { s.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } }); s.putNodeData("page-sectioning", "p1", { reasoning: "source", sections: [{ sectionId: "p1_sec001", sectionType: "text_only", pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "p1_text", role: "text", text: "Words", isPruned: false }] }] }); s.putNodeData("image-filtering", "p1", { images: [] }) } finally { s.close() }
  writeSectioningLifecycle(path.join(root, first), "page", true)
  const input = draft(false), call = (suffix: string, value: unknown, method = "POST") => app.request(`/books/${first}/${suffix}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) })
  try {
    const observed = await call("storyboard-protection", { config: input.config, storyboardSettingsDraft: input }); expect(observed.status).toBe(200)
    const p = StoryboardSettingsPreview.parse(await observed.json()); expect(p.plan.workCount).toBe(1); expect(p.plan.manual).toEqual([]); expect(p.plan.unknown).toEqual([]); expect(p.protection.layoutSwitch).toBe(false)
    const saved = await call("config", { config: input.config, includeEffectiveConfig: true, storyboardSettingsDraft: input }, "PUT"); expect(saved.status, await saved.clone().text()).toBe(200); expect(BookConfigSaveReceipt.parse(await saved.json())).not.toHaveProperty("storyboardContextTransition"); expect(provider.pages).toEqual([])
    expect((await call("stages/run", { fromStage: "storyboard", toStage: "storyboard" })).status).toBe(200)
    await vi.waitFor(() => expect(service.getStatus(first).active).toBeNull(), { timeout: 10000 }); expect(provider.pages).toEqual(["p1"])
    const actual = createBookStorage(first, root); try { expect(actual.getAllNodeVersions("web-rendering", "p1")).toHaveLength(1) } finally { actual.close() }
  } finally { service.cancelStageRun(first); await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(first).active?.status)) }
})

it("canonical current/prospective/postsave projection uses the same held inputs without credentials or authority refresh", async () => {
  const input = draft(false), confirmation = await selected(input)
  const first = BookConfigSaveReceipt.parse(await (await save(input, confirmation)).json())
  if (!("storyboardContextTransition" in first) || first.storyboardContextTransition?.status !== "ready") throw new Error("Expected ready")
  expect((await request("POST", "stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: first.storyboardContextTransition.consent })).status).toBe(200)
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10000 })
  const generated = history(), protectedHistory = history("p2"), calls = [...provider.pages]
  const current = await preview({ config: { ...base }, prompts: [], templates: [] })
  expect(current.plan.work).toEqual([]); expect(current.plan.manual.map(p => p.pageId)).toEqual(["p2"])
  const read = fs.readFileSync, resourceReads: string[] = []
  const spy = vi.spyOn(fs, "readFileSync").mockImplementation((...args) => {
    const file = String(args[0]); if (file.startsWith(prompts + path.sep) || file.startsWith(path.join(root, "templates") + path.sep) || file.includes("runtime.css")) resourceReads.push(file)
    return read(...args)
  })
  expect((await app.request(`/books/${label}/step-status`)).status).toBe(200)
  expect(resourceReads).toEqual([]); spy.mockRestore()
  const flagged = await app.request(`/books/${label}/step-status?storyboardProtection=true`)
  expect(flagged.status).toBe(200)
  expect(z.object({ storyboardProtection: StoryboardProtectionSnapshot }).parse(await flagged.json()).storyboardProtection).toMatchObject({ workCount: 0, workProjection: { work: [] } })
  const prepared = await request("POST", "storyboard-protection", { intent: { kind: "stage" } })
  expect(await prepared.json()).toMatchObject({ workCount: 0, workProjection: { work: [] } })
  const plain = BookConfigSaveReceipt.parse(await (await save({ config: { ...base }, prompts: [], templates: [] })).json())
  expect(plain).toMatchObject({ storyboardProtection: { workCount: 0, workProjection: { work: [] } } })
  expect(plain).not.toHaveProperty("storyboardContextTransition")
  expect((await preview({ config: { ...base, default_model: "ollama:other" }, prompts: [], templates: [] })).plan.work.map(p => p.pageId)).toEqual(["p1"])
  // The installed Ollama capability ignores effort for this fixture model;
  // changing an ineffective option must not manufacture work.
  expect((await preview({ config: { ...base, default_reasoning_effort: "high" }, prompts: [], templates: [] })).plan.work).toEqual([])
  const providerChanged = await app.request(`/books/${label}/step-status?storyboardProtection=true`, { headers: { "X-ADT-Provider-Ollama-Base-URL": "http://different.invalid" } })
  expect(z.object({ storyboardProtection: StoryboardProtectionSnapshot }).parse(await providerChanged.json()).storyboardProtection.workProjection?.work.map((p: { pageId: string }) => p.pageId)).toEqual(["p1"])
  const storage = store()
  storage.putExtractedPage({ pageId: "p3", pageNumber: 3, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: "p3", imageId: "p3_page", buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
  storage.putNodeData("page-sectioning", "p3", { reasoning: "source", sections: [{ sectionId: "p3_sec001", sectionType: "text_only", pageNumber: 3, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "p3_text", role: "text", text: "Words", isPruned: false }] }] })
  storage.close()
  const mixed = await preview({ config: { ...base }, prompts: [], templates: [] })
  expect(mixed.plan.work.map(p => p.pageId)).toEqual(["p3"])
  expect(mixed.plan.manual.map(p => p.pageId)).toEqual(["p2"])
  const changed = { ...input, prompts: [{ ...input.prompts[0], content: body(false).replace("Changed", "Different") }] }
  const prospective = await preview(changed)
  expect(prospective.plan.work.map(p => p.pageId)).toEqual(["p1", "p3"])
  expect(prospective.beforeInputReceipt).toBe(mixed.beforeInputReceipt)
  const ack = BookConfigSaveReceipt.parse(await (await save(changed)).json())
  expect(ack).toMatchObject({ storyboardProtection: { workCount: 2 } })
  expect(ack).not.toHaveProperty("storyboardContextTransition")
  expect(history()).toEqual(generated); expect(history("p2")).toEqual(protectedHistory); expect(provider.pages).toEqual(calls)
})

it.each(["valid", "draft", "configuration", "digest", "kind", "replacement-page"] as const)("independent selected Settings %s binding refuses before all declared writes", async field => {
  const input = { ...draft(false), templates: [{ name: "page", content: "New template" }] }
  const confirmation = await selected(input)
  if (field === "draft") confirmation.draftReceipt = "f".repeat(64)
  if (field === "configuration") confirmation.configurationReceipt = "f".repeat(64)
  if (field === "digest") confirmation.prospectiveEffectiveInputsDigest = "f".repeat(64)
  if (field === "kind") confirmation.kind = "layout-switch"
  if (field === "replacement-page") { confirmation.replacement!.pages = structuredClone(confirmation.replacement!.pages); confirmation.replacement!.pages[0].contentReceipt = "f".repeat(64) }
  const prior = history(), sibling = history("p2")
  const response = await save(input, confirmation)
  if (field === "valid") {
    expect(response.status, await response.clone().text()).toBe(200)
    expect(await response.json()).toMatchObject({ storyboardContextTransition: { status: "ready" } })
    expect(fs.existsSync(path.join(bookDir(), "prompts", ".versions", "web_generation_html", ".current"))).toBe(true)
    expect(fs.readFileSync(path.join(bookDir(), "templates", "page.liquid"), "utf8")).toBe("New template")
    expect(fs.existsSync(path.join(bookDir(), "config.yaml"))).toBe(true)
  } else {
  expect(response.status, await response.clone().text()).toBe(409)
  expect(fs.existsSync(path.join(bookDir(), "prompts"))).toBe(false)
  expect(fs.existsSync(path.join(bookDir(), "templates"))).toBe(false)
  expect(fs.existsSync(path.join(bookDir(), "config.yaml"))).toBe(false)
  }
  expect(history()).toEqual(prior); expect(history("p2")).toEqual(sibling); expect(provider.pages).toEqual([])
})

it("requires work for accepted no-review output when review becomes required without a startup owner", async () => {
  const input = draft(false), confirmation = await selected(input)
  const ack = BookConfigSaveReceipt.parse(await (await save(input, confirmation)).json())
  if (!("storyboardContextTransition" in ack) || ack.storyboardContextTransition?.status !== "ready") throw new Error("Expected ready")
  expect((await request("POST", "stages/run", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: ack.storyboardContextTransition.consent })).status).toBe(200)
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10000 })
  const existing = history(), protectedHistory = history("p2"), calls = [...provider.pages]
  const observed = async () => {
    const response = await app.request(`/books/${label}/step-status?storyboardProtection=true`)
    expect(response.status).toBe(200)
    return z.object({ storyboardProtection: StoryboardProtectionSnapshot }).parse(await response.json()).storyboardProtection
  }
  expect((await observed()).workProjection?.work).toEqual([])
  const original = fs.readFileSync(configPath, "utf8")
  fs.appendFileSync(configPath, "default_render_strategy: review_probe\nrender_strategies:\n  review_probe:\n    render_type: llm\n    config:\n      visual_refinement:\n        enabled: true\n")
  const required = await observed()
  expect(required.workProjection?.work.map(page => page.pageId)).toEqual(["p1"])
  expect(required.workProjection?.manual.map(page => page.pageId)).toEqual(["p2"])
  // Deliberate no-review consumers retain their currentness semantics.
  const storage = store()
  try {
    const observation = observeStoryboardProtection(storage, label, root, configPath, storyboardInputSources(prompts, configPath, root, label))
    expect(readStoryboardGenerationPlan({ storage, label, booksDir: root, configPath, observation }).plan.work).toEqual([])
    const controller = new AbortController(), reason = new Error("Cancelled read-only projection")
    controller.abort(reason)
    expect(() => readStoryboardGenerationPlan({ storage, label, booksDir: root, configPath, observation, reviewEvidenceRequired: true, signal: controller.signal })).toThrow(reason)
  } finally { storage.close() }
  fs.writeFileSync(configPath, original)
  expect((await observed()).workProjection?.work).toEqual([])
  expect(history()).toEqual(existing); expect(history("p2")).toEqual(protectedHistory); expect(provider.pages).toEqual(calls)
})
