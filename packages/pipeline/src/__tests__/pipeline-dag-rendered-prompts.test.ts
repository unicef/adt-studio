// The prompt bytes the CLI's Storyboard executor sends to a provider. The DAG
// executor, admission, the capture, the prompt engine, the LLM client, the
// renderer and publication are the real ones; scheduling and extraction
// admission are isolated, and only the provider transport is replaced.
import fs from "node:fs"
import os from "node:os"
import { createRequire } from "node:module"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { ACCEPTED_LLM_CACHE_NODE, DEFAULT_TYPOGRAPHY, PageSectioningOutput, StoryboardGenerationEvidence, WebRenderingOutput, type ProgressEvent } from "@adt/types"
import { createBookStorage, writeSectioningLifecycle, ownsBookWriter, openBookDb, withBookWriter } from "@adt/storage"
import { createLLMModel } from "@adt/llm"
import type { StructuredTextRequest, LLMModel, PromptEngine } from "@adt/llm"

const provider = vi.hoisted(() => ({
  calls: [] as Array<{ modelId: string; sent: string }>,
  /** The cancellation signal each provider request actually received. */
  signals: [] as Array<AbortSignal | undefined>,
  onCall: (_call: number) => {},
  onBackend: async (_call: number, _sent: string) => {},
  onRenderSettled: (_pageId: string) => {},
  onOperation: (_operation: Awaited<ReturnType<typeof import("../storyboard-operation.js").prepareAndAdmitStoryboardOperation>>) => {},
  models: [] as LLMModel[],
  completions: [] as string[],
  revocations: [] as string[],
  onFonts: (_signal?: AbortSignal) => {},
  disposals: 0,
  disposeError: undefined as Error | undefined,
  onFixedProcess: () => {},
  onAdmitted: () => {},
  afterFixedAdmission: (_pageId: string) => {},
  fixedWrites: [] as Array<{ pageId: string; data: unknown }>,
  visualRefinements: [] as unknown[],
  renderedPages: [] as string[],
  /** Marks which attempt produced an answer; empty keeps the original bytes. */
  tag: "",
  initialReceipts: [] as string[],
  finalReceipts: [] as string[],
}))
const cacheLifecycle = vi.hoisted(() => ({
  active: new Map<object, number>(),
  /** Cache identity of each model call, in start order. */
  started: [] as object[],
  events: [] as Array<{ kind: "snapshot" | "discard"; active: number; cache: object }>,
}))
vi.mock("../extraction-admission.ts", async (original) => ({
  ...await original<typeof import("../extraction-admission.js")>(), prepareExtractionAdmission: (_book: string, inputs: { startPage?: number; endPage?: number }) => ({ outcome: "fresh", inputs: { startPage: inputs.startPage ?? 1, endPage: inputs.endPage ?? 7 } }),
}))
// Run-start work happens first, then Storyboard: the gap a save can fall in.
const betweenRunStartAndStoryboard = vi.hoisted(() => ({ run: () => {} }))
vi.mock("../dag.ts", async (original) => ({
  ...await original<typeof import("../dag.js")>(),
  runPipelineDAG: async (executors: Map<string, (progress: unknown) => Promise<void>>, progress: unknown) => {
    betweenRunStartAndStoryboard.run()
    await executors.get("web-rendering")!(progress)
    return { status: "completed" }
  },
}))
vi.mock("@adt/llm", async (original) => {
  const real = await original<typeof import("@adt/llm")>()
  // Keep the real client/prompt/cache path; replace only provider transport.
  const registryFor = (modelId: string, recordModel: () => void) => real.createProviderRegistry().register({
      manifest: { id: "review", displayName: "review", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "render" }, capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
      credentialSchema: z.object({}),
      cacheFingerprint: () => ({ adapterVersion: "1", configurableOrigin: true }),
      createStructuredTextBackend: () => ({
        generateStructured: async <T>(request: StructuredTextRequest) => {
          const text = (content: unknown): string => typeof content === "string" ? content
            : Array.isArray(content) ? content.map(part => (part as { type: string; text?: string }).type === "text" ? (part as { text: string }).text : "").join("") : ""
          const sent = [request.system ?? "", ...request.messages.map(message => text(message.content))].join("\n")
          checkLifecycle("provider")
          recordModel()
          provider.calls.push({ modelId, sent })
          provider.signals.push(request.signal)
          provider.onCall(provider.calls.length)
          await provider.onBackend(provider.calls.length, sent)
          return { object: answer(sent) as T, usage: { inputTokens: 1, outputTokens: 1 } }
        },
      }),
    }).freeze()
  return { ...real,
    // Session seal/discard observed against the actual in-flight calls that
    // use that session's cache identity (same pattern as the API targeted test).
    createAcceptedCacheSession: (...args: Parameters<typeof real.createAcceptedCacheSession>) => {
      const session = real.createAcceptedCacheSession(...args)
      cacheLifecycle.active.set(session.cache, 0)
      const snapshot = session.snapshot, discard = session.discard
      session.snapshot = () => { cacheLifecycle.events.push({ kind: "snapshot", active: cacheLifecycle.active.get(session.cache)!, cache: session.cache }); return snapshot() }
      session.discard = () => { cacheLifecycle.events.push({ kind: "discard", active: cacheLifecycle.active.get(session.cache)!, cache: session.cache }); discard() }
      return session
    },
    createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => {
      let model!: LLMModel
      model = real.createLLMModel({ ...options, registry: registryFor(options.modelId, () => provider.models.push(model)) })
      const generate = model.generateObject
      model.generateObject = async <T>(...args: Parameters<typeof generate>) => {
        const cache = options.cacheAccess
        if (cache) { cacheLifecycle.active.set(cache, (cacheLifecycle.active.get(cache) ?? 0) + 1); cacheLifecycle.started.push(cache) }
        try { return await generate<T>(...args) }
        finally { if (cache) cacheLifecycle.active.set(cache, cacheLifecycle.active.get(cache)! - 1) }
      }
      return model
    },
    // Reuse recipes certify the same provider the model calls: the CLI passes
    // no registry, so both resolve this test's one registry, never a default
    // registry that would silently leave the fake model uncertified.
    fingerprintStructuredTextRequest: (...[options, request]: Parameters<typeof real.fingerprintStructuredTextRequest>) => {
      expect(options.registry).toBeUndefined()
      return real.fingerprintStructuredTextRequest({ ...options, registry: registryFor(options.modelId, () => {}) }, request)
    },
  }
})
vi.mock("../fonts-bundle.js", async original => {
  const real = await original<typeof import("../fonts-bundle.js")>()
  return { ...real, ensureBookGoogleFontsCached: async (...args: Parameters<typeof real.ensureBookGoogleFontsCached>) => {
    checkLifecycle("font-preparation")
    provider.onFonts(args[2]?.signal)
    const result = await real.ensureBookGoogleFontsCached(...args)
    checkLifecycle("font-prepared")
    return result
  } }
})
vi.mock("../fixed-layout-rendering.js", async original => {
  const real = await original<typeof import("../fixed-layout-rendering.js")>()
  return { ...real, processFixedLayoutPages: async (...args: Parameters<typeof real.processFixedLayoutPages>) => {
    checkLifecycle("fixed-process")
    provider.onFixedProcess()
    const [storage, prefix, targets, events] = args
    return real.processFixedLayoutPages({ ...storage, putNodeData: (node, id, data) => {
      // Fixed staging is synchronous inside its short write transaction.
      expect(ownsBookWriter(path.join(root, label))).toBe(true)
      expect([...observedDatabases].some(db => db.inTransaction)).toBe(true)
      if (node === "web-rendering") provider.fixedWrites.push({ pageId: id, data: structuredClone(data) })
      return storage.putNodeData(node, id, data)
    } }, prefix, targets, { ...events, beforePage: id => {
      const allowed = events?.beforePage?.(id) ?? true
      if (allowed) provider.afterFixedAdmission(id)
      return allowed
    }, onPage: id => {
      checkLifecycle("fixed-publication")
      return events?.onPage?.(id)
    } })
  } }
})
vi.mock("../storyboard-operation.js", async original => {
  const real = await original<typeof import("../storyboard-operation.js")>()
  return { ...real, prepareAndAdmitStoryboardOperation: async (...args: Parameters<typeof real.prepareAndAdmitStoryboardOperation>) => {
    const operation = await real.prepareAndAdmitStoryboardOperation(...args)
    provider.initialReceipts.push(JSON.stringify(operation.publication.admission.snapshot))
    provider.onAdmitted()
    const begin = operation.beginPageAttempt
    operation.beginPageAttempt = (...args) => {
      const attempt = begin(...args), complete = attempt.complete, revoke = attempt.revoke
      attempt.complete = () => { complete(); provider.completions.push(args[0]) }
      attempt.revoke = () => { revoke(); provider.revocations.push(args[0]) }
      return attempt
    }
    provider.onOperation(operation)
    const dispose = operation.dispose
    operation.dispose = () => { checkLifecycle("dispose"); provider.disposals++; provider.finalReceipts.push(JSON.stringify(operation.publication.admission.snapshot)); dispose(); if (provider.disposeError) throw provider.disposeError }
    return operation
  } }
})
vi.mock("../web-rendering.js", async original => {
  const real = await original<typeof import("../web-rendering.js")>()
  return { ...real, renderPage: async (...args: Parameters<typeof real.renderPage>) => {
    provider.visualRefinements.push(args[4])
    provider.renderedPages.push(args[0].pageId)
    try { return await real.renderPage(...args) } finally { provider.onRenderSettled(args[0].pageId) }
  } }
})
import { runFullPipeline } from "../pipeline-dag.js"
import { loadBookConfig } from "../config.js"
import { storyboardReviewsScreenshots } from "../storyboard-render-dependencies.js"
import { observeStoryboardProtection } from "../storyboard-admission.js"
import { prepareAndAdmitStoryboardGeneration } from "../storyboard-generation-policy.js"
import { readStoryboardGenerationEvidence } from "../storyboard-generation-state.js"
import { renderPage } from "../web-rendering.js"

/** Passes the renderer's real validation: the render prompts print the
 * section they are asked for, so the answer is made from the bytes received. */
function answer(sent: string): unknown {
  if (sent.includes("ANSWER ")) return { reasoning: "answers", answers: [] }
  const target = /target=\[([^|\]]*)\|([^|\]]*)\|([^\]]*)\]/.exec(sent)
  if (!target) throw new Error(`Unexpected provider request: ${sent}`)
  const leaves = target[3].split(";").filter(Boolean).map(leaf => leaf.split("~"))
  return { reasoning: "rendered", content: `<div id="content" class="container"><section ${provider.tag ? `class="${provider.tag}" ` : ""}data-section-type="${target[1]}" data-section-id="${target[2]}">${leaves.map(([id, text]) => `<p data-id="${id}">${text}</p>`).join("")}</section></div>` }
}

const storageRequire = createRequire(createRequire(import.meta.url).resolve("@adt/storage"))
const sqlite = storageRequire("node-sqlite3-wasm") as { Database: { prototype: {
  exec(sql: string): unknown; close(): void; readonly inTransaction: boolean
} } }
const activeTransactions = new Set<object>()
const observedDatabases = new Set<{ readonly inTransaction: boolean }>()
const phases: string[] = []
function checkLifecycle(phase: string) {
  expect(activeTransactions.size).toBe(0)
  for (const db of observedDatabases) expect(db.inTransaction).toBe(false)
  expect(ownsBookWriter(path.join(root, label))).toBe(true)
  phases.push(phase)
}
let root: string, configPath: string, prompts: string, templates: string
const label = "book"
const RENDER_MODEL = "review:render", OTHER_MODEL = "review:other"
const config = [
  "structure_types: {}", "role_types: {}", `default_model: ${RENDER_MODEL}`, "page_sectioning:", "  mode: page", "concurrency: 1", "default_render_strategy: page",
  "render_strategies:",
  "  page:", "    render_type: llm", "    config:", "      prompt: web_generation_html", "      max_retries: 0",
  "  quiz:", "    render_type: activity", "    config:", "      prompt: activity_quiz", "      answer_prompt: activity_quiz_answers", "      max_retries: 0",
  "  cover:", "    render_type: template", "    config:", "      template: layout",
  "section_render_strategies:", "  activity_multiple_choice: quiz", "  cover: cover", "",
].join("\n")
const system = (body: string) => `{% chat role: "system" %}${body}{% endchat %}`
const TARGET = "target=[{{ section_type }}|{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]"
const write = (file: string, content: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content) }
/** A layout template whose output passes the renderer's real validation. */
const layout = (marker: string) => `<div id="content" class="container"><section class="${marker}" data-section-type="{{ section_type }}" data-section-id="{{ section_id }}">{% for leaf in leaf_texts %}<p data-id="{{ leaf.text_id }}">{{ leaf.text }}</p>{% endfor %}</section></div>`
function saveInputs(version: string) {
  write(path.join(prompts, "web_generation_html.liquid"), system(`RENDER ${version} {% include 'storyboard_rules' %} ${TARGET}`))
  write(path.join(prompts, "storyboard_rules.liquid"), `rules ${version}`)
  write(path.join(prompts, "activity_quiz.liquid"), system(`ACTIVITY ${version} ${TARGET}`))
  write(path.join(prompts, "activity_quiz_answers.liquid"), system(`ANSWER ${version} html=[{{ activity_html }}]`))
  // A variant for a model this configuration does not render with.
  write(path.join(prompts, "review_other", "web_generation_html.liquid"), system(`RENDER other-variant ${version} ${TARGET}`))
  write(path.join(templates, "layout.liquid"), layout(`shared-layout-${version}`))
}
const store = () => createBookStorage(label, root)
const section = (n: number, sectionType: string) => ({
  sectionId: `p${n}_sec001`, sectionType, pageNumber: n, isPruned: false, backgroundColor: "white", textColor: "black",
  nodes: [{ nodeId: `p${n}_t001`, role: "text", text: `Words of page ${n}`, isPruned: false }],
})
const run = (signal?: AbortSignal) => runFullPipeline({ label, booksRoot: root, pdfPath: path.join(root, "fixture.pdf"), promptsDir: prompts, templatesDir: templates, configPath, signal }, { emit() {} })
const output = (pageId: string) => { const s = store(); try { return s.getLatestNodeData("web-rendering", pageId)?.data as { sections: Array<{ html: string }> } | undefined } finally { s.close() } }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "dag-rendered-prompts-"))
  prompts = path.join(root, "prompts"); templates = path.join(root, "templates"); configPath = path.join(root, "global.yaml")
  fs.writeFileSync(configPath, config)
  fs.writeFileSync(path.join(root, "fixture.pdf"), "extraction is not exercised by this executor test")
  const s = store()
  try {
    for (const [n, type] of [[2, "text"], [7, "activity_multiple_choice"]] as const) {
      s.putExtractedPage({ pageId: `p${n}`, pageNumber: n, text: "source", positionedText: { drawItems: [], pageWidth: 4, pageHeight: 6, renderWidth: 4, renderHeight: 6 }, images: [], pageImage: { pageId: `p${n}`, imageId: `p${n}_page`, buffer: Buffer.from("pixels"), hash: "test", format: "png", width: 4, height: 6 } })
      s.putNodeData("page-sectioning", `p${n}`, PageSectioningOutput.parse({ reasoning: "tree", sections: [section(n, type)] }))
      s.putNodeData("image-filtering", `p${n}`, { images: [] })
    }
    s.putNodeData("book-outline", "book", { entries: [], styleClusters: [], reasoning: "fixture" })
    s.markStepCompleted("book-outline")
  } finally { s.close() }
  saveInputs("v1")
  writeSectioningLifecycle(path.join(root, label), "page", true)
  activeTransactions.clear()
  observedDatabases.clear()
  phases.length = 0
  const exec = sqlite.Database.prototype.exec
  vi.spyOn(sqlite.Database.prototype, "exec").mockImplementation(function (this: typeof sqlite.Database.prototype, sql) {
    observedDatabases.add(this)
    const result = exec.call(this, sql)
    if (this.inTransaction) activeTransactions.add(this)
    else activeTransactions.delete(this)
    return result
  })
  const close = sqlite.Database.prototype.close
  vi.spyOn(sqlite.Database.prototype, "close").mockImplementation(function (this: typeof sqlite.Database.prototype) {
    try { return close.call(this) } finally { activeTransactions.delete(this); observedDatabases.delete(this) }
  })
  provider.calls = []
  provider.signals = []
  provider.disposals = 0
  provider.disposeError = undefined
  provider.onFixedProcess = () => {}
  provider.onAdmitted = () => {}
  provider.afterFixedAdmission = () => {}
  provider.fixedWrites = []
  provider.visualRefinements = []
  provider.renderedPages = []
  provider.tag = ""
  cacheLifecycle.active.clear(); cacheLifecycle.started = []; cacheLifecycle.events = []
  provider.initialReceipts = []
  provider.finalReceipts = []
  provider.onCall = () => {}
  provider.onBackend = async () => {}
  provider.onRenderSettled = () => {}
  provider.onOperation = () => {}
  provider.models = []; provider.completions = []; provider.revocations = []
  provider.onFonts = () => {}
  betweenRunStartAndStoryboard.run = () => {}
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

it("CLI: derived global answer ambiguity refuses its provider after independent publication; fresh admission accepts the aged input with unchanged initial cache keys", async () => {
  const selected = path.join(prompts, ".versions", "activity_quiz_answers", "selected.liquid")
  const lateGlobal = path.join(path.dirname(selected), "p7_sec001.liquid")
  const selectedBody = system("{% assign late_name = activity_html | split: 'data-section-id=\"' | last | split: '\"' | first %}{% include late_name %}")
  write(selected, selectedBody)
  write(path.join(path.dirname(selected), ".current"), "selected.liquid")
  write(lateGlobal, "ANSWER derived-global html=[{{ activity_html }}]")
  // Enabling review in configuration must not change the CLI's no-review mode.
  fs.writeFileSync(configPath, config.replaceAll("      max_retries: 0", "      max_retries: 0\n      visual_refinement:\n        enabled: true\n        prompt: review_fixture"))
  write(path.join(prompts, "review_fixture.liquid"), system("REVIEW MUST NOT RUN"))

  // Real file metadata, controlled admission clock: inside the 2s ambiguity
  // window first, then strictly beyond it. No sleep, forged writer or factory.
  const metadata = fs.statSync(lateGlobal)
  const newest = Math.max(metadata.mtimeMs, metadata.ctimeMs)
  const clock = vi.spyOn(Date, "now").mockReturnValue(newest + 1000)
  const first = await run().catch((error: unknown) => error)
  expect(first, first instanceof Error ? first.stack : String(first)).toMatchObject({ code: "STORYBOARD_INPUT_CHANGED", details: {
    kind: "global-prompt-ambiguous", promptName: ".versions/activity_quiz_answers/p7_sec001.liquid",
  } })
  expect(provider.calls.map(call => call.sent)).toEqual([
    expect.stringContaining("RENDER v1 rules v1"), expect.stringContaining("ACTIVITY v1"),
  ])
  expect(output("p2")?.sections[0].html).toContain("Words of page 2")
  expect(output("p7")).toBeUndefined()
  expect(provider.finalReceipts).toEqual(provider.initialReceipts)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)

  const published = store()
  let ordinaryVersion: number
  try { ordinaryVersion = published.getLatestNodeData("web-rendering", "p2")!.version } finally { published.close() }
  clock.mockReturnValue(newest + 4000)
  await expect(run()).resolves.toBeDefined()
  // p2 was accepted by the first run and is now current: it is not admitted
  // and makes no request. p7's initial activity request hits the same ordinary
  // cache key; only the previously refused dependent answer reaches a provider.
  expect(provider.calls).toHaveLength(3)
  expect(provider.calls[2].sent).toMatch(/^ANSWER derived-global html=\[.*Words of page 7.*\]$/s)
  expect(output("p7")?.sections[0].html).toContain("Words of page 7")
  const after = store()
  try { expect(after.getLatestNodeData("web-rendering", "p2")!.version).toBe(ordinaryVersion) } finally { after.close() }
  expect(provider.initialReceipts).toHaveLength(2)
  expect(provider.finalReceipts).toEqual(provider.initialReceipts)
  // p2 was accepted by the first run, so the second admits only p7 (SPEC-0001
  // AC-17): three renders in total, none with a review renderer.
  expect(provider.renderedPages).toEqual(["p2", "p7", "p7"])
  expect(provider.visualRefinements).toHaveLength(3)
  expect(provider.visualRefinements.every(value => value === undefined)).toBe(true)
  expect(provider.calls.some(call => call.sent.includes("REVIEW MUST NOT RUN"))).toBe(false)
  expect(fs.readFileSync(selected, "utf8")).toBe(selectedBody)
  expect(activeTransactions.size).toBe(0)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

it("CLI: the render and answer prompts of an admitted run keep their admitted bytes after every input is saved mid-run", async () => {
  provider.onCall = call => { if (call === 1) saveInputs("v2") }
  await run()
  expect(provider.calls).toEqual([
    { modelId: RENDER_MODEL, sent: "RENDER v1 rules v1 target=[text|p2_sec001|p2_t001~Words of page 2;]" },
    { modelId: RENDER_MODEL, sent: "ACTIVITY v1 target=[activity_multiple_choice|p7_sec001|p7_t001~Words of page 7;]" },
    { modelId: RENDER_MODEL, sent: expect.stringMatching(/^ANSWER v1 html=\[.*Words of page 7.*\]$/s) },
  ])
  // Nothing saved after admission was sent, nor another model's variant. The
  // CLI runs no visual review and takes no user instructions, so it sends no
  // review prompt.
  expect(provider.calls.filter(call => /v2|other-variant|review/i.test(call.sent))).toEqual([])
  expect(phases).toEqual(["font-preparation", "font-prepared", "provider", "provider", "provider", "dispose"])
  expect(activeTransactions.size).toBe(0)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
  expect(output("p2")?.sections[0].html).toContain("Words of page 2")
  expect(output("p7")?.sections[0].html).toContain("Words of page 7")
})

it("CLI: the model's own prompt variant is the one sent, and the next run sends the saved bytes", async () => {
  fs.writeFileSync(configPath, config.replace(`default_model: ${RENDER_MODEL}`, `default_model: ${OTHER_MODEL}`))
  saveInputs("v2")
  await run()
  expect(provider.calls[0]).toEqual({ modelId: OTHER_MODEL, sent: "RENDER other-variant v2 target=[text|p2_sec001|p2_t001~Words of page 2;]" })
  expect(provider.calls[1]).toEqual({ modelId: OTHER_MODEL, sent: "ACTIVITY v2 target=[activity_multiple_choice|p7_sec001|p7_t001~Words of page 7;]" })
})

it("CLI: a layout saved after run start renders with the admitted configuration, not the run-start one", async () => {
  // The run starts reflowable. Fixed layout is saved before Storyboard is
  // admitted, so the admitted operation is a fixed-layout one: no prompt is
  // bound and no provider is called. These pages have no positioned content,
  // so the fixed-layout renderer reports exactly that and publishes nothing.
  // The reflowable renderer, chosen from the run-start configuration, would
  // have called the provider and published both pages.
  betweenRunStartAndStoryboard.run = () => fs.writeFileSync(configPath, config.replace("default_render_strategy: page", "default_render_strategy: fixed").replace("render_strategies:\n", "render_strategies:\n  fixed:\n    render_type: fixed_layout\n"))
  await expect(run()).rejects.toThrow("STORYBOARD_PAGE_INPUT_MISSING: p2, p7")
  expect(provider.calls).toEqual([])
  for (const id of ["p2", "p7"]) expect(output(id)).toBeUndefined()
})

it("CLI, intentional book-template parity: a section mapped to a template renders the book's own template, kept after a mid-run save", async () => {
  write(path.join(root, label, "templates", "layout.liquid"), layout("book-layout-v1"))
  const s = store()
  try { s.putNodeData("page-sectioning", "p7", { source: "ai", reasoning: "tree", sections: [section(7, "cover")] }) } finally { s.close() }
  provider.onCall = call => { if (call === 1) { saveInputs("v2"); write(path.join(root, label, "templates", "layout.liquid"), layout("book-layout-v2")) } }
  await run()
  // Page 2 renders first; its provider call is where everything is saved.
  expect(provider.calls).toHaveLength(1)
  expect(output("p7")?.sections[0].html).toContain("book-layout-v1")
  expect(output("p7")?.sections[0].html).not.toMatch(/shared-layout|v2/)
})


it("CLI: a prepared historical include renders held bytes after the selected file changes", async () => {
  const dir = path.join(prompts, ".versions", "web_generation_html")
  const historical = path.join(dir, "20261220T010000000Z.liquid")
  write(historical, "HISTORICAL v1")
  write(path.join(dir, "20261221T010000000Z.liquid"), system(`RENDER v1 {% assign chosen = '20261220T010000000Z' %}{% include chosen %} ${TARGET}`))
  write(path.join(dir, ".current"), "20261221T010000000Z.liquid")
  provider.onCall = call => { if (call === 1) write(historical, "HISTORICAL v2") }
  await run()
  expect(provider.calls[0].sent).toContain("HISTORICAL v1")
  expect(provider.calls.some(call => call.sent.includes("HISTORICAL v2"))).toBe(false)
  expect(output("p2")?.sections[0].html).toContain("Words of page 2")
  expect(output("p7")?.sections[0].html).toContain("Words of page 7")
})

it("CLI: a failed prepared page sends no request while independent activity work publishes", async () => {
  write(path.join(prompts, "web_generation_html.liquid"), system(`RENDER v1 {% assign chosen = 'unavailable-history' %}{% include chosen %} ${TARGET}`))
  await expect(run()).rejects.toThrow("STORYBOARD_PAGE_INPUT_MISSING")
  expect(provider.calls.map(call => call.sent)).toEqual([
    expect.stringContaining("ACTIVITY v1"), expect.stringContaining("ANSWER v1"),
  ])
  expect(output("p2")).toBeUndefined()
  expect(output("p7")?.sections[0].html).toContain("Words of page 7")
  expect(activeTransactions.size).toBe(0)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

it("CLI: a protected no-work operation preserves output and releases its session and lease", async () => {
  const s = store()
  try {
    for (const n of [2, 7]) s.putNodeData("web-rendering", `p${n}`, { source: "manual", sections: [{ sectionId: `p${n}_sec001`, sectionIndex: 0, sectionType: "text", html: `manual-${n}`, reasoning: "" }] })
  } finally { s.close() }
  const before = [output("p2"), output("p7")]
  await run()
  expect(provider.calls).toEqual([])
  expect([output("p2"), output("p7")]).toEqual(before)
  expect(provider.disposals).toBe(1)
  expect(activeTransactions.size).toBe(0)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

it("CLI: cancellation before publication disposes the operation without replacing outputs", async () => {
  const controller = new AbortController()
  provider.onCall = () => controller.abort(new Error("fixture cancellation"))
  await expect(run(controller.signal)).rejects.toThrow("fixture cancellation")
  expect(output("p2")).toBeUndefined()
  expect(output("p7")).toBeUndefined()
  expect(provider.disposals).toBe(1)
  expect(activeTransactions.size).toBe(0)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

function useFixedInputs() {
  fs.writeFileSync(configPath, config.replace("default_render_strategy: page", "default_render_strategy: fixed").replace("render_strategies:\n", "render_strategies:\n  fixed:\n    render_type: fixed_layout\n"))
  const s = store()
  try {
    for (const n of [2, 7]) s.putNodeData("positioned-text", `p${n}`, { pageWidth: n === 2 ? 400 : 200, pageHeight: 300, renderWidth: 800, renderHeight: 600,
      drawItems: [{ kind: "paragraph", textId: `p${n}_text`, top: 10, left: 10, lineHeight: 20,
        segments: [{ text: `Fixed page ${n}` }], text: `Fixed page ${n}` }] })
  } finally { s.close() }
}

it("CLI: fixed layout refuses a changed target before staging its output", async () => {
  useFixedInputs()
  provider.onFixedProcess = () => {
    const s = store()
    try {
      const row = s.getLatestNodeData("positioned-text", "p2")!
      s.putNodeData("positioned-text", "p2", { ...(row.data as object), pageWidth: 999 })
    } finally { s.close() }
  }
  await expect(run()).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  expect(provider.calls).toEqual([])
  expect(provider.fixedWrites).toEqual([])
  expect(output("p2")).toBeUndefined()
  expect(output("p7")).toBeUndefined()
  expect(provider.disposals).toBe(1)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

it("CLI: a missing fixed input does not prevent an independent fixed page from publishing", async () => {
  useFixedInputs()
  const s = store()
  try { s.putNodeData("positioned-text", "p2", null) } finally { s.close() }
  await expect(run()).rejects.toThrow("STORYBOARD_PAGE_INPUT_MISSING: p2")
  expect(provider.calls).toEqual([])
  expect(output("p2")).toBeUndefined()
  expect(output("p7")?.sections[0].html).toContain("Fixed page 7")
  expect(provider.disposals).toBe(1)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

it("CLI: a missing kept fixed image remains page-local and allows independent publication", async () => {
  useFixedInputs()
  const s = store()
  try {
    const row = s.getLatestNodeData("positioned-text", "p2")!
    s.putNodeData("positioned-text", "p2", { ...(row.data as object), drawItems: [{ kind: "image", imageId: "missing-fixed-image", bounds: { x: 0, y: 0, width: 30, height: 30 } }] })
    s.putNodeData("image-filtering", "p2", { images: [{ imageId: "missing-fixed-image", isPruned: false }] })
  } finally { s.close() }
  await expect(run()).rejects.toThrow("STORYBOARD_PAGE_INPUT_MISSING: p2")
  expect(provider.calls).toEqual([])
  expect(output("p2")).toBeUndefined()
  expect(output("p7")?.sections[0].html).toContain("Fixed page 7")
  expect(provider.disposals).toBe(1)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

it("CLI: physical source image changes are refused at publication without a source-version change", async () => {
  const s = store()
  let imagePath: string, sourceVersion: number
  try {
    const image = s.getImageMeta("p2_page")!
    imagePath = path.join(root, label, image.relativePath)
    sourceVersion = s.getLatestNodeData("page-sectioning", "p2")!.version
  } finally { s.close() }
  provider.onCall = call => { if (call === 1) fs.writeFileSync(imagePath, "changed physical page pixels") }
  await expect(run()).rejects.toThrow("Image inputs changed")
  const after = store()
  try { expect(after.getLatestNodeData("page-sectioning", "p2")!.version).toBe(sourceVersion) } finally { after.close() }
  expect(output("p2")).toBeUndefined()
  expect(output("p7")).toBeUndefined()
  expect(provider.disposals).toBe(1)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})


it("CLI: mixed protected and missing pages call providers only for admitted work", async () => {
  const s = store()
  try { s.putNodeData("web-rendering", "p2", { source: "manual", sections: [{ sectionId: "p2_sec001", sectionIndex: 0, sectionType: "text", html: "manual-two", reasoning: "" }] }) } finally { s.close() }
  const before = output("p2")
  await run()
  expect(output("p2")).toEqual(before)
  expect(provider.calls.map(call => call.sent)).toEqual([expect.stringContaining("ACTIVITY v1"), expect.stringContaining("ANSWER v1")])
  expect(output("p7")?.sections[0].html).toContain("Words of page 7")
  expect(provider.disposals).toBe(1)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

it("CLI: configured base prompt model preserves root prompt resolution", async () => {
  // The configured base uses the root prompt, even when a legacy model-named
  // directory exists. Its identity is distinct from the current model.
  fs.writeFileSync(configPath, (config + `base_prompt_model: ${OTHER_MODEL}\n`).replace(`default_model: ${RENDER_MODEL}`, `default_model: ${OTHER_MODEL}`))
  await run()
  expect(provider.calls[0]).toEqual({ modelId: OTHER_MODEL, sent: "RENDER v1 rules v1 target=[text|p2_sec001|p2_t001~Words of page 2;]" })
})

it("CLI: visual review configuration does not activate a renderer absent from the CLI", async () => {
  fs.writeFileSync(configPath, config.replace("      prompt: web_generation_html", "      visual_refinement:\n        enabled: true\n      prompt: web_generation_html"))
  expect(storyboardReviewsScreenshots(loadBookConfig(label, root, configPath))).toBe(true)
  write(path.join(prompts, "visual_review.liquid"), system("REVIEW MUST NOT RUN"))
  await run()
  expect(provider.calls).toHaveLength(3)
  expect(provider.calls.some(call => call.sent.includes("REVIEW"))).toBe(false)
  expect(output("p2")?.sections[0].html).toContain("Words of page 2")
})

it("CLI: unavailable required reflowable image retains the established fatal read boundary", async () => {
  const s = store()
  try { s.putNodeData("image-filtering", "p2", { images: [{ imageId: "missing-reflowable-image", isPruned: false }] }) } finally { s.close() }
  await expect(run()).rejects.toThrow("No image found for missing-reflowable-image")
  expect(provider.calls).toEqual([])
  expect(output("p2")).toBeUndefined()
  expect(output("p7")).toBeUndefined()
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
  expect(provider.disposals).toBe(1)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})


it.each(["positioned-text", "image-filtering"])("CLI: malformed selected %s remains a page-local fixed input failure", async node => {
  useFixedInputs()
  const db = openBookDb(path.join(root, label, "book.db"))
  try { db.run("UPDATE node_data SET data=? WHERE node=? AND item_id=?", ["{malformed", node, "p2"]) } finally { db.close() }
  await expect(run()).rejects.toThrow("STORYBOARD_PAGE_INPUT_MISSING: p2")
  expect(provider.calls).toEqual([])
  expect(output("p2")).toBeUndefined()
  expect(output("p7")?.sections[0].html).toContain("Fixed page 7")
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
  expect(provider.disposals).toBe(1)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})


it("CLI: a cleanup failure does not replace the original cancellation", async () => {
  const controller = new AbortController()
  const cancellation = new Error("fixture cancellation")
  provider.disposeError = new Error("secondary cleanup failure")
  provider.onCall = () => controller.abort(cancellation)
  await expect(run(controller.signal)).rejects.toBe(cancellation)
  expect(provider.disposals).toBe(1)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
  expect(output("p2")).toBeUndefined()
})

it("CLI: an otherwise successful operation reports its cleanup failure", async () => {
  provider.disposeError = new Error("cleanup failure after successful render")
  await expect(run()).rejects.toBe(provider.disposeError)
  expect(provider.disposals).toBe(1)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
  expect(output("p7")?.sections[0].html).toContain("Words of page 7")
})


it("CLI: a later fixed page changed after admission does not undo an earlier valid publication", async () => {
  useFixedInputs()
  provider.onAdmitted = () => {
    const s = store()
    try {
      const row = s.getLatestNodeData("positioned-text", "p7")!
      s.putNodeData("positioned-text", "p7", { ...(row.data as object), pageWidth: 999 })
    } finally { s.close() }
  }
  await expect(run()).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  expect(provider.calls).toEqual([])
  expect(output("p2")?.sections[0].html).toContain("Fixed page 2")
  // Missing-output work first acquires the shared window in processor pass 1.
  expect(output("p2")?.sections[0].html).toContain('data-fl-reference-width="999"')
  expect(output("p7")).toBeUndefined()
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})


it("CLI: fixed source bytes remain held between the attempt guard and publication", async () => {
  useFixedInputs()
  provider.afterFixedAdmission = pageId => {
    if (pageId !== "p2") return
    const s = store()
    try {
      const row = s.getLatestNodeData("positioned-text", "p2")!
      s.putNodeData("positioned-text", "p2", { ...(row.data as object), pageWidth: 999 })
    } finally { s.close() }
  }
  await expect(run()).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  expect(provider.fixedWrites).toHaveLength(1)
  const staged = provider.fixedWrites[0].data as { sections: Array<{ html: string }> }
  expect(staged.sections[0].html).toContain('data-fl-reference-width="400"')
  expect(staged.sections[0].html).not.toContain('data-fl-reference-width="999"')
  expect(output("p2")).toBeUndefined()
  expect(output("p7")).toBeUndefined()
  expect(provider.disposals).toBe(1)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

it("CLI: font preparation receives cancellation before any provider or publication", async () => {
  const controller = new AbortController()
  const cancellation = new Error("cancel font preparation")
  let preparations = 0
  provider.onFonts = signal => {
    preparations++
    expect(signal).toBe(controller.signal)
    controller.abort(cancellation)
  }
  await expect(run(controller.signal)).rejects.toBe(cancellation)
  expect(preparations).toBe(1)
  expect(provider.calls).toEqual([])
  expect(output("p2")).toBeUndefined()
  expect(output("p7")).toBeUndefined()
  expect(activeTransactions.size).toBe(0)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

it("CLI: a configured guide is intentionally not consumed in initial messages and causes no guide I/O", async () => {
  fs.appendFileSync(configPath, "styleguide: house\n")
  write(path.join(root, label, "styleguides", "house.md"), "BOOK GUIDE MUST NOT BE READ")
  write(path.join(root, "styleguides", "house.md"), "GLOBAL GUIDE MUST NOT BE READ")
  write(path.join(prompts, "web_generation_html.liquid"), system(`RENDER CLI guide=[{{ styleguide }}] ${TARGET}`))
  write(path.join(prompts, "activity_quiz.liquid"), system(`ACTIVITY CLI guide=[{{ styleguide }}] ${TARGET}`))
  const guideAccesses: string[] = []
  for (const name of ["readFileSync", "openSync", "statSync", "lstatSync", "existsSync", "readdirSync", "realpathSync"] as const) {
    const actual = fs[name]
    vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      if (typeof args[0] === "string" && args[0].split(path.sep).includes("styleguides")) guideAccesses.push(`${name}:${args[0]}`)
      return Reflect.apply(actual, fs, args)
    }) as never)
  }
  await run()
  expect(provider.calls.map(call => call.sent)).toEqual([
    expect.stringMatching(/^RENDER CLI guide=\[\] target=/),
    expect.stringMatching(/^ACTIVITY CLI guide=\[\] target=/),
    expect.stringMatching(/^ANSWER v1 html=/),
  ])
  expect(guideAccesses).toEqual([])
  // Separate positive probe after the CLI finishes proves readable guide bytes
  // and functioning instrumentation; it is not counted as CLI consumption.
  expect(fs.readFileSync(path.join(root, label, "styleguides", "house.md"), "utf8")).toBe("BOOK GUIDE MUST NOT BE READ")
  expect(guideAccesses.some(access => access.startsWith("readFileSync:"))).toBe(true)
  expect(provider.calls.some(call => /BOOK GUIDE|GLOBAL GUIDE/.test(call.sent))).toBe(false)
  expect(output("p2")?.sections[0].html).toContain("Words of page 2")
  expect(output("p7")?.sections[0].html).toContain("Words of page 7")
  expect(provider.finalReceipts).toEqual(provider.initialReceipts)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})


function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const rawCacheFiles = () => fs.existsSync(path.join(root, label, ".cache"))
  ? fs.readdirSync(path.join(root, label, ".cache")).filter(name => /^[a-f0-9]+\.json$/.test(name)) : []

it("CLI: awaits the final actual answer provider before sealing, publishing and releasing its writer", async () => {
  const started = deferred<void>(), release = deferred<void>()
  provider.onBackend = async (_call, sent) => { if (sent.startsWith("ANSWER")) { started.resolve(); await release.promise } }
  const pending = run()
  try {
    await started.promise
    expect(provider.completions).toEqual(["p2"])
    expect(provider.revocations).toEqual(["p2"])
    expect(output("p2")).toBeDefined(); expect(output("p7")).toBeUndefined()
    expect(provider.disposals).toBe(0)
    await expect(Promise.resolve().then(() => withBookWriter(path.join(root, label), () => undefined))).rejects.toMatchObject({ code: "BOOK_BUSY" })
    release.resolve(); await pending
    expect(provider.completions).toEqual(["p2", "p7"])
    expect(provider.revocations).toEqual(["p2", "p7"])
    expect(provider.disposals).toBe(1)
    const retained = provider.models[0], calls = provider.calls.length, cache = rawCacheFiles()
    expect(cache.length).toBeGreaterThan(0)
    await withBookWriter(path.join(root, label), async () => {
      const failure = await retained.generateObject({ schema: z.object({ reasoning: z.string(), content: z.string() }),
        messages: [{ role: "user", content: "RENDER late target=[text|p2_sec001|p2_t001~Words of page 2;]" }], maxRetries: 0 }).catch((error: unknown) => error)
      expect(provider.calls).toHaveLength(calls)
      expect(failure).toMatchObject({ code: "STORYBOARD_INPUT_CHANGED" })
    })
    expect(provider.calls).toHaveLength(calls)
    expect(rawCacheFiles()).toEqual(cache)
    expect(ownsBookWriter(path.join(root, label))).toBe(false)
  } finally { release.resolve(); await pending.catch(() => undefined) }
})

it("CLI: drains an independent provider after concurrent failure before disposal and storage close", async () => {
  fs.writeFileSync(configPath, config.replace("concurrency: 1", "concurrency: 2"))
  const waiting = deferred<void>(), failed = deferred<void>(), release = deferred<void>()
  provider.onBackend = async (_call, sent) => {
    if (sent.startsWith("RENDER")) { waiting.resolve(); await release.promise }
    else throw new Error("concurrent provider failed")
  }
  provider.onRenderSettled = pageId => { if (pageId === "p7") failed.resolve() }
  let settled = false
  const pending = run().finally(() => { settled = true })
  try {
    await waiting.promise; await failed.promise
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(settled).toBe(false)
    expect(provider.disposals).toBe(0)
    await expect(Promise.resolve().then(() => withBookWriter(path.join(root, label), () => undefined))).rejects.toMatchObject({ code: "BOOK_BUSY" })
    release.resolve()
    await expect(pending).rejects.toThrow("concurrent provider failed")
    expect(output("p2")).toBeDefined(); expect(output("p7")).toBeUndefined()
    expect(provider.revocations.sort()).toEqual(["p2", "p7"])
    expect(provider.disposals).toBe(1)
    expect(ownsBookWriter(path.join(root, label))).toBe(false)
  } finally { release.resolve(); await pending.catch(() => undefined) }
})

it("CLI: the configured page window rejects an unadmitted page before initial provider construction", async () => {
  const factory = vi.fn((modelId: string, promptEngine: PromptEngine, assertActive: () => void) => createLLMModel({ modelId, promptEngine, assertActive }))
  provider.onOperation = operation => {
    expect(() => operation.beginPageAttempt("p7", factory)).toThrow("no admitted phase work")
    expect(factory).not.toHaveBeenCalled()
  }
  await runFullPipeline({ label, booksRoot: root, pdfPath: path.join(root, "fixture.pdf"), promptsDir: prompts, templatesDir: templates, configPath, startPage: 2, endPage: 2 }, { emit() {} })
  expect(provider.calls).toHaveLength(1)
  expect(provider.calls[0].sent).toContain("p2_sec001")
  expect(output("p2")).toBeDefined(); expect(output("p7")).toBeUndefined()
})

it("CLI: an unconfirmed layout switch retains the entire previous window without provider or staged writes", async () => {
  const s = store()
  try { for (const n of [2, 7]) s.putNodeData("web-rendering", `p${n}`, { source: "ai", sections: [{ sectionId: `p${n}_sec001`, sectionIndex: 0, sectionType: "text", html: `old-${n}`, reasoning: "" }] }) } finally { s.close() }
  const before = [output("p2"), output("p7")]
  useFixedInputs()
  await expect(run()).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  expect(provider.calls).toEqual([]); expect(provider.fixedWrites).toEqual([])
  expect([output("p2"), output("p7")]).toEqual(before)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

it("CLI: a non-missing dynamic include evaluation failure retains the established fatal boundary", async () => {
  const dir = path.join(prompts, ".versions", "web_generation_html")
  write(path.join(dir, ".current"), "selected.liquid")
  write(path.join(dir, "selected.liquid"), system(`RENDER v1 {% assign chosen = 'broken-history' %}{% include chosen %} ${TARGET}`))
  write(path.join(dir, "broken-history.liquid"), "{% if never_closed %}")
  const failure = await run().catch((error: unknown) => error)
  expect(failure).toMatchObject({ code: "STORYBOARD_PAGE_INPUT_MISSING" })
  expect(provider.calls).toEqual([])
  expect(output("p2")).toBeUndefined(); expect(output("p7")).toBeUndefined()
  expect(provider.disposals).toBe(1)
})

it("CLI: generated output is readable at the actual page success progress event", async () => {
  const seen: string[] = []
  await runFullPipeline({ label, booksRoot: root, pdfPath: path.join(root, "fixture.pdf"), promptsDir: prompts, templatesDir: templates, configPath }, {
    emit(event) {
      if (event.type === "step-progress" && event.step === "web-rendering" && (event.message === "p2" || event.message === "p7")) {
        expect(output(event.message)?.sections[0].html).toContain(`Words of page ${event.message.slice(1)}`)
        seen.push(event.message)
      }
    },
  })
  expect(seen).toEqual(["p2", "p7"])
})

it("CLI: initial and activity-answer render calls reach the book's LLM log and its llm-log progress events", async () => {
  // Core principle 4: every CLI render call stays inspectable. The real
  // runFullPipeline log handler writes each call to the book's llm_log table
  // and emits an llm-log event; only the provider transport is replaced.
  const controller = new AbortController()
  const events: Array<Extract<ProgressEvent, { type: "llm-log" | "step-progress" }>> = []
  await runFullPipeline({ label, booksRoot: root, pdfPath: path.join(root, "fixture.pdf"), promptsDir: prompts, templatesDir: templates, configPath, signal: controller.signal }, {
    emit(event) { if (event.type === "llm-log" || event.type === "step-progress") events.push(structuredClone(event)) },
  })
  const expected = [
    { step: "web-rendering", itemId: "p2", promptName: "web_generation_html", sent: "RENDER v1 rules v1 target=[text|p2_sec001|p2_t001~Words of page 2;]", answered: "Words of page 2" },
    { step: "activity-rendering", itemId: "p7", promptName: "activity_quiz", sent: "ACTIVITY v1 target=[activity_multiple_choice|p7_sec001|p7_t001~Words of page 7;]", answered: "Words of page 7" },
    { step: "activity-answers", itemId: "p7", promptName: "activity_quiz_answers", sent: expect.stringMatching(/^ANSWER v1 html=\[.*Words of page 7.*\]$/s), answered: '"reasoning": "answers"' },
  ]
  // The provider saw exactly these three requests, in this order.
  expect(provider.calls).toEqual(expected.map(call => ({ modelId: RENDER_MODEL, sent: call.sent })))

  // Progress: one llm-log event per provider call, in call order, each with
  // the actual entry fields the handler forwards.
  const logEvents = events.filter(event => event.type === "llm-log")
  expect(logEvents).toEqual(expected.map(call => ({
    type: "llm-log", step: call.step, itemId: call.itemId, promptName: call.promptName, modelId: RENDER_MODEL,
    cacheHit: false, durationMs: expect.any(Number), inputTokens: 1, outputTokens: 1,
  })))
  // Each page's calls are reported before that page's success progress.
  const order = events.map(event => event.type === "llm-log" ? `log:${event.step}:${event.itemId}` : `progress:${String(event.message)}`)
  expect(order.indexOf("log:web-rendering:p2")).toBeLessThan(order.indexOf("progress:p2"))
  expect(order.indexOf("log:activity-answers:p7")).toBeLessThan(order.indexOf("progress:p7"))

  // Storage: the same calls are persisted in the book's llm_log, in call
  // order, with the exact prompt bytes sent and the response received.
  const db = openBookDb(path.join(root, label, "book.db"))
  let rows: Array<{ request_id: string; step: string; item_id: string; success: number; error_count: number; data: string }>
  try { rows = db.all("SELECT request_id, step, item_id, success, error_count, data FROM llm_log ORDER BY rowid", []) as typeof rows } finally { db.close() }
  expect(rows.map(({ data: _data, request_id: _id, ...columns }) => columns)).toEqual(expected.map(call => ({ step: call.step, item_id: call.itemId, success: 1, error_count: 0 })))
  rows.forEach((row, i) => {
    const entry = JSON.parse(row.data) as Record<string, unknown>
    expect(entry).toMatchObject({
      requestId: row.request_id, taskType: expected[i].step, pageId: expected[i].itemId, promptName: expected[i].promptName,
      modelId: RENDER_MODEL, cacheHit: false, success: true, errorCount: 0, attempt: 0, usage: { inputTokens: 1, outputTokens: 1 },
    })
    // The logged system message is byte-for-byte what reached the provider;
    // the assistant message is that request's actual answer.
    expect(entry.messages).toEqual([
      { role: "system", content: [{ type: "text", text: provider.calls[i].sent }] },
      { role: "assistant", content: [{ type: "text", text: expect.stringContaining(expected[i].answered) }] },
    ])
  })
  expect(new Set(rows.map(row => row.request_id)).size).toBe(3)

  // Bounded signal control: every provider request carried the run's own
  // cancellation signal (not merely some signal).
  expect(provider.signals).toHaveLength(3)
  expect(provider.signals.every(signal => signal === controller.signal)).toBe(true)
  expect(output("p2")?.sections[0].html).toContain("Words of page 2")
  expect(output("p7")?.sections[0].html).toContain("Words of page 7")
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

it.each(["unknown", "imported", "intentional-empty", "no-content"])("CLI: retains %s output and versions while independent work publishes", async kind => {
  const s = store()
  try {
    if (kind === "no-content") s.putNodeData("page-sectioning", "p2", PageSectioningOutput.parse({ reasoning: "empty", sections: [] }))
    s.putNodeData("web-rendering", "p2", WebRenderingOutput.parse({
      ...(kind === "imported" ? { imported: true } : {}), ...(kind === "intentional-empty" ? { source: "manual" } : {}),
      sections: kind === "no-content" || kind === "intentional-empty" ? [] : [{ sectionId: "p2_sec001", sectionIndex: 0, sectionType: "text", html: "retained", reasoning: "fixture" }],
    }))
  } finally { s.close() }
  const before = store(); let versions: ReturnType<typeof before.getAllNodeVersions>
  try { versions = before.getAllNodeVersions("web-rendering", "p2") } finally { before.close() }
  await run()
  expect(provider.calls.map(call => call.sent)).toEqual([expect.stringContaining("ACTIVITY v1"), expect.stringContaining("ANSWER v1")])
  const after = store()
  try { expect(after.getAllNodeVersions("web-rendering", "p2")).toEqual(versions) } finally { after.close() }
  expect(output("p7")).toBeDefined()
})

it("CLI: fixed processing targets admitted work while retaining protected neighbor geometry", async () => {
  useFixedInputs()
  const s = store()
  try {
    const version = s.putNodeData("fixed-layout-sectioning", "p2", PageSectioningOutput.parse({ reasoning: "retained fixed", sections: [{ ...section(2, "fixed-layout-page"), viewport: { width: 400, height: 300 }, placement: {} }] }))
    s.putNodeData("web-rendering", "p2", WebRenderingOutput.parse({ source: "manual", renderTreeVersion: version, sections: [{ sectionId: "p2_sec001", sectionIndex: 0, sectionType: "fixed-layout-page", html: "retained fixed", reasoning: "fixture" }] }))
  } finally { s.close() }
  const before = output("p2")
  await run()
  expect(output("p2")).toEqual(before)
  expect(provider.fixedWrites.map(write => write.pageId)).toEqual(["p7"])
  expect(output("p7")?.sections[0].html).toContain('data-fl-reference-width="400"')
  expect(provider.calls).toEqual([])
})

// ── SPEC-0001 ordinary reuse through the actual CLI executor ────────────────
// Real storage, admission, reuse policy, accepted-cache session, renderer and
// publication. Recipes and the model resolve the same fake provider registry.

/** Every persisted entity row and selection, plus the inspectable call log. */
function bookState() {
  const db = openBookDb(path.join(root, label, "book.db"))
  try {
    return {
      nodes: db.all("SELECT node, item_id, version, data FROM node_data ORDER BY node, item_id, version", []),
      current: db.all("SELECT node, item_id, version FROM node_current ORDER BY node, item_id", []),
      logs: (db.all("SELECT COUNT(*) AS n FROM llm_log", []) as Array<{ n: number }>)[0].n,
    }
  } finally { db.close() }
}
function accepted(pageId: string) {
  const s = store()
  try {
    const version = s.getSelectedNodeVersion("web-rendering", pageId) ?? undefined
    const parsed = StoryboardGenerationEvidence.safeParse(readStoryboardGenerationEvidence(s, pageId, version))
    return { version, evidence: parsed.success ? parsed.data : undefined }
  } finally { s.close() }
}
const acceptedCacheRows = () => { const s = store(); try { return s.getNodeItemIds(ACCEPTED_LLM_CACHE_NODE) } finally { s.close() } }
const clearRawCache = () => fs.rmSync(path.join(root, label, ".cache"), { recursive: true, force: true })
const sentPages = () => provider.calls.map(call => /target=\[[^|]*\|([^|]*)\|/.exec(call.sent)?.[1] ?? (call.sent.startsWith("ANSWER") ? "answer" : "?"))
const cliSources = () => ({ promptsDir: prompts, templatesDir: templates, resolveStyleguide: () => undefined })
const p2Owner = (sectionId: string, nodeId: string, text: string) =>
  ({ ...section(2, "text"), sectionId, nodes: [{ nodeId, role: "text", text, isPruned: false }] })
/** B (p2_sec001) then A (p2_sec002); optionally a genuinely new owner X
 * (p2_sec003) inserted before both, which shifts A's page position. */
const p2Sectioning = (firstText: string, inserted = false) => PageSectioningOutput.parse({ reasoning: "tree", sections: [
  ...(inserted ? [p2Owner("p2_sec003", "p2_t003", "Inserted owner")] : []),
  p2Owner("p2_sec001", "p2_t001", firstText),
  p2Owner("p2_sec002", "p2_t002", "Second owner"),
] })

/** The existing explicit section Re-render contract (targeted, consented,
 * fresh cache policy, sibling merge), published and accepted by the real
 * producer, so its receipt is real acceptance rather than a fixture record. */
async function acceptFreshSection(pageId: string, sectionId: string) {
  await withBookWriter(path.join(root, label), () => acceptFreshSectionUnderWriter(pageId, sectionId))
}
async function acceptFreshSectionUnderWriter(pageId: string, sectionId: string) {
  const s = store()
  try {
    const pair = observeStoryboardProtection(s, label, root, configPath, cliSources())
    const operation = await prepareAndAdmitStoryboardGeneration({ storage: s, label, booksDir: root, configPath, inputSources: cliSources(), mode: "targeted",
      requests: [{ pageId, origin: { kind: "section-rerender", scope: "section" }, sectionIds: [sectionId],
        consent: { action: "section", inputReceipt: pair.snapshot.inputReceipt, pages: pair.snapshot.pages.filter(page => page.pageId === pageId), sectionIds: [sectionId] } }] })
    try {
      const prepared = operation.generation.prepare(pageId)
      if (prepared.captured.kind !== "reflowable") throw new Error("fixture page is reflowable")
      const { captured } = prepared
      expect(prepared.session.cache.policy).toBe("fresh")
      const input = { ...captured.input, sectioning: { ...captured.input.sectioning, sections: captured.input.sectioning.sections.map(owner =>
        owner.sectionId === sectionId ? owner : { ...owner, isPruned: true }) } }
      const model = (modelId: string) => createLLMModel({ modelId, promptEngine: captured.promptEngine, cacheAccess: prepared.session.cache, logLevel: "silent" })
      const rendered = await renderPage(input, captured.resolveConfig, model, captured.templateEngine)
      const replacement = rendered.sections.find(entry => entry.sectionId === sectionId)!
      const previous = WebRenderingOutput.parse(s.getLatestNodeData("web-rendering", pageId)!.data)
      const order = input.sectioning.sections.map(owner => owner.sectionId)
      const merged = [...previous.sections.filter(entry => entry.sectionId !== sectionId), replacement]
        .map(entry => ({ ...entry, sectionIndex: order.indexOf(entry.sectionId!) })).sort((a, b) => a.sectionIndex - b.sectionIndex)
      operation.publication.storage.putNodeData("web-rendering", pageId, { ...previous, sections: merged })
      operation.publication.publishPage(pageId, [sectionId])
    } finally { operation.dispose() }
  } finally { s.close() }
}

it("CLI reuse: first run accepts its output; an unchanged repeat after raw-cache deletion does no provider, output or receipt work", async () => {
  await run()
  expect(sentPages()).toEqual(["p2_sec001", "p7_sec001", "answer"])
  for (const pageId of ["p2", "p7"]) {
    const { version, evidence } = accepted(pageId)
    expect(version).toBe(1)
    // Complete, certifying page evidence for the exact published version.
    expect(evidence).toMatchObject({ pageId, renderingVersion: 1, page: { recipe: expect.any(String), output: expect.any(String) } })
  }
  expect(acceptedCacheRows()).toEqual([])
  const before = bookState(), rendered = provider.renderedPages.length, calls = provider.calls.length
  // Currentness never depends on the disposable request cache.
  clearRawCache()
  await run()
  expect(provider.calls).toHaveLength(calls)
  expect(provider.renderedPages).toHaveLength(rendered)
  expect(provider.completions).toEqual(["p2", "p7"])
  expect(bookState()).toEqual(before)
  expect(rawCacheFiles()).toEqual([])
  expect(provider.disposals).toBe(2)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

it("CLI reuse: one changed consumed input regenerates only its page and preserves the current neighbor", async () => {
  await run()
  const p2 = accepted("p2"), p2Output = output("p2")
  const s = store()
  try { s.putNodeData("page-sectioning", "p7", PageSectioningOutput.parse({ reasoning: "tree", sections: [{ ...section(7, "activity_multiple_choice"),
    nodes: [{ nodeId: "p7_t001", role: "text", text: "Changed words of page 7", isPruned: false }] }] })) } finally { s.close() }
  provider.calls = []; provider.renderedPages = []
  await run()
  expect(provider.calls.map(call => call.sent)).toEqual([
    "ACTIVITY v1 target=[activity_multiple_choice|p7_sec001|p7_t001~Changed words of page 7;]",
    expect.stringMatching(/^ANSWER v1 html=\[.*Changed words of page 7.*\]$/s),
  ])
  expect(provider.renderedPages).toEqual(["p7"])
  expect(accepted("p2")).toEqual(p2)
  expect(output("p2")).toEqual(p2Output)
  const p7 = accepted("p7")
  expect(p7.version).toBe(2)
  expect(p7.evidence).toMatchObject({ renderingVersion: 2, page: expect.any(Object) })
  expect(output("p7")?.sections[0].html).toContain("Changed words of page 7")
})

it("CLI reuse: a partially outdated page keeps its accepted fresh owner and recomputes section order", async () => {
  const s = store()
  try { s.putNodeData("page-sectioning", "p2", p2Sectioning("Words of page 2")) } finally { s.close() }
  await run()
  provider.tag = "fresh-trial"
  await acceptFreshSection("p2", "p2_sec002")
  const trial = accepted("p2")
  expect(trial.evidence?.freshSections.map(owner => owner.sectionId)).toEqual(["p2_sec002"])
  const generating = store()
  let generatingRow: { version: number; data: unknown }
  try { generatingRow = generating.getLatestNodeData("web-rendering", "p2")! } finally { generating.close() }
  const freshA = WebRenderingOutput.parse(generatingRow.data).sections.find(entry => entry.sectionId === "p2_sec002")!
  expect(freshA.html).toContain("fresh-trial")
  expect(freshA.sectionIndex).toBe(1)
  // The explicit section re-render stores its admitted prompt-input record (SPEC-0011 AC-12).
  expect(freshA.promptInputs?.render.task).toBe("render_strategies.page")

  // A genuinely new owner X is inserted before both existing owners and B's
  // consumed text changes, so accepted A moves from index 1 to index 2. The
  // raw cache is removed: any regeneration of A would reach the provider and
  // carry this run's tag.
  const changed = store()
  try { changed.putNodeData("page-sectioning", "p2", p2Sectioning("Changed first owner", true)) } finally { changed.close() }
  clearRawCache()
  provider.tag = "cli-run"
  provider.calls = []; provider.renderedPages = []
  const published: Array<[string, readonly string[] | undefined]> = []
  provider.onOperation = operation => {
    const publishPage = operation.publication.publishPage
    operation.publication.publishPage = (pageId, sectionIds) => { published.push([pageId, sectionIds && [...sectionIds]]); return publishPage(pageId, sectionIds) }
    // Changed membership reconciles the whole page; p7 stays current.
    expect(operation.publication.work.map(page => [page.pageId, page.sectionIds])).toEqual([["p2", undefined]])
  }
  await run()
  expect(provider.calls.map(call => call.sent)).toEqual([
    "RENDER v1 rules v1 target=[text|p2_sec003|p2_t003~Inserted owner;]",
    "RENDER v1 rules v1 target=[text|p2_sec001|p2_t001~Changed first owner;]",
  ])
  const after = WebRenderingOutput.parse(output("p2"))
  expect(after.sections.map(entry => [entry.sectionId, entry.sectionIndex])).toEqual([["p2_sec003", 0], ["p2_sec001", 1], ["p2_sec002", 2]])
  // A is the accepted fresh owner, byte for byte; only its position moved. Its
  // server-owned prompt-input record belongs to the version that generated it:
  // that version is kept byte for byte, and this run's new version holds none
  // for A. Only the owners this CLI run rendered carry this run's record (SPEC-0011 AC-12).
  const { sectionIndex: _old, promptInputs: _record, ...retainedA } = freshA
  expect(after.sections[2]).toEqual({ ...retainedA, sectionIndex: 2 })
  expect(published).toEqual([["p2", ["p2_sec003", "p2_sec001"]]])
  expect(after.sections.map(entry => entry.promptInputs?.render.task)).toEqual(["render_strategies.page", "render_strategies.page", undefined])
  // Input identity, not run identity: the same admitted bytes give the same record.
  expect(after.sections[0].promptInputs!.render).toEqual(freshA.promptInputs!.render)
  const history = store()
  try { expect(JSON.stringify(history.getAllNodeVersions("web-rendering", "p2").find(row => row.version === generatingRow.version)!.data)).toBe(JSON.stringify(generatingRow.data)) }
  finally { history.close() }
  for (const [index, text] of [[0, "Inserted owner"], [1, "Changed first owner"]] as const) {
    expect(after.sections[index].html).toContain("cli-run")
    expect(after.sections[index].html).toContain(text)
  }
  // Publication refreshes only the owners this attempt rendered.
  expect(published).toEqual([["p2", ["p2_sec003", "p2_sec001"]]])
  const receipt = accepted("p2")
  expect(receipt.version).toBe((trial.version ?? 0) + 1)
  expect(receipt.evidence?.freshSections.map(owner => owner.sectionId)).toEqual(["p2_sec002"])
  expect(receipt.evidence?.page).toBeDefined()

  // The new receipt certifies the page: the next ordinary run does nothing.
  provider.onOperation = () => {}
  const state = bookState(), calls = provider.calls.length
  await run()
  expect(provider.calls).toHaveLength(calls)
  expect(bookState()).toEqual(state)
})

it("CLI reuse: fixed layout accepts its pages, repeats without writes and regenerates only changed geometry", async () => {
  useFixedInputs()
  await run()
  expect(provider.fixedWrites.map(write => write.pageId)).toEqual(["p2", "p7"])
  for (const pageId of ["p2", "p7"]) expect(accepted(pageId).evidence).toMatchObject({ pageId, renderingVersion: 1, page: expect.any(Object) })
  const state = bookState()
  provider.fixedWrites = []
  await run()
  expect(provider.fixedWrites).toEqual([])
  expect(bookState()).toEqual(state)

  const p2 = accepted("p2"), p2Output = output("p2")
  const s = store()
  try {
    // A narrower page's own geometry; the shared reference width is unchanged.
    const row = s.getLatestNodeData("positioned-text", "p7")!
    const data = row.data as { drawItems: Array<{ top: number }> }
    s.putNodeData("positioned-text", "p7", { ...data, drawItems: data.drawItems.map(item => ({ ...item, top: 50 })) })
  } finally { s.close() }
  await run()
  expect(provider.fixedWrites.map(write => write.pageId)).toEqual(["p7"])
  expect(accepted("p2")).toEqual(p2)
  expect(output("p2")).toEqual(p2Output)
  expect(accepted("p7")).toMatchObject({ version: 2, evidence: { renderingVersion: 2, page: expect.any(Object) } })
  expect(provider.calls).toEqual([])
})

it("CLI reuse: a pending provider drained after cancellation writes no candidate or acceptance; the earlier accepted page is retained", async () => {
  const controller = new AbortController(), cancellation = new Error("cancel pending activity")
  const started = deferred<void>(), release = deferred<void>()
  provider.onBackend = async (_call, sent) => { if (sent.startsWith("ACTIVITY")) { started.resolve(); await release.promise } }
  let settled = false
  const pending = run(controller.signal).finally(() => { settled = true })
  try {
    await started.promise
    const p2 = accepted("p2"), cache = rawCacheFiles()
    expect(p2.evidence).toMatchObject({ renderingVersion: 1, page: expect.any(Object) })
    // The held call's actual session, by the cache identity its model uses.
    const held = cacheLifecycle.started.at(-1)!
    const p2Sessions = new Set(cacheLifecycle.started.slice(0, -1))
    expect(p2Sessions.has(held)).toBe(false)
    expect(cacheLifecycle.events.filter(event => p2Sessions.has(event.cache))).toEqual([expect.objectContaining({ kind: "snapshot", active: 0 })])
    expect(provider.completions).toEqual(["p2"])
    expect(provider.signals.at(-1)).toBe(controller.signal)
    controller.abort(cancellation)
    for (let turn = 0; turn < 5; turn++) await new Promise<void>(resolve => setImmediate(resolve))
    // Aborted but still in flight: no seal, no discard, no disposal, lease held.
    expect(settled).toBe(false)
    expect(cacheLifecycle.active.get(held)).toBe(1)
    expect(cacheLifecycle.events.filter(event => event.cache === held)).toEqual([])
    expect(provider.disposals).toBe(0)
    expect(provider.revocations).toEqual(["p2"])
    await expect(Promise.resolve().then(() => withBookWriter(path.join(root, label), () => undefined))).rejects.toMatchObject({ code: "BOOK_BUSY" })
    release.resolve()
    await expect(pending).rejects.toBe(cancellation)
    // Only after the actual call settled: discarded, never sealed for acceptance.
    expect(cacheLifecycle.active.get(held)).toBe(0)
    const heldEvents = cacheLifecycle.events.filter(event => event.cache === held)
    expect(heldEvents.length).toBeGreaterThan(0)
    expect(heldEvents.every(event => event.kind === "discard" && event.active === 0)).toBe(true)
    expect(cacheLifecycle.events.every(event => event.active === 0)).toBe(true)
    expect(provider.completions).toEqual(["p2"])
    expect(provider.revocations).toEqual(["p2", "p7"])
    expect(accepted("p2")).toEqual(p2)
    expect(output("p7")).toBeUndefined()
    expect(accepted("p7")).toEqual({ version: undefined, evidence: undefined })
    expect(acceptedCacheRows()).toEqual([])
    expect(rawCacheFiles()).toEqual(cache)
    expect(provider.disposals).toBe(1)
    expect(ownsBookWriter(path.join(root, label))).toBe(false)
  } finally { release.resolve(); await pending.catch(() => undefined) }

  provider.onBackend = async () => {}
  provider.calls = []
  await run()
  expect(sentPages()).toEqual(["p7_sec001", "answer"])
  expect(accepted("p7").evidence).toMatchObject({ renderingVersion: 1, page: expect.any(Object) })
})

const rawCacheContents = () => Object.fromEntries(rawCacheFiles().map(name => [name, fs.readFileSync(path.join(root, label, ".cache", name), "utf8")]))
function loggedMessages(step: string, pageId: string) {
  const db = openBookDb(path.join(root, label, "book.db"))
  try {
    return (db.all("SELECT data FROM llm_log WHERE step=? AND item_id=? ORDER BY rowid", [step, pageId]) as Array<{ data: string }>)
      .map(row => (JSON.parse(row.data) as { messages: Array<{ role: string }> }).messages.filter(message => message.role !== "assistant"))
  } finally { db.close() }
}

it("CLI reuse: ordinary regeneration reads a governed accepted fresh response for its exact request, not the stale raw file", async () => {
  await run()
  const raw = rawCacheContents()
  // The existing explicit fresh section action accepts a tagged response for
  // p7's exact activity request; the original raw file is left in place.
  provider.tag = "fresh-trial"
  await acceptFreshSection("p7", "p7_sec001")
  const trialOutput = output("p7")
  expect(trialOutput?.sections[0].html).toContain("fresh-trial")
  expect(rawCacheContents()).toEqual(raw)
  const governed = acceptedCacheRows()
  const staleKeys = governed.filter(key => raw[`${key}.json`] !== undefined)
  expect(staleKeys.length).toBeGreaterThan(0)
  for (const key of staleKeys) expect(raw[`${key}.json`]).not.toContain("fresh-trial")

  // Typography is consumed by every generated owner's recipe but is not printed
  // by these prompts: both pages become ordinary work with unchanged requests.
  const s = store()
  try { s.putNodeData("typography", "book", { styles: DEFAULT_TYPOGRAPHY.styles.map((style, index) => index === 0 ? { ...style, desktopPx: style.desktopPx + 7 } : style) }) } finally { s.close() }
  provider.tag = ""
  provider.calls = []; provider.renderedPages = []
  const logs: Array<Extract<ProgressEvent, { type: "llm-log" }>> = []
  await runFullPipeline({ label, booksRoot: root, pdfPath: path.join(root, "fixture.pdf"), promptsDir: prompts, templatesDir: templates, configPath }, {
    emit(event) { if (event.type === "llm-log") logs.push(structuredClone(event)) },
  })
  expect(provider.renderedPages).toEqual(["p2", "p7"])
  expect(provider.calls).toEqual([])
  expect(logs.map(entry => [entry.step, entry.itemId, entry.cacheHit])).toEqual([
    ["web-rendering", "p2", true], ["activity-rendering", "p7", true], ["activity-answers", "p7", true],
  ])
  // The literal activity request is byte-identical to the first run's.
  const activity = loggedMessages("activity-rendering", "p7")
  expect(activity).toHaveLength(2)
  expect(activity[1]).toEqual(activity[0])
  // The governed fresh value, never the stale raw response, is published.
  expect(output("p7")).toEqual(trialOutput)
  expect(rawCacheContents()).toEqual(raw)
  expect(accepted("p7").evidence).toMatchObject({ page: expect.any(Object) })
})

it("CLI reuse: a completed ordinary call survives a later page failure and is reused by exact key without governed cache rows", async () => {
  let failAnswer = true
  provider.onBackend = async (_call, sent) => { if (sent.startsWith("ANSWER") && failAnswer) throw new Error("answer provider failed") }
  await expect(run()).rejects.toThrow("answer provider failed")
  expect(output("p7")).toBeUndefined()
  expect(accepted("p2").evidence).toMatchObject({ renderingVersion: 1 })
  const cache = rawCacheFiles()
  expect(cache.length).toBeGreaterThanOrEqual(2)
  failAnswer = false
  provider.calls = []
  const logs: Array<Extract<ProgressEvent, { type: "llm-log" }>> = []
  await runFullPipeline({ label, booksRoot: root, pdfPath: path.join(root, "fixture.pdf"), promptsDir: prompts, templatesDir: templates, configPath }, {
    emit(event) { if (event.type === "llm-log") logs.push(structuredClone(event)) },
  })
  // p2 is current; p7's completed activity render is an exact raw-cache hit.
  expect(sentPages()).toEqual(["answer"])
  expect(logs.map(entry => [entry.step, entry.itemId, entry.cacheHit])).toEqual([
    ["activity-rendering", "p7", true], ["activity-answers", "p7", false],
  ])
  expect(acceptedCacheRows()).toEqual([])
  expect(rawCacheFiles()).toEqual(expect.arrayContaining(cache))
  expect(accepted("p7").evidence).toMatchObject({ renderingVersion: 1, page: expect.any(Object) })
})
// Added to the actual CLI rendered-prompts suite at final freeze. The same
// malformed SECTIONING record remains page-local for static and dynamic prompt
// acquisition; the suite's existing malformed Liquid fatal controls are separate.
it.each([
  ["static", "json"], ["static", "schema"],
  ["dynamic", "json"], ["dynamic", "schema"],
] as const)("CLI reuse: %s acquisition preserves a bad %s section record and publishes its healthy neighbor", async (kind, corruption) => {
  if (kind === "dynamic") {
    write(path.join(prompts, "web_generation_html.liquid"), system("{% assign name = section_type %}{% include name %}"))
    write(path.join(prompts, "text.liquid"), `RENDER v1 rules v1 ${TARGET}`)
  }
  const bad = corruption === "json" ? "{malformed" : JSON.stringify({ reasoning: "invalid selected record", sections: "not an array" })
  const db = openBookDb(path.join(root, label, "book.db"))
  try { db.run("UPDATE node_data SET data=? WHERE node=? AND item_id=?", [bad, "page-sectioning", "p2"]) } finally { db.close() }
  await expect(run()).rejects.toThrow(/p2/)
  expect(output("p2")).toBeUndefined()
  expect(accepted("p2").evidence).toBeUndefined()
  expect(provider.calls.map(call => call.sent)).toEqual([
    expect.stringContaining("ACTIVITY v1"), expect.stringContaining("ANSWER v1"),
  ])
  expect(output("p7")?.sections[0].html).toContain("Words of page 7")
  expect(accepted("p7").evidence).toMatchObject({ pageId: "p7", page: expect.any(Object) })
  const after = openBookDb(path.join(root, label, "book.db"))
  try { expect(after.all("SELECT data FROM node_data WHERE node=? AND item_id=?", ["page-sectioning", "p2"])).toEqual([{ data: bad }]) } finally { after.close() }
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})
