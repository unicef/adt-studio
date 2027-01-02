/**
 * SPEC-0011 AC-12 (#1367): an API Storyboard stage run under a named render
 * strategy (`render_strategies.page`) renders from the operation's admitted
 * Storyboard capture. Actual stage route, stage service, stage runner,
 * writer, capture/admission, LLM client, renderer, publication and the
 * existing debug versions reader; only the provider transport is replaced
 * (harness of storyboard-rerender-provenance.test.ts).
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage, ownsBookWriter, writeSectioningLifecycle } from "@adt/storage"
import type { StructuredTextRequest } from "@adt/llm"
import { PageSectioningOutput, WebRenderingOutput, StoryboardProtectionSnapshot, type StoryboardConsent, type StoryboardRenderOrigin } from "@adt/types"

const provider = vi.hoisted(() => ({ calls: [] as string[], modes: [] as Array<string | undefined>, published: [] as Array<{ pageId: string; sectionIds?: readonly string[] }>,
  onCall: async () => {} }))
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  const registry = real.createProviderRegistry().register({
    manifest: { id: "ollama", displayName: "stage fixture", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "render" },
      capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
    credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "stage-fixture", configurableOrigin: true }),
    createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
      const text = (content: unknown): string => typeof content === "string" ? content : Array.isArray(content)
        ? content.map(part => (part as { type: string }).type === "text" ? (part as { text: string }).text : "").join("") : ""
      const sent = [request.system ?? "", ...request.messages.map(message => text(message.content))].join("\n")
      expect(ownsBookWriter(path.join(root, label))).toBe(true)
      provider.calls.push(sent)
      await provider.onCall()
      const target = /target=\[([^|\]]*)\|([^|\]]*)\|([^\]]*)\]/.exec(sent)
      if (!target) throw new Error("Expected actual rendered prompt context")
      const leaves = target[3].split(";").filter(Boolean).map(leaf => leaf.split("~"))
      return { object: { reasoning: "generated", content: `<div id="content"><section data-section-type="${target[1]}" data-section-id="${target[2]}">${leaves.map(([id, value]) => `<p data-id="${id}">${value}</p>`).join("")}</section></div>` } as T,
        usage: { inputTokens: 1, outputTokens: 1 } }
    } }),
  }).freeze()
  return { ...real, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => real.createLLMModel({ ...options, registry }) }
})
vi.mock("@adt/pipeline", async original => {
  const real = await original<typeof import("@adt/pipeline")>()
  return { ...real,
    // Observation only: the stage caller's own admission and publication.
    prepareAndAdmitStoryboardGeneration: async (...args: Parameters<typeof real.prepareAndAdmitStoryboardGeneration>) => {
      provider.modes.push((args[0] as { mode?: string }).mode)
      const operation = await real.prepareAndAdmitStoryboardGeneration(...args)
      const publish = operation.publication.publishPage
      operation.publication.publishPage = (pageId, sectionIds) => { provider.published.push({ pageId, sectionIds }); return publish(pageId, sectionIds) }
      return operation
    },
    createScreenshotRenderer: async () => ({ screenshot: async () => "c2NyZWVuc2hvdA==", close: async () => {} }),
  }
})
import { createDebugRoutes } from "../routes/debug.js"
import { createStageRoutes } from "../routes/stages.js"
import { createPageRoutes } from "../routes/pages.js"
import { createStageRunner } from "./stage-runner.js"
import { createStageService } from "./stage-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"
import { loadBookConfig, resolveRenderStrategyIdentity, storyboardSectionOutputSignature } from "@adt/pipeline"

let root: string, configPath: string, prompts: string, app: Hono, service: ReturnType<typeof createStageService>
const errors: string[] = []
const label = "book"
const PROMPT = '{% chat role: "system" %}RENDER {% include "stage_rules" %} target=[{{ section_type }}|{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]{% endchat %}'
const RULES = "rules v1"
const section = (index: number, text = `Words 1.${index}`) => ({ sectionId: `p1_sec00${index}`, sectionType: "text", pageNumber: 1,
  isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: `p1_text${index}`, role: "text", text, isPruned: false }] })
const read = <T>(fn: (storage: ReturnType<typeof createBookStorage>) => T): T => { const s = createBookStorage(label, root); try { return fn(s) } finally { s.close() } }
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "stage-provenance-")); configPath = path.join(root, "config.yaml"); prompts = path.join(root, "prompts")
  fs.mkdirSync(prompts)
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\ndefault_model: ollama:render\nconcurrency: 1\ndefault_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      max_retries: 0\n")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), PROMPT)
  fs.writeFileSync(path.join(prompts, "stage_rules.liquid"), RULES)
  read(storage => {
    storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
    storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "fixture", sections: [section(1), section(2)] }))
    storage.putNodeData("image-filtering", "p1", { images: [] })
  })
  writeSectioningLifecycle(path.join(root, label), "page", true)
  provider.calls = []; provider.modes = []; provider.published = []; provider.onCall = async () => {}; errors.length = 0
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus)
  service = createStageService(createStageRunner(), bus, decisions)
  bus.addGlobalListener((_label, event) => { if (event.type === "stage-run-error") errors.push((event as { error: string }).error) })
  app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, prompts, "", configPath))
    .route("/", createPageRoutes(root, prompts, "", configPath))
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

/** The actual API Storyboard stage: POST stages/run, then wait until the queued run settles. */
async function runStage() {
  const response = await app.request(`/books/${label}/stages/run`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fromStage: "storyboard", toStage: "storyboard", pageErrorPolicy: "stop" }) })
  expect(response.status, await response.clone().text()).toBe(200)
  await vi.waitFor(() => expect(["running", "cancelling", "queued"]).not.toContain(service.getStatus(label).active?.status ?? "settled"), { timeout: 15_000 })
}
/** The existing version reader: every stored `web-rendering` version of p1, newest first. */
async function versions() {
  const response = await createDebugRoutes(root, prompts, configPath).request(`/books/${label}/debug/versions/web-rendering/p1?includeData=true`)
  expect(response.status).toBe(200)
  return (await response.json() as { versions: Array<{ version: number; data: z.infer<typeof WebRenderingOutput> }> }).versions
}

const recordFor = (entry: WebRenderingOutput["sections"][number]) => ({
  render: {
    format: 1, name: "web_generation_html", task: "render_strategies.page", precedence: "legacy", namespace: { status: "not-observed" },
    model: { effective: "ollama:render", source: { kind: "default" } },
    selection: { kind: "legacy-file", tier: "prompts-dir", resolvedName: "web_generation_html", version: null },
    content: { sha256: sha256(PROMPT) }, projection: null,
  },
  output: storyboardSectionOutputSignature(entry),
})

it("a named-strategy API stage run stores, in its one guarded version, the record of the admitted bytes each generated section rendered", async () => {
  expect(resolveRenderStrategyIdentity(loadBookConfig(label, root, configPath), "text")).toEqual({ task: "render_strategies.page", modelSource: { kind: "default" } })
  // Saved while the first request is at the provider: the run keeps, and records, its admitted bytes.
  provider.onCall = async () => { fs.writeFileSync(path.join(prompts, "stage_rules.liquid"), "EDITED AFTER ADMISSION"); fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), "EDITED AFTER ADMISSION") }
  await runStage()
  expect(errors).toEqual([])
  // The stage caller's own admission (no mode: "stage") and its generated subset.
  expect(provider.modes).toEqual([undefined])
  expect(provider.published).toEqual([{ pageId: "p1", sectionIds: ["p1_sec001", "p1_sec002"] }])
  expect(provider.calls).toEqual([
    expect.stringContaining("RENDER rules v1 target=[text|p1_sec001|p1_text1~Words 1.1;]"),
    expect.stringContaining("RENDER rules v1 target=[text|p1_sec002|p1_text2~Words 1.2;]"),
  ])
  const listed = await versions()
  expect(listed).toHaveLength(1)
  const published = listed[0].data
  expect(published.sections.map(entry => entry.html)).toEqual([expect.stringContaining("Words 1.1"), expect.stringContaining("Words 1.2")])
  for (const entry of published.sections) {
    expect(entry.promptInputs).toMatchObject(recordFor(entry))
    expect(Object.keys(entry.promptInputs!).sort()).toEqual(["output", "render"])
    expect(entry.promptInputs!.render.content.closureDigest).toMatch(/^[a-f0-9]{64}$/)
    expect(entry.promptInputs!.render.revision).toMatch(/^pi1-[a-f0-9]{64}$/)
  }
  // One admission: both sections carry the same whole-admission identity.
  expect(published.sections[0].promptInputs!.render).toEqual(published.sections[1].promptInputs!.render)
})

it("a source change during the stage render refuses publication and stores no version and no record", async () => {
  provider.onCall = async () => { read(storage => storage.putNodeData("page-sectioning", "p1", storage.getLatestNodeData("page-sectioning", "p1")!.data)) }
  await runStage()
  expect(provider.calls.length).toBeGreaterThan(0)
  expect(errors.join("\n")).toMatch(/changed/i)
  expect(read(storage => storage.getAllNodeVersions("web-rendering", "p1"))).toEqual([])
  expect(await versions()).toEqual([])
})

it("a later stage run certifies only the section it generates; a retained section and a reused page get no new record", async () => {
  await runStage()
  expect((await versions())[0].data.sections.every(entry => entry.promptInputs)).toBe(true)
  // A section re-render without an instruction leaves fresh-section evidence,
  // which lets a later stage run retain that owner.
  const consent = await app.request(`/books/${label}/step-status?storyboardProtection=true`)
  const current = StoryboardProtectionSnapshot.parse((await consent.json() as { storyboardProtection: unknown }).storyboardProtection)
  const rerender = await app.request(`/books/${label}/pages/p1/re-render?sectionIndex=1`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ origin: { kind: "section-rerender", scope: "section" } satisfies StoryboardRenderOrigin, targetSectionId: "p1_sec002",
      consent: { action: "section", inputReceipt: current.inputReceipt, pages: current.pages, sectionIds: ["p1_sec002"] } satisfies StoryboardConsent }) })
  expect(rerender.status, await rerender.clone().text()).toBe(200)
  // Same admitted bytes, same output: the trial publishes no new version.
  const before = await versions()
  expect(before).toHaveLength(1)
  // Only the first section's source changes: the stage retains the second.
  read(storage => storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "fixture", sections: [section(1, "Changed words"), section(2)] })))
  provider.calls = []; provider.published = []
  await runStage()
  expect(errors).toEqual([])
  expect(provider.calls).toEqual([expect.stringContaining("target=[text|p1_sec001|p1_text1~Changed words;]")])
  expect(provider.published).toEqual([{ pageId: "p1", sectionIds: ["p1_sec001"] }])
  const after = await versions()
  expect(after).toHaveLength(2)
  const [regenerated, retained] = after[0].data.sections
  expect(regenerated.html).toContain("Changed words")
  expect(regenerated.promptInputs).toMatchObject(recordFor(regenerated))
  expect(retained.html).toBe(before[0].data.sections[1].html)
  expect(retained.promptInputs).toBeUndefined()
  // Earlier versions, and the records they hold, are unchanged.
  expect(after.slice(1)).toEqual(before)
  // Nothing left to generate: the page is reused, no provider call, no new version or record.
  provider.calls = []; provider.published = []
  await runStage()
  expect(errors).toEqual([])
  expect(provider.calls).toEqual([])
  expect(await versions()).toEqual(after)
})
