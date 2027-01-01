/**
 * SPEC-0011 AC-12 (#1367): the actual missing-section fill (Studio's Sectioning
 * overview unprunes a section, then re-renders it with origin `unprune`, scope
 * `section`, its stable owner and no instruction) under a named render
 * strategy. Actual routes, writer, capture/admission, LLM client, renderer,
 * publication and the existing debug versions reader; only the provider
 * transport is replaced (harness of storyboard-page-rerender-provenance.test.ts).
 * The fill publishes, in its one guarded version, the record of the admitted
 * prompt input for the owner it filled; retained siblings are never certified.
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
const sections = [section(1, 1), { ...section(1, 2), isPruned: true }]
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "unprune-provenance-")); configPath = path.join(root, "config.yaml"); prompts = path.join(root, "prompts")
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

const target = "p1_sec002"
/** Studio's unprune: save the sectioning with the owner unpruned, then fill it. */
const unprune = async () => {
  storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "fixture", sections: [section(1, 1), section(1, 2)] }))
  return app.request(`/books/${label}/pages/p1/re-render?sectionIndex=1`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ origin: { kind: "unprune", scope: "section" } satisfies StoryboardRenderOrigin, targetSectionId: target }) })
}
/** The AI page before the fill: an explicit page re-render while the target was pruned. */
async function renderedWhilePruned() {
  const response = await rerenderPage({ origin: { kind: "page-rerender", scope: "page" } })
  expect(response.status, await response.clone().text()).toBe(200)
  const listed = await versions()
  expect(listed).toHaveLength(1)
  expect(listed[0].data.source).toBe("ai")
  expect(listed[0].data.sections.map(entry => entry.sectionId)).toEqual(["p1_sec001"])
  return listed
}

const expectedRecord = (prompt: string) => ({
  format: 1, name: "web_generation_html", task: "render_strategies.page", precedence: "legacy", namespace: { status: "not-observed" },
  model: { effective: "ollama:render", source: { kind: "default" } },
  selection: { kind: "legacy-file", tier: "prompts-dir", resolvedName: "web_generation_html", version: null },
  content: { sha256: sha256(prompt) }, projection: null,
})

/** The consumed answer phase record of an activity strategy `act` (admitted `activity_answers` bytes). */
const ANSWERS = '{% chat role: "system" %}ANSWERS held{% endchat %}'
const expectedAnswer = () => ({
  format: 1, kind: "prompt-phase", phase: "answer", name: "activity_answers", task: "render_strategies.act", precedence: "legacy",
  namespace: { status: "not-observed" }, model: { effective: "ollama:render", promptModelId: "ollama:render", source: { kind: "default" } },
  selection: { kind: "legacy-file", tier: "prompts-dir", resolvedName: "activity_answers", sourceId: "1:activity_answers.liquid", version: null },
  content: { sha256: sha256(ANSWERS), capture: { kind: "captured-liquid-sources", complete: true }, dependencies: [] }, projection: null,
  revision: expect.stringMatching(/^pp1-[a-f0-9]{64}$/),
})

it("the missing-section fill stores the record of the admitted bytes for its owner only, in its one guarded version", async () => {
  const before = await renderedWhilePruned()
  const calls = provider.calls.length
  // Saved while the provider call is in flight: the fill keeps rendering, and recording, its admitted bytes.
  provider.onCall = async () => { fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), "EDITED AFTER ADMISSION") }
  const response = await unprune()
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls.slice(calls)).toEqual(["RENDER instructions=[] target=[text|p1_sec002|p1_text2~Words 1.2;]"])
  const listed = await versions()
  expect(listed).toHaveLength(2)
  // The earlier version, and its record for the sibling it generated, are unchanged.
  expect(listed[1]).toEqual(before[0])
  expect(before[0].data.sections[0].promptInputs).toBeDefined()
  const [sibling, filled] = listed[0].data.sections
  expect([sibling.sectionId, filled.sectionId]).toEqual(["p1_sec001", target])
  // The retained sibling is unchanged except for its dropped record: never certified by the fill.
  const { promptInputs: _record, ...retained } = before[0].data.sections[0]
  expect(sibling).toEqual(retained)
  expect(filled.html).toContain("Words 1.2")
  expect(filled.promptInputs).toMatchObject({ render: expectedRecord(PROMPT), output: storyboardSectionOutputSignature(filled) })
  expect(Object.keys(filled.promptInputs!).sort()).toEqual(["output", "render"])
  expect(filled.promptInputs!.render.revision).toMatch(/^pi1-[a-f0-9]{64}$/)

  // The owner is no longer missing: a second fill is refused with no call, version or record.
  const again = await app.request(`/books/${label}/pages/p1/re-render?sectionIndex=1`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ origin: { kind: "unprune", scope: "section" }, targetSectionId: target }) })
  expect(again.status).toBe(409)
  expect(provider.calls).toHaveLength(calls + 1)
  expect(await versions()).toEqual(listed)
})

it("a source change during the fill refuses publication and stores no version and no record", async () => {
  const before = await renderedWhilePruned()
  provider.onCall = async () => {
    const current = storage.getLatestNodeData("page-sectioning", "p1")!.data
    storage.putNodeData("page-sectioning", "p1", current)
  }
  const response = await unprune()
  expect(response.status).toBe(409)
  expect(await versions()).toEqual(before)
})

it("an activity strategy: the fill stores, for its owner only, the initial record and the consumed answer phase record", async () => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8") + "  act:\n    render_type: activity\n    config:\n      prompt: web_generation_html\n      answer_prompt: activity_answers\n      max_retries: 0\nsection_render_strategies:\n  text: act\n")
  fs.writeFileSync(path.join(prompts, "activity_answers.liquid"), ANSWERS)
  provider.html = html => html.replace("</section>", '<textarea data-id="activity_gen_choice" aria-label="Answer"></textarea></section>')
  const before = await renderedWhilePruned()
  const calls = provider.calls.length
  const response = await unprune()
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls.slice(calls).filter(call => call.startsWith("RENDER instructions=[] target=[text|p1_sec002|"))).toHaveLength(1)
  // The answer prompt has no variables: the fill's answer request equals the earlier page
  // re-render's and is served by the LLM-level cache (no provider call). Its prompt was still
  // rendered once from the admitted capture, so its record is consumed (input identity only).
  expect(provider.calls.slice(calls).filter(call => call.includes("ANSWERS held"))).toHaveLength(0)
  const listed = await versions()
  expect(listed).toHaveLength(2)
  expect(listed[0].data.sections.map(entry => entry.sectionId)).toEqual(["p1_sec001", target])
  // The earlier version (an explicit page re-render) is unchanged, with its own records.
  expect(listed[1]).toEqual(before[0])
  expect(before[0].data.sections[0].promptInputs).toMatchObject({ render: { ...expectedRecord(PROMPT), task: "render_strategies.act" }, phases: { answer: expectedAnswer() } })
  const [sibling, filled] = listed[0].data.sections
  // The retained sibling is unchanged except for its dropped records: never certified by the fill.
  const { promptInputs: _record, ...retained } = before[0].data.sections[0]
  expect(sibling).toEqual(retained)
  expect(filled.activityAnswers).toEqual({ activity_gen_choice: "correct" })
  expect(filled.promptInputs).toMatchObject({ render: { ...expectedRecord(PROMPT), task: "render_strategies.act" }, phases: { answer: expectedAnswer() },
    output: storyboardSectionOutputSignature(filled) })
  expect(Object.keys(filled.promptInputs!).sort()).toEqual(["output", "phases", "render"])
  expect(Object.keys(filled.promptInputs!.phases!)).toEqual(["answer"])
  expect(records(listed)).toEqual([filled, before[0].data.sections[0]])
  expect(WebRenderingOutput.parse(listed[0].data)).toEqual(listed[0].data)
})

it("combined: with no render strategy selected, the page re-render and then the fill each store the hard-default record for the owners they rendered only", async () => {
  // No render strategy: the hard-default LLM render under the book's default model.
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\ndefault_model: ollama:render\n")
  expect(resolveRenderStrategyIdentity(loadBookConfig(label, root, configPath), "text")).toEqual({ task: "web-rendering", modelSource: { kind: "default" } })
  const hardDefault = { ...expectedRecord(PROMPT), task: "web-rendering" }
  const before = await renderedWhilePruned()
  expect(before[0].data.sections[0].promptInputs).toMatchObject({ render: hardDefault, output: storyboardSectionOutputSignature(before[0].data.sections[0]) })
  expect(Object.keys(before[0].data.sections[0].promptInputs!).sort()).toEqual(["output", "render"])
  const calls = provider.calls.length
  // Saved while the provider call is in flight: the fill records its admitted bytes.
  provider.onCall = async () => { fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), "EDITED AFTER ADMISSION") }
  const response = await unprune()
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls.slice(calls)).toEqual(["RENDER instructions=[] target=[text|p1_sec002|p1_text2~Words 1.2;]"])
  const listed = await versions()
  expect(listed).toHaveLength(2)
  // The earlier version and its hard-default record are unchanged; the retained sibling is never certified.
  expect(listed[1]).toEqual(before[0])
  const [sibling, filled] = listed[0].data.sections
  const { promptInputs: _record, ...retained } = before[0].data.sections[0]
  expect(sibling).toEqual(retained)
  expect(filled.sectionId).toBe(target)
  expect(filled.promptInputs).toMatchObject({ render: hardDefault, output: storyboardSectionOutputSignature(filled) })
  expect(Object.keys(filled.promptInputs!).sort()).toEqual(["output", "render"])
  expect(filled.promptInputs!.render.revision).toMatch(/^pi1-[a-f0-9]{64}$/)
  expect(records(listed)).toEqual([filled, before[0].data.sections[0]])
  expect(WebRenderingOutput.parse(listed[0].data)).toEqual(listed[0].data)
})

it("a render prompt with a missing literal include is refused at admission before any provider call and stores no version or record", async () => {
  const before = await renderedWhilePruned()
  const calls = provider.calls.length
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), `{% include "_absent_partial" %}${PROMPT}`)
  const response = await unprune()
  expect(response.status).toBe(500)
  expect(provider.calls).toHaveLength(calls)
  expect(await versions()).toEqual(before)
})
