// Test-only cross-tier bridge: the real Studio client sends through fetch to
// mounted Hono routes. No client method, HTTP response or receipt is mocked.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { z } from "zod"
import { Hono } from "hono"
import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import { storyboardSourceWarnings } from "@adt/pipeline"
import { BookConfigSaveReceipt, StoryboardSettingsPreview, StoryboardSaveResult, type StoryboardSettingsDraft, type StoryboardSettingsConfirmation, PageSectioningOutput, WebRenderingOutput, type StoryboardSaveInput } from "@adt/types"
import { JSDOM } from "jsdom"
import type { StructuredTextRequest } from "@adt/llm"
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: strings.reduce((out, text, i) => out + text + (values[i] ?? ""), "") }) }))
// The Studio modules resolve the macro from Studio's own dependency, which the bare
// specifier above (resolved from apps/api) does not reach; mock that module too.
vi.mock("../../../studio/node_modules/@lingui/core/macro/index.mjs", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: strings.reduce((out, text, i) => out + text + (values[i] ?? ""), "") }) }))
// `shipped` leaves createLLMModel and its default provider registry untouched;
// only the synthetic endpoint's HTTP transport is answered by the fetch stub.
const transport = vi.hoisted(() => ({ pages: [] as string[], shipped: false, provider: [] as Array<{ origin: string; page: string | undefined; authorization: string | null }> }))
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  return { ...real, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => transport.shipped ? real.createLLMModel(options) : real.createLLMModel({ ...options,
    registry: real.createProviderRegistry().register({ manifest: { id: "ollama", displayName: "fixture", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "fixture" }, capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } }, credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "1", configurableOrigin: true }), createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
      const id = /PAGE=(p\d+)_sec001/.exec(JSON.stringify([request.system, request.messages]))?.[1]
      if (!id) throw new real.AiProviderError("unsupported-capability", "Unexpected bridge request")
      transport.pages.push(id)
      return { object: { reasoning: "bridge", content: `<div id="content"><section data-section-type="text_only" data-section-id="${id}_sec001"><p data-id="${id}_text">Words</p></section></div>` } as T, usage: { inputTokens: 1, outputTokens: 1 } }
    } }) }).freeze(),
  }) }
})
import { api, ApiError } from "../../../studio/src/api/client.js"
import { activateLocale } from "../../../studio/src/i18n/locales.js"
import { createBookRoutes } from "./books.js"
import { createStageRoutes } from "./stages.js"
import { createProviderRoutes } from "./providers.js"
import { createPromptRoutes } from "./prompts.js"
import { createPageRoutes } from "./pages.js"
// Test-only: the actual Studio preview back-propagation builds direct-edit payloads.
import { sectioningSaveFromRendering } from "../../../studio/src/components/pipeline/stages/storyboard/lib/back-propagate-text.js"
import { createStageRunner } from "../services/stage-runner.js"
import { createStageService } from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"
// As the Studio does at startup: the client maps typed codes through i18n, and an
// inactive i18n would throw there and drop the code the Studio routes on.
activateLocale("en")
let root: string, app: Hono, service: ReturnType<typeof createStageService>, sent: Array<{ path: string; href: string; method: string; body: unknown; headers: Record<string, string>; response: string }>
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
  app = new Hono().onError(errorHandler).route("/api", createBookRoutes(root, undefined, configPath, undefined, undefined, prompts)).route("/api", createStageRoutes(service, bus, decisions, root, prompts, "", configPath)).route("/api", createProviderRoutes(configPath, root)).route("/api", createPromptRoutes(prompts, root, configPath)).route("/api", createPageRoutes(root, prompts, path.resolve("assets"), configPath))
  transport.pages = []; transport.shipped = false; transport.provider = []; sent = []
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost")
    if (url.hostname.endsWith(".example.test")) {
      // Synthetic OpenAI-compatible endpoint: no network, the real adapter's request is answered here.
      const body = typeof init?.body === "string" ? init.body : "", page = /PAGE=(p\d+)_sec001/.exec(body)?.[1]
      transport.provider.push({ origin: url.origin, page, authorization: new Headers(init?.headers).get("authorization") })
      if (!page || url.pathname !== "/v1/chat/completions") return new Response("unexpected", { status: 400 })
      const content = JSON.stringify({ reasoning: "bridge", content: `<div id="content"><section data-section-type="text_only" data-section-id="${page}_sec001"><p data-id="${page}_text">Words</p></section></div>` })
      return Response.json({ id: "bridge", object: "chat.completion", created: 0, model: "bridge-model", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
    }
    const response = await app.request(url.href, init)
    sent.push({ path: url.pathname, href: url.href, method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      headers: Object.fromEntries(new Headers(init?.headers).entries()), response: await response.clone().text() })
    return response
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

// R6: the Studio client's own browser-configured endpoint identity reaches explicit
// Storyboard observation and aggregate Settings planning, under the SAME shipped
// registry/schema/cacheFingerprint used by execution. Only the endpoint's HTTP
// answer is synthetic; every credential is a fake value on a synthetic domain.
it("R6 browser-configured custom endpoint identity: same current, changed or missing conservative, plain polling unchanged", async () => {
  const secret = "sk-r6-bridge-synthetic-not-a-real-key", endpointA = "https://endpoint-a.example.test/v1", endpointB = "https://endpoint-b.example.test/v1"
  vi.stubEnv("CUSTOM_OPENAI_BASE_URL", ""); vi.stubEnv("CUSTOM_OPENAI_API_KEY", "")
  try {
    transport.shipped = true
    fs.writeFileSync(path.join(root, "config.yaml"), "default_model: custom:bridge-model\nstructure_types: {}\nrole_types: {}\nconcurrency: 1\n")
    // STATIC prompt (no dynamic include); the shipped AI SDK adapter requires a user message.
    fs.writeFileSync(path.join(root, "prompts", "web_generation_html.liquid"), '{% chat role: "system" %}Render one page.{% endchat %}{% chat role: "user" %}PAGE={{ section_id }}{% endchat %}')
    // Manifest storage keys and header names come from the mounted shipped /providers route, read
    // directly so the Studio client's manifest cache stays cold for the plain-polling proof.
    const manifests = (await (await app.request("http://localhost/api/providers")).json() as { providers: Array<{ manifest: { id: string; credentialFields: Array<{ key: string; header: string; storageKey: string; required: boolean }> } }> }).providers
    const fields = manifests.find(p => p.manifest.id === "custom")!.manifest.credentialFields
    const baseUrl = fields.find(f => f.key === "baseUrl")!, apiKey = fields.find(f => f.key === "apiKey")!
    expect([baseUrl.required, apiKey.required]).toEqual([true, false])
    const credentialHeaders = manifests.flatMap(p => p.manifest.credentialFields.map(f => f.header.toLowerCase()))
    const stored = new Map<string, string>()
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) } })
    stored.set(baseUrl.storageKey, endpointA); stored.set(apiKey.storageKey, secret)
    vi.resetModules()
    const { api: client } = await import("../../../studio/src/api/client.js")

    // H4: plain polling, cold manifest cache — one status request, no discovery, no credentials.
    let mark = sent.length
    const plain = await client.getStepStatus(label)
    expect(sent.slice(mark).map(r => r.path)).toEqual([`/api/books/${label}/step-status`])
    expect(Object.keys(sent[mark].headers).filter(h => credentialHeaders.includes(h))).toEqual([])
    expect(plain.storyboardProtection).toBeNull()

    // Accept initial AI output for both manual pages through the ordinary Studio stage path.
    const seeded = (await client.getStepStatus(label, undefined, true)).storyboardProtection!
    expect(seeded.pages.map(p => [p.pageId, p.classification])).toEqual([["p1", "manual"], ["p2", "manual"]])
    const consent = { action: "stage" as const, inputReceipt: seeded.inputReceipt, configurationReceipt: seeded.configurationReceipt, pages: structuredClone(seeded.pages), sectionIds: [] }
    const ready = await client.prepareStoryboardContext(label, { kind: "stage", priorConsent: consent })
    const before = [versions("p1").length, versions("p2").length]
    await client.runStages(label, "", { fromStage: "storyboard", toStage: "storyboard", storyboardConsent: { ...consent, contextClosures: ready.contextClosures?.filter(c => consent.pages.some(p => p.pageId === c.pageId)) } })
    await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 10000 })
    expect(transport.provider.map(c => [c.origin, c.page]).sort()).toEqual([["https://endpoint-a.example.test", "p1"], ["https://endpoint-a.example.test", "p2"]])
    expect(transport.provider.every(c => c.authorization === `Bearer ${secret}`)).toBe(true)
    expect([versions("p1").length, versions("p2").length]).toEqual([before[0] + 1, before[1] + 1])
    const generated = transport.provider.length

    const settingsDraft: StoryboardSettingsDraft = { config: { default_model: "custom:bridge-model" }, prompts: [], templates: [] }
    const observe = async () => {
      const status = (await client.getStepStatus(label, undefined, true)).storyboardProtection!
      const stage = await client.prepareStoryboardContext(label, { kind: "stage" })
      const preview = StoryboardSettingsPreview.parse(await client.previewStoryboardSettingsDraft(label, settingsDraft))
      return { status: [status.workCount, status.workProjection?.work.map(w => w.pageId)], stage: [stage.workCount, stage.workProjection?.work.map(w => w.pageId)], preview: [preview.protection.workCount, preview.protection.workProjection?.work.map(w => w.pageId)] }
    }
    const current = { status: [0, []], stage: [0, []], preview: [0, []] }, work = { status: [2, ["p1", "p2"]], stage: [2, ["p1", "p2"]], preview: [2, ["p1", "p2"]] }
    const explicit = (from: number) => sent.slice(from).filter(r => r.path.endsWith("/storyboard-protection") || r.href.includes("storyboardProtection=true") || (r.method === "PUT" && !!(r.body as { storyboardSettingsDraft?: unknown }).storyboardSettingsDraft))

    // H1: same configured identity → current 0 at every explicit observation and the aggregate Save receipt.
    mark = sent.length
    expect(await observe()).toEqual(current)
    const saved = BookConfigSaveReceipt.parse(await client.updateBookConfigWithReceipt(label, settingsDraft.config, settingsDraft))
    if (!("storyboardProtection" in saved) || !saved.storyboardProtection) throw new Error("Expected saved protection evidence")
    expect([saved.storyboardProtection.workCount, saved.storyboardProtection.workProjection?.work]).toEqual([0, []])
    expect(explicit(mark)).toHaveLength(4)
    for (const r of explicit(mark)) expect([r.headers[baseUrl.header.toLowerCase()], r.headers[apiKey.header.toLowerCase()]]).toEqual([endpointA, secret])

    // Supported keyless custom endpoint: the key is optional and outside the fingerprint, so A stays current.
    stored.delete(apiKey.storageKey)
    expect(await observe()).toEqual(current)

    // H2: endpoint A → B is a changed provider identity → ordinary work, no generation on observation.
    stored.set(apiKey.storageKey, secret); stored.set(baseUrl.storageKey, endpointB)
    expect(await observe()).toEqual(work)

    // H3: required baseUrl absent (optional key present) → conservative work, never fabricated current.
    stored.delete(baseUrl.storageKey)
    expect(await observe()).toEqual(work)

    // Observation changed no evidence: back on A it is current again.
    stored.set(baseUrl.storageKey, endpointA)
    expect(await observe()).toEqual(current)
    expect(transport.provider).toHaveLength(generated)
    expect(service.getStatus(label).active).toBeNull()

    // Plain polling stays credential-free after the cache is warm too.
    mark = sent.length
    await client.getStepStatus(label)
    expect(sent.slice(mark).map(r => [r.path, Object.keys(r.headers).filter(h => credentialHeaders.includes(h))])).toEqual([[`/api/books/${label}/step-status`, []]])

    // H5: the synthetic secret never appears in a URL, body, response or anything persisted under the books root.
    for (const r of sent) expect([r.href, JSON.stringify(r.body ?? null), r.response].some(text => text.includes(secret))).toBe(false)
    const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)])
    const persisted = files(root)
    expect(persisted.some(f => f.includes(`${path.sep}.cache${path.sep}`))).toBe(true)
    expect(persisted.filter(f => fs.readFileSync(f).includes(secret))).toEqual([])
  } finally { vi.unstubAllEnvs(); vi.resetModules() }
})

// Storyboard source-text mirror bridge: the real Studio client's saveStoryboard
// goes through fetch to the mounted page routes and the real SQLite book. Each
// case seeds its own selected source/rendering pair with stable owners. Only
// the fake provider transport above is controlled; Save must never reach it.
const mirrorHtml = '<section data-section-id="p1_sec001" class="bg-white p-4"><p data-id="p1_text" class="text-lg">Words</p><p data-id="p1_more">More words</p></section>'
const mirrorSource = (): PageSectioningOutput => ({ reasoning: "seed", sections: [{ sectionId: "p1_sec001", sectionType: "text_only", pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "p1_text", role: "text", text: "Words", isPruned: false }, { nodeId: "p1_more", role: "text", text: "More words", isPruned: false }] }] })
const withText = (text: string) => { const next = mirrorSource(); next.sections[0].nodes[0].text = text; return next }
function seedPair(source: "ai" | "manual" | undefined, html = mirrorHtml, pageSource = mirrorSource()) {
  const s = createBookStorage(label, root)
  try {
    s.putNodeData("page-sectioning", "p1", pageSource)
    const rendering: WebRenderingOutput = { ...(source && { source }), sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text_only", reasoning: "seed", html }] }
    s.putNodeData("web-rendering", "p1", rendering)
    return { rendering, baseVersion: s.getSelectedNodeVersion("page-sectioning", "p1")!, renderingBaseVersion: s.getSelectedNodeVersion("web-rendering", "p1")!, snapshot: bookSnapshot() }
  } finally { s.close() }
}
/** Every node's latest version, the selected pointers, p1's rows and histories, source freshness and p2's history. */
function bookSnapshot() {
  const s = createBookStorage(label, root)
  try {
    return { fingerprint: s.getNodeVersionFingerprint(), selected: [s.getSelectedNodeVersion("page-sectioning", "p1"), s.getSelectedNodeVersion("web-rendering", "p1"), s.getSelectedNodeVersion("fixed-layout-sectioning", "p1")],
      source: s.getLatestNodeData("page-sectioning", "p1"), rendering: s.getLatestNodeData("web-rendering", "p1"), p2: s.getAllNodeVersions("web-rendering", "p2"),
      histories: [s.getAllNodeVersions("page-sectioning", "p1"), s.getAllNodeVersions("web-rendering", "p1"), s.getAllNodeVersions("fixed-layout-sectioning", "p1")], warnings: storyboardSourceWarnings(s) }
  } finally { s.close() }
}
const stored = () => { const s = createBookStorage(label, root); try { return { source: s.getLatestNodeData("page-sectioning", "p1")!, rendering: s.getLatestNodeData("web-rendering", "p1")!, history: s.getAllNodeVersions("web-rendering", "p1") } } finally { s.close() } }
/** Independent browser reference for the editor's textContent serialization. */
function browserEdit(markup: string, edit: (doc: Document) => void) {
  const browser = new JSDOM("")
  try { const doc = new browser.window.DOMParser().parseFromString(markup, "text/html"); edit(doc); return doc.body.innerHTML } finally { browser.window.close() }
}
const setText = (id: string, text: string) => (doc: Document) => { doc.querySelector(`[data-id="${id}"]`)!.textContent = text }
/** The actual Studio back-propagation helper, run under a JSDOM DOMParser. */
function studioSourceSave(savedSource: PageSectioningOutput, pending: PageSectioningOutput | null, editedHtml: string, savedHtml = mirrorHtml) {
  const { window } = new JSDOM("")
  vi.stubGlobal("DOMParser", window.DOMParser); vi.stubGlobal("Node", window.Node)
  try { return sectioningSaveFromRendering(savedSource, pending, 0, editedHtml, savedHtml, false) } finally { window.close() }
}
const storyboardPuts = () => sent.filter(r => r.method === "PUT" && r.path === `/api/books/${label}/pages/p1/storyboard`)
const expectNoGeneration = () => { expect(transport.pages).toEqual([]); expect(transport.provider).toEqual([]); expect(sent.some(r => r.path.includes("/stages/run"))).toBe(false); expect(service.getStatus(label).active).toBeNull() }

it.each(["ai", "manual", undefined] as const)("source mirror bridge: the real client command persists the server mirror and retains selected %s classification", async source => {
  const seeded = seedPair(source)
  const command: StoryboardSaveInput = { sectioning: withText("Mirrored <words> & more"), baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, sourceTextMirror: true }
  const ack = StoryboardSaveResult.parse(await api.saveStoryboard(label, "p1", command))
  expect(storyboardPuts().map(r => r.body)).toEqual([JSON.parse(JSON.stringify(command))])
  expect(JSON.stringify(storyboardPuts()[0].body)).not.toContain("<section")
  const after = stored()
  const expectedHtml = browserEdit(mirrorHtml, setText("p1_text", "Mirrored <words> & more"))
  expect(expectedHtml).toContain('<p data-id="p1_text" class="text-lg">Mirrored &lt;words&gt; &amp; more</p><p data-id="p1_more">More words</p>')
  expect([after.source.version, after.rendering.version]).toEqual([seeded.baseVersion + 1, seeded.renderingBaseVersion + 1])
  // The Sectioning record is a person's source edit (SPEC-0002 Decision 3); the rendering keeps its classification.
  expect(after.source.data).toEqual({ ...command.sectioning, source: "manual" })
  expect(after.rendering.data).toEqual({ ...seeded.rendering, sections: [{ ...seeded.rendering.sections[0], html: expectedHtml }] })
  expect((after.rendering.data as WebRenderingOutput).source).toBe(source)
  expect(ack).toEqual({ sectioningVersion: after.source.version, renderingVersion: after.rendering.version, sectioning: after.source.data, rendering: after.rendering.data })
  expect(after.history).toContainEqual(seeded.snapshot.rendering)
  expect(bookSnapshot().p2).toEqual(seeded.snapshot.p2)
  expectNoGeneration()
})

it.each(["direct-preview", "mixed-style", "mixed-font", "mixed-script"] as const)("source mirror bridge: an ordinary real-client %s save with paired source is stamped manual", async mode => {
  const seeded = seedPair("ai")
  const editedHtml = browserEdit(mirrorHtml, doc => {
    setText("p1_text", "Mirrored words")(doc)
    const leaf = doc.querySelector('[data-id="p1_text"]')!
    if (mode === "mixed-style") leaf.setAttribute("class", "text-lg text-red-600")
    if (mode === "mixed-font") leaf.setAttribute("style", "font-family: Lexend")
    if (mode === "mixed-script") { const script = doc.createElement("script"); script.textContent = "window.userEdited=true"; doc.body.firstElementChild!.append(script) }
  })
  // The Detail preview path: the actual helper derives the paired source.
  const sourceSave = studioSourceSave(mirrorSource(), null, editedHtml)
  expect(sourceSave).toEqual({ sectioning: withText("Mirrored words"), renderingInSync: true })
  const body: StoryboardSaveInput = { rendering: { sections: [{ ...seeded.rendering.sections[0], html: editedHtml }] }, ...sourceSave, baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion }
  if (mode === "direct-preview") expect(editedHtml).toBe(browserEdit(mirrorHtml, setText("p1_text", "Mirrored words")))
  StoryboardSaveResult.parse(await api.saveStoryboard(label, "p1", body))
  expect(storyboardPuts().map(r => r.body)).toEqual([JSON.parse(JSON.stringify(body))])
  expect(storyboardPuts()[0].body).not.toHaveProperty("sourceTextMirror")
  const after = stored()
  expect(after.rendering.version).toBe(seeded.renderingBaseVersion + 1)
  expect(after.rendering.data).toMatchObject({ source: "manual", sections: body.rendering!.sections })
  expect(after.history).toContainEqual(seeded.snapshot.rendering)
  expectNoGeneration()
})

it.each(["command-with-rendering", "stale-source", "stale-rendering", "unsupported-structure", "unsupported-interactive"] as const)("source mirror bridge: the real client %s request refuses before any write and is not retried", async mode => {
  const seeded = seedPair("ai")
  if (mode === "unsupported-interactive") {
    const s = createBookStorage(label, root)
    try { s.putNodeData("web-rendering", "p1", { ...seeded.rendering, sections: [{ ...seeded.rendering.sections[0], html: mirrorHtml.replace("Words</p>", "Words<input data-activity-item=\"item-1\"/></p>") }] }) } finally { s.close() }
  }
  const s = createBookStorage(label, root)
  try {
    if (mode === "stale-source") s.putNodeData("page-sectioning", "p1", mirrorSource())
    if (mode === "stale-rendering") s.putNodeData("web-rendering", "p1", seeded.rendering)
  } finally { s.close() }
  const base = { baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion + (mode === "unsupported-interactive" ? 1 : 0) }
  const sectioning = withText("Mirrored words")
  if (mode === "unsupported-structure") sectioning.sections[0].backgroundColor = "red"
  const body: StoryboardSaveInput = mode === "command-with-rendering"
    ? { sectioning, ...base, sourceTextMirror: true, rendering: { sections: seeded.rendering.sections } }
    : { sectioning, ...base, sourceTextMirror: true }
  const before = bookSnapshot()
  const failure: unknown = await api.saveStoryboard(label, "p1", body).then(() => { throw new Error("Expected refusal") }, error => error)
  expect(failure).toBeInstanceOf(ApiError)
  // A stale original is a version conflict, never the unsupported-mirror refusal.
  const code = mode === "command-with-rendering" ? "STORYBOARD_REQUEST_INVALID" : mode.startsWith("stale-") ? "VERSION_CONFLICT" : "STORYBOARD_TEXT_MIRROR_UNSUPPORTED"
  expect(failure).toMatchObject({ status: mode === "command-with-rendering" ? 400 : 409, code })
  if (mode.startsWith("stale-")) expect((failure as ApiError).code).not.toBe("STORYBOARD_TEXT_MIRROR_UNSUPPORTED")
  // Exactly the one command: no ordinary paired fallback was sent.
  expect(storyboardPuts().map(r => r.body)).toEqual([JSON.parse(JSON.stringify(body))])
  expect(bookSnapshot()).toEqual(before)
  expectNoGeneration()
})

it("source mirror bridge: an exact no-op real client command keeps versions and writes nothing", async () => {
  const seeded = seedPair("ai")
  const ack = StoryboardSaveResult.parse(await api.saveStoryboard(label, "p1", { sectioning: mirrorSource(), baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, sourceTextMirror: true }))
  expect(ack).toMatchObject({ sectioningVersion: seeded.baseVersion, renderingVersion: seeded.renderingBaseVersion })
  expect(bookSnapshot()).toEqual(seeded.snapshot)
  expectNoGeneration()
})

it("source mirror bridge: a pure section read filter is an ordinary source-only save that keeps stored HTML and classification", async () => {
  const seeded = seedPair("ai")
  const sectioning = mirrorSource(); sectioning.sections[0].isPruned = true
  // The exact wire the mounted Detail control sends for onToggleSectionPruned.
  const body: StoryboardSaveInput = { sectioning, renderingInSync: true, baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion }
  StoryboardSaveResult.parse(await api.saveStoryboard(label, "p1", body))
  expect(storyboardPuts().map(r => r.body)).toEqual([body])
  const after = stored()
  expect(after.source.version).toBe(seeded.baseVersion + 1)
  expect(after.source.data).toMatchObject({ sections: [{ isPruned: true }] })
  expect(after.rendering).toEqual(seeded.snapshot.rendering)
  expect((after.rendering.data as WebRenderingOutput).source).toBe("ai")
  expectNoGeneration()
})

it("source mirror bridge: a pure leaf removal is an ordinary save whose changed markup is manual", async () => {
  const seeded = seedPair("ai")
  const pending = mirrorSource(); pending.sections[0].nodes[1].isPruned = true
  const editedHtml = browserEdit(mirrorHtml, doc => doc.querySelector('[data-id="p1_more"]')!.remove())
  // The Detail leaf-prune path: the actual helper keeps the pending source.
  const sourceSave = studioSourceSave(mirrorSource(), pending, editedHtml)
  expect(sourceSave).toEqual({ sectioning: pending, renderingInSync: true })
  const body: StoryboardSaveInput = { ...sourceSave, baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, rendering: { sections: [{ ...seeded.rendering.sections[0], html: editedHtml }] } }
  StoryboardSaveResult.parse(await api.saveStoryboard(label, "p1", body))
  expect(storyboardPuts()[0].body).not.toHaveProperty("sourceTextMirror")
  const after = stored()
  expect(after.source.data).toMatchObject({ sections: [{ nodes: [{ nodeId: "p1_text", isPruned: false }, { nodeId: "p1_more", isPruned: true }] }] })
  expect(after.rendering.version).toBe(seeded.renderingBaseVersion + 1)
  const html = (after.rendering.data as WebRenderingOutput).sections[0].html
  expect(html).not.toContain('data-id="p1_more"')
  expect(html).toContain('<p data-id="p1_text" class="text-lg">Words</p>')
  expect((after.rendering.data as WebRenderingOutput).source).toBe("manual")
  expectNoGeneration()
})

const refusal = (request: Promise<unknown>): Promise<unknown> => request.then(() => { throw new Error("Expected refusal") }, error => error)
const expectMirrorUnsupported = (failure: unknown) => {
  expect(failure).toBeInstanceOf(ApiError)
  expect(failure).toMatchObject({ status: 409, code: "STORYBOARD_TEXT_MIRROR_UNSUPPORTED",
    message: "This text change could not be mirrored safely. Nothing was saved; your draft is kept. Save again to save it as a manual Storyboard edit." })
}

it("source mirror bridge: a whitespace-divergent selected rendering refuses the command, then a deliberate ordinary save with the same bases is manual", async () => {
  const divergentHtml = mirrorHtml.replace('class="text-lg">Words</p>', 'class="text-lg">  Words\n</p>')
  const seeded = seedPair("ai", divergentHtml)
  const command: StoryboardSaveInput = { sectioning: withText("Mirrored words"), baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, sourceTextMirror: true }
  expectMirrorUnsupported(await refusal(api.saveStoryboard(label, "p1", command)))
  expect(storyboardPuts().map(r => r.body)).toEqual([JSON.parse(JSON.stringify(command))])
  expect(bookSnapshot()).toEqual(seeded.snapshot)
  expectNoGeneration()

  // The next deliberate Save: the editor's own textContent draft, paired by the actual helper, on the SAME original bases.
  const editedHtml = browserEdit(divergentHtml, setText("p1_text", "Mirrored words"))
  const sourceSave = studioSourceSave(mirrorSource(), withText("Mirrored words"), editedHtml, divergentHtml)
  expect(sourceSave).toEqual({ sectioning: withText("Mirrored words"), renderingInSync: true })
  const body: StoryboardSaveInput = { ...sourceSave, baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, rendering: { sections: [{ ...seeded.rendering.sections[0], html: editedHtml }] } }
  const ack = StoryboardSaveResult.parse(await api.saveStoryboard(label, "p1", body))
  expect(storyboardPuts().map(r => r.body)).toEqual([JSON.parse(JSON.stringify(command)), JSON.parse(JSON.stringify(body))])
  expect(storyboardPuts()[1].body).not.toHaveProperty("sourceTextMirror")
  const after = stored()
  expect([after.source.version, after.rendering.version]).toEqual([seeded.baseVersion + 1, seeded.renderingBaseVersion + 1])
  expect(after.source.data).toMatchObject({ sections: [{ nodes: [{ nodeId: "p1_text", text: "Mirrored words" }, { nodeId: "p1_more", text: "More words" }] }] })
  expect(after.rendering.data).toMatchObject({ source: "manual", sections: [{ html: editedHtml }] })
  expect(editedHtml).toContain('<p data-id="p1_text" class="text-lg">Mirrored words</p>')
  expect(ack).toEqual({ sectioningVersion: after.source.version, renderingVersion: after.rendering.version, sectioning: after.source.data, rendering: after.rendering.data })
  expect(after.history).toContainEqual(seeded.snapshot.rendering)
  expectNoGeneration()
})

const fixedHtml = '<div id="content" data-section-id="p1_sec001" style="position:relative;width:10px;height:20px"><p data-id="p1_text" style="position:absolute;left:0px;top:0px">Words</p><p data-id="p1_more" style="position:absolute;left:0px;top:10px">More words</p></div>'
/** A fixed-layout book's selected pair: "dedicated" keeps the semantic tree in
 * page-sectioning and the positioned tree in fixed-layout-sectioning; "legacy"
 * (v0.7.2/v0.7.3) stored the positioned tree in page-sectioning itself. */
function seedFixed(kind: "dedicated" | "legacy") {
  fs.appendFileSync(path.join(root, "config.yaml"), "page_sectioning:\n  mode: page\ndefault_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  const positioned = PageSectioningOutput.parse({ reasoning: "fixed", sections: [{ ...mirrorSource().sections[0], sectionType: "fixed-layout-page", viewport: { width: 10, height: 20 }, placement: {} }] })
  const s = createBookStorage(label, root)
  try {
    const semantic = kind === "dedicated" ? mirrorSource() : positioned
    s.putNodeData("page-sectioning", "p1", semantic)
    const treeVersion = kind === "dedicated" ? s.putNodeData("fixed-layout-sectioning", "p1", positioned) : undefined
    const rendering = WebRenderingOutput.parse({ source: "ai", ...(treeVersion && { renderTreeVersion: treeVersion }), sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "fixed-layout-page", reasoning: "seed", html: fixedHtml }] })
    s.putNodeData("web-rendering", "p1", rendering)
    return { semantic, positioned, treeVersion, rendering, baseVersion: s.getSelectedNodeVersion("page-sectioning", "p1")!, renderingBaseVersion: s.getSelectedNodeVersion("web-rendering", "p1")!, snapshot: bookSnapshot() }
  } finally { s.close() }
}

it.each(["dedicated", "legacy"] as const)("source mirror bridge: a %s fixed-layout selected pair refuses the command, then a deliberate ordinary save is manual and keeps its layout", async kind => {
  const seeded = seedFixed(kind)
  const next = structuredClone(seeded.semantic); next.sections[0].nodes[0].text = "Mirrored words"
  const command: StoryboardSaveInput = { sectioning: next, baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, sourceTextMirror: true }
  expectMirrorUnsupported(await refusal(api.saveStoryboard(label, "p1", command)))
  expect(storyboardPuts().map(r => r.body)).toEqual([JSON.parse(JSON.stringify(command))])
  expect(bookSnapshot()).toEqual(seeded.snapshot)
  expectNoGeneration()

  const editedHtml = browserEdit(fixedHtml, setText("p1_text", "Mirrored words"))
  const sourceSave = studioSourceSave(seeded.semantic, next, editedHtml, fixedHtml)
  expect(sourceSave).toEqual({ sectioning: next, renderingInSync: true })
  // The full selected rendering as the client holds it; the server owns classification and tree metadata.
  const body: StoryboardSaveInput = { ...sourceSave, baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, rendering: { ...seeded.rendering, sections: [{ ...seeded.rendering.sections[0], html: editedHtml }] } }
  const ack = StoryboardSaveResult.parse(await api.saveStoryboard(label, "p1", body))
  expect(storyboardPuts()).toHaveLength(2)
  const after = stored()
  expect([after.source.version, after.rendering.version]).toEqual([seeded.baseVersion + 1, seeded.renderingBaseVersion + 1])
  const saved = after.rendering.data as WebRenderingOutput
  expect(saved.source).toBe("manual")
  expect(saved.renderTreeVersion).toBe(seeded.treeVersion)
  expect(saved.sections).toEqual([{ ...seeded.rendering.sections[0], html: editedHtml }])
  expect(after.source.data).toMatchObject({ sections: [{ sectionType: seeded.semantic.sections[0].sectionType, nodes: [{ nodeId: "p1_text", text: "Mirrored words" }, { nodeId: "p1_more", text: "More words" }] }] })
  if (kind === "legacy") expect(after.source.data).toMatchObject({ sections: [{ viewport: { width: 10, height: 20 }, placement: {} }] })
  // The positioned tree is not the source edit's to change.
  expect(bookSnapshot().histories[2]).toEqual(seeded.snapshot.histories[2])
  expect(bookSnapshot().selected[2]).toEqual(seeded.snapshot.selected[2])
  const final = bookSnapshot()
  // The saved pair is the selected pair; prior rows, the sibling leaf and page p2 are retained.
  expect(final.selected.slice(0, 2)).toEqual([after.source.version, after.rendering.version])
  expect(after.source.data).toEqual({ ...next, source: "manual" })
  expect(saved.sections[0].html).toContain('<p data-id="p1_more" style="position:absolute;left:0px;top:10px">More words</p>')
  for (const row of seeded.snapshot.histories[0]) expect(final.histories[0]).toContainEqual(row)
  for (const row of seeded.snapshot.histories[1]) expect(final.histories[1]).toContainEqual(row)
  expect(final.p2).toEqual(seeded.snapshot.p2)
  if (kind === "dedicated") {
    // Current format: logical page-sectioning beside the selected positioned tree, which the rendering still points at.
    expect(final.selected[2]).toBe(seeded.treeVersion)
    expect(final.histories[2]).toEqual([{ version: seeded.treeVersion, data: seeded.positioned }])
    expect(seeded.positioned.sections[0]).toMatchObject({ sectionId: "p1_sec001", sectionType: "fixed-layout-page", viewport: { width: 10, height: 20 }, placement: {} })
    expect(saved.renderTreeVersion).toBe(final.selected[2])
    expect(after.source.data).toMatchObject({ sections: [{ sectionType: "text_only" }] })
    expect((after.source.data as PageSectioningOutput).sections[0]).not.toHaveProperty("viewport")
  } else {
    expect(final.selected[2]).toBeNull()
    expect(final.histories[2]).toEqual([])
    expect(saved).not.toHaveProperty("renderTreeVersion")
  }
  expect(ack).toEqual({ sectioningVersion: after.source.version, renderingVersion: after.rendering.version, sectioning: after.source.data, rendering: after.rendering.data })
  expect(after.history).toContainEqual(seeded.snapshot.rendering)
  expectNoGeneration()
})

it.each(["img", "owned-leaf"] as const)("source mirror bridge: a nested %s inside the edited leaf refuses the command with zero writes and no ordinary retry", async mode => {
  // The book's own extracted page image is the physical asset the img references.
  const imageSrc = `/api/books/${label}/images/p1_page`
  const image = await app.request(imageSrc)
  expect(image.status).toBe(200)
  const pageSource = mirrorSource()
  if (mode === "owned-leaf") { pageSource.sections[0].nodes[0].text = "Words inner"; pageSource.sections[0].nodes.push({ nodeId: "p1_inner", role: "text", text: "inner", isPruned: false }) }
  // The old textContent still equals the unchanged source text, so only the nested content refuses.
  const html = mode === "img"
    ? mirrorHtml.replace('class="text-lg">Words</p>', `class="text-lg">Words<img data-id="p1_page" src="${imageSrc}" alt=""></p>`)
    : mirrorHtml.replace('class="text-lg">Words</p>', 'class="text-lg">Words <span data-id="p1_inner">inner</span></p>')
  const seeded = seedPair("ai", html, pageSource)
  const next = structuredClone(pageSource); next.sections[0].nodes[0].text = mode === "img" ? "Mirrored words" : "Mirrored inner"
  const command: StoryboardSaveInput = { sectioning: next, baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, sourceTextMirror: true }
  expectMirrorUnsupported(await refusal(api.saveStoryboard(label, "p1", command)))
  expect(storyboardPuts().map(r => r.body)).toEqual([JSON.parse(JSON.stringify(command))])
  expect(bookSnapshot()).toEqual(seeded.snapshot)
  expect(stored().rendering.data).toEqual(seeded.rendering)
  expectNoGeneration()
})
