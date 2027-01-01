/**
 * SPEC-0011 AC-12 (#1367): the page route's default section request (a
 * section index without an origin: `automatic`/`section`, targeted) under a
 * named render strategy. Actual routes, writer, capture/admission, LLM
 * client, renderer, publication and the existing debug versions reader; only
 * the provider transport is replaced (harness of
 * storyboard-rerender-provenance.test.ts). The operation publishes the record
 * of the admitted prompt input for its admitted target owner only.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage, ownsBookWriter, writeSectioningLifecycle } from "@adt/storage"
import type { LLMModel, StructuredTextRequest } from "@adt/llm"
import { PageSectioningOutput, WebRenderingOutput, StoryboardProtectionSnapshot, type StoryboardConsent, type StoryboardRenderOrigin } from "@adt/types"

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
  root = fs.mkdtempSync(path.join(os.tmpdir(), "automatic-section-provenance-")); configPath = path.join(root, "config.yaml"); prompts = path.join(root, "prompts")
  fs.mkdirSync(prompts)
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\ndefault_model: ollama:render\ndefault_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      max_retries: 0\n")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), PROMPT)
  storage = createBookStorage(label, root)
  const pageId = "p1"
  storage.putExtractedPage({ pageId, pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
  const sections = [section(1, 1), section(1, 2)]
  storage.putNodeData("page-sectioning", pageId, PageSectioningOutput.parse({ reasoning: "fixture", sections }))
  storage.putNodeData("web-rendering", pageId, { source: "manual", sections: sections.map((section, sectionIndex) => ({
    sectionId: section.sectionId, sectionIndex, sectionType: section.sectionType, reasoning: "retained", html: `<section data-section-id="${section.sectionId}">Original ${section.sectionId}</section>`,
  })) })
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
async function versions() {
  const response = await createDebugRoutes(root, prompts, configPath).request(`/books/${label}/debug/versions/web-rendering/p1?includeData=true`)
  expect(response.status).toBe(200)
  return (await response.json() as { versions: Array<{ version: number; data: z.infer<typeof WebRenderingOutput>; storyboardClassification: string }> }).versions
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
/** The route's section request without an origin; the server builds `automatic`/`section`. */
const automatic = async (body: Record<string, unknown> = {}, sectionIndex = 0, sectionId = first) => app.request(`/books/${label}/pages/p1/re-render?sectionIndex=${sectionIndex}`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ targetSectionId: sectionId, consent: await sectionConsent(sectionId), ...body }),
})
const target = (call: string) => /target=\[[^|]*\|([^|]*)/.exec(call)?.[1]

const expectedRender = (prompt: string) => ({
  format: 1, name: "web_generation_html", task: "render_strategies.page", precedence: "legacy", namespace: { status: "not-observed" },
  model: { effective: "ollama:render", source: { kind: "default" } },
  selection: { kind: "legacy-file", tier: "prompts-dir", resolvedName: "web_generation_html", version: null },
  content: { sha256: sha256(prompt) }, projection: null,
})
const records = (listed: Awaited<ReturnType<typeof versions>>) => listed.flatMap(version => version.data.sections.filter(entry => entry.promptInputs))

it("the default section request stores, in its one guarded version, the record of the admitted bytes for its target only", async () => {
  expect(resolveRenderStrategyIdentity(loadBookConfig(label, root, configPath), "text")).toEqual({ task: "render_strategies.page", modelSource: { kind: "default" } })
  const history = storage.getAllNodeVersions("web-rendering", "p1")
  // Saved while the provider call is in flight: the record is of the admitted bytes, not a reread.
  provider.onCall = async () => { fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), "EDITED AFTER ADMISSION") }
  const response = await automatic()
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls.map(target)).toEqual(["p1_sec001"])
  expect(provider.calls[0]).toContain("RENDER instructions=[] target=[text|p1_sec001|p1_text1~Words 1.1;]")
  const after = storage.getAllNodeVersions("web-rendering", "p1")
  expect(after).toHaveLength(history.length + 1)
  expect(after.slice(0, history.length)).toEqual(history)
  const listed = await versions()
  const published = listed[0].data
  // The page's manual classification is kept (existing automatic contract).
  expect(published.source).toBe("manual")
  const [owner, sibling] = published.sections
  expect(owner.sectionId).toBe(first)
  expect(owner.html).toContain("Words 1.1")
  expect(owner.promptInputs).toMatchObject({ render: expectedRender(PROMPT), output: storyboardSectionOutputSignature(owner) })
  expect(Object.keys(owner.promptInputs!).sort()).toEqual(["output", "render"])
  expect(owner.promptInputs!.render.revision).toMatch(/^pi1-[a-f0-9]{64}$/)
  // The sibling is the earlier entry exactly, with no record.
  expect(sibling).toEqual(listed[1].data.sections[1])
  expect(sibling.promptInputs).toBeUndefined()
  expect(records(listed.slice(1))).toEqual([])
})

it("an explicit automatic origin with an automatic instruction renders it and records the target's admitted template only", async () => {
  const response = await automatic({ origin: { kind: "automatic", scope: "section", automaticInstruction: "Keep the existing content IDs" } satisfies StoryboardRenderOrigin }, 1, "p1_sec002")
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls.map(target)).toEqual(["p1_sec002"])
  expect(provider.calls[0]).toContain("RENDER instructions=[Keep the existing content IDs]")
  const listed = await versions()
  expect(listed).toHaveLength(2)
  expect(listed[0].data.source).toBe("manual")
  const [sibling, owner] = listed[0].data.sections
  expect(owner.promptInputs).toMatchObject({ render: expectedRender(PROMPT), output: storyboardSectionOutputSignature(owner) })
  expect(sibling).toEqual(listed[1].data.sections[0])
  expect(sibling.promptInputs).toBeUndefined()
})

it.each([
  ["a typed instruction", { origin: { kind: "automatic", scope: "section", userInstruction: "Rewrite" } }],
  ["a legacy prompt", { prompt: "Rewrite" }],
  ["no consent", { consent: undefined }],
])("a default section request with %s is refused: no provider call, version or record", async (_case, body) => {
  const history = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await automatic(body)
  expect(response.status).toBeGreaterThanOrEqual(400)
  expect(provider.calls).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(history)
  expect(records(await versions())).toEqual([])
})

it("a source change during the render refuses publication and stores no version and no record", async () => {
  const history = storage.getAllNodeVersions("web-rendering", "p1")
  provider.onCall = async () => {
    const current = storage.getLatestNodeData("page-sectioning", "p1")!.data
    storage.putNodeData("page-sectioning", "p1", current)
  }
  const response = await automatic()
  expect(response.status).toBe(409)
  expect(provider.calls).toHaveLength(1)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(history)
  expect(records(await versions())).toEqual([])
})
