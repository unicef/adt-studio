/**
 * SPEC-0011 AC-12 (#1367): an explicit API page re-render (origin
 * `page-rerender`, scope `page`, no section index) under a named render
 * strategy. Actual routes, writer, capture/admission, LLM client, renderer,
 * publication and the existing debug versions reader; only the provider
 * transport is replaced (harness of storyboard-rerender-provenance.test.ts).
 * The operation publishes, in its one guarded version, the record of the
 * admitted prompt input for each owner it rendered.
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
const label = "book"
const PROMPT = '{% chat role: "system" %}RENDER instructions=[{{ user_instructions }}] target=[{{ section_type }}|{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]{% endchat %}'
const section = (page: number, index: number) => ({ sectionId: `p${page}_sec00${index}`, sectionType: "text", pageNumber: page,
  isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: `p${page}_text${index}`, role: "text", text: `Words ${page}.${index}`, isPruned: false }] })
const sections = [section(1, 1), section(1, 2)]
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "page-rerender-provenance-")); configPath = path.join(root, "config.yaml"); prompts = path.join(root, "prompts")
  fs.mkdirSync(prompts)
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\ndefault_model: ollama:render\ndefault_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      max_retries: 0\n")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), PROMPT)
  storage = createBookStorage(label, root)
  const pageId = "p1"
  storage.putExtractedPage({ pageId, pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
  storage.putNodeData("page-sectioning", pageId, PageSectioningOutput.parse({ reasoning: "fixture", sections }))
  writeSectioningLifecycle(path.join(root, label), "page", true)
  provider.writerLabel = label; provider.calls = []; provider.models = []; provider.screenshots = []; provider.resources = []; provider.descriptorContexts = []; provider.closeCalls = 0; provider.closeFailure = undefined; provider.onCall = async () => {}; provider.onPrepared = async () => {}; provider.html = html => html
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus), service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().onError(errorHandler).route("/", createBookRoutes(root, undefined, configPath, undefined, undefined, prompts))
    .route("/", createStageRoutes(service, bus, decisions, root, prompts, "", configPath))
    .route("/", createPageRoutes(root, prompts, "", configPath))
})
afterEach(() => { vi.restoreAllMocks(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })
/** The existing version reader: every stored `web-rendering` version of p1, newest first. */
async function versions() {
  const response = await createDebugRoutes(root, prompts, configPath).request(`/books/${label}/debug/versions/web-rendering/p1?includeData=true`)
  expect(response.status).toBe(200)
  return (await response.json() as { versions: Array<{ version: number; data: z.infer<typeof WebRenderingOutput>; storyboardClassification: string }> }).versions
}
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
const pageOrigin = { kind: "page-rerender", scope: "page", userInstruction: "Keep all facts" } satisfies StoryboardRenderOrigin
const rerenderPage = async (body: Record<string, unknown> = { origin: pageOrigin }) => app.request(`/books/${label}/pages/p1/re-render`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
})
/** Replacement consent for p1 from the existing step-status snapshot (a manual page needs it). */
async function pageConsent(): Promise<StoryboardConsent> {
  const response = await app.request(`/books/${label}/step-status?storyboardProtection=true`)
  expect(response.status).toBe(200)
  const current = StoryboardProtectionSnapshot.parse((await response.json() as { storyboardProtection: unknown }).storyboardProtection)
  return { action: "stage", inputReceipt: current.inputReceipt, pages: current.pages.filter(page => page.pageId === "p1"), sectionIds: [] }
}
const records = (listed: Awaited<ReturnType<typeof versions>>) => listed.flatMap(version => version.data.sections.filter(entry => entry.promptInputs))

const PROMPT2 = PROMPT.replace("RENDER ", "RENDER2 ")
const expectedRecord = (prompt: string) => ({
  format: 1, name: "web_generation_html", task: "render_strategies.page", precedence: "legacy", namespace: { status: "not-observed" },
  model: { effective: "ollama:render", source: { kind: "default" } },
  selection: { kind: "legacy-file", tier: "prompts-dir", resolvedName: "web_generation_html", version: null },
  content: { sha256: sha256(prompt) }, projection: null,
})
const putManual = () => storage.putNodeData("web-rendering", "p1", { source: "manual", sections: sections.map((section, sectionIndex) => ({
  sectionId: section.sectionId, sectionIndex, sectionType: section.sectionType, reasoning: "retained", html: `<section data-section-id="${section.sectionId}">Original ${section.sectionId}</section>`,
})) })

/** The consumed answer phase record of an activity strategy `act` (admitted `activity_answers` bytes). */
const ANSWERS = '{% chat role: "system" %}ANSWERS held{% endchat %}'
const expectedAnswer = () => ({
  format: 1, kind: "prompt-phase", phase: "answer", name: "activity_answers", task: "render_strategies.act", precedence: "legacy",
  namespace: { status: "not-observed" }, model: { effective: "ollama:render", promptModelId: "ollama:render", source: { kind: "default" } },
  selection: { kind: "legacy-file", tier: "prompts-dir", resolvedName: "activity_answers", sourceId: "1:activity_answers.liquid", version: null },
  content: { sha256: sha256(ANSWERS), capture: { kind: "captured-liquid-sources", complete: true }, dependencies: [] }, projection: null,
  revision: expect.stringMatching(/^pp1-[a-f0-9]{64}$/),
})

it("an explicit page re-render stores, in its one guarded version, the record of the admitted bytes for every owner it rendered", async () => {
  expect(resolveRenderStrategyIdentity(loadBookConfig(label, root, configPath), "text")).toEqual({ task: "render_strategies.page", modelSource: { kind: "default" } })
  // Saved while the provider call is in flight: the operation keeps rendering, and recording, its admitted bytes.
  provider.onCall = async () => { fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), PROMPT2) }
  const response = await rerenderPage()
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls).toHaveLength(2)
  expect(provider.calls.every(call => call.includes("RENDER instructions=[Keep all facts]"))).toBe(true)
  const listed = await versions()
  expect(listed).toHaveLength(1)
  expect(listed.map(version => version.version)).toEqual(storage.getAllNodeVersions("web-rendering", "p1").map(row => row.version).reverse())
  const published = listed[0].data
  expect(published.sections.map(entry => entry.sectionId)).toEqual(["p1_sec001", "p1_sec002"])
  for (const entry of published.sections) {
    expect(entry.html).toContain(`Words 1.${entry.sectionId!.slice(-1)}`)
    expect(entry.promptInputs).toMatchObject({ render: expectedRecord(PROMPT), output: storyboardSectionOutputSignature(entry) })
    expect(Object.keys(entry.promptInputs!).sort()).toEqual(["output", "render"])
    expect(entry.promptInputs!.render.revision).toMatch(/^pi1-[a-f0-9]{64}$/)
  }

  // An instructed page re-render is saved as manual content (existing contract),
  // so the next one needs replacement consent. It is admitted with the saved
  // prompt: a new version with its own records; the first is unchanged.
  expect(published.source).toBe("manual")
  expect((await rerenderPage()).status).toBe(409)
  expect(await versions()).toEqual(listed)
  provider.onCall = async () => {}
  // Output identical to the selected version publishes no version: that version keeps the record of the prompt that produced it.
  const same = await rerenderPage({ origin: pageOrigin, consent: await pageConsent() })
  expect(same.status, await same.clone().text()).toBe(200)
  expect(provider.calls.slice(2)).toHaveLength(2)
  expect(provider.calls.slice(2).every(call => call.includes("RENDER2 instructions=[Keep all facts]"))).toBe(true)
  expect(await versions()).toEqual(listed)
  // A different instruction (a new LLM cache key) and different output: a new version with its own records.
  provider.html = html => html.replace("<section ", "<section class=\"again\" ")
  const next = await rerenderPage({ origin: { ...pageOrigin, userInstruction: "Keep every fact" }, consent: await pageConsent() })
  expect(next.status, await next.clone().text()).toBe(200)
  expect(provider.calls.slice(4)).toHaveLength(2)
  expect(provider.calls.slice(4).every(call => call.includes("RENDER2 instructions=[Keep every fact]"))).toBe(true)
  const relisted = await versions()
  expect(relisted).toHaveLength(2)
  expect(relisted[1]).toEqual(listed[0])
  expect(relisted[0].data.sections.map(entry => entry.html.includes("class=\"again\""))).toEqual([true, true])
  expect(relisted[0].data.sections.map(entry => entry.promptInputs?.render.content.sha256)).toEqual([sha256(PROMPT2), sha256(PROMPT2)])
  for (const entry of relisted[0].data.sections) expect(entry.promptInputs!.output).toEqual(storyboardSectionOutputSignature(entry))
})

it("the batch route's explicit page re-render request publishes the same records", async () => {
  const response = await app.request(`/books/${label}/pages/re-render`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pageIds: ["p1"], requests: [{ pageId: "p1", origin: pageOrigin, sectionIds: [] }] }) })
  expect(response.status, await response.clone().text()).toBe(200)
  const listed = await versions()
  expect(listed).toHaveLength(1)
  expect(listed[0].data.sections).toMatchObject([{ promptInputs: { render: expectedRecord(PROMPT) } }, { promptInputs: { render: expectedRecord(PROMPT) } }])
})

it("scope: the route's default page request (origin stage) stores the record for each owner it generated", async () => {
  const response = await rerenderPage({})
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls).toHaveLength(2)
  expect(provider.calls.every(call => call.includes("RENDER instructions=[]"))).toBe(true)
  const listed = await versions()
  expect(listed).toHaveLength(1)
  expect(listed[0].data.source).toBe("ai")
  for (const entry of listed[0].data.sections) expect(entry.promptInputs).toMatchObject({ render: expectedRecord(PROMPT), output: storyboardSectionOutputSignature(entry) })
})

it("a manual page is not replaced without consent: no provider call, version or record", async () => {
  putManual()
  const history = storage.getAllNodeVersions("web-rendering", "p1")
  const response = await rerenderPage()
  expect(response.status).toBe(409)
  expect(provider.calls).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(history)
  expect(records(await versions())).toEqual([])
})

it("a source change during the render refuses publication and stores no version and no record", async () => {
  provider.onCall = async () => {
    const current = storage.getLatestNodeData("page-sectioning", "p1")!.data
    storage.putNodeData("page-sectioning", "p1", current)
  }
  const response = await rerenderPage()
  expect(response.status).toBe(409)
  expect(provider.calls.length).toBeGreaterThan(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual([])
  expect(records(await versions())).toEqual([])
})

it("an activity strategy: the page re-render stores, for every owner it rendered, the initial record and the consumed answer phase record", async () => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8") + "  act:\n    render_type: activity\n    config:\n      prompt: web_generation_html\n      answer_prompt: activity_answers\n      max_retries: 0\nsection_render_strategies:\n  text: act\n")
  fs.writeFileSync(path.join(prompts, "activity_answers.liquid"), ANSWERS)
  provider.html = html => html.replace("</section>", '<textarea data-id="activity_gen_choice" aria-label="Answer"></textarea></section>')
  const response = await rerenderPage()
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls.filter(call => call.includes("RENDER instructions="))).toHaveLength(2)
  // The answer prompt has no variables: the second owner's identical answer request is served by
  // the LLM-level cache (one provider call). Each owner still rendered its own answer prompt once.
  expect(provider.calls.filter(call => call.includes("ANSWERS held"))).toHaveLength(1)
  const listed = await versions()
  expect(listed).toHaveLength(1)
  expect(listed[0].data.sections.map(entry => entry.sectionId)).toEqual(["p1_sec001", "p1_sec002"])
  for (const entry of listed[0].data.sections) {
    expect(entry.activityAnswers).toEqual({ activity_gen_choice: "correct" })
    expect(entry.promptInputs).toMatchObject({ render: { ...expectedRecord(PROMPT), task: "render_strategies.act" }, phases: { answer: expectedAnswer() },
      output: storyboardSectionOutputSignature(entry) })
    expect(Object.keys(entry.promptInputs!).sort()).toEqual(["output", "phases", "render"])
    expect(Object.keys(entry.promptInputs!.phases!)).toEqual(["answer"])
  }
  // Each owner's answer phase is its own consumed evidence.
  const [first, second] = listed[0].data.sections.map(entry => (entry.promptInputs!.phases!.answer as { revision: string }).revision)
  expect(first).not.toBe(second)
  expect(storage.getAllNodeVersions("web-rendering", "p1").map(row => row.version)).toEqual([listed[0].version])
  expect(WebRenderingOutput.parse(listed[0].data)).toEqual(listed[0].data)
})

it("a render prompt with a missing literal include is refused at admission before any provider call and stores no version or record", async () => {
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), `{% include "_absent_partial" %}${PROMPT}`)
  const response = await rerenderPage()
  expect(response.status).toBe(500)
  expect(provider.calls).toHaveLength(0)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual([])
  expect(records(await versions())).toEqual([])
})
