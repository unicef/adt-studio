import { Hono } from "hono"
import { createStageRoutes } from "../routes/stages.js"
import { createStageService } from "./stage-service.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { createBookEventBus } from "./book-event-bus.js"
import { errorHandler } from "../middleware/error-handler.js"
import { STORYBOARD_INPUT_DETAIL_MARKER, StoryboardGlobalPromptAmbiguityDetail } from "@adt/types"
// The prompt bytes a provider actually receives. Admission, the capture, the
// prompt engine, the LLM client, the renderer, visual review and publication
// are the real ones; only the provider transport and the browser are replaced.
import fs from "node:fs"
import os from "node:os"
import { createRequire } from "node:module"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage, writeSectioningLifecycle, ownsBookWriter } from "@adt/storage"
import type { StructuredTextRequest, LLMModel } from "@adt/llm"

const provider = vi.hoisted(() => ({
  calls: [] as Array<{ modelId: string; sent: string }>,
  screenshots: [] as string[],
  stagedWrites: [] as Array<{ node: string; pageId: string }>,
  revocations: 0,
  completions: 0,
  closeFailure: undefined as Error | undefined,
  models: [] as Array<{ model: LLMModel; token: number }>,
  usedModelTokens: new Set<number>(),
  /** Runs when a request reaches the provider, before it answers. */
  onCall: (_call: number): void | Promise<void> => {},
}))
vi.mock("@adt/llm", async (original) => {
  const real = await original<typeof import("@adt/llm")>()
  const registryFor = (modelId: string, token: number) => real.createProviderRegistry().register({
      manifest: { id: "ollama", displayName: "review", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "render" }, capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
      credentialSchema: z.object({}),
      cacheFingerprint: () => ({ adapterVersion: "1", configurableOrigin: true }),
      createStructuredTextBackend: () => ({
        generateStructured: async <T>(request: StructuredTextRequest) => {
          // Text only: page images and screenshots are not prompt bytes.
          const text = (content: unknown): string => typeof content === "string" ? content
            : Array.isArray(content) ? content.map(part => (part as { type: string; text?: string }).type === "text" ? (part as { text: string }).text : "").join("") : ""
          const sent = [request.system ?? "", ...request.messages.map(message => text(message.content))].join("\n")
          checkLifecycle("provider")
          provider.usedModelTokens.add(token)
          provider.calls.push({ modelId, sent })
          await provider.onCall(provider.calls.length)
          return { object: answer(sent) as T, usage: { inputTokens: 1, outputTokens: 1 } }
        },
      }),
    }).freeze()
  return { ...real,
    createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => { const token = provider.models.length; const model = real.createLLMModel({ ...options, registry: registryFor(options.modelId, token) }); provider.models.push({ model, token }); return model },

  }
})
vi.mock("@adt/pipeline", async (original) => {
  const real = await original<typeof import("@adt/pipeline")>()
  return { ...real,
    prepareStoryboardReviewResources: async (...args: Parameters<typeof real.prepareStoryboardReviewResources>) => { const prepared = await real.prepareStoryboardReviewResources(...args); onReviewPrepared(prepared); return prepared },
    ensureBookGoogleFontsCached: async (...args: Parameters<typeof real.ensureBookGoogleFontsCached>) => {
      checkLifecycle("font-preparation")
      onFontPreparation(args[2]?.signal)
      await real.ensureBookGoogleFontsCached(...args)
      checkLifecycle("font-prepared")
    },
    prepareAndAdmitStoryboardGeneration: async (...args: Parameters<typeof real.prepareAndAdmitStoryboardGeneration>) => {
      const operation = await real.prepareAndAdmitStoryboardGeneration(...args)
      const put = operation.publication.storage.putNodeData
      operation.publication.storage.putNodeData = (...args) => { provider.stagedWrites.push({ node: args[0], pageId: args[1] }); return put(...args) }
      const begin = operation.beginPageAttempt
      operation.beginPageAttempt = (...args) => {
        const attempt = begin(...args), complete = attempt.complete, revoke = attempt.revoke
        attempt.complete = () => { complete(); provider.completions++ }
        attempt.revoke = () => { revoke(); provider.revocations++ }
        return attempt
      }
      onOperationPrepared(operation)
      const dispose = operation.dispose
      operation.dispose = () => { dispose(); onOperationDisposed() }
      return operation
    },
    createScreenshotRenderer: async () => ({ screenshot: async (html: string) => { provider.screenshots.push(html); return "c2NyZWVuc2hvdA==" }, close: async () => { if (provider.closeFailure) throw provider.closeFailure } }),
  }
})
import { readStoryboardProtection, createReviewApplicationContext, releasePreparedReviewResources, type PreparedReviewResources, type ReviewApplicationContext } from "@adt/pipeline"
import { createStageRunner } from "./stage-runner.js"
import { storyboardInputSources } from "./storyboard-input-sources.js"

/** A provider answer that passes the renderer's real validation. The render
 * prompts below print the section they are asked for, so the answer is made
 * from the bytes received. */
function answer(sent: string): unknown {
  if (sent.includes("ANSWER ")) return { reasoning: "answers", answers: [] }
  if (sent.includes("STRICT ") || sent.includes("FLEX ")) return { approved: true, reasoning: "looks right", content: "" }
  const target = /target=\[([^|\]]*)\|([^|\]]*)\|([^\]]*)\]/.exec(sent)
  if (!target) throw new Error(`Unexpected provider request: ${sent}`)
  const leaves = target[3].split(";").filter(Boolean).map(leaf => leaf.split("~"))
  return { reasoning: "rendered", content: `<div id="content" class="container"><section data-section-type="${target[1]}" data-section-id="${target[2]}">${leaves.map(([id, text]) => `<p data-id="${id}">${text}</p>`).join("")}</section></div>` }
}

// Observe actual SQLite transaction state across every connection used by the
// API; an operation writer lease is intentionally longer than a transaction.
const storageRequire = createRequire(createRequire(import.meta.url).resolve("@adt/storage"))
const sqlite = storageRequire("node-sqlite3-wasm") as { Database: { prototype: {
  exec(sql: string): unknown; close(): void; readonly inTransaction: boolean
} } }
const activeTransactions = new Set<object>()
let onReviewPrepared = (_prepared: PreparedReviewResources) => {}
let onFontPreparation = (_signal?: AbortSignal) => {}
let onOperationPrepared = (_operation: Awaited<ReturnType<typeof import("@adt/pipeline").prepareAndAdmitStoryboardGeneration>>) => {}
let onOperationDisposed = () => {}
const phases: Array<{ phase: string; lease: boolean }> = []
function checkLifecycle(phase: string) {
  expect(activeTransactions.size).toBe(0)
  phases.push({ phase, lease: ownsBookWriter(path.join(root, label)) })
}
let root: string, configPath: string, prompts: string
let reviewApplicationContext: ReviewApplicationContext
const label = "book"
const RENDER_MODEL = "ollama:render", REVIEW_MODEL = "ollama:reviewer"
const config = [
  "structure_types: {}", "role_types: {}", `default_model: ${RENDER_MODEL}`, "visual_review:", `  model: ${REVIEW_MODEL}`,
  "page_sectioning:", "  mode: page", "styleguide: house", "concurrency: 1", "default_render_strategy: page",
  "render_strategies:",
  "  page:", "    render_type: llm", "    config:", "      prompt: web_generation_html", "      max_retries: 0",
  "      visual_refinement:", "        enabled: true", "        max_iterations: 1",
  "  quiz:", "    render_type: activity", "    config:", "      prompt: activity_quiz", "      answer_prompt: activity_quiz_answers", "      max_retries: 0",
  "section_render_strategies:", "  activity_multiple_choice: quiz", "",
].join("\n")
const system = (body: string) => `{% chat role: "system" %}${body}{% endchat %}`
const TARGET = "target=[{{ section_type }}|{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]"
const INSTRUCTIONS = "instructions=[{{ user_instructions }}]"
const reviewerFolder = () => path.join(prompts, "ollama_reviewer")
/** Every prompt, partial, model variant and the style guide, at one version. */
function saveInputs(version: string) {
  const write = (file: string, content: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content) }
  write(path.join(prompts, "web_generation_html.liquid"), system(`RENDER ${version} {% include 'storyboard_rules' %} guide=[{{ styleguide }}] ${INSTRUCTIONS} ${TARGET}`))
  write(path.join(prompts, "storyboard_rules.liquid"), `rules ${version}`)
  write(path.join(prompts, "activity_quiz.liquid"), system(`ACTIVITY ${version} ${TARGET}`))
  write(path.join(prompts, "activity_quiz_answers.liquid"), system(`ANSWER ${version} html=[{{ activity_html }}]`))
  write(path.join(prompts, "visual_review.liquid"), system(`STRICT base ${version}`))
  write(path.join(prompts, "visual_review_flexible.liquid"), system(`FLEX base ${version}`))
  // Variants for the review model only. The render model has none.
  write(path.join(reviewerFolder(), "visual_review.liquid"), system(`STRICT reviewer-variant ${version} ${INSTRUCTIONS}`))
  write(path.join(reviewerFolder(), "visual_review_flexible.liquid"), system(`FLEX reviewer-variant ${version} ${INSTRUCTIONS}`))
  write(path.join(reviewerFolder(), "web_generation_html.liquid"), system(`RENDER reviewer-variant ${version} ${TARGET}`))
  write(path.join(root, label, "styleguides", "house.md"), `guide ${version}`)
}
const store = () => createBookStorage(label, root)
const section = (n: number, sectionType: string) => ({
  sectionId: `p${n}_sec001`, sectionType, pageNumber: n, isPruned: false, backgroundColor: "white", textColor: "black",
  nodes: [{ nodeId: `p${n}_t001`, role: "text", text: `Words of page ${n}`, isPruned: false }],
})
const html = (pageId: string) => { const s = store(); try { return JSON.stringify(s.getLatestNodeData("web-rendering", pageId)?.data) } finally { s.close() } }

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-rendered-prompts-"))
  prompts = path.join(root, "prompts"); configPath = path.join(root, "global.yaml")
  const assets = path.join(root, "no-web-assets")
  fs.mkdirSync(path.join(assets, "fonts"), { recursive: true })
  fs.writeFileSync(path.join(assets, "tailwind_css.css"), '@import "tailwindcss" source(none);')
  fs.writeFileSync(path.join(assets, "base.bundle.min.js"), 'const runtime = "underline";')
  for (const font of ["Merriweather-VariableFont.woff2", "Merriweather-Italic-VariableFont.woff2"]) fs.writeFileSync(path.join(assets, "fonts", font), "font bytes")
  reviewApplicationContext = await createReviewApplicationContext({ webAssetsDir: path.join(root, "no-web-assets") })
  fs.writeFileSync(configPath, config)
  const s = store()
  try {
    for (const [n, type] of [[2, "text"], [7, "activity_multiple_choice"]] as const) {
      s.putExtractedPage({
        pageId: `p${n}`, pageNumber: n, text: "retained text", positionedText: { drawItems: [], pageWidth: 4, pageHeight: 6, renderWidth: 4, renderHeight: 6 }, images: [],
        pageImage: { pageId: `p${n}`, imageId: `p${n}_page`, buffer: Buffer.from("retained image"), hash: "test", width: 4, height: 6, format: "png" },
      })
      s.putNodeData("page-sectioning", `p${n}`, { reasoning: "semantic", sections: [section(n, type)] })
      s.putNodeData("image-filtering", `p${n}`, { images: [] })
    }
  } finally { s.close() }
  saveInputs("v1")
  writeSectioningLifecycle(path.join(root, label), "page", true)
  activeTransactions.clear()
  phases.length = 0
  onReviewPrepared = () => {}
  onFontPreparation = () => {}
  onOperationPrepared = () => {}
  onOperationDisposed = () => {}
  const exec = sqlite.Database.prototype.exec
  vi.spyOn(sqlite.Database.prototype, "exec").mockImplementation(function (this: { readonly inTransaction: boolean }, sql) {
    const result = exec.call(this, sql)
    if (this.inTransaction) activeTransactions.add(this)
    else activeTransactions.delete(this)
    return result
  })
  const close = sqlite.Database.prototype.close
  vi.spyOn(sqlite.Database.prototype, "close").mockImplementation(function (this: object) {
    try { return close.call(this) } finally { activeTransactions.delete(this) }
  })
  provider.stagedWrites = []
  provider.revocations = 0
  provider.completions = 0
  provider.closeFailure = undefined
  provider.usedModelTokens.clear()
  provider.models = []
  provider.screenshots = []
  provider.calls = []
  provider.onCall = () => {}
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

  it("stage run: every render, answer and strict review prompt of an admitted run keeps its admitted bytes after all inputs are saved mid-run", async () => {
    // The first request is already at the provider when everything changes.
    provider.onCall = call => { if (call === 1) saveInputs("v2") }
    await expect(createStageRunner().run(label, {
      booksDir: root, promptsDir: prompts, webAssetsDir: path.join(root, "no-web-assets"), reviewApplicationContext, configPath, fromStage: "storyboard", toStage: "storyboard", credentials: {},
    }, { emit() {} })).resolves.toBeUndefined()
    expect(provider.calls).toEqual([
      // Page 2: the render prompt with its included partial and the style guide.
      { modelId: RENDER_MODEL, sent: "RENDER v1 rules v1 guide=[guide v1] instructions=[] target=[text|p2_sec001|p2_t001~Words of page 2;]" },
      // Its review runs on the review model, with that model's prompt variant.
      { modelId: REVIEW_MODEL, sent: expect.stringMatching(/^STRICT reviewer-variant v1 instructions=\[\]\n/) },
      // Page 7: the activity prompt, then its answer prompt, on the render model.
      { modelId: RENDER_MODEL, sent: "ACTIVITY v1 target=[activity_multiple_choice|p7_sec001|p7_t001~Words of page 7;]" },
      { modelId: RENDER_MODEL, sent: expect.stringMatching(/^ANSWER v1 html=\[.*Words of page 7.*\]$/s) },
    ])
    // No request carried a byte saved after admission, and the render model
    // never received the review model's variant of the render prompt.
    expect(provider.calls.filter(call => /v2|RENDER reviewer-variant|base/.test(call.sent))).toEqual([])
    expect(html("p2")).toContain("Words of page 2")
    expect(html("p7")).toContain("Words of page 7")
    expect(phases[0]).toEqual({ phase: "font-preparation", lease: true })
    expect(phases.find(item => item.phase === "font-prepared")).toEqual({ phase: "font-prepared", lease: true })
    expect(phases.filter(item => item.phase === "provider")).toHaveLength(4)
    expect(phases.every(item => item.lease)).toBe(true)
    expect(ownsBookWriter(path.join(root, label))).toBe(false)
    expect(activeTransactions.size).toBe(0)
    expect(provider.revocations).toBe(2)
    expect(provider.completions).toBe(2)
  })

  it("stage run: the next run is admitted with the saved bytes", async () => {
    saveInputs("v2")
    await createStageRunner().run(label, {
      booksDir: root, promptsDir: prompts, configPath, fromStage: "storyboard", toStage: "storyboard", credentials: {},
    }, { emit() {} })
    // Without web assets there is no visual review, so no review prompt.
    expect(provider.calls.map(call => call.sent.split(" target=")[0])).toEqual([
      "RENDER v2 rules v2 guide=[guide v2] instructions=[]", "ACTIVITY v2", expect.stringMatching(/^ANSWER v2 /),
    ])
  })


it("enabled stage review consumes the originally prepared font bytes after a live edit", async () => {
  provider.onCall = call => { if (call === 1) fs.writeFileSync(path.join(root, "no-web-assets", "fonts", "Merriweather-VariableFont.woff2"), "LATER LIVE FONT") }
  await createStageRunner().run(label, { booksDir: root, promptsDir: prompts, webAssetsDir: path.join(root, "no-web-assets"), reviewApplicationContext, configPath, fromStage: "storyboard", toStage: "storyboard", credentials: {} }, { emit() {} })
  expect(provider.calls.some(call => call.sent.includes("STRICT reviewer-variant"))).toBe(true)
  expect(provider.screenshots.length).toBeGreaterThan(0)
  expect(provider.screenshots.every(html => html.includes(Buffer.from("font bytes").toString("base64")))).toBe(true)
  expect(provider.screenshots.some(html => html.includes(Buffer.from("LATER LIVE FONT").toString("base64")))).toBe(false)
})

  it("does not request review resources or context for an ordinary no-work stage", async () => {
    const storage = store()
    try {
      for (const pageId of ["p2", "p7"]) storage.putNodeData("web-rendering", pageId, { source: "manual", sections: [] })
    } finally { storage.close() }
    const before = [html("p2"), html("p7")]
    await expect(createStageRunner().run(label, {
      booksDir: root, promptsDir: prompts, webAssetsDir: path.join(root, "no-web-assets"), configPath,
      fromStage: "storyboard", toStage: "storyboard", credentials: {},
    }, { emit() {} })).resolves.toBeUndefined()
    expect(provider.calls).toEqual([])
    expect([html("p2"), html("p7")]).toEqual(before)
    expect(ownsBookWriter(path.join(root, label))).toBe(false)
  })


  it("stage dynamic history uses its prepared bytes through review after a mid-run file edit", async () => {
    const dir = path.join(prompts, ".versions", "web_generation_html")
    fs.mkdirSync(dir, { recursive: true })
    const historical = path.join(dir, "20261220T010000000Z.liquid")
    fs.writeFileSync(historical, "HISTORICAL v1")
    fs.writeFileSync(path.join(dir, "20261221T010000000Z.liquid"), system(`RENDER v1 {% assign chosen = '20261220T010000000Z' %}{% include chosen %} ${TARGET}`))
    fs.writeFileSync(path.join(dir, ".current"), "20261221T010000000Z.liquid")
    provider.onCall = call => { if (call === 1) fs.writeFileSync(historical, "HISTORICAL v2") }
    await createStageRunner().run(label, {
      booksDir: root, promptsDir: prompts, webAssetsDir: path.join(root, "no-web-assets"), reviewApplicationContext, configPath,
      fromStage: "storyboard", toStage: "storyboard", credentials: {},
    }, { emit() {} })
    expect(provider.calls[0].sent).toContain("HISTORICAL v1")
    expect(provider.calls.some(call => call.sent.includes("HISTORICAL v2"))).toBe(false)
    expect(provider.calls.some(call => call.sent.includes("STRICT reviewer-variant v1"))).toBe(true)
    expect(html("p2")).toContain("Words of page 2")
    expect(html("p7")).toContain("Words of page 7")
  })


  it("fixed stage preserves the live input-change refusal before executing a page", async () => {
    fs.writeFileSync(configPath, config.replace("default_render_strategy: page", "default_render_strategy: fixed")
      .replace("render_strategies:\n", "render_strategies:\n  fixed:\n    render_type: fixed_layout\n"))
    const s = store()
    try {
      for (const id of ["p2", "p7"]) s.putNodeData("positioned-text", id,
        { drawItems: [], pageWidth: 20, pageHeight: 30, renderWidth: 40, renderHeight: 60 })
    } finally { s.close() }
    onOperationPrepared = () => {
      const changed = store()
      try { changed.putNodeData("positioned-text", "p2",
        { drawItems: [], pageWidth: 99, pageHeight: 30, renderWidth: 198, renderHeight: 60 }) }
      finally { changed.close() }
    }
    const emit = vi.fn()
    await expect(createStageRunner().run(label, {
      booksDir: root, promptsDir: prompts, webAssetsDir: path.join(root, "no-web-assets"), reviewApplicationContext, configPath,
      fromStage: "storyboard", toStage: "storyboard", credentials: {},
    }, { emit })).rejects.toMatchObject({ code: "STORYBOARD_INPUT_CHANGED" })
    expect(provider.calls).toEqual([])
    expect(provider.stagedWrites).toEqual([])
    expect(emit.mock.calls.some(([event]) => event.message?.includes("STORYBOARD_PAGE_INPUT_MISSING"))).toBe(false)
    expect(ownsBookWriter(path.join(root, label))).toBe(false)
  })

  it.each([false, true])("missing sectioning stays a missing-input skip with an independent success (dynamic=%s)", async dynamic => {
    if (dynamic) fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"),
      system(`RENDER v1 {% assign chosen = 'storyboard_rules' %}{% include chosen %} ${TARGET}`))
    const s = store()
    try { s.putNodeData("page-sectioning", "p2", null) } finally { s.close() }
    const emit = vi.fn()
    await expect(createStageRunner().run(label, {
      booksDir: root, promptsDir: prompts, webAssetsDir: path.join(root, "no-web-assets"), reviewApplicationContext, configPath,
      fromStage: "storyboard", toStage: "storyboard", credentials: {},
    }, { emit })).resolves.toBeUndefined()
    expect(provider.calls.map(call => call.sent)).toEqual([
      expect.stringContaining("ACTIVITY v1"), expect.stringContaining("ANSWER v1"),
    ])
    expect(html("p7")).toContain("Words of page 7")
    expect(emit.mock.calls.map(([event]) => event)).toContainEqual(expect.objectContaining({
      type: "step-progress", step: "web-rendering", message: expect.stringContaining("STORYBOARD_PAGE_INPUT_MISSING: p2"),
    }))
    expect(emit.mock.calls.some(([event]) => event.type === "page-error")).toBe(false)
  })

  it("a failed prepared page cannot render, answer, review or publish while an independent page succeeds", async () => {
    fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"),
      system(`RENDER v1 {% assign chosen = 'unavailable-history' %}{% include chosen %} ${TARGET}`))
    const before = html("p2")
    await expect(createStageRunner().run(label, {
      booksDir: root, promptsDir: prompts, webAssetsDir: path.join(root, "no-web-assets"), reviewApplicationContext, configPath,
      fromStage: "storyboard", toStage: "storyboard", credentials: {},
    }, { emit() {} })).rejects.toThrow()
    expect(provider.calls.map(call => call.sent)).toEqual([
      expect.stringContaining("ACTIVITY v1"), expect.stringContaining("ANSWER v1"),
    ])
    expect(html("p2")).toBe(before)
    expect(html("p7")).toContain("Words of page 7")
    expect(activeTransactions.size).toBe(0)
    expect(ownsBookWriter(path.join(root, label))).toBe(false)
  })

  it("cancels during asynchronous preparation without a provider or a retained writer lease", async () => {
    const controller = new AbortController()
    onFontPreparation = signal => { expect(signal).toBe(controller.signal); controller.abort() }
    const before = html("p2")
    // The runner may translate abort into its cancelled completion; either
    // way no provider or publication is allowed after this checkpoint.
    await createStageRunner().run(label, {
      booksDir: root, promptsDir: prompts, webAssetsDir: path.join(root, "no-web-assets"), reviewApplicationContext, configPath,
      fromStage: "storyboard", toStage: "storyboard", credentials: {}, signal: controller.signal,
    }, { emit() {} }).catch(error => { expect(controller.signal.aborted).toBe(true); expect(error).toBeInstanceOf(Error) })
    expect(phases[0]).toEqual({ phase: "font-preparation", lease: true })
    expect(provider.calls).toEqual([])
    expect(html("p2")).toBe(before)
    expect(activeTransactions.size).toBe(0)
    expect(ownsBookWriter(path.join(root, label))).toBe(false)
  })


  it("keeps accepted stage output successful when resource cleanup fails", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {})
    onOperationDisposed = () => { throw new Error("fixture cleanup failure") }
    await expect(createStageRunner().run(label, {
      booksDir: root, promptsDir: prompts, webAssetsDir: path.join(root, "no-web-assets"), reviewApplicationContext, configPath,
      fromStage: "storyboard", toStage: "storyboard", credentials: {},
    }, { emit() {} })).resolves.toBeUndefined()
    expect(html("p2")).toContain("Words of page 2")
    expect(warning).toHaveBeenCalled()
    expect(ownsBookWriter(path.join(root, label))).toBe(false)
  })


const runStage = (extra: Partial<Parameters<ReturnType<typeof createStageRunner>["run"]>[1]> = {}) => createStageRunner().run(label, { booksDir: root, promptsDir: prompts, webAssetsDir: path.join(root, "no-web-assets"), reviewApplicationContext, configPath, fromStage: "storyboard", toStage: "storyboard", credentials: {}, ...extra }, { emit() {} })
it.each([false, true])("settles the final dependent provider before publication and disposal (abort=%s)", async abort => {
  let release!: () => void, announce!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { announce = resolve })
  const controller = new AbortController()
  let disposed = 0, settled = false
  onOperationDisposed = () => { disposed++ }
  provider.onCall = async call => { if (call === 4) { announce(); await held } }
  const running = runStage({ signal: controller.signal }).finally(() => { settled = true })
  try {
    await started
    expect(html("p2")).toContain("Words of page 2")
    expect(html("p7")).toBeUndefined()
    expect(settled).toBe(false); expect(disposed).toBe(0)
    expect(phases.at(-1)).toEqual({ phase: "provider", lease: true })
    if (abort) controller.abort(new Error("cancel pending answer"))
  } finally { release(); await running.catch(error => { if (!abort) throw error }) }
  expect(disposed).toBe(1)
  expect(provider.revocations).toBe(2)
  expect(provider.completions).toBe(abort ? 1 : 2)
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
  expect(html("p7")?.includes("Words of page 7") ?? false).toBe(!abort)
})
it("retained actual guarded model refuses explicit messages after natural stage shutdown", async () => {
  await runStage()
  const used = provider.models.filter(item => provider.usedModelTokens.has(item.token))
  expect(used.length).toBeGreaterThan(1)
  const before = provider.calls.length
  const refused: boolean[] = []
  for (const { model } of used) refused.push(await model.generateObject({ messages: [{ role: "user", content: "RENDER explicit target=[text|p2_sec001|p2_t001~Words;]" }], schema: z.object({ reasoning: z.string(), content: z.string() }) }).then(() => false, () => true))
  expect(provider.calls).toHaveLength(before)
  expect(refused.every(Boolean)).toBe(true)
})
it.each(["skip", "stop"] as const)("existing malformed Liquid is an API page failure under %s policy, never a missing-input skip", async policy => {
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), "{% if %}malformed{% endif %}")
  const events: unknown[] = []
  const decision = vi.fn(async () => policy)
  await createStageRunner().run(label, { booksDir: root, promptsDir: prompts, configPath, fromStage: "storyboard", toStage: "storyboard", credentials: {}, pageErrorPolicy: "ask", requestPageDecision: decision }, { emit: event => events.push(event) }).catch(() => {})
  expect(decision).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(events)).toContain("step-error")
  expect(JSON.stringify(events)).not.toContain("STORYBOARD_PAGE_INPUT_MISSING: p2")
  expect(provider.calls.every(call => !call.sent.includes("RENDER"))).toBe(true)
  expect(html("p2")).toBeUndefined()
  if (policy === "skip") expect(html("p7")).toContain("Words of page 7")
})

it.each([false, true])("fixed later-page change preserves publication ordering (layoutSwitch=%s)", async switching => {
  fs.writeFileSync(configPath, config.replace("default_render_strategy: page", "default_render_strategy: fixed")
    .replace("render_strategies:\n", "render_strategies:\n  fixed:\n    render_type: fixed_layout\n"))
  const s = store()
  try { for (const id of ["p2", "p7"]) s.putNodeData("positioned-text", id,
    { drawItems: [], pageWidth: 20, pageHeight: 30, renderWidth: 40, renderHeight: 60 }) } finally { s.close() }
  let storyboardConsent: import("@adt/types").StoryboardConsent | undefined
  if (switching) {
    const old = store()
    try {
      for (const id of ["p2", "p7"]) old.putNodeData("web-rendering", id, { source: "ai", sections: [
        { sectionId: `${id}_sec001`, sectionIndex: 0, sectionType: "text", reasoning: "", html: "<section>Original reflowable</section>" },
      ] })
      const snapshot = readStoryboardProtection(old, label, root, configPath, storyboardInputSources(prompts, configPath, root, label))
      expect(snapshot.layoutSwitch).toBe(true)
      storyboardConsent = { action: "layout-switch", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: [] }
    } finally { old.close() }
  }
  const before = html("p2")
  let admissions = 0
  onOperationPrepared = () => {
    admissions++
    const changed = store()
    try { changed.putNodeData("positioned-text", "p7", { drawItems: [], pageWidth: 99, pageHeight: 30, renderWidth: 198, renderHeight: 60 }) }
    finally { changed.close() }
  }
  await expect(createStageRunner().run(label, {
    booksDir: root, promptsDir: prompts, webAssetsDir: path.join(root, "no-web-assets"), reviewApplicationContext, configPath,
    fromStage: "storyboard", toStage: "storyboard", credentials: {}, storyboardConsent,
  }, { emit() {} })).rejects.toMatchObject({ code: "STORYBOARD_INPUT_CHANGED" })
  expect(admissions).toBe(1)
  if (switching) {
    expect(html("p2")).toBe(before)
    expect(html("p7")).toContain("Original reflowable")
  } else {
    expect(html("p2")).not.toBe(before)
    expect(JSON.parse(html("p2")!).sections[0].html).toContain('data-fl-reference-width="99"')
  }
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})


it("late GLOBAL ambiguity reaches the actual page broker and persisted reload with only canonical logical detail", async () => {
  const versions = path.join(prompts, ".versions", "activity_quiz_answers")
  fs.mkdirSync(versions, { recursive: true })
  fs.writeFileSync(path.join(versions, ".current"), "selected.liquid")
  fs.writeFileSync(path.join(versions, "selected.liquid"), system('{% assign target = "imported-custom" %}{% include target %} html=[{{ activity_html }}]'))
  fs.writeFileSync(path.join(versions, "imported-custom.liquid"), "ANSWER GLOBAL HELD")
  const bus = createBookEventBus(), broker = createPageErrorDecisions(bus)
  const service = createStageService(createStageRunner(), bus, broker)
  const app = new Hono().onError(errorHandler).route("/", createStageRoutes(service, bus, broker, root, prompts, path.join(root, "no-web-assets"), configPath, reviewApplicationContext))
  const response = await app.request(`/books/${label}/stages/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromStage: "storyboard", toStage: "storyboard", pageErrorPolicy: "ask" }) })
  expect(response.status, await response.clone().text()).toBe(200)
  try {
    await vi.waitFor(() => expect(broker.getPendingDecisions(label)).toHaveLength(1))
    const pending = broker.getPendingDecisions(label)[0]
    expect(pending.pageId).toBe("p7")
    const encoded = pending.error.split(STORYBOARD_INPUT_DETAIL_MARKER)[1]
    const detail = StoryboardGlobalPromptAmbiguityDetail.parse(JSON.parse(encoded))
    expect(detail.promptName).toContain("imported-custom.liquid")
    expect(pending.error).not.toContain(root)
    expect(provider.calls.some(call => call.sent.includes("ANSWER GLOBAL HELD"))).toBe(false)
    const reload = await (await app.request(`/books/${label}/step-status`)).json()
    expect(JSON.stringify(reload)).toContain(STORYBOARD_INPUT_DETAIL_MARKER)
    expect(JSON.stringify(reload)).not.toContain(root)
    expect(html("p2")).toContain("Words of page 2")
    expect(html("p7")).toBeUndefined()
    broker.clearForRun(label, "skip")
    await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull())
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000)
    await runStage()
    expect(provider.calls.some(call => call.sent.includes("ANSWER GLOBAL HELD"))).toBe(true)
    expect(html("p7")).toContain("Words of page 7")
  } finally {
    broker.clearForRun(label, "stop")
    service.cancelStageRun(label)
    await vi.waitFor(() => expect(["running", "cancelling"]).not.toContain(service.getStatus(label).active?.status))
  }
})

it("browser cleanup cannot downgrade accepted pairs and still disposes the real operation", async () => {
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {})
  let disposed = 0
  onOperationDisposed = () => { disposed++ }
  provider.closeFailure = new Error("fixture browser close failure")
  await expect(runStage()).resolves.toBeUndefined()
  expect(html("p2")).toContain("Words of page 2"); expect(html("p7")).toContain("Words of page 7")
  expect(disposed).toBe(1); expect(ownsBookWriter(path.join(root, label))).toBe(false)
  expect(warning).toHaveBeenCalled()
})

it("browser cleanup preserves the exact real incomplete-layout refusal and all old pairs", async () => {
  const s = store()
  let storyboardConsent: import("@adt/types").StoryboardConsent
  try {
    for (const id of ["p2", "p7"]) {
      const version = s.putNodeData("fixed-layout-sectioning", id, { reasoning: "old", sections: [{ ...section(Number(id.slice(1)), "fixed-layout-page"), viewport: { width: 1, height: 1 }, placement: {} }] })
      s.putNodeData("web-rendering", id, { source: "ai", renderTreeVersion: version, sections: [{ sectionId: `${id}_sec001`, sectionIndex: 0, sectionType: "fixed-layout-page", reasoning: "", html: "<section>Original fixed pair</section>" }] })
    }
    const snapshot = readStoryboardProtection(s, label, root, configPath, storyboardInputSources(prompts, configPath, root, label))
    expect(snapshot.layoutSwitch).toBe(true)
    storyboardConsent = { action: "layout-switch", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: [] }
  } finally { s.close() }
  const before = [html("p2"), html("p7")]
  let primary: unknown, disposed = 0
  onOperationPrepared = operation => {
    const publish = operation.publication.publish
    operation.publication.publish = (...args) => { try { return publish(...args) } catch (error) { primary = error; throw error } }
  }
  onOperationDisposed = () => { disposed++ }
  provider.onCall = call => { if (call === 1) throw new Error("fixture provider refuses one required page") }
  provider.closeFailure = new Error("fixture browser close failure")
  vi.spyOn(console, "warn").mockImplementation(() => {})
  const refusal = await runStage({ storyboardConsent }).then(() => undefined, error => error)
  expect(primary).toMatchObject({ code: "STORYBOARD_PUBLICATION_INCOMPLETE" })
  expect(refusal).toBe(primary)
  expect([html("p2"), html("p7")]).toEqual(before)
  expect(disposed).toBe(1); expect(ownsBookWriter(path.join(root, label))).toBe(false)
})

it.each([false, true])("configured review requires its real startup context only when enabled (enabled=%s)", async enabled => {
  fs.writeFileSync(configPath, config.replace("enabled: true", `enabled: ${enabled}`))
  const running = runStage({ reviewApplicationContext: undefined })
  if (enabled) {
    await expect(running).rejects.toMatchObject({ code: "REVIEW_APPLICATION_CONTEXT_INVALID", reason: "missing" })
    expect(provider.calls).toEqual([]); expect(html("p2")).toBeUndefined()
  } else {
    await expect(running).resolves.toBeUndefined()
    expect(provider.calls).toHaveLength(3)
    expect(provider.screenshots).toEqual([])
  }
})

it("an actually released required review handle refuses before the initial provider instead of using live assets", async () => {
  let prepared: PreparedReviewResources | undefined
  onReviewPrepared = handle => { prepared = handle }
  onOperationPrepared = () => { expect(prepared).toBeDefined(); releasePreparedReviewResources(prepared) }
  await expect(runStage({ restorePageIds: ["p2"] })).rejects.toThrow()
  expect(provider.calls).toEqual([])
  expect(html("p2")).toBeUndefined()
  expect(ownsBookWriter(path.join(root, label))).toBe(false)
})
