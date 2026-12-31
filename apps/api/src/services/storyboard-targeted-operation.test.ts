// Actual routes, writer, capture/admission, LLM client, renderer and publication;
// only the provider transport is replaced.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage, openBookDb, ownsBookWriter, withBookWriter, writeSectioningLifecycle } from "@adt/storage"
import type { LLMModel, StructuredTextRequest } from "@adt/llm"
import { PageSectioningOutput, WebRenderingOutput, StoryboardRenderRequest, StoryboardProtectionSnapshot, StoryboardGlobalPromptAmbiguityDetail, STORYBOARD_INPUT_DETAIL_MARKER, type StoryboardConsent, type StoryboardRenderOrigin } from "@adt/types"

const provider = vi.hoisted(() => ({ writerLabel: "book", calls: [] as string[], models: [] as LLMModel[], screenshots: [] as string[],
  resources: [] as import("@adt/pipeline").PreparedReviewResources[], descriptorContexts: [] as import("@adt/pipeline").ReviewApplicationContext[], closeCalls: 0, closeFailure: undefined as Error | undefined,
  onCall: async () => {}, onPrepared: async () => {}, html: (html: string) => html }))
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  const registry = real.createProviderRegistry().register({
    manifest: { id: "ollama", displayName: "targeted fixture", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "render" },
      capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
    credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "targeted-fixture", configurableOrigin: true }),
    createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
      const text = (content: unknown): string => typeof content === "string" ? content : Array.isArray(content)
        ? content.map(part => (part as { type: string }).type === "text" ? (part as { text: string }).text : "").join("") : ""
      const sent = [request.system ?? "", ...request.messages.map(message => text(message.content))].join("\n")
      expect(ownsBookWriter(path.join(root, provider.writerLabel))).toBe(true)
      provider.calls.push(sent)
      await provider.onCall()
      if (sent.includes("ANSWERS held")) return { object: { reasoning: "answers", answers: [{ id: "choice", value: "correct" }] } as T, usage: { inputTokens: 1, outputTokens: 1 } }
      if (sent.includes("STRICT ") || sent.includes("FLEX ")) return { object: { approved: true, reasoning: "looks right", content: "" } as T, usage: { inputTokens: 1, outputTokens: 1 } }
      const target = /target=\[([^|\]]*)\|([^|\]]*)\|([^\]]*)\]/.exec(sent)
      if (!target) throw new Error("Expected actual rendered prompt context")
      const leaves = target[3].split(";").filter(Boolean).map(leaf => leaf.split("~"))
      return { object: { reasoning: "generated", content: provider.html(`<div id="content"><section data-section-type="${target[1]}" data-section-id="${target[2]}">${leaves.map(([id, value]) => `<p data-id="${id}">${value}</p>`).join("")}</section></div>`) } as T,
        usage: { inputTokens: 1, outputTokens: 1 } }
    } }),
  }).freeze()
  return { ...real, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => {
    const model = real.createLLMModel({ ...options, registry }); provider.models.push(model); return model
  } }
})
vi.mock("@adt/pipeline", async original => {
  const real = await original<typeof import("@adt/pipeline")>()
  return { ...real,
    readStoryboardReviewDescriptor: (...args: Parameters<typeof real.readStoryboardReviewDescriptor>) => {
      provider.descriptorContexts.push(args[2]); return real.readStoryboardReviewDescriptor(...args)
    },
    prepareStoryboardReviewResources: async (...args: Parameters<typeof real.prepareStoryboardReviewResources>) => {
      const prepared = await real.prepareStoryboardReviewResources(...args)
      provider.resources.push(prepared)
      await provider.onPrepared()
      return prepared
    },
    createScreenshotRenderer: async () => ({ screenshot: async (document: string) => { provider.screenshots.push(document); return "c2NyZWVuc2hvdA==" },
      close: async () => { provider.closeCalls++; if (provider.closeFailure) throw provider.closeFailure } }),
  }
})
import { createReviewApplicationContext, defaultReviewResourceSource, type ReviewApplicationContext } from "@adt/pipeline"
import { reRenderPage, type ReRenderOptions } from "./page-edit-service.js"
import { createTaskService } from "./task-service.js"
import { createPageRoutes } from "../routes/pages.js"
import { createBookRoutes } from "../routes/books.js"
import { createStageRoutes } from "../routes/stages.js"
import { createStageRunner } from "./stage-runner.js"
import { createStageService } from "./stage-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"

let root: string, configPath: string, prompts: string, app: Hono
let storage: ReturnType<typeof createBookStorage>
const label = "book", first = "p1_sec001", sibling = "p1_sec002"
const section = (page: number, index: number) => ({ sectionId: `p${page}_sec00${index}`, sectionType: "text", pageNumber: page,
  isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: `p${page}_text${index}`, role: "text", text: `Words ${page}.${index}`, isPruned: false }] })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-operation-")); configPath = path.join(root, "config.yaml"); prompts = path.join(root, "prompts")
  fs.mkdirSync(prompts)
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\ndefault_model: ollama:render\ndefault_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      max_retries: 0\n")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), '{% chat role: "system" %}RENDER instructions=[{{ user_instructions }}] target=[{{ section_type }}|{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]{% endchat %}')
  storage = createBookStorage(label, root)
  for (const n of [1, 2]) {
    const pageId = `p${n}`
    storage.putExtractedPage({ pageId, pageNumber: n, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
    const sections = [section(n, 1), section(n, 2)]
    storage.putNodeData("page-sectioning", pageId, PageSectioningOutput.parse({ reasoning: "fixture", sections }))
    storage.putNodeData("web-rendering", pageId, { source: "manual", sections: sections.map((section, sectionIndex) => ({
      sectionId: section.sectionId, sectionIndex, sectionType: section.sectionType, reasoning: "retained", html: `<section data-section-id="${section.sectionId}">Original ${section.sectionId}</section>`,
    })) })
  }
  writeSectioningLifecycle(path.join(root, label), "page", true)
  provider.writerLabel = label; provider.calls = []; provider.models = []; provider.screenshots = []; provider.resources = []; provider.descriptorContexts = []; provider.closeCalls = 0; provider.closeFailure = undefined; provider.onCall = async () => {}; provider.onPrepared = async () => {}; provider.html = html => html
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus), service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().onError(errorHandler).route("/", createBookRoutes(root, undefined, configPath, undefined, undefined, prompts))
    .route("/", createStageRoutes(service, bus, decisions, root, prompts, "", configPath))
    .route("/", createPageRoutes(root, prompts, "", configPath))
})
afterEach(() => { vi.restoreAllMocks(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })
async function snapshot() {
  const response = await app.request(`/books/${label}/step-status?storyboardProtection=true`)
  expect(response.status).toBe(200)
  return StoryboardProtectionSnapshot.parse((await response.json() as { storyboardProtection: unknown }).storyboardProtection)
}
async function sectionConsent(): Promise<StoryboardConsent> {
  const current = await snapshot()
  return { action: "section", inputReceipt: current.inputReceipt, pages: current.pages.filter(page => page.pageId === "p1"), sectionIds: [first] }
}
const rerender = (body: unknown, sectionIndex = 0, signal?: AbortSignal) => app.request(`/books/${label}/pages/p1/re-render?sectionIndex=${sectionIndex}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
})

it("renders an explicitly admitted stable section through the actual client and retains its sibling exactly", async () => {
  const before = storage.getAllNodeVersions("web-rendering", "p1"), neighbor = storage.getAllNodeVersions("web-rendering", "p2")
  const origin: StoryboardRenderOrigin = { kind: "section-rerender", scope: "section", userInstruction: "Keep all facts and improve clarity" }
  const response = await rerender({ origin, targetSectionId: first, consent: await sectionConsent() })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls).toHaveLength(1)
  expect(provider.calls[0]).toContain("Keep all facts and improve clarity")
  const saved = storage.getAllNodeVersions("web-rendering", "p1")
  expect(saved[0]).toEqual(before[0])
  expect(saved).toHaveLength(2)
  expect(saved[1].data).toMatchObject({ source: "manual", sections: [{ sectionId: first }, { sectionId: sibling }] })
  expect((saved[1].data as { sections: unknown[] }).sections[1]).toEqual((before[0].data as { sections: unknown[] }).sections[1])
  expect(storage.getAllNodeVersions("web-rendering", "p2")).toEqual(neighbor)
})

it("refuses a different valid stable owner at the same numeric address before provider or output writes", async () => {
  const consent = await sectionConsent(), before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await rerender({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: sibling, consent })
  expect(response.status).toBe(409)
  expect(provider.calls).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it.each(["ai", "manual", "unknown", "imported"] as const)("automatic instructions retain %s section provenance and exact sibling content", async source => {
  const previous = storage.getLatestNodeData("web-rendering", "p1")!.data as { sections: unknown[] }
  storage.putNodeData("web-rendering", "p1", { ...previous, source: source === "unknown" ? undefined : source === "imported" ? "manual" : source,
    ...(source === "imported" ? { imported: true } : {}) })
  const before = storage.getLatestNodeData("web-rendering", "p1")!
  const response = await rerender({ origin: { kind: "section-rerender", scope: "section", automaticInstruction: "Keep the existing content IDs" }, targetSectionId: first, consent: await sectionConsent() })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls).toHaveLength(1)
  expect(provider.calls[0]).toContain("Keep the existing content IDs")
  const saved = storage.getLatestNodeData("web-rendering", "p1")!.data as { source?: string; imported?: boolean; sections: unknown[] }
  expect(saved.source).toBe(source === "unknown" ? undefined : source === "imported" ? "manual" : source)
  expect(saved.imported).toBe(source === "imported" ? true : undefined)
  expect(saved.sections[1]).toEqual((before.data as { sections: unknown[] }).sections[1])
})

it.each(["source-reorder", "selected-html", "configuration", "window"])("refuses original selected evidence after a %s change before provider entry", async change => {
  const consent = await sectionConsent()
  if (change === "source-reorder") {
    const source = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
    storage.putNodeData("page-sectioning", "p1", { ...source, sections: [...source.sections].reverse() })
  } else if (change === "selected-html") {
    const current = storage.getLatestNodeData("web-rendering", "p1")!.data as { sections: Array<{ html: string }> }
    storage.putNodeData("web-rendering", "p1", { ...current, sections: current.sections.map(section => ({ ...section, html: section.html + " changed" })) })
  } else fs.appendFileSync(configPath, change === "configuration" ? "editing_language: fr\n" : "start_page: 2\nend_page: 2\n")
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await rerender({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent })
  expect(response.status).toBe(409)
  expect(provider.calls).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it.each(["legacy-prompt", "matching-legacy-prompt", "unknown-field", "wrong-origin", "wrong-scope"])("refuses %s transport without provider or output effects", async kind => {
  const consent = await sectionConsent(), before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await rerender({ origin: { kind: kind === "wrong-origin" ? "assistant" : "section-rerender", scope: kind === "wrong-scope" ? "page" : "section",
    ...(kind === "matching-legacy-prompt" ? { userInstruction: "Typed words" } : {}) },
    targetSectionId: first, consent,
    ...(kind === "legacy-prompt" || kind === "matching-legacy-prompt" ? { prompt: "Typed words" } : {}),
    ...(kind === "unknown-field" ? { hiddenReplacement: true } : {}) })
  expect(response.status).toBe(kind === "unknown-field" ? 400 : 409)
  expect(provider.calls).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it("treats whitespace legacy prompt as absent while still requiring the exact selected consent", async () => {
  const response = await rerender({ prompt: " \n ", origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent: await sectionConsent() })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls).toHaveLength(1)
})


it.each([false, true])("accepts an original merge continuation but refuses refreshed authority after a source edit=%s", async editAfterMerge => {
  const initial = await snapshot()
  const mergeConsent: StoryboardConsent = { action: "merge", inputReceipt: initial.inputReceipt, pages: initial.pages.filter(page => page.pageId === "p1"), sectionIds: [first, sibling] }
  const merged = await app.request(`/books/${label}/pages/p1/sections/0/merge?direction=next`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ baseVersion: 1, storyboardConsent: mergeConsent }),
  })
  expect(merged.status, await merged.clone().text()).toBe(200)
  const result = await merged.json() as { mergedSectionIndex: number; continuations: unknown[] }
  expect(result.continuations).toHaveLength(1)
  const continuation = StoryboardRenderRequest.parse(result.continuations[0])
  expect(continuation).toMatchObject({ pageId: "p1", origin: { kind: "merge-render", scope: "section" }, sectionIds: [first] })
  expect(continuation.consent?.operationId).toBeDefined()
  if (editAfterMerge) {
    const row = storage.getLatestNodeData("page-sectioning", "p1")!, source = PageSectioningOutput.parse(row.data)
    source.sections[0].nodes[0].text = "Edited after the committed merge"
    const saved = await app.request(`/books/${label}/pages/p1/sectioning`, { method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...source, baseVersion: row.version }) })
    expect(saved.status, await saved.clone().text()).toBe(200)
    const fresh = await snapshot()
    // A fresh public snapshot is not permission to reuse an old structural operation.
    continuation.consent = { ...continuation.consent!, inputReceipt: fresh.inputReceipt, pages: fresh.pages.filter(page => page.pageId === "p1") }
  }
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await rerender({ origin: continuation.origin, targetSectionId: continuation.sectionIds[0], consent: continuation.consent }, result.mergedSectionIndex)
  expect(response.status).toBe(editAfterMerge ? 409 : 200)
  expect(provider.calls).toHaveLength(editAfterMerge ? 0 : 1)
  if (editAfterMerge) expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})


function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

it("retains original writer and held output until an aborted actual backend settles, then releases without a cache write", async () => {
  const controller = new AbortController(), reason = new Error("Targeted render cancelled")
  const started = deferred<void>(), release = deferred<void>()
  provider.onCall = async () => { started.resolve(); await release.promise }
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  const options: ReRenderOptions = { label, pageId: "p1", sectionIndex: 0, targetSectionId: first,
    origin: { kind: "section-rerender", scope: "section" }, consent: await sectionConsent(),
    booksDir: root, promptsDir: prompts, configPath, credentials: {}, signal: controller.signal }
  let settled = false
  const pending = reRenderPage(options)
  const failure = pending.then(() => { settled = true; return undefined }, error => { settled = true; return error })
  await started.promise
  try {
    controller.abort(reason)
    await Promise.resolve()
    expect(settled).toBe(false)
    await expect((async () => withBookWriter(path.join(root, label), async () => undefined))()).rejects.toMatchObject({ code: "BOOK_BUSY" })
    expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  } finally { release.resolve(); await failure }
  expect(Object.is(await failure, reason)).toBe(true)
  expect(provider.calls).toHaveLength(1)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  const cache = path.join(root, label, ".cache")
  expect(fs.existsSync(cache) ? fs.readdirSync(cache, { recursive: true }).filter(file => String(file).endsWith(".json")) : []).toEqual([])
  await expect(withBookWriter(path.join(root, label), async () => "released")).resolves.toBe("released")
})

it("forwards the attempt guard to a real retained model including explicit-message cache hits after completion", async () => {
  const request = { schema: z.object({ reasoning: z.string(), content: z.string() }), messages: [
    { role: "user" as const, content: "target=[text|p1_sec001|p1_text1~Words 1.1;]" },
  ] }
  provider.onCall = async () => {
    if (provider.calls.length === 1) {
      const positive = await provider.models[provider.models.length - 1].generateObject(request)
      expect(positive.object).toHaveProperty("content")
    }
  }
  const response = await rerender({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent: await sectionConsent() })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls).toHaveLength(2)
  const retained = provider.models[provider.models.length - 1]
  await withBookWriter(path.join(root, label), async () => {
    await expect(retained.generateObject(request)).rejects.toThrow()
  })
  expect(provider.calls).toHaveLength(2)
  // This is real factory guard forwarding/cache continuation proof; sealed and
  // disposed attempt checks overlap, not a witness-only or Resume claim.
})

it.each([false, true])("publishes ordinary accepted batch work and retains later missing-page output=%s", async missing => {
  const current = await snapshot(), before = storage.getAllNodeVersions("web-rendering", "p2")
  if (missing) storage.putNodeData("page-sectioning", "p2", null)
  const observed = missing ? await snapshot() : current
  const consent: StoryboardConsent = { action: "stage", inputReceipt: observed.inputReceipt, pages: observed.pages, sectionIds: [] }
  const response = await app.request(`/books/${label}/pages/re-render`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageIds: ["p1", "p2"], consent,
    requests: ["p1", "p2"].map(pageId => ({ pageId, origin: { kind: "page-rerender", scope: "page" }, sectionIds: [], consent })) }) })
  expect(response.status, await response.clone().text()).toBe(missing ? 409 : 200)
  expect(provider.calls).toHaveLength(missing ? 2 : 4)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toHaveLength(2)
  if (missing) expect(storage.getAllNodeVersions("web-rendering", "p2")).toEqual(before)
  else expect(storage.getAllNodeVersions("web-rendering", "p2")).toHaveLength(2)
})

it.each(["duplicate-pages", "duplicate-requests", "foreign-request", "section-request"])("rejects %s batch membership before enqueue or provider", async kind => {
  const observed = await snapshot(), before = ["p1", "p2"].map(pageId => storage.getAllNodeVersions("web-rendering", pageId))
  const consent: StoryboardConsent = { action: "stage", inputReceipt: observed.inputReceipt, pages: observed.pages, sectionIds: [] }
  const requests = ["p1", kind === "duplicate-requests" ? "p1" : kind === "foreign-request" ? "p3" : "p2"].map(pageId => ({ pageId, origin: { kind: "page-rerender", scope: kind === "section-request" ? "section" : "page" }, sectionIds: [], consent }))
  const response = await app.request(`/books/${label}/pages/re-render`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pageIds: kind === "duplicate-pages" ? ["p1", "p1"] : ["p1", "p2"], requests, consent }) })
  expect(response.status).toBe(400)
  expect(provider.calls).toHaveLength(0)
  expect(["p1", "p2"].map(pageId => storage.getAllNodeVersions("web-rendering", pageId))).toEqual(before)
  expect(storage.getStepRuns().some(run => run.status === "running")).toBe(false)
})


async function configureReview() {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("      max_retries: 0", "      max_retries: 0\n      visual_refinement:\n        enabled: true\n        max_iterations: 1") + "visual_review:\n  model: ollama:review\n")
  fs.writeFileSync(path.join(prompts, "visual_review.liquid"), '{% chat role: "system" %}STRICT review{% endchat %}')
  fs.writeFileSync(path.join(prompts, "visual_review_flexible.liquid"), '{% chat role: "system" %}FLEX review{% endchat %}')
  const application = path.join(root, "application"), webAssetsDir = path.join(application, "assets", "adt"), runtime = path.join(application, "apps", "adt-runtime", "src")
  fs.mkdirSync(path.join(webAssetsDir, "fonts"), { recursive: true }); fs.mkdirSync(runtime, { recursive: true })
  fs.writeFileSync(path.join(webAssetsDir, "tailwind_css.css"), '@import "tailwindcss";')
  const bundle = path.join(webAssetsDir, "base.bundle.min.js")
  fs.writeFileSync(bundle, 'const marker = "p-[173px]";')
  fs.writeFileSync(path.join(runtime, "ui.tsx"), 'export const UI = () => <nav className="italic" />')
  fs.writeFileSync(path.join(webAssetsDir, "fonts", "Merriweather-VariableFont.woff2"), "regular-font")
  fs.writeFileSync(path.join(webAssetsDir, "fonts", "Merriweather-Italic-VariableFont.woff2"), "italic-font")
  const source = defaultReviewResourceSource(webAssetsDir)
  const context = await createReviewApplicationContext({ webAssetsDir, source })
  return { webAssetsDir, context, source, bundle }
}
function mountReview(webAssetsDir: string, context?: ReviewApplicationContext) {
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus), service = createStageService(createStageRunner(), bus, decisions)
  return new Hono().onError(errorHandler).route("/", createBookRoutes(root, webAssetsDir, configPath, undefined, undefined, prompts))
    .route("/", createStageRoutes(service, bus, decisions, root, prompts, webAssetsDir, configPath, context))
    .route("/", createPageRoutes(root, prompts, webAssetsDir, configPath, undefined, context))
}

it("uses the actual held screenshot builder after application assets mutate during real targeted provider work", async () => {
  const review = await configureReview()
  app = mountReview(review.webAssetsDir, review.context)
  provider.onCall = async () => { if (provider.calls.length === 1) fs.writeFileSync(review.bundle, 'const marker = "p-[181px]";') }
  const response = await rerender({ origin: { kind: "section-rerender", scope: "section", userInstruction: "Keep every fact" }, targetSectionId: first, consent: await sectionConsent() })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls).toHaveLength(2)
  expect(provider.screenshots).toHaveLength(3)
  expect(provider.screenshots.every(document => /padding:\s*173px/.test(document) && !/padding:\s*181px/.test(document))).toBe(true)
  expect(provider.closeCalls).toBe(1)
  expect(provider.resources).toHaveLength(1)
  expect(provider.resources.every(prepared => prepared.resources.frozen === false)).toBe(true)
})

it.each([false, true])("projects read-only unknown AI work using only an actual startup review owner (owner=%s)", async owner => {
  const review = await configureReview()
  app = mountReview(review.webAssetsDir, owner ? review.context : undefined)
  const existing = WebRenderingOutput.parse(storage.getLatestNodeData("web-rendering", "p1")?.data)
  storage.putNodeData("web-rendering", "p1", { ...existing, source: "ai" })
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  const observed = await snapshot()
  expect(observed.workProjection?.work.map(page => page.pageId)).toEqual(["p1"])
  expect(observed.workProjection?.manual.map(page => page.pageId)).toEqual(["p2"])
  expect(provider.descriptorContexts).toEqual(owner ? [review.context] : [])
  expect(provider.calls).toHaveLength(0); expect(provider.resources).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it("does not substitute a context when actual targeted review is enabled without the startup owner", async () => {
  const review = await configureReview()
  app = mountReview(review.webAssetsDir)
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await rerender({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent: await sectionConsent() })
  expect(response.status).not.toBe(200)
  expect(provider.calls).toHaveLength(0)
  expect(provider.resources).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it.each(["origin", "target", "consent"])("owns original targeted %s before the actual held-resource await", async mutation => {
  const review = await configureReview(), started = deferred<void>(), release = deferred<void>()
  app = mountReview(review.webAssetsDir, review.context)
  const options: ReRenderOptions = { label, pageId: "p1", sectionIndex: 0, targetSectionId: first, origin: { kind: "section-rerender", scope: "section", userInstruction: "Original instruction" },
    consent: await sectionConsent(), booksDir: root, promptsDir: prompts, configPath, credentials: {}, webAssetsDir: review.webAssetsDir, reviewApplicationContext: review.context }
  provider.onPrepared = async () => { started.resolve(); await release.promise }
  const pending = reRenderPage(options)
  await started.promise
  if (mutation === "origin") options.origin!.userInstruction = "Mutated instruction"
  if (mutation === "target") options.targetSectionId = sibling
  if (mutation === "consent") options.consent!.pages[0].pageId = "p2"
  release.resolve()
  await expect(pending).resolves.toHaveProperty("version", 2)
  expect(provider.calls[0]).toContain("Original instruction")
  expect(provider.calls[0]).not.toContain("Mutated instruction")
  expect(provider.resources.every(prepared => !prepared.resources.frozen)).toBe(true)
})

async function mergeSection() {
  const observed = await snapshot(), row = storage.getLatestNodeData("page-sectioning", "p1")!
  const consent: StoryboardConsent = { action: "merge", inputReceipt: observed.inputReceipt, pages: observed.pages.filter(page => page.pageId === "p1"), sectionIds: [first, sibling] }
  const response = await app.request(`/books/${label}/pages/p1/sections/0/merge?direction=next`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ baseVersion: row.version, storyboardConsent: consent }) })
  expect(response.status, await response.clone().text()).toBe(200)
  const result = await response.json() as { mergedSectionIndex: number; continuations: unknown[] }
  expect(result.continuations).toHaveLength(1)
  return { index: result.mergedSectionIndex, request: StoryboardRenderRequest.parse(result.continuations[0]) }
}
function currentContinuation(request: ReturnType<typeof StoryboardRenderRequest.parse>, observed: ReturnType<typeof StoryboardProtectionSnapshot.parse>) {
  return { ...request, consent: { ...request.consent!, inputReceipt: observed.inputReceipt, pages: observed.pages.filter(page => page.pageId === request.pageId) } }
}

it.each(["rendering", "source"])("retains only the selected trusted marker through an actual no-op %s save", async node => {
  const merged = await mergeSection(), selected = storage.getLatestNodeData("web-rendering", "p1")!.data as { mergeState: unknown; sections: unknown[] }
  const source = storage.getLatestNodeData("page-sectioning", "p1")!, rendering = storage.getLatestNodeData("web-rendering", "p1")!
  const response = await app.request(`/books/${label}/pages/p1/${node === "source" ? "sectioning" : "rendering"}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(node === "source" ? { ...PageSectioningOutput.parse(source.data), baseVersion: source.version }
      : { sections: selected.sections, baseVersion: rendering.version, mergeState: { operationId: "00000000-0000-4000-8000-000000000000", scope: "page", pageIds: ["p1", "p2"], sectionIds: [] } }),
  })
  expect(response.status, await response.clone().text()).toBe(200)
  const retained = storage.getLatestNodeData("web-rendering", "p1")!.data as { mergeState: unknown; sections: unknown[] }
  expect(retained.mergeState).toEqual(selected.mergeState)
  expect(retained.mergeState).toHaveProperty("operationId", merged.request.consent!.operationId)
  expect(retained.sections).toEqual(selected.sections)
  expect(provider.calls).toHaveLength(0)
})

it("does not accept supplied operation markers through public rendering or aggregate saves", async () => {
  const marker = { operationId: "00000000-0000-4000-8000-000000000000", scope: "section", pageIds: ["p1"], sectionIds: [first] }
  for (const aggregate of [false, true]) {
    const row = storage.getLatestNodeData("web-rendering", "p1")!, content = row.data as { sections: unknown[] }
    const response = await app.request(`/books/${label}/pages/p1/${aggregate ? "storyboard" : "rendering"}`, { method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(aggregate ? { rendering: { sections: content.sections, mergeState: marker }, renderingBaseVersion: row.version }
        : { sections: content.sections, mergeState: marker, baseVersion: row.version }) })
    expect(response.status, await response.clone().text()).toBe(200)
    expect(storage.getLatestNodeData("web-rendering", "p1")!.data).not.toHaveProperty("mergeState")
  }
})

it("invalidates the selected marker after an actual server image edit even with a fresh public receipt and old operation ID", async () => {
  fs.appendFileSync(configPath, 'default_image_generation_model: "google:gemini-3.1-flash-image"\n')
  const initial = storage.getLatestNodeData("web-rendering", "p1")!.data as { sections: Array<{ html: string }> }
  initial.sections[0].html = initial.sections[0].html.replace("</section>", '<img data-id="p1_page" src="/api/books/book/images/p1_page" width="10" height="20" /></section>')
  storage.putNodeData("web-rendering", "p1", initial)
  const merged = await mergeSection(), source = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data).sections
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAYAAADkOT91AAAAH0lEQVR4AV3BwREAMAiAMMr+O1ufHsmbxSEhISEh8QGPSwQIxMxWxQAAAABJRU5ErkJggg=="
  const imageProvider = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ status: "completed", steps: [
    { type: "model_output", content: [{ type: "image", mime_type: "image/png", data: png }] },
  ] }))
  const edit = await app.request(`/books/${label}/images/ai-generate?pageId=p1`, { method: "POST", headers: { "Content-Type": "application/json", "X-Google-API-Key": "google-test" },
    body: JSON.stringify({ prompt: "a diagram", targetImageId: "p1_page", sectionIndex: 0, mode: "swap" }) })
  expect(edit.status, await edit.clone().text()).toBe(200)
  expect(imageProvider).toHaveBeenCalledOnce()
  expect(PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data).sections).toEqual(source)
  const selected = storage.getLatestNodeData("web-rendering", "p1")!
  expect(selected.data).not.toHaveProperty("mergeState")
  const request = currentContinuation(merged.request, await snapshot())
  const response = await rerender({ origin: request.origin, targetSectionId: first, consent: request.consent }, merged.index)
  expect(response.status).toBe(409)
  expect(provider.calls).toHaveLength(0)
  expect(storage.getLatestNodeData("web-rendering", "p1")).toEqual(selected)
})

it("rolls back a source edit and marker invalidation together when the real marker write fails", async () => {
  const merged = await mergeSection(), before = ["page-sectioning", "web-rendering"].map(node => storage.getAllNodeVersions(node, "p1"))
  const source = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
  source.sections[0].nodes[0].text = "Changed before injected failure"
  const db = openBookDb(path.join(root, label, `${label}.db`))
  try {
    db.exec("CREATE TRIGGER refuse_marker BEFORE INSERT ON node_data WHEN NEW.node='web-rendering' AND NEW.item_id='p1' BEGIN SELECT RAISE(ABORT, 'injected marker failure'); END")
    const response = await app.request(`/books/${label}/pages/p1/sectioning`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...source, baseVersion: before[0].at(-1)!.version }) })
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain("injected marker failure")
    expect(["page-sectioning", "web-rendering"].map(node => storage.getAllNodeVersions(node, "p1"))).toEqual(before)
  } finally { db.exec("DROP TRIGGER refuse_marker"); db.close() }
  const positive = await rerender({ origin: merged.request.origin, targetSectionId: first, consent: merged.request.consent }, merged.index)
  expect(positive.status, await positive.clone().text()).toBe(200)
})

it.each([false, true])("commits both cross-page markers atomically and returns exact page continuations (rollback=%s)", async rollback => {
  const observed = await snapshot(), before = ["p1", "p2"].map(pageId => ["page-sectioning", "web-rendering"].map(node => storage.getAllNodeVersions(node, pageId)))
  const consent: StoryboardConsent = { action: "merge", inputReceipt: observed.inputReceipt, pages: observed.pages, sectionIds: [sibling, "p2_sec001"] }
  const db = openBookDb(path.join(root, label, `${label}.db`))
  try {
    if (rollback) db.exec("CREATE TRIGGER refuse_second_marker BEFORE INSERT ON node_data WHEN NEW.node='web-rendering' AND NEW.item_id='p2' BEGIN SELECT RAISE(ABORT, 'injected second marker failure'); END")
    const merged = await app.request(`/books/${label}/pages/p1/sections/1/merge-cross-page?direction=next`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseVersion: 1, targetBaseVersion: 1, storyboardConsent: consent }) })
    expect(merged.status, await merged.clone().text()).toBe(rollback ? 500 : 200)
    if (rollback) {
      expect(["p1", "p2"].map(pageId => ["page-sectioning", "web-rendering"].map(node => storage.getAllNodeVersions(node, pageId)))).toEqual(before)
      expect(provider.calls).toHaveLength(0)
    } else {
      const body = await merged.json() as { continuations: unknown[]; sourcePageId: string; targetPageId: string }
      expect(body).toMatchObject({ sourcePageId: "p1", targetPageId: "p2" })
      const requests = body.continuations.map(item => StoryboardRenderRequest.parse(item))
      expect(requests.map(request => [request.pageId, request.origin, request.sectionIds])).toEqual([
        ["p1", { kind: "merge-render", scope: "page" }, []], ["p2", { kind: "merge-render", scope: "page" }, []],
      ])
      const selected = ["p1", "p2"].map(pageId => storage.getLatestNodeData("web-rendering", pageId)!.data as { mergeState: { operationId: string }; sections: unknown[] })
      expect(selected[0].mergeState.operationId).toBe(selected[1].mergeState.operationId)
      expect(requests.every(request => request.consent!.operationId === selected[0].mergeState.operationId)).toBe(true)
      expect(selected.every(row => row.sections.length === 0)).toBe(true)
      const response = await app.request(`/books/${label}/pages/re-render`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageIds: ["p1", "p2"], requests }) })
      expect(response.status, await response.clone().text()).toBe(200)
      expect(provider.calls).toHaveLength(3)
      for (const pageId of ["p1", "p2"]) expect(storage.getLatestNodeData("web-rendering", pageId)!.data).toMatchObject({ source: "ai" })
    }
  } finally { if (rollback) db.exec("DROP TRIGGER refuse_second_marker"); db.close() }
})

it("SB-AC-8.5: an admitted merge-render continuation that fails at the provider keeps committed structure and eligible missing output", async () => {
  const observed = await snapshot()
  const consent: StoryboardConsent = { action: "merge", inputReceipt: observed.inputReceipt, pages: observed.pages, sectionIds: [sibling, "p2_sec001"] }
  const merged = await app.request(`/books/${label}/pages/p1/sections/1/merge-cross-page?direction=next`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseVersion: 1, targetBaseVersion: 1, storyboardConsent: consent }) })
  expect(merged.status, await merged.clone().text()).toBe(200)
  const requests = (await merged.json() as { continuations: unknown[] }).continuations.map(item => StoryboardRenderRequest.parse(item))
  expect(requests.map(request => [request.pageId, request.origin])).toEqual([["p1", { kind: "merge-render", scope: "page" }], ["p2", { kind: "merge-render", scope: "page" }]])
  const committed = mergeHistory(["p1", "p2"]), owners = ["p1", "p2"].map(ownerShape)
  const markers = ["p1", "p2"].map(pageId => storage.getLatestNodeData("web-rendering", pageId)!)
  expect(markers.every(row => (row.data as { sections: unknown[] }).sections.length === 0)).toBe(true)
  provider.onCall = async () => { throw new Error("injected provider failure") }
  const response = await app.request(`/books/${label}/pages/re-render`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageIds: ["p1", "p2"], requests }) })
  // Admitted, not refused before the provider: the actual merge-render prompt reached the stub.
  expect(response.status).toBe(500)
  expect(provider.calls).toHaveLength(1)
  expect(provider.calls[0]).toMatch(/^RENDER instructions=\[\] target=\[text\|p1_sec001\|/)
  // Committed structure, the selected empty merge markers and all history are retained exactly.
  expect(mergeHistory(["p1", "p2"])).toEqual(committed)
  expect(["p1", "p2"].map(ownerShape)).toEqual(owners)
  expect(["p1", "p2"].map(pageId => storage.getLatestNodeData("web-rendering", pageId))).toEqual(markers)
  expect(markers.every(row => !JSON.stringify(row.data).includes("Original "))).toBe(true)
  // Eligible missing output: merge-invalidated, present, counted as work, in neither protection group.
  const after = await snapshot()
  for (const pageId of ["p1", "p2"]) expect(after.pages.find(page => page.pageId === pageId)).toMatchObject({ exists: true, classification: "merge-invalidated" })
  expect(after.workProjection!.work).toEqual([{ pageId: "p1" }, { pageId: "p2" }])
  expect([...after.workProjection!.manual, ...after.workProjection!.unknown]).toEqual([])
  expect([after.workCount, after.workProjection!.workCount]).toEqual([2, 2])
})

// Each refused consent is canonical for a real observed page/owner scope; only
// its relation to the requested merge (or its receipt) is wrong.
const mergeHistory = (pageIds: string[]) => pageIds.map(pageId => ["page-sectioning", "web-rendering"].map(node => storage.getAllNodeVersions(node, pageId)))
const ownerShape = (pageId: string) => PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", pageId)!.data).sections.map(s => [s.sectionId, s.nodes.map(n => n.nodeId)])

it.each(["positive", "stale-receipt", "wrong-page", "extra-page", "wrong-section-pair"] as const)("same-page merge requires current consent for exactly its page and owner pair: %s", async kind => {
  // A third real p1 owner so a different valid p1 pair exists.
  const sections = [section(1, 1), section(1, 2), section(1, 3)]
  storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "fixture", sections }))
  storage.putNodeData("web-rendering", "p1", { source: "manual", sections: sections.map((s, sectionIndex) => ({
    sectionId: s.sectionId, sectionIndex, sectionType: s.sectionType, reasoning: "retained", html: `<section data-section-id="${s.sectionId}">Original ${s.sectionId}</section>`,
  })) })
  const observed = await snapshot(), row = storage.getLatestNodeData("page-sectioning", "p1")!
  const [pageIds, sectionIds] = ({
    "positive": [["p1"], [first, sibling]], "stale-receipt": [["p1"], [first, sibling]],
    "wrong-page": [["p2"], ["p2_sec001", "p2_sec002"]], "extra-page": [["p1", "p2"], [first, sibling]],
    "wrong-section-pair": [["p1"], [sibling, "p1_sec003"]],
  } as const)[kind]
  const consent: StoryboardConsent = { action: "merge", inputReceipt: observed.inputReceipt, pages: observed.pages.filter(page => (pageIds as readonly string[]).includes(page.pageId)), sectionIds: [...sectionIds] }
  expect(consent.pages.map(page => page.pageId)).toEqual(pageIds)
  expect(consent.sectionIds.every(owner => consent.pages.some(page => page.sectionIds.includes(owner)))).toBe(true)
  if (kind === "stale-receipt") {
    fs.appendFileSync(configPath, "editing_language: fr\n")
    expect((await snapshot()).inputReceipt).not.toBe(observed.inputReceipt)
  }
  const before = mergeHistory(["p1", "p2"])
  const response = await app.request(`/books/${label}/pages/p1/sections/0/merge?direction=next`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseVersion: row.version, storyboardConsent: consent }) })
  expect(provider.calls).toHaveLength(0)
  if (kind !== "positive") {
    expect(response.status, await response.clone().text()).toBe(409)
    expect(mergeHistory(["p1", "p2"])).toEqual(before)
    return
  }
  expect(response.status, await response.clone().text()).toBe(200)
  const result = await response.json() as { mergedSectionIndex: number; continuations: unknown[] }
  expect(result.mergedSectionIndex).toBe(0)
  expect(result.continuations.map(item => StoryboardRenderRequest.parse(item))).toMatchObject([{ pageId: "p1", origin: { kind: "merge-render", scope: "section" }, sectionIds: [first] }])
  expect(ownerShape("p1")).toEqual([[first, ["p1_text1", "p1_text2"]], ["p1_sec003", ["p1_text3"]]])
  expect(mergeHistory(["p2"])).toEqual([before[1]])
})

it.each(["positive", "stale-receipt", "wrong-page", "wrong-neighbor", "extra-page", "wrong-section-pair"] as const)("cross-page merge requires current consent for exactly its two pages and owner pair: %s", async kind => {
  // A third real page so a different valid neighbouring scope exists.
  storage.putExtractedPage({ pageId: "p3", pageNumber: 3, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: "p3", imageId: "p3_page", buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
  const thirdSections = [section(3, 1), section(3, 2)]
  storage.putNodeData("page-sectioning", "p3", PageSectioningOutput.parse({ reasoning: "fixture", sections: thirdSections }))
  storage.putNodeData("web-rendering", "p3", { source: "manual", sections: thirdSections.map((s, sectionIndex) => ({
    sectionId: s.sectionId, sectionIndex, sectionType: s.sectionType, reasoning: "retained", html: `<section data-section-id="${s.sectionId}">Original ${s.sectionId}</section>`,
  })) })
  const observed = await snapshot(), sourceRow = storage.getLatestNodeData("page-sectioning", "p1")!, targetRow = storage.getLatestNodeData("page-sectioning", "p2")!
  const [pageIds, sectionIds] = ({
    "positive": [["p1", "p2"], [sibling, "p2_sec001"]], "stale-receipt": [["p1", "p2"], [sibling, "p2_sec001"]],
    "wrong-page": [["p2", "p3"], ["p2_sec002", "p3_sec001"]], "wrong-neighbor": [["p1", "p3"], [sibling, "p3_sec001"]],
    "extra-page": [["p1", "p2", "p3"], [sibling, "p2_sec001"]], "wrong-section-pair": [["p1", "p2"], [first, "p2_sec001"]],
  } as const)[kind]
  const consent: StoryboardConsent = { action: "merge", inputReceipt: observed.inputReceipt, pages: observed.pages.filter(page => (pageIds as readonly string[]).includes(page.pageId)), sectionIds: [...sectionIds] }
  expect(consent.pages.map(page => page.pageId)).toEqual(pageIds)
  expect(consent.sectionIds.every(owner => consent.pages.some(page => page.sectionIds.includes(owner)))).toBe(true)
  if (kind === "stale-receipt") {
    fs.appendFileSync(configPath, "editing_language: fr\n")
    expect((await snapshot()).inputReceipt).not.toBe(observed.inputReceipt)
  }
  const before = mergeHistory(["p1", "p2", "p3"])
  const response = await app.request(`/books/${label}/pages/p1/sections/1/merge-cross-page?direction=next`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseVersion: sourceRow.version, targetBaseVersion: targetRow.version, storyboardConsent: consent }) })
  expect(provider.calls).toHaveLength(0)
  if (kind !== "positive") {
    expect(response.status, await response.clone().text()).toBe(409)
    expect(mergeHistory(["p1", "p2", "p3"])).toEqual(before)
    return
  }
  expect(response.status, await response.clone().text()).toBe(200)
  const body = await response.json() as { continuations: unknown[]; sourcePageId: string; targetPageId: string }
  expect(body).toMatchObject({ sourcePageId: "p1", targetPageId: "p2" })
  const requests = body.continuations.map(item => StoryboardRenderRequest.parse(item))
  expect(requests.map(request => [request.pageId, request.origin, request.sectionIds])).toEqual([
    ["p1", { kind: "merge-render", scope: "page" }, []], ["p2", { kind: "merge-render", scope: "page" }, []],
  ])
  expect(new Set(requests.map(request => request.consent!.operationId)).size).toBe(1)
  expect(ownerShape("p1")).toEqual([[first, ["p1_text1"]]])
  expect(ownerShape("p2")).toEqual([["p2_sec001", ["p1_text2", "p2_text1"]], ["p2_sec002", ["p2_text2"]]])
  expect(mergeHistory(["p3"])).toEqual([before[2]])
})

it("records typed instruction as manual even for identical generated bytes and does not churn an identical manual repeat", async () => {
  const initial = storage.getLatestNodeData("web-rendering", "p1")!.data as object
  storage.putNodeData("web-rendering", "p1", { ...initial, source: "ai" })
  const automatic = await rerender({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent: await sectionConsent() })
  expect(automatic.status, await automatic.clone().text()).toBe(200)
  const generated = storage.getLatestNodeData("web-rendering", "p1")!
  expect(generated.data).toMatchObject({ source: "ai" })
  const instruction = { kind: "section-rerender", scope: "section", userInstruction: "Keep the exact content" }
  const manual = await rerender({ origin: instruction, targetSectionId: first, consent: await sectionConsent() })
  expect(manual.status, await manual.clone().text()).toBe(200)
  const saved = storage.getLatestNodeData("web-rendering", "p1")!
  expect(saved.version).toBe(generated.version + 1)
  expect(saved.data).toMatchObject({ source: "manual" })
  expect((saved.data as { sections: unknown[] }).sections).toEqual((generated.data as { sections: unknown[] }).sections)
  const repeat = await rerender({ origin: instruction, targetSectionId: first, consent: await sectionConsent() })
  expect(repeat.status, await repeat.clone().text()).toBe(200)
  expect(storage.getLatestNodeData("web-rendering", "p1")).toEqual(saved)
  // Each explicit section re-render is fresh, so the repeat calls the provider
  // again; its identical bytes still create no new version.
  expect(provider.calls).toHaveLength(3)
})

it("cancels synchronous HTTP work without releasing its writer or writing late cache/output before backend settlement", async () => {
  const controller = new AbortController(), started = deferred<void>(), release = deferred<void>()
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  provider.onCall = async () => { started.resolve(); await release.promise }
  let settled = false
  const pending = Promise.resolve(rerender({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent: await sectionConsent() }, 0, controller.signal))
  void pending.then(() => { settled = true }, () => { settled = true })
  await started.promise
  try {
    controller.abort(new Error("private synchronous cancel reason"))
    await Promise.resolve()
    expect(settled).toBe(false)
    await expect((async () => withBookWriter(path.join(root, label), async () => undefined))()).rejects.toMatchObject({ code: "BOOK_BUSY" })
    expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  } finally { release.resolve() }
  const response = await pending
  expect(response.status).not.toBe(200)
  expect(await response.text()).not.toContain("private synchronous cancel reason")
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  const cache = path.join(root, label, ".cache")
  expect(fs.existsSync(cache) ? fs.readdirSync(cache, { recursive: true }).filter(file => String(file).endsWith(".json")) : []).toEqual([])
  await expect(withBookWriter(path.join(root, label), async () => "released")).resolves.toBe("released")
})

it("does not cancel an accepted background task when its submission HTTP signal aborts", async () => {
  const bus = createBookEventBus(), tasks = createTaskService(bus, root), terminal = deferred<string>()
  bus.addListener(label, event => { if (event.type === "task" && ["task-complete", "task-error"].includes(event.data.type)) terminal.resolve(event.data.type) })
  const taskApp = new Hono().onError(errorHandler).route("/", createPageRoutes(root, prompts, "", configPath, tasks))
  const controller = new AbortController(), started = deferred<void>(), release = deferred<void>()
  provider.onCall = async () => { started.resolve(); await release.promise }
  const response = await taskApp.request(`/books/${label}/pages/p1/re-render?sectionIndex=0`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent: await sectionConsent() }), signal: controller.signal })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(await response.json()).toHaveProperty("taskId")
  try {
    await Promise.race([started.promise, terminal.promise.then(type => { throw new Error(`Task settled before backend entry: ${type}`) })])
    controller.abort(new Error("submission connection closed"))
    expect(tasks.getActiveTasks(label)[0].status).toBe("running")
  } finally { release.resolve() }
  await expect(terminal.promise).resolves.toBe("task-complete")
  expect(provider.calls).toHaveLength(1)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toHaveLength(2)
})

it("refuses an already aborted request before enqueue/provider or running-step writes", async () => {
  const bus = createBookEventBus(), tasks = createTaskService(bus, root), submitted = vi.spyOn(tasks, "submitTask")
  const taskApp = new Hono().onError(errorHandler).route("/", createPageRoutes(root, prompts, "", configPath, tasks))
  const consent = await sectionConsent(), before = storage.getAllNodeVersions("web-rendering", "p1")
  const controller = new AbortController(); controller.abort(new Error("request already closed"))
  const response = await taskApp.request(`/books/${label}/pages/p1/re-render?sectionIndex=0`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent }), signal: controller.signal })
  expect(response.status).not.toBe(200)
  expect(submitted).not.toHaveBeenCalled()
  expect(provider.calls).toHaveLength(0)
  expect(storage.getStepRuns().some(run => run.status === "running")).toBe(false)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it.each(["-1", "0.5", "owner"])("refuses invalid numeric section query %s before provider or output", async query => {
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await app.request(`/books/${label}/pages/p1/re-render?sectionIndex=${query}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ consent: await sectionConsent() }) })
  expect(response.status).toBe(400)
  expect(provider.calls).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it("rejects nonempty legacy prompt without an origin rather than deriving deliberate authority", async () => {
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await rerender({ prompt: "Improve this", consent: await sectionConsent(), targetSectionId: first })
  expect(response.status).toBe(409)
  expect(provider.calls).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it("retains original consent from accepted precheck until the real queued worker starts", async () => {
  const consent = await sectionConsent(), before = storage.getAllNodeVersions("web-rendering", "p1")
  const tasks = createTaskService(createBookEventBus(), root), submit = tasks.submitTask.bind(tasks)
  const spy = vi.spyOn(tasks, "submitTask").mockImplementation((...args) => {
    const source = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
    storage.putNodeData("page-sectioning", "p1", { ...source, sections: [...source.sections].reverse() })
    return submit(...args)
  })
  const queued = new Hono().onError(errorHandler).route("/", createPageRoutes(root, prompts, "", configPath, tasks))
  const response = await queued.request(`/books/${label}/pages/p1/re-render?sectionIndex=0`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent }) })
  expect(response.status).toBe(200)
  expect(spy).toHaveBeenCalledOnce()
  await vi.waitFor(() => expect(tasks.getActiveTasks(label)[0]?.status).toBe("failed"))
  expect(tasks.getActiveTasks(label)[0].error).toContain("STORYBOARD_INPUT_CHANGED")
  expect(provider.calls).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it.each(["missing", "retained", "blank", "manual-blank", "duplicate", "malformed"])("unprune requires genuine stable-owner absence in %s output", async kind => {
  const prior = storage.getLatestNodeData("web-rendering", "p1")!.data as { sections: Array<{ sectionId: string; html: string }> }
  if (kind === "missing") storage.putNodeData("web-rendering", "p1", { ...prior, sections: prior.sections.filter(section => section.sectionId !== first) })
  else if (kind === "blank" || kind === "manual-blank") storage.putNodeData("web-rendering", "p1", { ...(kind === "manual-blank" ? { source: "manual" } : {}), sections: [{ ...prior.sections[0], html: "" }] })
  else if (kind === "duplicate") storage.putNodeData("web-rendering", "p1", { ...prior, sections: [...prior.sections, prior.sections[0]] })
  else if (kind === "malformed") storage.putNodeData("web-rendering", "p1", { sections: "unreadable" })
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await rerender({ origin: { kind: "unprune", scope: "section" }, targetSectionId: first })
  expect(response.status, await response.clone().text()).toBe(kind === "missing" ? 200 : 409)
  if (kind === "missing") {
    expect(provider.calls).toHaveLength(1)
    const saved = storage.getLatestNodeData("web-rendering", "p1")!.data as { sections: unknown[] }
    expect(saved.sections).toHaveLength(2)
    expect(saved.sections[1]).toEqual(prior.sections[1])
  } else {
    expect(provider.calls).toHaveLength(0)
    expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  }
})

it("rejects a batch with different real contexts for the same application source", async () => {
  const resources = await configureReview(), other = await createReviewApplicationContext({ webAssetsDir: resources.webAssetsDir, source: resources.source })
  const current = await snapshot(), consent: StoryboardConsent = { action: "stage", inputReceipt: current.inputReceipt, pages: current.pages, sectionIds: [] }
  const before = ["p1", "p2"].map(pageId => storage.getAllNodeVersions("web-rendering", pageId))
  const { reRenderPages } = await import("./page-edit-service.js")
  await expect(reRenderPages([resources.context, other].map((context, i) => ({ label, booksDir: root, configPath, promptsDir: prompts, pageId: `p${i + 1}`, credentials: {}, consent, webAssetsDir: resources.webAssetsDir, reviewApplicationContext: context })))).rejects.toThrow(/context|source/i)
  expect(provider.calls).toHaveLength(0)
  expect(provider.resources).toHaveLength(0)
  expect(["p1", "p2"].map(pageId => storage.getAllNodeVersions("web-rendering", pageId))).toEqual(before)
})

it("routes real activity regeneration through initial then GLOBAL-derived answer phases on the original attempt", async () => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("render_type: llm", "render_type: activity").replace("      max_retries: 0", "      max_retries: 0\n      answer_prompt: answers"))
  fs.writeFileSync(path.join(prompts, "answers.liquid"), '{% assign detail = "answer_detail" %}{% chat role: "system" %}{% include detail %} {{ activity_html }}{% endchat %}')
  fs.writeFileSync(path.join(prompts, "answer_detail.liquid"), "ANSWERS held")
  const neighbor = storage.getLatestNodeData("web-rendering", "p1")!.data as { sections: unknown[] }
  const response = await rerender({ origin: { kind: "activity-regenerate", scope: "section" }, targetSectionId: first, consent: await sectionConsent() })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls).toHaveLength(2)
  expect(provider.calls[0]).toContain("RENDER")
  expect(provider.calls[1]).toContain("ANSWERS held")
  const saved = storage.getLatestNodeData("web-rendering", "p1")!.data as { sections: Array<{ activityAnswers?: Record<string, string> }> }
  expect(Object.values(saved.sections[0].activityAnswers!)).toEqual(["correct"])
  expect(saved.sections[1]).toEqual(neighbor.sections[1])
})

it("retains the constructor signal reference while actual held resources await", async () => {
  const resources = await configureReview(), controller = new AbortController(), replacement = new AbortController()
  app = mountReview(resources.webAssetsDir, resources.context)
  const options: ReRenderOptions = { label, booksDir: root, configPath, promptsDir: prompts, pageId: "p1", sectionIndex: 0, targetSectionId: first,
    origin: { kind: "section-rerender", scope: "section" }, consent: await sectionConsent(), credentials: {}, webAssetsDir: resources.webAssetsDir, reviewApplicationContext: resources.context, signal: controller.signal }
  const reason = new Error("original signal revoked")
  provider.onPrepared = async () => { options.signal = replacement.signal; controller.abort(reason) }
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  await expect(reRenderPage(options)).rejects.toBe(reason)
  expect(provider.calls).toHaveLength(0)
  expect(provider.resources).toHaveLength(1)
  expect(provider.resources.every(prepared => !prepared.resources.frozen)).toBe(true)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it.each(["bad-returned-owner", "malformed-existing-prompt"])("keeps old selected output on a real %s failure", async kind => {
  if (kind === "bad-returned-owner") fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), '{% chat role: "system" %}RENDER target=[text|p1_sec999|p1_text1~Words 1.1;]{% endchat %}')
  else fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), "{% if malformed %}")
  const consent = await sectionConsent(), before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await rerender({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent })
  expect(response.status).toBeGreaterThanOrEqual(400)
  expect(provider.calls).toHaveLength(kind === "bad-returned-owner" ? 1 : 0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  expect(await response.text()).not.toContain(root)
})

it("rejects a stale evaluated initial closure without replacing its original receipt", async () => {
  const initial = fs.readFileSync(path.join(prompts, "web_generation_html.liquid"), "utf8")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), '{% assign dependency = "initial_detail" %}{% include dependency %}')
  fs.writeFileSync(path.join(prompts, "initial_detail.liquid"), initial)
  const consent = await sectionConsent()
  const prepared = await app.request(`/books/${label}/storyboard-protection`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ intent: { kind: "targeted", request: { pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: [first] }, priorConsent: consent } }) })
  expect(prepared.status, await prepared.clone().text()).toBe(200)
  const evidence = StoryboardProtectionSnapshot.parse(await prepared.json())
  expect(evidence.inputReceipt).toBe(consent.inputReceipt)
  expect(evidence.contextClosures).toHaveLength(1)
  fs.writeFileSync(path.join(prompts, "initial_detail.liquid"), initial.replace("RENDER", "CHANGED RENDER"))
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await rerender({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent: { ...consent, contextClosures: evidence.contextClosures } })
  expect(response.status).toBe(409)
  expect(provider.calls).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it("reports a real late GLOBAL ambiguity through the accepted task with logical-only guidance, then accepts fresh admission", async () => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("render_type: llm", "render_type: activity").replace("      max_retries: 0", "      max_retries: 0\n      answer_prompt: answers"))
  const versions = path.join(prompts, ".versions", "answers")
  fs.mkdirSync(versions, { recursive: true })
  fs.writeFileSync(path.join(versions, ".current"), "selected.liquid")
  fs.writeFileSync(path.join(versions, "selected.liquid"), '{% assign detail = "imported-custom" %}{% chat role: "system" %}{% include detail %} {{ activity_html }}{% endchat %}')
  fs.writeFileSync(path.join(versions, "imported-custom.liquid"), "ANSWERS held")
  const tasks = createTaskService(createBookEventBus(), root)
  const queued = new Hono().onError(errorHandler).route("/", createPageRoutes(root, prompts, "", configPath, tasks))
  const consent = await sectionConsent(), before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await queued.request(`/books/${label}/pages/p1/re-render?sectionIndex=0`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ origin: { kind: "activity-regenerate", scope: "section" }, targetSectionId: first, consent }) })
  expect(response.status).toBe(200)
  await vi.waitFor(() => expect(tasks.getActiveTasks(label)[0]?.status).toBe("failed"))
  const message = tasks.getActiveTasks(label)[0].error!
  expect(message).toContain("STORYBOARD_INPUT_CHANGED")
  const detail = StoryboardGlobalPromptAmbiguityDetail.parse(JSON.parse(message.split(STORYBOARD_INPUT_DETAIL_MARKER)[1]))
  expect(detail.promptName).toContain("imported-custom.liquid")
  expect(message).not.toContain(root)
  expect(provider.calls.some(sent => sent.includes("ANSWERS held"))).toBe(false)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000)
  const retry = await rerender({ origin: { kind: "activity-regenerate", scope: "section" }, targetSectionId: first, consent: await sectionConsent() })
  expect(retry.status, await retry.clone().text()).toBe(200)
  expect(provider.calls.some(sent => sent.includes("ANSWERS held"))).toBe(true)
})

it("does not promote an unbranded provider code or expose its private message as typed authority", async () => {
  provider.onCall = async () => { throw Object.assign(new Error(`private ${root}`), { code: "STORYBOARD_INPUT_CHANGED" }) }
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await rerender({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent: await sectionConsent() })
  expect(response.status).toBe(500)
  const body = await response.json() as { code?: string; error: string }
  expect(body.code).toBeUndefined()
  expect(body.error).not.toContain(root)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it.each([false, true])("browser close failure preserves targeted acceptance or the original initiating refusal (abort=%s)", async abort => {
  const resources = await configureReview(), controller = new AbortController(), reason = new Error("original targeted refusal")
  app = mountReview(resources.webAssetsDir, resources.context)
  const before = storage.getAllNodeVersions("web-rendering", "p1"), warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  provider.closeFailure = new Error("device close failed")
  if (abort) provider.onCall = async () => { controller.abort(reason) }
  const result = reRenderPage({ label, booksDir: root, configPath, promptsDir: prompts, pageId: "p1", sectionIndex: 0, targetSectionId: first,
    origin: { kind: "section-rerender", scope: "section" }, consent: await sectionConsent(), credentials: {}, signal: controller.signal,
    webAssetsDir: resources.webAssetsDir, reviewApplicationContext: resources.context })
  if (abort) { await expect(result).rejects.toBe(reason); expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before) }
  else { await expect(result).resolves.toMatchObject({ version: 2 }); expect(storage.getAllNodeVersions("web-rendering", "p1")).toHaveLength(2) }
  expect(provider.closeCalls).toBe(1)
  expect(warn).toHaveBeenCalled()
  expect(provider.resources.every(prepared => !prepared.resources.frozen)).toBe(true)
  await withBookWriter(path.join(root, label), async () => { expect(ownsBookWriter(path.join(root, label))).toBe(true) })
})

it.each(["absent", "duplicate"])("rejects an actual returned %s target owner without consuming sibling output", async kind => {
  provider.html = html => kind === "absent" ? html.replace(`data-section-id="${first}"`, 'data-section-id="p1_sec099"') : html.replace("</div>", `<section data-section-type="text" data-section-id="${first}"><p>Duplicate</p></section></div>`)
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await rerender({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent: await sectionConsent() })
  expect(response.status).toBeGreaterThanOrEqual(400)
  expect(provider.calls).toHaveLength(1)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it("refuses evidence from another genuine book while that book accepts its own original evidence", async () => {
  const other = "other", directory = path.join(root, other)
  const otherStorage = createBookStorage(other, root)
  try {
    for (const n of [1, 2]) {
      const pageId = `p${n}`
      otherStorage.putExtractedPage({ pageId, pageNumber: n, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
      otherStorage.putNodeData("page-sectioning", pageId, storage.getLatestNodeData("page-sectioning", pageId)!.data)
      otherStorage.putNodeData("web-rendering", pageId, storage.getLatestNodeData("web-rendering", pageId)!.data)
    }
  } finally { otherStorage.close() }
  writeSectioningLifecycle(directory, "page", true)
  const response = await app.request(`/books/${other}/step-status?storyboardProtection=true`)
  expect(response.status, await response.clone().text()).toBe(200)
  const state = StoryboardProtectionSnapshot.parse((await response.json() as { storyboardProtection: unknown }).storyboardProtection)
  const consent: StoryboardConsent = { action: "section", inputReceipt: state.inputReceipt, pages: state.pages.filter(page => page.pageId === "p1"), sectionIds: [first] }
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  expect((await rerender({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent })).status).toBe(409)
  expect(provider.calls).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  // The configured alternative is a real readable book, not a made-up receipt.
  provider.writerLabel = other
  const own = await app.request(`/books/${other}/pages/p1/re-render?sectionIndex=0`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent }) })
  expect(own.status, await own.clone().text()).toBe(200)
  expect(provider.calls).toHaveLength(1)
})

it("leaves batch work stale rather than running when actual enqueue refuses", async () => {
  const tasks = createTaskService(createBookEventBus(), root)
  vi.spyOn(tasks, "submitTask").mockImplementation(() => { throw new Error("queue unavailable") })
  const queued = new Hono().onError(errorHandler).route("/", createPageRoutes(root, prompts, "", configPath, tasks))
  const current = await snapshot(), before = ["p1", "p2"].map(pageId => storage.getAllNodeVersions("web-rendering", pageId))
  const response = await queued.request(`/books/${label}/pages/re-render`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageIds: ["p1", "p2"], consent: { action: "stage", inputReceipt: current.inputReceipt, pages: current.pages, sectionIds: [] } }) })
  expect(response.status).toBe(500)
  expect(storage.getStepRuns().some(run => run.step === "web-rendering" && run.status === "running")).toBe(false)
  expect(provider.calls).toHaveLength(0)
  expect(["p1", "p2"].map(pageId => storage.getAllNodeVersions("web-rendering", pageId))).toEqual(before)
})

it("initializes a genuinely missing page as AI and admits only its remaining missing stable owner", async () => {
  storage.putNodeData("web-rendering", "p1", null)
  const response = await rerender({ origin: { kind: "section-rerender", scope: "section" }, targetSectionId: first, consent: await sectionConsent() })
  expect(response.status, await response.clone().text()).toBe(200)
  const partialRow = storage.getLatestNodeData("web-rendering", "p1")!
  const partial = partialRow.data as { source: string; sections: Array<{ sectionId: string; promptInputs?: unknown }> }
  expect(partial.source).toBe("ai")
  expect(partial.sections.map(section => section.sectionId)).toEqual([first])
  const next = await rerender({ origin: { kind: "unprune", scope: "section" }, targetSectionId: sibling }, 1)
  expect(next.status, await next.clone().text()).toBe(200)
  const completed = storage.getLatestNodeData("web-rendering", "p1")!.data as { source: string; sections: Array<{ sectionId: string; promptInputs?: unknown }> }
  expect(completed.source).toBe("ai")
  expect(completed.sections.map(section => section.sectionId)).toEqual([first, sibling])
  // The retained entry is unchanged except for its server-owned prompt-input
  // record (SPEC-0011 AC-12): the version that generated it keeps the record
  // byte-exact, and the sibling fill's new version holds none for it; only the
  // owner the fill rendered gets its own record.
  const { promptInputs: retainedRecord, ...retained } = partial.sections[0]
  expect(retainedRecord).toBeDefined()
  expect(completed.sections[0]).toEqual(retained)
  expect(JSON.stringify(storage.getAllNodeVersions("web-rendering", "p1").find(row => row.version === partialRow.version)!.data)).toBe(JSON.stringify(partial))
  expect(completed.sections[0].promptInputs).toBeUndefined()
  expect(completed.sections[1].promptInputs).toMatchObject({ render: { name: (retainedRecord as { render: { name: string } }).render.name } })
  expect(provider.calls).toHaveLength(2)
})

it("refuses an unrelated merge operation ID while keeping the genuine continuation usable", async () => {
  const { request: continuation, index: mergedSectionIndex } = await mergeSection()
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  const rejected = await rerender({ origin: continuation.origin, targetSectionId: continuation.sectionIds[0], consent: { ...continuation.consent!, operationId: "00000000-0000-4000-8000-000000000001" } }, mergedSectionIndex)
  expect(rejected.status).toBe(409)
  expect(provider.calls).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  const original = await rerender({ origin: continuation.origin, targetSectionId: continuation.sectionIds[0], consent: continuation.consent }, mergedSectionIndex)
  expect(original.status, await original.clone().text()).toBe(200)
  expect(provider.calls).toHaveLength(1)
})
