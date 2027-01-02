/**
 * SPEC-0011 AC-12 (#1367): an API Storyboard stage run of an activity
 * strategy with an answer prompt and visual review stores, in its one guarded
 * version, the static record of the initial render and the consumed record of
 * each late phase (activity answer, visual review) that attempt rendered.
 * Actual stage route, stage service, stage runner, writer, capture/admission,
 * late phase evaluator, LLM client, renderer, visual review, publication and
 * the existing debug versions reader; only the provider transport and the
 * browser are replaced (harness of storyboard-stage-operation.test.ts).
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import type { StructuredTextRequest } from "@adt/llm"
import { PageSectioningOutput, WebRenderingOutput } from "@adt/types"

const provider = vi.hoisted(() => ({ calls: [] as Array<{ modelId: string; sent: string }>, onCall: (_call: number): void => {},
  /** A phase model whose engine renders its prompt twice per request: a future per-iteration render. */
  renderTwice: undefined as string | undefined }))
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  const registryFor = (modelId: string) => real.createProviderRegistry().register({
    manifest: { id: "ollama", displayName: "phase fixture", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "render" },
      capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
    credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "phase-fixture", configurableOrigin: true }),
    createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
      const text = (content: unknown): string => typeof content === "string" ? content : Array.isArray(content)
        ? content.map(part => (part as { type: string }).type === "text" ? (part as { text: string }).text : "").join("") : ""
      const sent = [request.system ?? "", ...request.messages.map(message => text(message.content))].join("\n")
      provider.calls.push({ modelId, sent })
      provider.onCall(provider.calls.length)
      return { object: answer(sent) as T, usage: { inputTokens: 1, outputTokens: 1 } }
    } }),
  }).freeze()
  return { ...real, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => real.createLLMModel({ ...options, registry: registryFor(options.modelId) }) }
})
vi.mock("@adt/pipeline", async original => {
  const real = await original<typeof import("@adt/pipeline")>()
  return { ...real, createScreenshotRenderer: async () => ({ screenshot: async () => "c2NyZWVuc2hvdA==", close: async () => {} }),
    prepareAndAdmitStoryboardGeneration: async (...args: Parameters<typeof real.prepareAndAdmitStoryboardGeneration>) => {
      const operation = await real.prepareAndAdmitStoryboardGeneration(...args)
      const begin = operation.beginPageAttempt
      operation.beginPageAttempt = (pageId, createModel, signal) => begin(pageId, (modelId, engine, assertActive) => createModel(modelId, modelId !== provider.renderTwice ? engine
        : { ...engine, renderPrompt: async (...render) => { await engine.renderPrompt(...render); return engine.renderPrompt(...render) } }, assertActive), signal)
      return operation
    },
  }
})
import { createReviewApplicationContext, storyboardSectionOutputSignature, type ReviewApplicationContext } from "@adt/pipeline"
import { createDebugRoutes } from "../routes/debug.js"
import { createPageRoutes } from "../routes/pages.js"
import { createStageRoutes } from "../routes/stages.js"
import { createStageRunner } from "./stage-runner.js"
import { createStageService } from "./stage-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"

function answer(sent: string): unknown {
  if (sent.includes("ANSWER ")) return { reasoning: "answers", answers: [] }
  if (sent.includes("STRICT ")) return { approved: true, reasoning: "looks right", content: "" }
  const target = /target=\[([^|\]]*)\|([^|\]]*)\|([^\]]*)\]/.exec(sent)
  if (!target) throw new Error(`Unexpected provider request: ${sent}`)
  const leaves = target[3].split(";").filter(Boolean).map(leaf => leaf.split("~"))
  return { reasoning: "rendered", content: `<div id="content" class="container"><section data-section-type="${target[1]}" data-section-id="${target[2]}">${leaves.map(([id, value]) => `<p data-id="${id}">${value}</p>`).join("")}</section></div>` }
}

let root: string, configPath: string, prompts: string, assets: string, app: Hono, service: ReturnType<typeof createStageService>
let reviewApplicationContext: ReviewApplicationContext
const errors: string[] = []
const label = "book"
const RENDER_MODEL = "ollama:render", REVIEW_MODEL = "ollama:reviewer"
const config = [
  "structure_types: {}", "role_types: {}", `default_model: ${RENDER_MODEL}`, "visual_review:", `  model: ${REVIEW_MODEL}`,
  "page_sectioning:", "  mode: page", "concurrency: 1", "default_render_strategy: quiz",
  "render_strategies:",
  "  quiz:", "    render_type: activity", "    config:", "      prompt: activity_quiz", "      answer_prompt: activity_quiz_answers", "      max_retries: 0",
  "      visual_refinement:", "        enabled: true", "        max_iterations: 1", "",
].join("\n")
const system = (body: string) => `{% chat role: "system" %}${body}{% endchat %}`
const TARGET = "target=[{{ section_type }}|{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]"
const sources = (version: string) => ({
  "activity_quiz.liquid": system(`ACTIVITY ${version} ${TARGET}`),
  "activity_quiz_answers.liquid": system(`ANSWER ${version} {% include 'answer_rules' %} html=[{{ activity_html }}]`),
  "answer_rules.liquid": `rules ${version}`,
  "visual_review.liquid": system(`STRICT base ${version}`),
  "visual_review_flexible.liquid": system(`FLEX base ${version}`),
  // Only the review model has a variant: the review phase selects it.
  "ollama_reviewer/visual_review.liquid": system(`STRICT reviewer-variant ${version}`),
})
function saveInputs(version: string) {
  for (const [file, content] of Object.entries(sources(version))) {
    fs.mkdirSync(path.dirname(path.join(prompts, file)), { recursive: true }); fs.writeFileSync(path.join(prompts, file), content)
  }
}
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
const read = <T>(fn: (storage: ReturnType<typeof createBookStorage>) => T): T => { const s = createBookStorage(label, root); try { return fn(s) } finally { s.close() } }

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "consumed-phase-provenance-"))
  prompts = path.join(root, "prompts"); configPath = path.join(root, "config.yaml"); assets = path.join(root, "web-assets")
  fs.mkdirSync(path.join(assets, "fonts"), { recursive: true })
  fs.writeFileSync(path.join(assets, "tailwind_css.css"), '@import "tailwindcss" source(none);')
  fs.writeFileSync(path.join(assets, "base.bundle.min.js"), 'const runtime = "underline";')
  for (const font of ["Merriweather-VariableFont.woff2", "Merriweather-Italic-VariableFont.woff2"]) fs.writeFileSync(path.join(assets, "fonts", font), "font bytes")
  reviewApplicationContext = await createReviewApplicationContext({ webAssetsDir: assets })
  fs.writeFileSync(configPath, config)
  saveInputs("v1")
  read(storage => {
    storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 4, pageHeight: 6, renderWidth: 4, renderHeight: 6 }, images: [],
      pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "fixture", width: 4, height: 6, format: "png" } })
    storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "fixture", sections: [{ sectionId: "p1_sec001", sectionType: "activity_multiple_choice", pageNumber: 1,
      isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "p1_t001", role: "text", text: "Words of page 1", isPruned: false }] }] }))
    storage.putNodeData("image-filtering", "p1", { images: [] })
  })
  writeSectioningLifecycle(path.join(root, label), "page", true)
  provider.calls = []; provider.onCall = () => {}; provider.renderTwice = undefined; errors.length = 0
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus)
  service = createStageService(createStageRunner(), bus, decisions)
  bus.addGlobalListener((_label, event) => { if (event.type === "stage-run-error") errors.push((event as { error: string }).error) })
  app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, decisions, root, prompts, assets, configPath, reviewApplicationContext))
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
  return (await response.json() as { versions: Array<{ version: number; data: WebRenderingOutput }> }).versions
}

const v1 = sources("v1")
const phaseRecord = { format: 1, kind: "prompt-phase", precedence: "legacy", namespace: { status: "not-observed" },
  legacyBookObservations: { modelEdit: { status: "not-observed" }, baseEdit: { status: "not-observed" } }, provenance: { shippedBase: { status: "unknown" } }, projection: null }
const expected = (entry: WebRenderingOutput["sections"][number]) => ({
  render: { format: 1, name: "activity_quiz", task: "render_strategies.quiz", precedence: "legacy",
    model: { effective: RENDER_MODEL, source: { kind: "default" } },
    selection: { kind: "legacy-file", tier: "prompts-dir", resolvedName: "activity_quiz", version: null },
    content: { sha256: sha256(v1["activity_quiz.liquid"]) }, projection: null },
  phases: {
    answer: { ...phaseRecord, phase: "answer", name: "activity_quiz_answers", task: "render_strategies.quiz",
      model: { effective: RENDER_MODEL, source: { kind: "default" }, promptModelId: RENDER_MODEL },
      selection: { kind: "legacy-file", tier: "prompts-dir", sourceId: "1:activity_quiz_answers.liquid", resolvedName: "activity_quiz_answers", version: null },
      content: { sha256: sha256(v1["activity_quiz_answers.liquid"]),
        dependencies: [{ sourceId: "1:answer_rules.liquid", sha256: sha256(v1["answer_rules.liquid"]), bytes: Buffer.byteLength(v1["answer_rules.liquid"]) }] } },
    review: { ...phaseRecord, phase: "review", name: "visual_review", task: "visual_review",
      model: { effective: REVIEW_MODEL, source: { kind: "own" }, promptModelId: REVIEW_MODEL },
      selection: { kind: "legacy-file", tier: "prompts-dir", sourceId: "1:ollama_reviewer/visual_review.liquid", resolvedName: "visual_review__ollama_reviewer", version: null },
      content: { sha256: sha256(v1["ollama_reviewer/visual_review.liquid"]), dependencies: [] } },
  },
  output: storyboardSectionOutputSignature(entry),
})
const sent = [
  { modelId: RENDER_MODEL, sent: "ACTIVITY v1 target=[activity_multiple_choice|p1_sec001|p1_t001~Words of page 1;]" },
  { modelId: REVIEW_MODEL, sent: expect.stringMatching(/^STRICT reviewer-variant v1\n/) },
  { modelId: RENDER_MODEL, sent: expect.stringMatching(/^ANSWER v1 rules v1 html=\[.*Words of page 1.*\]$/s) },
]

it("a stage run stores, in its one guarded version, the initial record and the consumed answer and review records of the bytes each phase rendered", async () => {
  // Saved while the first request is at the provider: every phase keeps, and records, its admitted bytes.
  provider.onCall = call => { if (call === 1) saveInputs("v2") }
  await runStage()
  expect(errors).toEqual([])
  expect(provider.calls).toEqual(sent)
  const listed = await versions()
  expect(listed).toHaveLength(1)
  const [entry] = listed[0].data.sections
  expect(entry.html).toContain("Words of page 1")
  expect(entry.promptInputs).toMatchObject(expected(entry))
  expect(Object.keys(entry.promptInputs!).sort()).toEqual(["output", "phases", "render"])
  expect(Object.keys(entry.promptInputs!.phases!).sort()).toEqual(["answer", "review"])
  for (const role of ["answer", "review"] as const) {
    const record = entry.promptInputs!.phases![role] as { revision: string; content: { phaseDigest: string; contextDigest: string; capture: unknown } }
    expect(record.revision).toMatch(/^pp1-[a-f0-9]{64}$/)
    expect(record.content.capture).toEqual({ digest: expect.stringMatching(/^[a-f0-9]{64}$/), kind: "captured-liquid-sources", complete: true })
  }
  // The version parses under the shared output schema, unchanged by a later read.
  expect(WebRenderingOutput.parse(listed[0].data)).toEqual(listed[0].data)
})

it("a review prompt name the record schema refuses leaves that phase explicitly unrecorded; rendering and the other records are unchanged", async () => {
  fs.writeFileSync(configPath, config + "visual_review_prompt: visual-review\n")
  fs.writeFileSync(path.join(prompts, "visual-review.liquid"), system("STRICT hyphenated v1"))
  await runStage()
  expect(errors).toEqual([])
  expect(provider.calls).toEqual([sent[0], { modelId: REVIEW_MODEL, sent: expect.stringMatching(/^STRICT hyphenated v1\n/) }, sent[2]])
  const [entry] = (await versions())[0].data.sections
  const { review: _review, ...supported } = expected(entry).phases
  expect(entry.promptInputs).toMatchObject({ ...expected(entry), phases: supported })
  expect(entry.promptInputs!.phases!.review).toEqual({ status: "unrecorded", reason: "unsupported" })
})

it("a phase that rendered its prompt twice in the publishing attempt is unrecorded; the once-rendered answer keeps its record", async () => {
  provider.renderTwice = REVIEW_MODEL
  await runStage()
  expect(errors).toEqual([])
  expect(provider.calls).toEqual(sent)
  const [entry] = (await versions())[0].data.sections
  const { review: _review, ...once } = expected(entry).phases
  expect(entry.promptInputs).toMatchObject({ ...expected(entry), phases: once })
  expect(entry.promptInputs!.phases!.review).toEqual({ status: "unrecorded", reason: "multiple-renders" })
})

it("an editor save cannot supply phase records, and an edited entry drops the ones it echoes; the generated version keeps them", async () => {
  await runStage()
  const [generated] = await versions()
  const [entry] = generated.data.sections
  const save = async (sections: unknown[]) => {
    const response = await createPageRoutes(root, prompts, assets, configPath).onError(errorHandler).request(`/books/${label}/pages/p1/rendering`, { method: "PUT",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sections, baseVersion: read(storage => storage.getSelectedNodeVersion("web-rendering", "p1")) }) })
    expect(response.status, await response.clone().text()).toBe(200)
    return (await response.json() as { version: number }).version
  }
  // Echoing the unchanged entry and its records publishes nothing new.
  expect(await save([entry])).toBe(generated.version)
  const edited = { ...entry, html: entry.html.replace("Words of page 1", "Edited words") }
  const version = await save([{ ...edited, promptInputs: { ...entry.promptInputs, output: storyboardSectionOutputSignature(edited) } }])
  expect(version).toBe(generated.version + 1)
  const listed = await versions()
  expect(listed[0].data.sections[0].html).toContain("Edited words")
  expect(listed[0].data.sections[0].promptInputs).toBeUndefined()
  expect(listed[1]).toEqual(generated)
})
