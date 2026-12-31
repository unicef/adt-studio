/**
 * SPEC-0011 AC-12 (#1367): the Storyboard merge continuations (origin
 * `merge-render`) under a named render strategy. The actual merge routes
 * commit the structure and return their continuation requests; those are
 * sent, as Studio sends them, to the actual re-render routes. Actual
 * writer, capture/admission, LLM client, renderer, publication and the
 * existing debug versions reader; only the provider transport is replaced
 * (harness of storyboard-rerender-provenance.test.ts). Each continuation
 * publishes the record of the admitted prompt input only for the owners it
 * generated: the merged owner of a same-page merge, every owner of a page
 * re-rendered after a cross-page merge.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage, ownsBookWriter, writeSectioningLifecycle } from "@adt/storage"
import type { LLMModel, StructuredTextRequest } from "@adt/llm"
import { PageSectioningOutput, WebRenderingOutput, StoryboardProtectionSnapshot, StoryboardRenderRequest, type StoryboardConsent, type StoryboardRenderOrigin } from "@adt/types"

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
      if (sent.includes("ANSWERS held")) return { object: { reasoning: "answers", answers: [{ id: "activity_gen_choice", value: "correct" }] } as T, usage: { inputTokens: 1, outputTokens: 1 } }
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
import { createPageRoutes } from "../routes/pages.js"
import { createBookRoutes } from "../routes/books.js"
import { createDebugRoutes } from "../routes/debug.js"
import { createStageRoutes } from "../routes/stages.js"
import { createStageRunner } from "./stage-runner.js"
import { createStageService } from "./stage-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"
import { loadBookConfig, resolveRenderStrategyIdentity, storyboardSectionOutputSignature } from "@adt/pipeline"
import { createHash } from "node:crypto"

let root: string, configPath: string, prompts: string, app: Hono
let storage: ReturnType<typeof createBookStorage>
const label = "book", first = "p1_sec001"
const PROMPT = '{% chat role: "system" %}RENDER instructions=[{{ user_instructions }}] target=[{{ section_type }}|{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]{% endchat %}'
const section = (page: number, index: number) => ({ sectionId: `p${page}_sec00${index}`, sectionType: "text", pageNumber: page,
  isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: `p${page}_text${index}`, role: "text", text: `Words ${page}.${index}`, isPruned: false }] })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "merge-provenance-")); configPath = path.join(root, "config.yaml"); prompts = path.join(root, "prompts")
  fs.mkdirSync(prompts)
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\ndefault_model: ollama:render\ndefault_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      max_retries: 0\n")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), PROMPT)
  storage = createBookStorage(label, root)
  const pageId = "p1"
  storage.putExtractedPage({ pageId, pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
  // Two manual pages: p1 with three owners, p2 with one.
  for (const [id, number, owners] of [["p1", 1, [section(1, 1), section(1, 2), section(1, 3)]], ["p2", 2, [section(2, 1)]]] as const) {
    if (id !== pageId) storage.putExtractedPage({ pageId: id, pageNumber: number, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: id, imageId: `${id}_page`, buffer: Buffer.from(`pixels${number}`), hash: `fixture${number}`, width: 10, height: 20, format: "png" } })
    storage.putNodeData("page-sectioning", id, PageSectioningOutput.parse({ reasoning: "fixture", sections: owners }))
    storage.putNodeData("web-rendering", id, { source: "manual", sections: owners.map((section, sectionIndex) => ({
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
async function sectionConsent(sectionId = first): Promise<StoryboardConsent> {
  const response = await app.request(`/books/${label}/step-status?storyboardProtection=true`)
  expect(response.status).toBe(200)
  const current = StoryboardProtectionSnapshot.parse((await response.json() as { storyboardProtection: unknown }).storyboardProtection)
  return { action: "section", inputReceipt: current.inputReceipt, pages: current.pages.filter(page => page.pageId === "p1"), sectionIds: [sectionId] }
}
/** The existing version reader: every stored `web-rendering` version of p1, newest first. */
async function versions(pageId = "p1") {
  const response = await createDebugRoutes(root, prompts, configPath).request(`/books/${label}/debug/versions/web-rendering/${pageId}?includeData=true`)
  expect(response.status).toBe(200)
  return (await response.json() as { versions: Array<{ version: number; data: z.infer<typeof WebRenderingOutput>; storyboardClassification: string }> }).versions
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
async function protection() {
  const response = await app.request(`/books/${label}/step-status?storyboardProtection=true`)
  expect(response.status).toBe(200)
  return StoryboardProtectionSnapshot.parse((await response.json() as { storyboardProtection: unknown }).storyboardProtection)
}
const post = (url: string, body: unknown) => app.request(`/books/${label}/${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
/** The actual same-page merge of p1's first two owners, then the continuation Studio sends. */
async function mergeSamePage() {
  const observed = await protection()
  const merged = await post("pages/p1/sections/0/merge?direction=next", { baseVersion: storage.getLatestNodeData("page-sectioning", "p1")!.version,
    storyboardConsent: { action: "merge", inputReceipt: observed.inputReceipt, pages: observed.pages.filter(page => page.pageId === "p1"), sectionIds: [first, "p1_sec002"] } })
  expect(merged.status, await merged.clone().text()).toBe(200)
  const result = await merged.json() as { mergedSectionIndex: number; continuations: unknown[] }
  expect(result.continuations).toHaveLength(1)
  const continuation = StoryboardRenderRequest.parse(result.continuations[0])
  expect(continuation).toMatchObject({ pageId: "p1", origin: { kind: "merge-render", scope: "section" }, sectionIds: [first] })
  const marker = await versions()
  return { marker, continuation, index: result.mergedSectionIndex,
    send: () => post(`pages/p1/re-render?sectionIndex=${result.mergedSectionIndex}`, { origin: continuation.origin, consent: continuation.consent, targetSectionId: continuation.sectionIds[0] }) }
}
/** The actual cross-page merge of p1's last owner into p2, then the two-page batch Studio sends. */
async function mergeCrossPage() {
  const observed = await protection()
  const last = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data).sections.length - 1
  const merged = await post(`pages/p1/sections/${last}/merge-cross-page?direction=next`, { baseVersion: storage.getLatestNodeData("page-sectioning", "p1")!.version,
    targetBaseVersion: storage.getLatestNodeData("page-sectioning", "p2")!.version,
    storyboardConsent: { action: "merge", inputReceipt: observed.inputReceipt, pages: observed.pages, sectionIds: ["p1_sec003", "p2_sec001"] } })
  expect(merged.status, await merged.clone().text()).toBe(200)
  const body = await merged.json() as { continuations: unknown[]; sourcePageId: string; targetPageId: string }
  const requests = body.continuations.map(item => StoryboardRenderRequest.parse(item))
  expect(requests.map(request => [request.pageId, request.origin, request.sectionIds])).toEqual([
    ["p1", { kind: "merge-render", scope: "page" }, []], ["p2", { kind: "merge-render", scope: "page" }, []]])
  expect(requests[0].consent!.operationId).toBe(requests[1].consent!.operationId)
  const markers = [await versions("p1"), await versions("p2")]
  return { markers, requests, send: (sent = requests) => post("pages/re-render", { pageIds: sent.map(request => request.pageId), requests: sent }) }
}
const target = (call: string) => /target=\[[^|]*\|([^|]*)/.exec(call)?.[1]
const shape = (listed: Awaited<ReturnType<typeof versions>>) => listed.map(v => ({ version: v.version, source: v.data.source ?? null, mergeState: v.data.mergeState ?? null, classification: v.storyboardClassification,
  sections: v.data.sections.map(s => ({ id: s.sectionId, html: s.html, record: !!s.promptInputs })) }))

const expectedRender = (prompt: string) => ({
  format: 1, name: "web_generation_html", task: "render_strategies.page", precedence: "legacy", namespace: { status: "not-observed" },
  model: { effective: "ollama:render", source: { kind: "default" } },
  selection: { kind: "legacy-file", tier: "prompts-dir", resolvedName: "web_generation_html", version: null },
  content: { sha256: sha256(prompt) }, projection: null,
})
const records = (listed: Awaited<ReturnType<typeof versions>>) => listed.flatMap(version => version.data.sections.filter(entry => entry.promptInputs))
const expectRecorded = (entry: z.infer<typeof WebRenderingOutput>["sections"][number]) => {
  expect(entry.promptInputs).toMatchObject({ render: expectedRender(PROMPT), output: storyboardSectionOutputSignature(entry) })
  expect(Object.keys(entry.promptInputs!).sort()).toEqual(["output", "render"])
  expect(entry.promptInputs!.render.revision).toMatch(/^pi1-[a-f0-9]{64}$/)
}

it("a same-page merge continuation records only the merged owner, completes the merge and keeps the sibling and history", async () => {
  const same = await mergeSamePage()
  expect(same.marker).toHaveLength(2)
  expect(same.marker[0].data.mergeState).toMatchObject({ scope: "section", pageIds: ["p1"], sectionIds: [first] })
  // Saved while the provider call is in flight: the record is of the admitted bytes, not a reread.
  provider.onCall = async () => { fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), "EDITED AFTER ADMISSION") }
  const response = await same.send()
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls.map(target)).toEqual([first])
  const listed = await versions()
  expect(listed).toHaveLength(3)
  expect(listed.slice(1)).toEqual(same.marker)
  const published = listed[0].data
  expect(published.mergeState).toBeUndefined()
  expect(published.source).toBe("manual")
  const [owner, sibling] = published.sections
  expect(owner.sectionId).toBe(first)
  expect(owner.html).toContain("Words 1.1")
  expectRecorded(owner)
  expect(sibling).toEqual(same.marker[0].data.sections[1])
  expect(sibling.promptInputs).toBeUndefined()
  expect(records(listed.slice(1))).toEqual([])
  // The consumed continuation cannot be replayed: no provider call, version or record.
  provider.calls = []
  expect((await same.send()).status).toBe(409)
  expect(provider.calls).toEqual([])
  expect(await versions()).toEqual(listed)
})

it("a cross-page merge's two-page continuation records every owner each page generated and completes both pages", async () => {
  const cross = await mergeCrossPage()
  for (const marker of cross.markers) expect(marker[0].data).toMatchObject({ sections: [], mergeState: { scope: "page", pageIds: ["p1", "p2"], sectionIds: [], operationId: cross.requests[0].consent!.operationId } })
  const response = await cross.send()
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls.map(target).sort()).toEqual(["p1_sec001", "p1_sec002", "p2_sec001"])
  for (const [pageId, owners, marker] of [["p1", ["p1_sec001", "p1_sec002"], cross.markers[0]], ["p2", ["p2_sec001"], cross.markers[1]]] as const) {
    const listed = await versions(pageId)
    expect(listed).toHaveLength(marker.length + 1)
    expect(listed.slice(1)).toEqual(marker)
    const published = listed[0].data
    expect(published.source).toBe("ai")
    expect(published.mergeState).toBeUndefined()
    expect(published.sections.map(entry => entry.sectionId)).toEqual(owners)
    for (const entry of published.sections) expectRecorded(entry)
    expect(records(listed.slice(1))).toEqual([])
  }
})

it("a cross-page continuation whose second page fails publishes only the first page's generated owners; the second keeps its marker and no record", async () => {
  const cross = await mergeCrossPage()
  provider.onCall = async () => { if (provider.calls.at(-1)!.includes("p2_sec001")) throw new Error("injected provider failure") }
  const response = await cross.send()
  expect(response.status).toBe(500)
  const p1 = await versions("p1"), p2 = await versions("p2")
  expect(p2).toEqual(cross.markers[1])
  expect(records(p2)).toEqual([])
  expect(p1).toHaveLength(cross.markers[0].length + 1)
  expect(p1.slice(1)).toEqual(cross.markers[0])
  expect(p1[0].data.mergeState).toBeUndefined()
  for (const entry of p1[0].data.sections) expectRecorded(entry)
})

it("a merge continuation with a typed instruction is refused: no provider call, version or record", async () => {
  const same = await mergeSamePage()
  const response = await post(`pages/p1/re-render?sectionIndex=${same.index}`, { origin: { ...same.continuation.origin, userInstruction: "Rewrite" }, consent: same.continuation.consent, targetSectionId: first })
  expect(response.status).toBeGreaterThanOrEqual(400)
  expect(provider.calls).toEqual([])
  expect(await versions()).toEqual(same.marker)
})
