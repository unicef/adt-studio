// Test-only cross-tier bridge: the real Studio client sends through fetch to
// mounted Hono routes. No client method, HTTP response or receipt is mocked.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { z } from "zod"
import { Hono } from "hono"
import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import { BookConfigSaveReceipt, StoryboardSettingsPreview, type StoryboardSettingsDraft, type StoryboardSettingsConfirmation } from "@adt/types"
import type { StructuredTextRequest } from "@adt/llm"
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: strings.reduce((out, text, i) => out + text + (values[i] ?? ""), "") }) }))
const transport = vi.hoisted(() => ({ pages: [] as string[] }))
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  return { ...real, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => real.createLLMModel({ ...options,
    registry: real.createProviderRegistry().register({ manifest: { id: "ollama", displayName: "fixture", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "fixture" }, capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } }, credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "1", configurableOrigin: true }), createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
      const id = /PAGE=(p\d+)_sec001/.exec(JSON.stringify([request.system, request.messages]))?.[1]
      if (!id) throw new real.AiProviderError("unsupported-capability", "Unexpected bridge request")
      transport.pages.push(id)
      return { object: { reasoning: "bridge", content: `<div id="content"><section data-section-type="text_only" data-section-id="${id}_sec001"><p data-id="${id}_text">Words</p></section></div>` } as T, usage: { inputTokens: 1, outputTokens: 1 } }
    } }) }).freeze(),
  }) }
})
import { api, ApiError } from "../../../studio/src/api/client.js"
import { createBookRoutes } from "./books.js"
import { createStageRoutes } from "./stages.js"
import { createProviderRoutes } from "./providers.js"
import { createPromptRoutes } from "./prompts.js"
import { createStageRunner } from "../services/stage-runner.js"
import { createStageService } from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"
let root: string, app: Hono, service: ReturnType<typeof createStageService>, sent: Array<{ path: string; method: string; body: unknown }>
const label = "bridge", config = { default_model: "ollama:fixture" }
const draft = (): StoryboardSettingsDraft => ({ config, prompts: [{ name: "web_generation_html", modelId: null, content: '{% chat role: "system" %}{% assign selected = "detail" %}{% include selected %} PAGE={{ section_id }}{% endchat %}' }], templates: [] })
const versions = (id: string) => { const s = createBookStorage(label, root); try { return s.getAllNodeVersions("web-rendering", id) } finally { s.close() } }
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "settings-client-bridge-")); const prompts = path.join(root, "prompts"), configPath = path.join(root, "config.yaml")
  fs.mkdirSync(prompts); fs.mkdirSync(path.join(root, "templates")); fs.writeFileSync(configPath, "default_model: ollama:fixture\nstructure_types: {}\nrole_types: {}\nconcurrency: 1\n")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), '{% chat role: "system" %}Original PAGE={{ section_id }}{% endchat %}'); fs.writeFileSync(path.join(prompts, "detail.liquid"), "Held detail")
  const s = createBookStorage(label, root)
  for (const n of [1, 2]) { const id = `p${n}`; s.putExtractedPage({ pageId: id, pageNumber: n, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: id, imageId: `${id}_page`, buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } }); s.putNodeData("page-sectioning", id, { reasoning: "source", sections: [{ sectionId: `${id}_sec001`, sectionType: "text_only", pageNumber: n, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: `${id}_text`, role: "text", text: "Words", isPruned: false }] }] }); s.putNodeData("image-filtering", id, { images: [] }); s.putNodeData("web-rendering", id, { source: "manual", sections: [{ sectionId: `${id}_sec001`, sectionIndex: 0, sectionType: "text_only", reasoning: "old", html: "Retained" }] }) }
  s.close(); writeSectioningLifecycle(path.join(root, label), "page", true)
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus); service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().onError(errorHandler).route("/api", createBookRoutes(root, undefined, configPath, undefined, undefined, prompts)).route("/api", createStageRoutes(service, bus, decisions, root, prompts, "", configPath)).route("/api", createProviderRoutes(configPath)).route("/api", createPromptRoutes(prompts, root, configPath))
  transport.pages = []; sent = []
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost")
    sent.push({ path: url.pathname, method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined })
    return app.request(url.href, init)
  })
})
afterEach(async () => { service.cancelStageRun(label); await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status)); vi.unstubAllGlobals(); vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

it("real Studio payloads obtain the server's selected ready receipt and run only that scope", async () => {
  const input = { ...draft(), config: { default_model: "ollama:proposed" } }, initial = StoryboardSettingsPreview.parse(await api.previewStoryboardSettingsDraft(label, input))
  expect(initial.beforeInputReceipt).not.toBe(initial.protection.inputReceipt)
  const confirmation: StoryboardSettingsConfirmation = { kind: "stage", beforeInputReceipt: initial.beforeInputReceipt, configurationReceipt: initial.protection.configurationReceipt, draftReceipt: initial.draftReceipt, prospectiveEffectiveInputsDigest: initial.prospectiveEffectiveInputsDigest, pages: initial.protection.pages, replacement: { action: "stage", inputReceipt: initial.protection.inputReceipt, pages: initial.protection.pages.filter(p => p.pageId === "p1"), sectionIds: [] } }
  const final = StoryboardSettingsPreview.parse(await api.previewStoryboardSettingsDraft(label, input, confirmation)); confirmation.replacement!.contextClosures = final.protection.contextClosures
  const before = [versions("p1"), versions("p2")], ack = BookConfigSaveReceipt.parse(await api.updateBookConfigWithReceipt(label, input.config, input, confirmation))
  expect(ack).toMatchObject({ config: input.config, storyboardSettingsDigest: confirmation.prospectiveEffectiveInputsDigest, storyboardContextTransition: { status: "ready", consent: { pages: [{ pageId: "p1" }] } } })
  expect([versions("p1"), versions("p2")]).toEqual(before); expect(transport.pages).toEqual([])
  expect(sent.filter(r => r.method === "POST").map(r => r.body)).toEqual([{ config: input.config, storyboardSettingsDraft: input }, { config: input.config, storyboardSettingsDraft: input, storyboardSettingsConfirmation: { ...confirmation, replacement: { ...confirmation.replacement, contextClosures: undefined } } }])
  expect(sent.some(r => /\/prompts\/|\/templates\//.test(r.path))).toBe(false)
  if (!("storyboardContextTransition" in ack) || ack.storyboardContextTransition?.status !== "ready") throw new Error("Expected server ready")
  await api.runStages(label, "", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: ack.storyboardContextTransition.consent })
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10000 }); expect(transport.pages).toEqual(["p1"]); expect(versions("p1")).toHaveLength(before[0].length + 1); expect(versions("p2")).toEqual(before[1])
})
it("real plain aggregate Save returns persisted config without replacement or automatic queue", async () => {
  const input = draft(), before = [versions("p1"), versions("p2")]
  await api.previewStoryboardSettingsDraft(label, input)
  const ack = BookConfigSaveReceipt.parse(await api.updateBookConfigWithReceipt(label, input.config, input))
  expect(ack).toMatchObject({ config, activeConfig: { hasBookOverride: true } }); expect(ack).not.toHaveProperty("storyboardContextTransition")
  expect(sent.filter(r => r.method === "PUT").map(r => r.body)).toEqual([{ config, includeEffectiveConfig: true, storyboardSettingsDraft: input }])
  expect(sent.some(r => r.path.includes("/stages/run"))).toBe(false); expect(service.getStatus(label).active).toBeNull(); expect(transport.pages).toEqual([]); expect([versions("p1"), versions("p2")]).toEqual(before)
})
it("actual server refusal remains an ApiError and cannot be mistaken for a saved/ready response", async () => {
  const input = draft(), p = StoryboardSettingsPreview.parse(await api.previewStoryboardSettingsDraft(label, input))
  const confirmation: StoryboardSettingsConfirmation = { kind: "stage", beforeInputReceipt: p.beforeInputReceipt, configurationReceipt: p.protection.configurationReceipt, draftReceipt: p.draftReceipt, prospectiveEffectiveInputsDigest: p.prospectiveEffectiveInputsDigest, pages: p.protection.pages }
  const s = createBookStorage(label, root); try { s.putNodeData("web-rendering", "p1", { source: "manual", sections: [] }) } finally { s.close() }
  const failure: unknown = await api.updateBookConfigWithReceipt(label, input.config, input, confirmation).then(() => { throw new Error("Expected refusal") }, error => error)
  expect(failure).toBeInstanceOf(ApiError); expect(failure).toMatchObject({ status: 409 }); expect(fs.existsSync(path.join(root, label, "prompts"))).toBe(false); expect(sent.some(r => r.path.includes("/stages/run"))).toBe(false); expect(transport.pages).toEqual([])
})
it.each([{ raw: "OpenAI:gpt-4o", canonical: null }, { raw: "gpt-5.4", canonical: "openai:gpt-5.4" }])("aggregate prompt model $raw matches the standalone canonical destination and saved readback", async ({ raw, canonical }) => {
  fs.appendFileSync(path.join(root, "config.yaml"), "base_prompt_model: openai:gpt-4o\n")
  const input = draft(); input.prompts[0].modelId = raw
  const p = StoryboardSettingsPreview.parse(await api.previewStoryboardSettingsDraft(label, input))
  const ack = BookConfigSaveReceipt.parse(await api.updateBookConfigWithReceipt(label, input.config, input))
  expect(ack).toMatchObject({ storyboardSettingsDigest: p.prospectiveEffectiveInputsDigest }); expect(ack).not.toHaveProperty("storyboardContextTransition")
  const directory = path.join(root, label, "prompts", ".versions"), aggregateFolders = fs.readdirSync(directory)
  const ordinary = await api.updatePrompt("web_generation_html", input.prompts[0].content, label, raw)
  expect(ordinary.modelId).toBe(canonical)
  if (typeof ordinary.resolvedName !== "string") throw new Error("Canonical prompt response must identify its destination")
  expect(aggregateFolders).toEqual([ordinary.resolvedName]); expect(fs.readdirSync(directory)).toEqual(aggregateFolders)
  const versions = fs.readdirSync(path.join(directory, ordinary.resolvedName)).filter(name => name.endsWith(".liquid"))
  expect(versions).toHaveLength(2)
  for (const name of versions) expect(fs.readFileSync(path.join(directory, ordinary.resolvedName, name), "utf8")).toBe(input.prompts[0].content)
  expect(transport.pages).toEqual([]); expect(sent.some(r => r.path.includes("/stages/run"))).toBe(false)
})
