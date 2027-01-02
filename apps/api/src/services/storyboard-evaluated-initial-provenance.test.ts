/**
 * SPEC-0011 AC-12 (#1367): an API Storyboard stage run of a named LLM render
 * strategy whose initial prompt reaches a render-time (dynamic) include stores,
 * in its one guarded version, the evaluated initial record of each section it
 * generated: the entry and include bytes the operation's context capture
 * evaluated at admission for that section's own prepared context. Actual stage
 * route, stage service, stage runner, writer, capture/admission, context
 * preparation, LLM client, renderer, publication and the existing debug
 * versions reader; only the provider transport and the browser are replaced
 * (harness of storyboard-consumed-phase-provenance.test.ts).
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

const provider = vi.hoisted(() => ({ calls: [] as Array<{ modelId: string; sent: string }>, onCall: (_call: number): void => {} }))
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  const registryFor = (modelId: string) => real.createProviderRegistry().register({
    manifest: { id: "ollama", displayName: "evaluated fixture", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "render" },
      capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
    credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "evaluated-fixture", configurableOrigin: true }),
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
  return { ...real, createScreenshotRenderer: async () => ({ screenshot: async () => "c2NyZWVuc2hvdA==", close: async () => {} }) }
})
import { createReviewApplicationContext, storyboardSectionOutputSignature, type ReviewApplicationContext } from "@adt/pipeline"
import { createDebugRoutes } from "../routes/debug.js"
import { createStageRoutes } from "../routes/stages.js"
import { createStageRunner } from "./stage-runner.js"
import { createStageService } from "./stage-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"

function answer(sent: string): unknown {
  if (sent.includes("ANSWER ")) return { reasoning: "answers", answers: [] }
  const target = /target=\[([^|\]]*)\|([^|\]]*)\|([^\]]*)\]/.exec(sent)
  if (!target) throw new Error(`Unexpected provider request: ${sent}`)
  const leaves = target[3].split(";").filter(Boolean).map(leaf => leaf.split("~"))
  return { reasoning: "rendered", content: `<div id="content" class="container"><section data-section-type="${target[1]}" data-section-id="${target[2]}">${leaves.map(([id, value]) => `<p data-id="${id}">${value}</p>`).join("")}</section></div>` }
}

let root: string, configPath: string, prompts: string, assets: string, app: Hono, service: ReturnType<typeof createStageService>
let reviewApplicationContext: ReviewApplicationContext
const errors: string[] = []
const label = "book"
const MODEL = "ollama:render"
const base = ["structure_types: {}", "role_types: {}", `default_model: ${MODEL}`, "page_sectioning:", "  mode: page", "concurrency: 1"]
/** A named LLM strategy `page` for every section. */
const named = [...base, "default_render_strategy: page", "render_strategies:",
  "  page:", "    render_type: llm", "    config:", "      prompt: web_generation_html", "      max_retries: 0", ""].join("\n")
const system = (body: string) => `{% chat role: "system" %}${body}{% endchat %}`
const TARGET = "target=[{{ section_type }}|{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]"
/** The include is chosen at render time from the section's own context: each section type reads its own partial. */
const DYNAMIC = "{% assign part = 'part_' | append: section_type %}{% include part %}"
const sources = (version: string) => ({
  "web_generation_html.liquid": system(`RENDER ${version} ${DYNAMIC} ${TARGET}`),
  "part_text.liquid": `TEXT-RULES ${version}`,
  "part_heading.liquid": `HEADING-RULES ${version}`,
  "static_render.liquid": system(`STATIC ${version} ${TARGET}`),
  "activity_quiz.liquid": system(`ACTIVITY ${version} ${DYNAMIC} ${TARGET}`),
  "part_activity_multiple_choice.liquid": `QUIZ-RULES ${version}`,
  "activity_quiz_answers.liquid": system(`ANSWER ${version} html=[{{ activity_html }}]`),
})
function saveInputs(version: string) {
  for (const [file, content] of Object.entries(sources(version))) fs.writeFileSync(path.join(prompts, file), content)
}
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
const read = <T>(fn: (storage: ReturnType<typeof createBookStorage>) => T): T => { const s = createBookStorage(label, root); try { return fn(s) } finally { s.close() } }
const section = (index: number, sectionType: string) => ({ sectionId: `p1_sec00${index}`, sectionType, pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black",
  nodes: [{ nodeId: `p1_t00${index}`, role: "text", text: `Words ${index}`, isPruned: false }] })
function book(config: string, types: readonly string[]) {
  fs.writeFileSync(configPath, config)
  read(storage => storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "fixture", sections: types.map((type, index) => section(index + 1, type)) })))
}

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "evaluated-initial-provenance-"))
  prompts = path.join(root, "prompts"); configPath = path.join(root, "config.yaml"); assets = path.join(root, "web-assets")
  fs.mkdirSync(prompts); fs.mkdirSync(path.join(assets, "fonts"), { recursive: true })
  fs.writeFileSync(path.join(assets, "tailwind_css.css"), '@import "tailwindcss" source(none);')
  fs.writeFileSync(path.join(assets, "base.bundle.min.js"), 'const runtime = "underline";')
  for (const font of ["Merriweather-VariableFont.woff2", "Merriweather-Italic-VariableFont.woff2"]) fs.writeFileSync(path.join(assets, "fonts", font), "font bytes")
  reviewApplicationContext = await createReviewApplicationContext({ webAssetsDir: assets })
  saveInputs("v1")
  read(storage => {
    storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 4, pageHeight: 6, renderWidth: 4, renderHeight: 6 }, images: [],
      pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "fixture", width: 4, height: 6, format: "png" } })
    storage.putNodeData("image-filtering", "p1", { images: [] })
  })
  writeSectioningLifecycle(path.join(root, label), "page", true)
  provider.calls = []; provider.onCall = () => {}; errors.length = 0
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
const dependency = (file: keyof typeof v1) => ({ sourceId: `1:${file}`, sha256: sha256(v1[file]), bytes: Buffer.byteLength(v1[file]) })
const evaluated = (name: keyof typeof v1, task: string, include: keyof typeof v1) => ({
  format: 1, kind: "prompt-evaluated", phase: "render", name: name.replace(".liquid", ""), task, precedence: "legacy", namespace: { status: "not-observed" },
  model: { effective: MODEL, source: { kind: "default" }, promptModelId: MODEL },
  selection: { kind: "legacy-file", tier: "prompts-dir", sourceId: `1:${name}`, resolvedName: name.replace(".liquid", ""), version: null },
  revision: expect.stringMatching(/^pe1-[a-f0-9]{64}$/),
  content: { sha256: sha256(v1[name]), dependencies: [dependency(include)], contextDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    // A capture with a render-time target is incomplete by definition: it covers the evaluated contexts only.
    evaluationDigest: expect.stringMatching(/^[a-f0-9]{64}$/), capture: { digest: expect.stringMatching(/^[a-f0-9]{64}$/), complete: false } },
  legacyBookObservations: { modelEdit: { status: "not-observed" }, baseEdit: { status: "not-observed" } }, provenance: { shippedBase: { status: "unknown" } }, projection: null,
})
/** The static record of a request the same capture admitted without a render-time include: no context, no evaluation. */
const admitted = (name: keyof typeof v1, task: string) => ({
  format: 1, name: name.replace(".liquid", ""), task, precedence: "legacy", namespace: { status: "not-observed" },
  model: { effective: MODEL, source: { kind: "default" }, promptModelId: MODEL },
  selection: { kind: "legacy-file", tier: "prompts-dir", sourceId: `1:${name}`, resolvedName: name.replace(".liquid", ""), version: null },
  revision: expect.stringMatching(/^pi1-[a-f0-9]{64}$/),
  content: { sha256: sha256(v1[name]), closureDigest: expect.stringMatching(/^[a-f0-9]{64}$/) },
  // The static view reads the book root from the execution capture: this book has no prompt edits.
  legacyBookObservations: { modelEdit: { status: "absent" }, baseEdit: { status: "absent" } }, provenance: { shippedBase: { status: "unknown" } }, projection: null,
})

it("a stage run stores, for each generated section, the evaluated initial record of the entry and the include its own context read", async () => {
  book(named, ["text", "heading"])
  // Saved while the first request is at the provider: the records keep the admitted bytes.
  provider.onCall = call => { if (call === 1) saveInputs("v2") }
  await runStage()
  expect(errors).toEqual([])
  expect(provider.calls).toEqual([
    { modelId: MODEL, sent: "RENDER v1 TEXT-RULES v1 target=[text|p1_sec001|p1_t001~Words 1;]" },
    { modelId: MODEL, sent: "RENDER v1 HEADING-RULES v1 target=[heading|p1_sec002|p1_t002~Words 2;]" },
  ])
  const listed = await versions()
  expect(listed).toHaveLength(1)
  const [text, heading] = listed[0].data.sections
  expect([text.sectionId, heading.sectionId]).toEqual(["p1_sec001", "p1_sec002"])
  expect(text.promptInputs).toEqual({ render: evaluated("web_generation_html.liquid", "render_strategies.page", "part_text.liquid"), output: storyboardSectionOutputSignature(text) })
  expect(heading.promptInputs).toEqual({ render: evaluated("web_generation_html.liquid", "render_strategies.page", "part_heading.liquid"), output: storyboardSectionOutputSignature(heading) })
  // Each section's record is its own evaluation: distinct contexts, evaluations and revisions; one capture.
  const [a, b] = [text, heading].map(entry => entry.promptInputs!.render as unknown as { revision: string; content: { contextDigest: string; evaluationDigest: string; capture: { digest: string } } })
  expect(a.content.contextDigest).not.toBe(b.content.contextDigest)
  expect(a.content.evaluationDigest).not.toBe(b.content.evaluationDigest)
  expect(a.revision).not.toBe(b.revision)
  expect(a.content.capture).toEqual(b.content.capture)
  // The version parses under the shared output schema, unchanged by a later read.
  expect(WebRenderingOutput.parse(listed[0].data)).toEqual(listed[0].data)
})

it("a static strategy's section inside the same evaluated capture renders as before and records the capture's static record", async () => {
  book(named.replace("render_strategies:", "section_render_strategies:\n  heading: plain\nrender_strategies:\n  plain:\n    render_type: llm\n    config:\n      prompt: static_render\n      max_retries: 0"), ["text", "heading"])
  await runStage()
  expect(errors).toEqual([])
  expect(provider.calls.map(call => call.sent)).toEqual([
    "RENDER v1 TEXT-RULES v1 target=[text|p1_sec001|p1_t001~Words 1;]",
    "STATIC v1 target=[heading|p1_sec002|p1_t002~Words 2;]",
  ])
  const listed = await versions()
  expect(listed).toHaveLength(1)
  const [text, heading] = listed[0].data.sections
  expect(text.promptInputs).toEqual({ render: evaluated("web_generation_html.liquid", "render_strategies.page", "part_text.liquid"), output: storyboardSectionOutputSignature(text) })
  expect(heading.html).toContain("Words 2")
  expect(heading.promptInputs).toEqual({ render: admitted("static_render.liquid", "render_strategies.plain"), output: storyboardSectionOutputSignature(heading) })
  // Bound to the same whole admission as the evaluated record beside it, with no context of its own.
  const dynamic = text.promptInputs!.render as unknown as { content: { capture: { digest: string } } }
  expect((heading.promptInputs!.render.content as { closureDigest: string }).closureDigest).toBe(dynamic.content.capture.digest)
  expect(heading.promptInputs!.render).not.toHaveProperty("kind")
  expect(WebRenderingOutput.parse(listed[0].data)).toEqual(listed[0].data)
})

it("the hard-default render (no strategy selected) with a dynamic include renders as before and records its evaluated initial record", async () => {
  book([...base, ""].join("\n"), ["text"])
  await runStage()
  expect(errors).toEqual([])
  expect(provider.calls.map(call => call.sent)).toEqual(["RENDER v1 TEXT-RULES v1 target=[text|p1_sec001|p1_t001~Words 1;]"])
  const listed = await versions()
  expect(listed).toHaveLength(1)
  const [entry] = listed[0].data.sections
  expect(entry.html).toContain("Words 1")
  // The existing hard-default identity (no named strategy): task web-rendering, default model source.
  expect(entry.promptInputs).toEqual({ render: evaluated("web_generation_html.liquid", "web-rendering", "part_text.liquid"), output: storyboardSectionOutputSignature(entry) })
  expect(WebRenderingOutput.parse(listed[0].data)).toEqual(listed[0].data)
})

it("an activity strategy's dynamic initial render gets its evaluated record beside the consumed answer phase record", async () => {
  book([...base, "default_render_strategy: quiz", "render_strategies:",
    "  quiz:", "    render_type: activity", "    config:", "      prompt: activity_quiz", "      answer_prompt: activity_quiz_answers", "      max_retries: 0", ""].join("\n"), ["activity_multiple_choice"])
  await runStage()
  expect(errors).toEqual([])
  expect(provider.calls.map(call => call.sent)).toEqual([
    "ACTIVITY v1 QUIZ-RULES v1 target=[activity_multiple_choice|p1_sec001|p1_t001~Words 1;]",
    expect.stringMatching(/^ANSWER v1 html=\[.*Words 1.*\]$/s),
  ])
  const [entry] = (await versions())[0].data.sections
  expect(entry.promptInputs).toMatchObject({ render: evaluated("activity_quiz.liquid", "render_strategies.quiz", "part_activity_multiple_choice.liquid"),
    phases: { answer: { kind: "prompt-phase", phase: "answer", name: "activity_quiz_answers", task: "render_strategies.quiz",
      content: { sha256: sha256(v1["activity_quiz_answers.liquid"]), dependencies: [] } } },
    output: storyboardSectionOutputSignature(entry) })
  expect(Object.keys(entry.promptInputs!).sort()).toEqual(["output", "phases", "render"])
  expect(Object.keys(entry.promptInputs!.phases!)).toEqual(["answer"])
})
