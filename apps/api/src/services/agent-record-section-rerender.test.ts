/**
 * SPEC-0011 AC-12 (#1367): an assistant-created activity stores its captured
 * prompt inputs on its entry. A later section-scope Storyboard publication of
 * another entry on the same page must still publish: the protected sibling
 * check compares content, not that server-owned record. Actual routes, writer,
 * capture/admission, LLM client, renderer and publication; only the provider
 * transport is replaced (harness of storyboard-targeted-operation.test.ts).
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage, ownsBookWriter, withBookWriter, writeSectioningLifecycle } from "@adt/storage"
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
import { createPageRoutes } from "../routes/pages.js"
import { createBookRoutes } from "../routes/books.js"
import { createStageRoutes } from "../routes/stages.js"
import { createStageRunner } from "./stage-runner.js"
import { createStageService } from "./stage-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"
import { createBookTools } from "@adt/agents"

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


async function createActivity() {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8") + "  act:\n    render_type: activity\n    config:\n      prompt: web_generation_html\n      max_retries: 0\nsection_render_strategies:\n  activity_open_ended_answer: act\n")
  storage.putNodeData("metadata", "book", { language_code: "en" })
  provider.html = html => html.replace("</section>", '<textarea data-id="activity_gen_input1" aria-label="Answer"></textarea></section>')
  const { tools } = createBookTools({ storage, bookLabel: label, booksDir: root, promptsDir: prompts, configPath, credentials: {} })
  const created = await withBookWriter(path.join(root, label), () => (tools.createTemplatedActivity!.execute! as (input: unknown, options: unknown) => Promise<unknown>)({
    pageId: "p1", sectionType: "activity_open_ended_answer", userInstructions: null,
    sectioningJson: JSON.stringify({ reasoning: "test", nodes: [{ nodeId: "p1_question", role: "activity_question", text: "New question" }] }),
  }, {})) as { ok: boolean; sectionId?: string; error?: string }
  expect(created.error).toBeUndefined()
  provider.html = html => html
  const history = storage.getAllNodeVersions("web-rendering", "p1")
  const generated = WebRenderingOutput.parse(history.at(-1)!.data)
  const activity = generated.sections.find(entry => entry.sectionId === created.sectionId)!
  expect(activity.promptInputs?.render.task).toBe("render_strategies.act")
  return { created, history, activity }
}

it("after an assistant-created activity stores its record, a section re-render of another entry publishes without it and keeps history", async () => {
  const { created, history, activity } = await createActivity()

  provider.calls = []
  const origin: StoryboardRenderOrigin = { kind: "section-rerender", scope: "section", userInstruction: "Keep all facts and improve clarity" }
  const response = await rerender({ origin, targetSectionId: first, consent: await sectionConsent() })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls).toHaveLength(1)
  const after = storage.getAllNodeVersions("web-rendering", "p1")
  expect(after).toHaveLength(history.length + 1)
  expect(after.slice(0, history.length)).toEqual(history)
  const published = WebRenderingOutput.parse(after.at(-1)!.data)
  // The activity's record is dropped; the re-rendered entry holds only its own
  // admitted record (storyboard-rerender-provenance.test.ts).
  expect(published.sections.filter(entry => entry.promptInputs).map(entry => [entry.sectionId, entry.promptInputs!.render.task])).toEqual([[first, "render_strategies.page"]])
  const { promptInputs: _record, ...activityContent } = activity
  expect(published.sections.find(entry => entry.sectionId === created.sectionId)).toEqual(activityContent)
  expect(published.sections.find(entry => entry.sectionId === first)!.html).toContain("Words 1.1")
})

it("a same-page merge after an assistant-created activity writes a structural version without its record and keeps history", async () => {
  const { created, history, activity } = await createActivity()
  const current = await snapshot()
  const storyboardConsent: StoryboardConsent = { action: "merge", inputReceipt: current.inputReceipt, pages: current.pages.filter(page => page.pageId === "p1"), sectionIds: [first, sibling] }
  provider.calls = []
  const response = await app.request(`/books/${label}/pages/p1/sections/0/merge?direction=next`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseVersion: storage.getLatestNodeData("page-sectioning", "p1")!.version, storyboardConsent }) })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(provider.calls).toHaveLength(0)
  const after = storage.getAllNodeVersions("web-rendering", "p1")
  expect(after.length).toBeGreaterThan(history.length)
  expect(after.slice(0, history.length)).toEqual(history)
  const merged = WebRenderingOutput.parse(after.at(-1)!.data)
  expect(merged.mergeState).toBeDefined()
  expect(merged.sections.map(entry => entry.promptInputs)).toEqual(merged.sections.map(() => undefined))
  expect(merged.sections.find(entry => entry.sectionId === created.sectionId)!.html).toBe(activity.html)
})
