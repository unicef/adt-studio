import { createLLMModel, createProviderRegistry } from "@adt/llm"
import { z } from "zod"
import { AppConfig, ReviewDescriptor, PageSectioningOutput, WebRenderingOutput, StoryboardConsent, REVIEW_READ_BUDGET_CEILING } from "@adt/types"
import { captureCurrentBookWriter } from "@adt/storage/internal/book-writer"
import { createWorkspace } from "./review-resource-workspace.js"
import { createReviewApplicationContext, readStoryboardReviewDescriptor, prepareStoryboardReviewResources, validatePreparedReviewResources, releasePreparedReviewResources } from "../storyboard-review-resources.js"
import type { StoryboardReviewSeam } from "../storyboard-review-seam.js"
import { prepareStoryboardContextEvidence } from "../storyboard-context-preparation.js"
import { processFixedLayoutPages } from "../fixed-layout-rendering.js"
import { observeStoryboardProtection } from "../storyboard-admission.js"
import type { LLMModel, PromptEngine, StructuredTextRequest, StructuredTextResult } from "@adt/llm"
import { buildRenderSectionInputs } from "../web-rendering.js"
import { buildLlmRenderPromptContext } from "../llm-render-context.js"
import fs from "node:fs"
import { createRequire } from "node:module"
const { Database } = createRequire(import.meta.resolve("@adt/storage"))("node-sqlite3-wasm")
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, writeSectioningLifecycle, withBookWriter } from "@adt/storage"
import { readStoryboardRenderPageInput } from "../storyboard-render-input.js"
import { createStoryboardRenderDependencies, storyboardReviewsScreenshots } from "../storyboard-render-dependencies.js"
import { prepareAndAdmitStoryboardOperation, StoryboardPreparationStaleError, type StoryboardOperationPolicy } from "../storyboard-operation.js"

let root: string, configPath: string, versionDir: string
let storage: ReturnType<typeof createBookStorage>
const sources = { resolveStyleguide: () => undefined }
const old = "20260101T000000000Z", selected = "20261221T000000000Z"
const writePrompt = (text: string) => fs.writeFileSync(path.join(versionDir, `${selected}.liquid`), text)
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-context-preparation-"))
  configPath = path.join(root, "global.yaml")
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\n")
  storage = createBookStorage("book", root)
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [],
    pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("page pixels"), hash: "fixture", width: 1, height: 1, format: "png" } })
  storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "", sections: [{ sectionId: "p1_sec001", sectionType: "text", pageNumber: 1,
    isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "p1_text", role: "text", text: "Words", isPruned: false }] }] }))
  writeSectioningLifecycle(path.join(root, "book"), "page", true)
  versionDir = path.join(root, "book", "prompts", ".versions", "web_generation_html")
  fs.mkdirSync(versionDir, { recursive: true })
  fs.writeFileSync(path.join(versionDir, ".current"), `${selected}.liquid`)
  fs.writeFileSync(path.join(versionDir, `${old}.liquid`), "HISTORICAL HELD BODY")
  writePrompt(`{% assign target = "${old}" %}{% include target %} {{ section_id }}`)
})
afterEach(() => { vi.restoreAllMocks(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })

const start = (extra: Partial<Parameters<typeof prepareAndAdmitStoryboardOperation>[0]> = {}) => prepareAndAdmitStoryboardOperation({ storage, label: "book", booksDir: root, configPath, inputSources: sources, ...extra })

it("default preservation holds actual dynamic input without any reuse policy", async () => {
  const operation = await start()
  const first = operation.preparePage("p1")
  expect(first.sectioning.sections).toHaveLength(1)
  first.sectioning.sections.length = 0
  expect(operation.preparePage("p1").sectioning.sections).toHaveLength(1)
  expect(operation.dependencies.promptEngine).toBeDefined()
  operation.dispose()
  expect(() => operation.preparePage("p1")).toThrow("unavailable")
})

it("preservation no-work does not acquire page inputs or construct render dependencies", async () => {
  writePrompt("Static prompt")
  storage.putNodeData("web-rendering", "p1", { source: "manual", sections: [] })
  const image = vi.spyOn(storage, "getPageImageBase64")
  const operation = await start()
  expect(operation.publication.work).toEqual([])
  expect(image).not.toHaveBeenCalled()
  expect(() => operation.dependencies).toThrow("no-work")
  operation.dispose()
})

it("binds policy to the final pair before eligibility and honors exclusion of failed input", async () => {
  writePrompt('{% assign target = "missing-target" %}{% include target %}')
  storage.putNodeData("web-rendering", "p1", { source: "ai", sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text", html: "old", reasoning: "" }] })
  let bound: Parameters<StoryboardOperationPolicy["bind"]>[0] | undefined
  const dispose = vi.fn()
  const eligible = vi.fn((_page, admission) => { expect(admission).toBe(bound!.admission); return false })
  const operation = await start({ createPolicy: () => ({ bind(context) { bound = context; return undefined }, eligibleAi: eligible, accept: () => undefined, dispose }) })
  expect(operation.publication.admission).toBe(bound!.admission)
  expect(bound!.sources).not.toHaveProperty("preparePage")
  expect(eligible).toHaveBeenCalledTimes(1)
  expect(operation.publication.work).toEqual([])
  operation.dispose(); operation.dispose()
  expect(dispose).toHaveBeenCalledTimes(1)
})

it("checks physical image bytes inside publication before policy acceptance", async () => {
  writePrompt("Static prompt")
  const accepted = vi.fn(() => undefined)
  const operation = await start({ createPolicy: () => ({ bind: () => undefined, eligibleAi: () => true, accept: accepted, dispose() {} }) })
  operation.preparePage("p1")
  operation.publication.storage.putNodeData("web-rendering", "p1", { sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text", html: "new", reasoning: "" }] })
  vi.spyOn(storage, "getPageImageBase64").mockReturnValue("changed physical pixels")
  expect(() => operation.publication.publishPage("p1")).toThrow("Image inputs changed")
  expect(accepted).not.toHaveBeenCalled()
  expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
  operation.dispose()
})

it.each(["work", "eligibility"].flatMap(hook => ["native", "custom", "array"].map(kind => ({ hook, kind }))))("refuses $kind async $hook hooks and observes rejection", async ({ hook, kind }) => {
  writePrompt("Static prompt")
  storage.putNodeData("web-rendering", "p1", { source: "ai", sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text", html: "old", reasoning: "" }] })
  const invalid = () => kind === "native" ? Promise.reject(new Error("invalid hook"))
    : Object.assign(kind === "array" ? [] : {}, { then(_resolve: unknown, reject: (error: Error) => void) { reject(new Error("invalid hook")) } })
  const extra = hook === "work" ? { needsWork: invalid as unknown as () => boolean }
    : { createPolicy: () => ({ bind: () => undefined, eligibleAi: invalid as unknown as () => boolean, accept: () => undefined, dispose() {} }) }
  await expect(start(extra)).rejects.toThrow(/synchronous|synchronously/)
  await Promise.resolve()
})

it("projects executable input over the same raw observations held during policy binding", async () => {
  writePrompt("Static prompt")
  const image = vi.spyOn(storage, "getPageImageBase64")
  const raw = vi.fn((context: Parameters<NonNullable<Parameters<typeof prepareAndAdmitStoryboardOperation>[0]["acquireStaticInput"]>>[0]) =>
    readStoryboardRenderPageInput(context.storage, context.label, context.request, { mode: "stage", shared: context.shared }))
  let first: string | undefined
  const operation = await start({ acquireStaticInput: raw, createPolicy: () => ({
    bind(context) {
      const input = context.sources.holdPageInput("p1")
      first = input.pageImageBase64
      input.pageImageBase64 = "mutated policy view"
      return undefined
    }, eligibleAi: () => true, accept: () => undefined, dispose() {},
  }) })
  expect(raw).toHaveBeenCalledTimes(1)
  expect(operation.preparePage("p1").pageImageBase64).toBe(first)
  expect(operation.preparePage("p1").pageImageBase64).toBe(first)
  expect(image).toHaveBeenCalledTimes(1)
  operation.dispose()
})

it("holds review language without rereading dynamic typography or font inputs", async () => {
  const reads = vi.spyOn(storage, "getLatestNodeData")
  let boundLanguage = ""
  const operation = await start({ createPolicy: () => ({
    bind(context) {
      const before = reads.mock.calls.length
      boundLanguage = context.language()
      expect(reads.mock.calls.slice(before).map(call => call[0])).toEqual(["metadata"])
      return undefined
    }, eligibleAi: () => true, accept: () => undefined, dispose() {},
  }) })
  const before = reads.mock.calls.length
  expect(operation.language).toBe(boundLanguage)
  expect(reads.mock.calls).toHaveLength(before)
  operation.dispose()
})


it.each(["native", "custom"])("refuses a %s async policy factory and observes rejection", async kind => {
  const createPolicy = (() => kind === "native" ? Promise.reject(new Error("invalid factory"))
    : { then(_resolve: unknown, reject: (error: Error) => void) { reject(new Error("invalid factory")) } }) as unknown as () => StoryboardOperationPolicy
  await expect(start({ createPolicy })).rejects.toThrow("policy factory must be synchronous")
  await Promise.resolve()
})

it("releases held sources even when policy cleanup throws, without repeating cleanup", async () => {
  let bound: Parameters<StoryboardOperationPolicy["bind"]>[0] | undefined
  const dispose = vi.fn(() => { throw new Error("cleanup failed") })
  const operation = await start({ createPolicy: () => ({
    bind(context) { bound = context; context.sources.holdPageInput("p1"); return undefined },
    eligibleAi: () => true, accept: () => undefined, dispose,
  }) })
  const images = bound!.imageWitnesses.forPage("p1")
  expect(() => operation.dispose()).toThrow("cleanup failed")
  expect(() => bound!.sources.holdPageInput("p1")).toThrow()
  expect(() => images.page("p1")).toThrow("released")
  operation.dispose()
  expect(dispose).toHaveBeenCalledTimes(1)
})

it("disposes a stale attempt and binds a fresh policy to the replacement pair", async () => {
  const pairs: Parameters<StoryboardOperationPolicy["bind"]>[0][] = []
  const releases = [vi.fn(), vi.fn()]
  const createPolicy = vi.fn(() => {
    const index = pairs.length
    return {
      bind(context: Parameters<StoryboardOperationPolicy["bind"]>[0]) {
        pairs.push(context)
        context.sources.holdPageInput("p1")
        if (index === 0) throw new StoryboardPreparationStaleError("retry preparation")
        return undefined
      }, eligibleAi: () => true, accept: () => undefined, dispose: releases[index],
    }
  })
  const operation = await start({ createPolicy })
  expect(createPolicy).toHaveBeenCalledTimes(2)
  expect(pairs[0].admission).not.toBe(pairs[1].admission)
  expect(releases[0]).toHaveBeenCalledTimes(1)
  expect(() => pairs[0].sources.holdPageInput("p1")).toThrow()
  expect(operation.preparePage("p1").pageId).toBe("p1")
  operation.dispose()
  expect(releases[1]).toHaveBeenCalledTimes(1)
})


it("ordinary no-work ignores unavailable review resources without reading their descriptor", async () => {
  writePrompt("Static prompt")
  fs.appendFileSync(configPath, "default_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      visual_refinement:\n        enabled: true\n")
  storage.putNodeData("web-rendering", "p1", { source: "manual", sections: [] })
  const readDescriptor = vi.fn(() => { throw new Error("unavailable review source") })
  const prepare = vi.fn(async () => { throw new Error("must not materialize") })
  const operation = await start({ review: {
    get source(): never { throw new Error("must not resolve source") },
    budget: {} as never, contentStagingDir: root,
    readDescriptor, prepare, validate() {}, release() {},
  } })
  expect(operation.publication.work).toEqual([])
  expect(readDescriptor).not.toHaveBeenCalled()
  expect(prepare).not.toHaveBeenCalled()
  expect(() => operation.dependencies).toThrow("no-work")
  operation.dispose()
})

it("empty eligibility arrays compact current page inputs and refuse revival", async () => {
  writePrompt("Static prompt")
  storage.putNodeData("web-rendering", "p1", { source: "ai", sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text", html: "old", reasoning: "" }] })
  let bound: Parameters<StoryboardOperationPolicy["bind"]>[0] | undefined
  const operation = await start({ createPolicy: () => ({
    bind(context) { bound = context; context.sources.holdPageInput("p1"); return undefined },
    eligibleAi: () => [], accept: () => undefined, dispose() {},
  }) })
  expect(operation.publication.work).toEqual([])
  expect(() => bound!.sources.holdPageInput("p1")).toThrow("cannot be reacquired")
  operation.dispose()
})


it.each(["descriptor", "validate", "release"].flatMap(hook => ["native", "custom"].map(kind => ({ hook, kind }))))("refuses $kind async review $hook hooks", async ({ hook, kind }) => {
  writePrompt("Static prompt")
  fs.appendFileSync(configPath, "default_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      visual_refinement:\n        enabled: true\n")
  const invalid = () => kind === "native" ? Promise.reject(new Error("invalid review hook"))
    : { then(_resolve: unknown, reject: (error: Error) => void) { reject(new Error("invalid review hook")) } }
  const review = {
    source: {} as never, budget: {} as never, contentStagingDir: root,
    readDescriptor: () => ({} as never), prepare: async () => ({} as never),
    validate() {}, release() {},
  }
  if (hook === "descriptor") review.readDescriptor = invalid as never
  if (hook === "validate") review.validate = invalid as never
  if (hook === "release") {
    storage.putNodeData("web-rendering", "p1", { source: "manual", sections: [] })
    review.release = invalid as never
    const operation = await start({ review })
    expect(() => operation.dispose()).toThrow("synchronous")
  } else await expect(start({ review })).rejects.toThrow("synchronous")
  await Promise.resolve()
})


it.each(["yaml", "schema", "missing"])("targeted %s configuration failure keeps the typed refusal and private cause", async kind => {
  if (kind === "missing") fs.unlinkSync(configPath)
  else fs.writeFileSync(configPath, kind === "yaml" ? "render_strategies: [" : "concurrency: invalid")
  const prepareFonts = vi.fn(async () => {})
  const error = await start({ mode: "targeted", prepareFonts }).catch(error => error)
  expect(error).toMatchObject({ code: "STORYBOARD_INPUT_CHANGED", message: expect.stringContaining("Saved content could not be verified. Try again.") })
  expect(error.cause).toBeInstanceOf(Error)
  expect(Object.getOwnPropertyDescriptor(error, "cause")?.enumerable).toBe(false)
  expect(prepareFonts).not.toHaveBeenCalled()
})


it("a post-admission current decision drops only unexecuted inputs and cannot revive them", async () => {
  const operation = await start()
  operation.forgetDecodedCurrent("p1")
  expect(() => operation.preparePage("p1")).toThrow("cannot be reacquired")
  operation.dispose()
  expect(() => operation.forgetDecodedCurrent("p1")).toThrow("unavailable")
})

it("post-admission cleanup cannot discard a page already handed to execution", async () => {
  const operation = await start()
  const input = operation.preparePage("p1")
  expect(() => operation.forgetDecodedCurrent("p1")).toThrow("already prepared for execution")
  expect(operation.preparePage("p1")).toEqual(input)
  operation.dispose()
})

const phaseFactory = (engines: PromptEngine[] = []) => (_modelId: string, engine: PromptEngine, assertActive: () => void): LLMModel => {
  engines.push(engine)
  return { renderPrompt: async (name, context, options) => { assertActive(); const messages = await engine.renderPrompt(name, context, options); assertActive(); return messages },
    generateObject: async () => { assertActive(); throw new Error("No provider expected in authority fixture") } }
}

it("disabled phases stay unavailable without changing the original held initial engine", async () => {
  writePrompt(`{% chat role: "user" %}{% assign target = "${old}" %}{% include target %} {{ section_id }}{% endchat %}`)
  const operation = await start()
  expect(() => operation.beginPageAttempt("p1", phaseFactory())).toThrow("unavailable")
  const input = operation.preparePage("p1")
  const [{ sectionInput, config }] = [...buildRenderSectionInputs(input, operation.dependencies.resolveRenderConfig)]
  const context = buildLlmRenderPromptContext(sectionInput, config).promptContext
  expect(JSON.stringify(await operation.dependencies.promptEngine.renderPrompt(config.promptName, context, { modelId: config.modelId }))).toContain("HISTORICAL HELD BODY")
  operation.dispose()
})

it("phase-enabled no-work needs no writer witness or executable page reads", async () => {
  writePrompt("Static prompt")
  storage.putNodeData("web-rendering", "p1", { source: "manual", sections: [] })
  const image = vi.spyOn(storage, "getPageImageBase64")
  const operation = await start({ enablePromptPhases: true })
  expect(operation.publication.work).toEqual([])
  expect(image).not.toHaveBeenCalled()
  expect(() => operation.beginPageAttempt("p1", phaseFactory())).toThrow("unavailable")
  operation.dispose()
})

it("binds checked page/section initial context, rejects forged scopes and revokes only the old attempt", async () => {
  writePrompt(`{% chat role: "user" %}{% assign target = "${old}" %}{% include target %} {{ section_id }}{% endchat %}`)
  await withBookWriter(path.join(root, "book"), async () => {
    const operation = await start({ enablePromptPhases: true })
    try {
      const factory = phaseFactory()
      expect(() => operation.beginPageAttempt("foreign", factory)).toThrow("no admitted")
      const first = operation.beginPageAttempt("p1", factory)
      const scope = { pageId: "p1", sectionId: "p1_sec001", role: "initial" as const }
      const [{ sectionInput, config }] = [...buildRenderSectionInputs(first.input, operation.dependencies.resolveRenderConfig)]
      const context = buildLlmRenderPromptContext(sectionInput, config).promptContext
      const model = first.phaseModel(scope, {} as LLMModel)
      expect(JSON.stringify(await model.renderPrompt(config.promptName, context, { modelId: config.modelId }))).toContain("HISTORICAL HELD BODY")
      await expect(model.renderPrompt(config.promptName, { ...context, section_id: "forged" }, { modelId: config.modelId })).rejects.toThrow()
      expect(() => first.phaseModel({ ...scope, sectionId: "foreign" }, model)).toThrow("STORYBOARD_INPUT_CHANGED")
      expect(() => first.phaseModel({ ...scope, role: "answer" }, model)).toThrow("STORYBOARD_INPUT_CHANGED")
      const next = operation.beginPageAttempt("p1", factory)
      expect(() => first.assertActive()).toThrow("no longer active")
      const nextModel = next.phaseModel(scope, model)
      expect(JSON.stringify(await nextModel.renderPrompt(config.promptName, context, { modelId: config.modelId }))).toContain("HISTORICAL HELD BODY")
      next.revoke()
      expect(() => next.assertActive()).toThrow("no longer active")
    } finally { operation.dispose() }
  })
})

it("keeps original section indices and dynamic initial context for an admitted targeted subset", async () => {
  writePrompt(`{% chat role: "user" %}{% assign target = "${old}" %}{% include target %} {{ section_id }}{% endchat %}`)
  const row = storage.getLatestNodeData("page-sectioning", "p1")!.data as { reasoning: string; sections: Array<Record<string, unknown>> }
  storage.putNodeData("page-sectioning", "p1", { ...row, sections: [row.sections[0], { ...structuredClone(row.sections[0]), sectionId: "p1_sec002" }] })
  await withBookWriter(path.join(root, "book"), async () => {
    const snapshot = observeStoryboardProtection(storage, "book", root, configPath, sources).snapshot
    const request = { pageId: "p1", origin: { kind: "section-rerender" as const, scope: "section" as const,
      userInstruction: "Clarify", automaticInstruction: "" }, sectionIds: ["p1_sec002"] }
    const priorConsent = { action: "section" as const, inputReceipt: snapshot.inputReceipt,
      pages: snapshot.pages, sectionIds: ["p1_sec002"] }
    const preview = await prepareStoryboardContextEvidence(storage, "book", root, configPath, sources,
      { intent: { kind: "targeted", request, priorConsent } })
    const consent = { ...priorConsent, contextClosures: preview.snapshot.contextClosures }
    const operation = await start({ enablePromptPhases: true, mode: "targeted", requests: [{ ...request, consent }] })
    try {
      const attempt = operation.beginPageAttempt("p1", phaseFactory())
      const selected = [...buildRenderSectionInputs(attempt.input, operation.dependencies.resolveRenderConfig)]
      expect(selected).toHaveLength(1)
      expect(selected[0].sectionInput.sectionIndex).toBe(1)
      const { sectionInput, config } = selected[0]
      const model = attempt.phaseModel({ pageId: "p1", sectionId: "p1_sec002", role: "initial" }, {} as LLMModel)
      expect(JSON.stringify(await model.renderPrompt(config.promptName, buildLlmRenderPromptContext(sectionInput, config).promptContext,
        { modelId: config.modelId }))).toContain("p1_sec002")
      expect(() => attempt.phaseModel({ pageId: "p1", sectionId: "p1_sec001", role: "initial" }, model)).toThrow("STORYBOARD_INPUT_CHANGED")
    } finally { operation.dispose() }
  })
})

it("phase-enabled publication refuses to bypass its checked rendering attempt", async () => {
  writePrompt("Static prompt")
  await withBookWriter(path.join(root, "book"), async () => {
    const operation = await start({ enablePromptPhases: true })
    try {
      operation.preparePage("p1")
      operation.publication.storage.putNodeData("web-rendering", "p1", { sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text", html: "new", reasoning: "" }] })
      expect(() => operation.publication.publishPage("p1")).toThrow("checked rendering attempt")
      expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
    } finally { operation.dispose() }
  })
})

it("sealed execution refuses late model work while deferred layout publication retains current success", async () => {
  writePrompt('{% chat role: "user" %}Static initial {{ section_id }}{% endchat %}')
  storage.putNodeData("positioned-text", "p1", { drawItems: [], pageWidth: 40, pageHeight: 20, renderWidth: 40, renderHeight: 20 })
  storage.putNodeData("image-filtering", "p1", { images: [] })
  await processFixedLayoutPages(storage, "/images")
  const snapshot = observeStoryboardProtection(storage, "book", root, configPath, sources).snapshot
  expect(snapshot.layoutSwitch).toBe(true)
  const consent = { action: "layout-switch" as const, inputReceipt: snapshot.inputReceipt,
    configurationReceipt: snapshot.configurationReceipt, pages: snapshot.pages, sectionIds: [] }
  await withBookWriter(path.join(root, "book"), async () => {
    const operation = await start({ enablePromptPhases: true, consent })
    try {
      const attempt = operation.beginPageAttempt("p1", phaseFactory())
      const [{ sectionInput, config }] = [...buildRenderSectionInputs(attempt.input, operation.dependencies.resolveRenderConfig)]
      const model = attempt.phaseModel({ pageId: "p1", sectionId: "p1_sec001", role: "initial" }, {} as LLMModel)
      await model.renderPrompt(config.promptName, buildLlmRenderPromptContext(sectionInput, config).promptContext, { modelId: config.modelId })
      attempt.complete()
      attempt.revoke()
      await expect(model.renderPrompt(config.promptName, {}, { modelId: config.modelId })).rejects.toThrow("no longer active")
      operation.publication.storage.putNodeData("web-rendering", "p1", { sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text", html: "sealed reflowable", reasoning: "" }] })
      operation.publication.publishPage("p1")
      expect(JSON.stringify(storage.getLatestNodeData("web-rendering", "p1")?.data)).not.toContain("sealed reflowable")
      operation.publication.publish()
      expect(JSON.stringify(storage.getLatestNodeData("web-rendering", "p1")?.data)).toContain("sealed reflowable")
    } finally { operation.dispose() }
  })
})

it("a failed replacement preparation still revokes the preceding model", async () => {
  writePrompt('{% chat role: "user" %}Initial{% endchat %}')
  await withBookWriter(path.join(root, "book"), async () => {
    const operation = await start({ enablePromptPhases: true })
    try {
      const first = operation.beginPageAttempt("p1", phaseFactory())
      const model = first.phaseModel({ pageId: "p1", sectionId: "p1_sec001", role: "initial" }, {} as LLMModel)
      storage.putNodeData("page-sectioning", "p1", { reasoning: "changed", sections: [] })
      expect(() => operation.beginPageAttempt("p1", phaseFactory())).toThrow("STORYBOARD_INPUT_CHANGED")
      expect(() => first.assertActive()).toThrow("no longer active")
      await expect(model.renderPrompt("web_generation_html", {})).rejects.toThrow("no longer active")
    } finally { operation.dispose() }
  })
})

it("revokes an old attempt during awaited real client prompt preparation before provider entry", async () => {
  writePrompt('{% chat role: "user" %}ORIGINAL HELD{% endchat %}')
  fs.appendFileSync(configPath, "default_model: fixture:model\n")
  await withBookWriter(path.join(root, "book"), async () => {
    const operation = await start({ enablePromptPhases: true })
    const provider = vi.fn(async (_request: StructuredTextRequest) => ({ object: { value: "ok" }, usage: { inputTokens: 1, outputTokens: 1 } }))
    const registry = createProviderRegistry().register({
      manifest: { id: "fixture", displayName: "fixture", modalities: ["structured-text"], credentialFields: [],
        defaultModels: { "structured-text": "model" }, capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
      credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "1", configurableOrigin: true }),
      createStructuredTextBackend: () => ({ async generateStructured<T>(request: StructuredTextRequest) { return await provider(request) as StructuredTextResult<T> } }),
    }).freeze()
    const factory = (modelId: string, promptEngine: PromptEngine, assertActive: () => void) => createLLMModel({ modelId, promptEngine, assertActive, registry, logLevel: "silent" })
    let release!: () => void, started!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const waiting = new Promise<void>(resolve => { started = resolve })
    const engine = operation.dependencies.promptEngine
    const render = engine.renderPrompt.bind(engine)
    const heldRender = vi.spyOn(engine, "renderPrompt").mockImplementation(async (...args) => { started(); await gate; return render(...args) })
    try {
      const first = operation.beginPageAttempt("p1", factory)
      const scope = { pageId: "p1", sectionId: "p1_sec001", role: "initial" as const }
      const firstModel = first.phaseModel(scope, {} as LLMModel)
      const call = { schema: z.object({ value: z.string() }), prompt: "web_generation_html", context: {} }
      const pending = firstModel.generateObject(call)
      await waiting
      writePrompt('{% chat role: "user" %}LATER LIVE{% endchat %}')
      const next = operation.beginPageAttempt("p1", factory)
      release()
      await expect(pending).rejects.toThrow("no longer active")
      expect(provider).not.toHaveBeenCalled()
      const nextModel = next.phaseModel(scope, firstModel)
      await expect(nextModel.generateObject(call)).resolves.toMatchObject({ object: { value: "ok" } })
      expect(provider).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(provider.mock.calls[0])).toContain("ORIGINAL HELD")
      expect(JSON.stringify(provider.mock.calls[0])).not.toContain("LATER LIVE")
      next.complete(); next.revoke()
      await expect(nextModel.generateObject(call)).rejects.toThrow("no longer active")
      expect(provider).toHaveBeenCalledTimes(1)
    } finally { release(); heldRender.mockRestore(); operation.dispose() }
  })
})

it("refuses render dependency access after terminal operation disposal", async () => {
  const operation = await start()
  expect(operation.dependencies.promptEngine).toBeDefined()
  operation.dispose()
  expect(() => operation.dependencies).toThrow("unavailable")
})

it("retains bytes for actual reflowable fixed-first demand and the byte-first held control", async () => {
  writePrompt("Static prompt")
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [{ pageId: "p1", imageId: "shared-image", buffer: Buffer.from("shared image pixels"), hash: "shared", width: 1, height: 1, format: "png" }],
    pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("page pixels"), hash: "fixture", width: 1, height: 1, format: "png" } })
  storage.putNodeData("positioned-text", "p1", { drawItems: [{ kind: "image", imageId: "shared-image", bounds: { x: 0, y: 0, width: 1, height: 1 } }], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 })
  storage.putNodeData("image-filtering", "p1", { images: [{ pageId: "p1", imageId: "shared-image", isPruned: false }] })
  const first = await start()
  first.prepareFixedPage("p1")
  const original = storage.getImageBase64("shared-image")
  fs.writeFileSync(path.join(root, "book", storage.getImageMeta("shared-image")!.relativePath), "changed physical image")
  expect(first.preparePage("p1").images.get("shared-image")!.base64).toBe(original)
  expect(() => publish(first)).toThrow("Image inputs changed")
  expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
  first.dispose()
  const second = await start()
  const held = second.preparePage("p1").images.get("shared-image")!.base64
  second.prepareFixedPage("p1")
  expect(second.preparePage("p1").images.get("shared-image")!.base64).toBe(held)
  second.dispose()
})

const generated = (text = "generated", pageId = "p1") => WebRenderingOutput.parse({ sections: [{ sectionId: `${pageId}_sec001`, sectionIndex: 0, sectionType: "text", html: `<p>${text}</p>`, reasoning: "fixture" }] })
const publish = (operation: Awaited<ReturnType<typeof start>>, pageId = "p1", text = "generated") => {
  operation.publication.storage.putNodeData("web-rendering", pageId, generated(text, pageId))
  operation.publication.publishPage(pageId)
}

it("uses the required effective guide capability, holds its content, and observes a new guide only on fresh admission", async () => {
  writePrompt("Static {{ styleguide }}")
  fs.appendFileSync(configPath, "styleguide: named\n")
  const guide = path.join(root, "guide.md")
  fs.writeFileSync(guide, "FIRST GUIDE")
  const resolveStyleguide = vi.fn(() => fs.readFileSync(guide, "utf8"))
  const first = await start({ inputSources: { resolveStyleguide } })
  expect(resolveStyleguide).toHaveBeenCalledWith("named")
  expect(first.preparePage("p1").styleguide).toBe("FIRST GUIDE")
  fs.writeFileSync(guide, "SECOND GUIDE")
  expect(first.preparePage("p1").styleguide).toBe("FIRST GUIDE")
  const second = await start({ inputSources: { resolveStyleguide } })
  expect(second.preparePage("p1").styleguide).toBe("SECOND GUIDE")
  expect(second.publication.admission.snapshot.inputReceipt).not.toBe(first.publication.admission.snapshot.inputReceipt)
  first.dispose(); second.dispose()
  const invalid = await start({ inputSources: {} as never }).catch(error => error)
  expect(invalid.code).toBe("STORYBOARD_INPUT_CHANGED")
  expect(invalid.message).toContain("Saved content could not be verified")
  expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
})

it.each((["bind", "accept", "dispose"] as const).flatMap(hook => ["native", "custom", "value"].map(kind => ({ hook, kind }))))("observes invalid $kind policy $hook without leaving owned sources usable", async ({ hook, kind }) => {
  writePrompt("Static prompt")
  let bound: Parameters<StoryboardOperationPolicy["bind"]>[0] | undefined
  const failure = new Error(`async ${hook}`)
  const invalid = () => kind === "native" ? Promise.reject(failure) : kind === "custom" ? { then(_resolve: unknown, reject: (error: Error) => void) { reject(failure) } } : true
  const policy: StoryboardOperationPolicy = { bind(context) { bound = context; context.sources.holdPageInput("p1"); return undefined },
    eligibleAi: () => true, accept: () => undefined, dispose() {} }
  if (hook === "bind") policy.bind = invalid as unknown as StoryboardOperationPolicy["bind"]
  if (hook === "accept") policy.accept = invalid as unknown as StoryboardOperationPolicy["accept"]
  if (hook === "dispose") policy.dispose = invalid
  if (hook === "bind") await expect(start({ createPolicy: () => policy })).rejects.toThrow("synchronous")
  else {
    const operation = await start({ createPolicy: () => policy })
    if (hook === "accept") {
      operation.preparePage("p1")
      expect(() => publish(operation)).toThrow("synchronous")
      expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
      operation.dispose()
    } else expect(() => operation.dispose()).toThrow("synchronous")
    expect(() => bound!.sources.holdPageInput("p1")).toThrow()
    expect(() => operation.dependencies).toThrow("unavailable")
    operation.dispose()
  }
  await Promise.resolve()
})

it("requires every policy hook and does not retry a generic preparation failure", async () => {
  for (const missing of ["bind", "eligibleAi", "accept", "dispose"]) {
    const candidate = { bind: () => undefined, eligibleAi: () => true, accept: () => undefined, dispose() {} }
    Reflect.deleteProperty(candidate, missing)
    await expect(start({ createPolicy: () => candidate as unknown as StoryboardOperationPolicy })).rejects.toThrow("complete policy")
  }
  const reason = new Error("original bind failure"), cleanup = vi.fn(() => { throw new Error("cleanup must not mask original") })
  const createPolicy = vi.fn(() => ({ bind() { throw reason }, eligibleAi: () => true, accept: () => undefined, dispose: cleanup }))
  await expect(start({ createPolicy })).rejects.toBe(reason)
  expect(createPolicy).toHaveBeenCalledOnce()
  expect(cleanup).toHaveBeenCalledOnce()
})

it("retains mandatory fillable blank work despite false eligibility, stamps AI, and excludes protected/no-content pages", async () => {
  writePrompt("Static prompt")
  storage.putNodeData("web-rendering", "p1", { sections: [] })
  for (const [pageId, pageNumber] of [["manual", 2], ["unknown", 3], ["empty", 4]] as const) {
    storage.putExtractedPage({ pageId, pageNumber, text: "Words", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [],
      pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from(pageId), hash: pageId, width: 1, height: 1, format: "png" } })
    storage.putNodeData("page-sectioning", pageId, PageSectioningOutput.parse({ reasoning: "fixture", sections: pageId === "empty" ? [] : [{ sectionId: `${pageId}_sec001`, sectionType: "text", pageNumber,
      isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: `${pageId}_text`, role: "text", text: "Words", isPruned: false }] }] }))
    storage.putNodeData("web-rendering", pageId, pageId === "empty" ? { sections: [] } : { ...generated("retained", pageId), ...(pageId === "manual" ? { source: "manual" } : {}) })
  }
  const eligibleAi = vi.fn(() => false)
  const before = ["manual", "unknown", "empty"].map(pageId => storage.getLatestNodeData("web-rendering", pageId))
  const operation = await start({ createPolicy: () => ({ bind: () => undefined, eligibleAi, accept: () => undefined, dispose() {} }) })
  expect(operation.publication.work.map(page => page.pageId)).toEqual(["p1"])
  operation.preparePage("p1"); publish(operation)
  expect(storage.getLatestNodeData("web-rendering", "p1")!.data).toMatchObject({ source: "ai" })
  for (const [index, pageId] of ["manual", "unknown", "empty"].entries()) {
    expect(() => operation.publication.storage.putNodeData("web-rendering", pageId, generated("forbidden", pageId))).toThrow()
    expect(storage.getLatestNodeData("web-rendering", pageId)).toEqual(before[index])
  }
  operation.dispose()
})

function gate<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
function enableReview() {
  writePrompt("Static prompt")
  fs.appendFileSync(configPath, "default_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      visual_refinement:\n        enabled: true\n        prompt: visual_review\n")
  fs.writeFileSync(path.join(root, "book", "prompts", "visual_review.liquid"), "Review prompt")
  fs.writeFileSync(path.join(root, "book", "prompts", "visual_review_flexible.liquid"), "Flexible review prompt")
}
async function realReview() {
  const workspace = createWorkspace(path.join(root, "application"))
  const applicationContext = await createReviewApplicationContext({ webAssetsDir: workspace.webAssetsDir, source: workspace.source })
  const seam: StoryboardReviewSeam = {
    source: workspace.source, budget: REVIEW_READ_BUDGET_CEILING, contentStagingDir: path.join(root, "book", ".cache", "review"),
    readDescriptor: (source, budget) => readStoryboardReviewDescriptor(source, budget, applicationContext),
    prepare: (source, expected, options) => prepareStoryboardReviewResources(source, expected, { ...options, applicationContext }),
    validate: validatePreparedReviewResources, release: releasePreparedReviewResources,
  }
  return { workspace, seam }
}

it.each([false, true])("snapshots phase enablement at entry rather than after an awaited font preparation (%s)", async enabled => {
  writePrompt("Static prompt")
  await withBookWriter(path.join(root, "book"), async () => {
    const options = { storage, label: "book", booksDir: root, configPath, inputSources: sources, enablePromptPhases: enabled,
      prepareFonts: vi.fn(async () => { options.enablePromptPhases = !enabled }) }
    const operation = await prepareAndAdmitStoryboardOperation(options)
    expect(options.prepareFonts).toHaveBeenCalledOnce()
    if (enabled) {
      const attempt = operation.beginPageAttempt("p1", phaseFactory())
      attempt.complete(); operation.publication.storage.putNodeData("web-rendering", "p1", generated())
      operation.publication.publishPage("p1")
    } else expect(() => operation.beginPageAttempt("p1", phaseFactory())).toThrow("unavailable")
    operation.dispose()
  })
})

it("does not reacquire an expired original writer after awaiting font preparation", async () => {
  writePrompt("Static prompt")
  const started = gate<void>(), release = gate<void>(), bind = vi.fn(() => undefined)
  let pending!: ReturnType<typeof start>
  await withBookWriter(path.join(root, "book"), async () => {
    pending = start({ enablePromptPhases: true, prepareFonts: async () => { started.resolve(); await release.promise },
      createPolicy: () => ({ bind, eligibleAi: () => true, accept: () => undefined, dispose() {} }) })
    await started.promise
  })
  await withBookWriter(path.join(root, "book"), async () => {
    release.resolve()
    await expect(pending).rejects.toMatchObject({ code: "BOOK_BUSY" })
  })
  expect(bind).not.toHaveBeenCalled()
})

it.each([false, true])("prepares real held review resources outside the publication transaction under the original writer (abort=%s)", async abort => {
  enableReview()
  const { seam } = await realReview(), started = gate<void>(), release = gate<void>(), controller = new AbortController(), reason = { cancel: "after actual resource await" }
  const originalPrepare = seam.prepare, originalRelease = seam.release, originalTransaction = storage.transaction
  let activeTransactions = 0, prepared: Awaited<ReturnType<typeof originalPrepare>> | undefined
  vi.spyOn(storage, "transaction").mockImplementation(<T>(fn: () => T) => originalTransaction(() => { activeTransactions++; try { return fn() } finally { activeTransactions-- } }))
  const cleanup = vi.fn((value: typeof prepared) => originalRelease(value)), bind = vi.fn(() => undefined), accepted = vi.fn(() => { expect(activeTransactions).toBeGreaterThan(0); return undefined })
  seam.prepare = async (...args) => {
    expect(activeTransactions).toBe(0)
    captureCurrentBookWriter(path.join(root, "book")).assertActive()
    prepared = await originalPrepare(...args)
    expect(prepared.resources.frozen).toBe(true)
    started.resolve(); await release.promise
    expect(activeTransactions).toBe(0)
    return prepared
  }
  seam.release = cleanup
  await withBookWriter(path.join(root, "book"), async () => {
    const pending = start({ enablePromptPhases: true, signal: controller.signal, review: seam,
      createPolicy: () => ({ bind, eligibleAi: () => true, accept: accepted, dispose() {} }) })
    await started.promise
    if (abort) controller.abort(reason)
    release.resolve()
    if (abort) {
      await expect(pending).rejects.toBe(reason)
      expect(bind).not.toHaveBeenCalled()
      expect(accepted).not.toHaveBeenCalled()
    } else {
      const operation = await pending
      expect(bind).toHaveBeenCalledOnce()
      expect(operation.dependencies.reviewResources?.screenshotResources).toBe(prepared!.resources)
      const attempt = operation.beginPageAttempt("p1", phaseFactory()); attempt.complete(); publish(operation)
      expect(accepted).toHaveBeenCalledOnce()
      operation.dispose()
    }
    expect(cleanup).toHaveBeenCalledOnce()
    expect(cleanup).toHaveBeenCalledWith(prepared)
    expect(prepared!.resources.frozen).toBe(false)
  })
})

it("bounds stale preparation to two actual pairs and preserves generic error identity", async () => {
  const pairs: unknown[] = [], dispose = vi.fn(), bind = vi.fn((context: Parameters<StoryboardOperationPolicy["bind"]>[0]) => {
    pairs.push(context.admission)
    throw new StoryboardPreparationStaleError("still stale")
  })
  await expect(start({ createPolicy: () => ({ bind, eligibleAi: () => true, accept: () => undefined, dispose }) })).rejects.toBeInstanceOf(StoryboardPreparationStaleError)
  expect(bind).toHaveBeenCalledTimes(2)
  expect(pairs[0]).not.toBe(pairs[1])
  expect(dispose).toHaveBeenCalledTimes(2)
})

it("owns requests while the actual asynchronous preparation runs and rejects outside staging/rechecks", async () => {
  let bound: Parameters<StoryboardOperationPolicy["bind"]>[0] | undefined
  const requests = [{ pageId: "p1", origin: { kind: "stage" as const, scope: "page" as const }, sectionIds: [] as string[] }]
  const pending = start({ requests, createPolicy: () => ({ bind(context) { bound = context; return undefined }, eligibleAi: () => true, accept: () => undefined, dispose() {} }) })
  requests[0].pageId = "outside"; requests[0].sectionIds.push("forged")
  const operation = await pending
  expect(bound!.requests).toEqual([{ pageId: "p1", origin: { kind: "stage", scope: "page" }, sectionIds: [] }])
  expect(operation.publication.work.map(page => page.pageId)).toEqual(["p1"])
  expect(() => operation.publication.recheck(["outside"])).toThrow("Invalid Storyboard publication scope")
  expect(() => operation.publication.assertPageAdmission(["outside"])).toThrow("Invalid Storyboard publication scope")
  expect(() => operation.publication.storage.putNodeData("web-rendering", "outside", generated())).toThrow()
  operation.preparePage("p1"); publish(operation)
  operation.dispose()
})

it("intersects a valid eligible AI subset with the original held section indices", async () => {
  writePrompt("Static prompt")
  const tree = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
  tree.sections.push({ ...structuredClone(tree.sections[0]), sectionId: "p1_sec002" })
  storage.putNodeData("page-sectioning", "p1", tree)
  storage.putNodeData("web-rendering", "p1", WebRenderingOutput.parse({ source: "ai", sections: tree.sections.map((section, sectionIndex) => ({ sectionId: section.sectionId, sectionIndex, sectionType: "text", html: "retained", reasoning: "" })) }))
  await withBookWriter(path.join(root, "book"), async () => {
    const operation = await start({ enablePromptPhases: true, createPolicy: () => ({ bind: () => undefined, eligibleAi: () => ["p1_sec002"], accept: () => undefined, dispose() {} }) })
    const attempt = operation.beginPageAttempt("p1", phaseFactory())
    const sections = [...buildRenderSectionInputs(attempt.input, operation.dependencies.resolveRenderConfig)]
    expect(sections.map(item => [item.section.sectionId, item.sectionInput.sectionIndex])).toEqual([["p1_sec002", 1]])
    expect(() => attempt.phaseModel({ pageId: "p1", sectionId: "p1_sec001", role: "initial" }, {} as LLMModel)).toThrow()
    attempt.phaseModel({ pageId: "p1", sectionId: "p1_sec002", role: "initial" }, {} as LLMModel)
    operation.dispose()
  })
})

it("reprepares when fresh phase work appears after an observed no-work decision", async () => {
  writePrompt("Static prompt")
  storage.putNodeData("web-rendering", "p1", { ...generated("old"), source: "manual" })
  const needsWork = vi.fn(() => {
    if (needsWork.mock.calls.length === 1) { storage.putNodeData("web-rendering", "p1", { ...generated("newly eligible"), source: "ai" }); return false }
    return true
  })
  await withBookWriter(path.join(root, "book"), async () => {
    const operation = await start({ enablePromptPhases: true, needsWork })
    expect(needsWork).toHaveBeenCalledTimes(2)
    expect(operation.publication.work.map(page => page.pageId)).toEqual(["p1"])
    operation.beginPageAttempt("p1", phaseFactory()).complete()
    operation.dispose()
  })
})

it("rolls back policy/external acceptance together, retries the held candidate, and preserves repeat-publication baseline", async () => {
  writePrompt("Static prompt")
  let refuse = true
  const accepted = vi.fn((actual: typeof storage) => { actual.putNodeData("operation-accept-marker", "p1", { accepted: true }); return undefined })
  const reason = new Error("external acceptance refused")
  const operation = await start({ createPolicy: () => ({ bind: () => undefined, eligibleAi: () => true, accept: accepted, dispose() {} }),
    accept() { if (refuse) throw reason; return undefined } })
  operation.preparePage("p1")
  operation.publication.storage.putNodeData("web-rendering", "p1", generated())
  expect(() => operation.publication.publishPage("p1")).toThrow(reason)
  expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
  expect(storage.getLatestNodeData("operation-accept-marker", "p1")).toBeNull()
  refuse = false
  operation.publication.publishPage("p1")
  expect(storage.getLatestNodeData("operation-accept-marker", "p1")!.data).toEqual({ accepted: true })
  const selected = storage.getLatestNodeData("web-rendering", "p1")
  operation.publication.publish()
  expect(storage.getLatestNodeData("web-rendering", "p1")).toEqual(selected)
  expect(accepted).toHaveBeenCalledTimes(2)
  expect(() => operation.publication.publishPage("p1")).toThrow("STORYBOARD_INPUT_CHANGED")
  expect(storage.getLatestNodeData("web-rendering", "p1")).toEqual(selected)
  operation.dispose()
})

it.each(["none", "unsealed", "sealed-abort"])("refuses phase acceptance with %s attempt authority without output or marker writes", async state => {
  writePrompt("Static prompt")
  const signal = new AbortController(), reason = { cancelled: "after final no-evaluation page" }, accept = vi.fn(() => undefined)
  await withBookWriter(path.join(root, "book"), async () => {
    const operation = await start({ enablePromptPhases: true, signal: signal.signal, accept })
    operation.preparePage("p1")
    if (state !== "none") {
      const attempt = operation.beginPageAttempt("p1", phaseFactory())
      if (state === "sealed-abort") { attempt.complete(); attempt.revoke(); signal.abort(reason) }
    }
    operation.publication.storage.putNodeData("web-rendering", "p1", generated())
    let refusal: unknown
    try { operation.publication.publishPage("p1") } catch (error) { refusal = error }
    if (state === "sealed-abort") expect(refusal).toBe(reason)
    else expect(refusal).toMatchObject({ code: "STORYBOARD_INPUT_CHANGED" })
    expect(accept).not.toHaveBeenCalled()
    expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
    operation.dispose()
  })
})

function targetFixed() {
  writePrompt("Static prompt")
  fs.appendFileSync(configPath, "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
}
function positioned(pageId = "p1", width = 40) {
  storage.putNodeData("positioned-text", pageId, { drawItems: [], pageWidth: width, pageHeight: 20, renderWidth: width, renderHeight: 20 })
  storage.putNodeData("image-filtering", pageId, { images: [] })
}
function addPage(pageId: string, pageNumber: number) {
  storage.putExtractedPage({ pageId, pageNumber, text: "Words", positionedText: { drawItems: [], pageWidth: 40, pageHeight: 20, renderWidth: 40, renderHeight: 20 }, images: [],
    pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from(pageId), hash: pageId, width: 40, height: 20, format: "png" } })
  storage.putNodeData("page-sectioning", pageId, PageSectioningOutput.parse({ reasoning: "fixture", sections: [{ sectionId: `${pageId}_sec001`, sectionType: "text", pageNumber,
    isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: `${pageId}_text`, role: "text", text: "Words", isPruned: false }] }] }))
}

it("retains compact fixed-only image evidence and never upgrades it by reacquiring bytes", async () => {
  targetFixed()
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 },
    images: [{ pageId: "p1", imageId: "shared-image", buffer: Buffer.from("fixed pixels"), hash: "fixed", width: 1, height: 1, format: "png" }],
    pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("page pixels"), hash: "fixture", width: 1, height: 1, format: "png" } })
  storage.putNodeData("positioned-text", "p1", { drawItems: [{ kind: "image", imageId: "shared-image", bounds: { x: 0, y: 0, width: 1, height: 1 } }], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 })
  storage.putNodeData("image-filtering", "p1", { images: [{ imageId: "shared-image", isPruned: false }] })
  const reads = vi.spyOn(storage, "getImageBase64"), operation = await start()
  operation.prepareFixedPage("p1"); operation.prepareFixedPage("p1")
  expect(reads.mock.calls.filter(([id]) => id === "shared-image")).toHaveLength(1)
  expect(() => operation.preparePage("p1")).toThrow("observed as a digest")
  expect(reads.mock.calls.filter(([id]) => id === "shared-image")).toHaveLength(1)
  await processFixedLayoutPages(operation.fixedStorage(operation.publication.storage), "/images", ["p1"], { beforePage: id => { operation.prepareFixedPage(id); return true } })
  operation.publication.publishPage("p1")
  expect(storage.getLatestNodeData("web-rendering", "p1")!.data).toMatchObject({ source: "ai" })
  operation.dispose()
})

it("retains the first fixed-preparation image failure after physical repair and releases it for a fresh operation", async () => {
  writePrompt("Static prompt")
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 },
    images: [{ pageId: "p1", imageId: "missing", buffer: Buffer.from("repair bytes"), hash: "repair", width: 1, height: 1, format: "png" }],
    pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("page pixels"), hash: "fixture", width: 1, height: 1, format: "png" } })
  storage.putNodeData("positioned-text", "p1", { drawItems: [{ kind: "image", imageId: "missing", bounds: { x: 0, y: 0, width: 1, height: 1 } }], pageWidth: 40, pageHeight: 20, renderWidth: 40, renderHeight: 20 })
  storage.putNodeData("image-filtering", "p1", { images: [{ imageId: "missing", isPruned: false }] })
  const file = path.join(root, "book", storage.getImageMeta("missing")!.relativePath), bytes = fs.readFileSync(file)
  fs.unlinkSync(file)
  const first = await start(), reads = vi.spyOn(storage, "getImageBase64")
  expect(() => first.prepareFixedPage("p1")).toThrow("STORYBOARD_PAGE_INPUT_MISSING")
  fs.writeFileSync(file, bytes)
  expect(() => first.prepareFixedPage("p1")).toThrow("STORYBOARD_PAGE_INPUT_MISSING")
  expect(reads.mock.calls.filter(([id]) => id === "missing")).toHaveLength(1)
  first.dispose()
  const fresh = await start()
  expect(() => fresh.prepareFixedPage("p1")).not.toThrow()
  expect(reads.mock.calls.filter(([id]) => id === "missing")).toHaveLength(2)
  fresh.dispose()
})

it.each([false, true].flatMap(enabled => [false, true].map(abort => ({ enabled, abort }))))("checks last-page fixed cancellation before acceptance (enabled=$enabled abort=$abort)", async ({ enabled, abort }) => {
  targetFixed(); positioned()
  const controller = new AbortController(), reason = { cancelled: "after fixed staging" }, accept = vi.fn(() => undefined), policyAccept = vi.fn(() => undefined)
  await withBookWriter(path.join(root, "book"), async () => {
    const operation = await start({ enablePromptPhases: enabled, signal: controller.signal, accept, createPolicy: () => ({ bind: () => undefined, eligibleAi: () => true, accept: policyAccept, dispose() {} }) })
    await processFixedLayoutPages(operation.fixedStorage(operation.publication.storage), "/images", ["p1"], { beforePage: id => { operation.prepareFixedPage(id); return true } })
    if (abort) {
      controller.abort(reason)
      let refusal: unknown
      try { operation.publication.publishPage("p1") } catch (error) { refusal = error }
      expect(refusal).toBe(reason)
      expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
      expect(storage.getLatestNodeData("fixed-layout-sectioning", "p1")).toBeNull()
      expect(accept).not.toHaveBeenCalled()
      expect(policyAccept).not.toHaveBeenCalled()
    } else {
      operation.publication.publishPage("p1")
      expect(accept).toHaveBeenCalledOnce()
      expect(policyAccept).toHaveBeenCalledOnce()
      expect(storage.getLatestNodeData("fixed-layout-sectioning", "p1")).not.toBeNull()
    }
    operation.dispose()
  })
})

it("publishes an earlier ordinary fixed page before refusing a later stale page at its actual attempt", async () => {
  targetFixed(); positioned(); addPage("p2", 2); positioned("p2", 80)
  const operation = await start(), accepted: string[] = []
  const staged = vi.spyOn(operation.publication.storage, "putNodeData")
  storage.putNodeData("positioned-text", "p2", { drawItems: [], pageWidth: 90, pageHeight: 20, renderWidth: 90, renderHeight: 20 })
  await expect(processFixedLayoutPages(operation.fixedStorage(operation.publication.storage), "/images", ["p1", "p2"], {
    beforePage: id => { operation.prepareFixedPage(id); return true }, onPage: id => { operation.publication.publishPage(id); accepted.push(id) },
  })).rejects.toMatchObject({ code: "STORYBOARD_INPUT_CHANGED" })
  expect(accepted).toEqual(["p1"])
  expect(staged.mock.calls.filter(([, id]) => id === "p2")).toEqual([])
  expect(staged.mock.calls.filter(([, id]) => id === "p1")).toHaveLength(2)
  expect(WebRenderingOutput.parse(storage.getLatestNodeData("web-rendering", "p1")!.data).sections[0].html).toContain('data-fl-reference-width="90"')
  expect(operation.fixedReferenceWidth()).toBe(90)
  expect(storage.getLatestNodeData("web-rendering", "p2")).toBeNull()
  operation.dispose()
})

it("continues independent fixed work after missing inputs but retains a switched layout atomically", async () => {
  targetFixed(); positioned(); addPage("p2", 2)
  const ordinary = await start(), unavailable: string[] = []
  expect(() => ordinary.prepareFixedPage("p2")).toThrow("STORYBOARD_PAGE_INPUT_MISSING")
  await processFixedLayoutPages(ordinary.fixedStorage(ordinary.publication.storage), "/images", ["p1", "p2"], {
    beforePage: id => { ordinary.prepareFixedPage(id); return true }, onUnavailable: id => unavailable.push(id), onPage: id => ordinary.publication.publishPage(id),
  })
  expect(unavailable).toEqual(["p2"])
  expect(storage.getLatestNodeData("web-rendering", "p1")).not.toBeNull()
  expect(storage.getLatestNodeData("web-rendering", "p2")).toBeNull()
  ordinary.dispose()
  // A new, real switch to reflowable requires both existing active members.
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\n")
  writePrompt("Static prompt")
  const snapshot = observeStoryboardProtection(storage, "book", root, configPath, sources).snapshot
  expect(snapshot.layoutSwitch).toBe(true)
  const consent = { action: "layout-switch" as const, inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: [] }
  const switched = await start({ consent }), before = ["p1", "p2"].map(id => [storage.getLatestNodeData("web-rendering", id), storage.getLatestNodeData("fixed-layout-sectioning", id)])
  switched.preparePage("p1")
  switched.publication.storage.putNodeData("web-rendering", "p1", generated("new layout"))
  switched.publication.publishPage("p1")
  expect(() => switched.publication.assertScope(["p1"])).toThrow("STORYBOARD_PUBLICATION_INCOMPLETE")
  expect(() => switched.publication.publish()).toThrow("STORYBOARD_PUBLICATION_INCOMPLETE")
  expect(["p1", "p2"].map(id => [storage.getLatestNodeData("web-rendering", id), storage.getLatestNodeData("fixed-layout-sectioning", id)])).toEqual(before)
  switched.preparePage("p2")
  switched.publication.storage.putNodeData("web-rendering", "p2", generated("second new layout", "p2"))
  switched.publication.assertScope(["p1", "p2"])
  switched.publication.publish()
  expect(JSON.stringify(storage.getLatestNodeData("web-rendering", "p1")!.data)).toContain("new layout")
  expect(storage.getLatestNodeData("fixed-layout-sectioning", "p1")!.data).toBeNull()
  expect(() => switched.publication.publish()).toThrow("STORYBOARD_PUBLICATION_INCOMPLETE")
  switched.dispose()
})

it("never repairs failed dynamic input by falling back to a later static read", async () => {
  writePrompt('{% assign target = "missing-target" %}{% include target %}')
  const acquireStaticInput = vi.fn(() => { throw new Error("forbidden static fallback") })
  const operation = await start({ acquireStaticInput })
  expect(operation.publication.work.map(item => item.pageId)).toEqual(["p1"])
  let first: unknown
  try { operation.preparePage("p1") } catch (error) { first = error }
  expect(first).toMatchObject({ code: "STORYBOARD_PAGE_INPUT_MISSING" })
  fs.writeFileSync(path.join(versionDir, "missing-target.liquid"), "NOW AVAILABLE")
  expect(() => operation.preparePage("p1")).toThrow(first as Error)
  expect(acquireStaticInput).not.toHaveBeenCalled()
  expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
  operation.dispose()
  const fresh = await start()
  expect(fresh.preparePage("p1").sectioning.sections).toHaveLength(1)
  fresh.dispose()
})

it("uses actual stage, targeted and CLI executable image rules over shared narrow observations", async () => {
  writePrompt("Static prompt")
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 },
    images: ["kept", "pruned"].map(imageId => ({ pageId: "p1", imageId, buffer: Buffer.from(imageId), hash: imageId, width: 1, height: 1, format: "png" as const })),
    pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("page pixels"), hash: "fixture", width: 1, height: 1, format: "png" } })
  storage.putNodeData("image-filtering", "p1", { images: [{ imageId: "kept", isPruned: false }, { imageId: "pruned", isPruned: true }] })
  const acquireStaticInput = vi.fn((context: Parameters<NonNullable<NonNullable<Parameters<typeof start>[0]>["acquireStaticInput"]>>[0]) =>
    readStoryboardRenderPageInput(context.storage, context.label, context.request, { mode: "stage", shared: context.shared }))
  const targeted = await start({ mode: "targeted", acquireStaticInput, createPolicy: () => ({ bind(context) { context.sources.holdPageInput("p1"); return undefined }, eligibleAi: () => true, accept: () => undefined, dispose() {} }) })
  expect([...targeted.preparePage("p1").images.keys()]).toEqual(["kept", "p1_page", "pruned"])
  expect(acquireStaticInput).toHaveBeenCalledOnce()
  targeted.dispose()
  const stage = await start({ mode: "stage" }), cli = await start({ mode: "cli" })
  expect([...stage.preparePage("p1").images.keys()]).toEqual(["kept"])
  expect([...cli.preparePage("p1").images.keys()]).toEqual(["kept"])
  stage.dispose(); cli.dispose()
  storage.putNodeData("image-filtering", "p1", null)
  const missing = await start({ mode: "cli" })
  expect(() => missing.preparePage("p1")).toThrow("STORYBOARD_PAGE_INPUT_MISSING")
  missing.dispose()
})

it.each(["positioned-text", "image-filtering"])("classifies a real malformed selected %s row as page-local missing fixed input and continues the neighbor", async node => {
  targetFixed(); positioned(); addPage("p2", 2); positioned("p2", 80)
  const db = new Database(path.join(root, "book", "book.db"))
  try { db.run("UPDATE node_data SET data=? WHERE node=? AND item_id=?", ["{malformed", node, "p2"]) } finally { db.close() }
  const operation = await start(), unavailable: string[] = []
  expect(() => operation.prepareFixedPage("p2")).toThrow("STORYBOARD_PAGE_INPUT_MISSING")
  await processFixedLayoutPages(operation.fixedStorage(operation.publication.storage), "/images", ["p1", "p2"], {
    beforePage: id => { operation.prepareFixedPage(id); return true }, onUnavailable: id => unavailable.push(id), onPage: id => operation.publication.publishPage(id),
  })
  expect(unavailable).toEqual(["p2"])
  expect(storage.getLatestNodeData("web-rendering", "p1")).not.toBeNull()
  expect(storage.getLatestNodeData("web-rendering", "p2")).toBeNull()
  operation.dispose()
})

it("exhausts actual resource and source cleanup despite multiple cleanup failures, then refuses every operation accessor", async () => {
  enableReview()
  const { seam } = await realReview(), firstFailure = new Error("first policy cleanup"), laterFailure = new Error("later resource cleanup")
  let bound: Parameters<StoryboardOperationPolicy["bind"]>[0] | undefined
  const originalRelease = seam.release, release = vi.fn((prepared: Parameters<typeof originalRelease>[0]) => { originalRelease(prepared); throw laterFailure })
  seam.release = release
  await withBookWriter(path.join(root, "book"), async () => {
    const operation = await start({ enablePromptPhases: true, review: seam, createPolicy: () => ({
      bind(context) { bound = context; context.sources.holdPageInput("p1"); return undefined }, eligibleAi: () => true, accept: () => undefined,
      dispose() { throw firstFailure },
    }) })
    const witness = bound!.imageWitnesses.forPage("p1"), fixed = operation.fixedStorage(storage), resources = operation.dependencies.reviewResources!.screenshotResources
    operation.beginPageAttempt("p1", phaseFactory())
    expect(() => operation.dispose()).toThrow(firstFailure)
    expect(release).toHaveBeenCalledOnce()
    expect(resources.frozen).toBe(false)
    expect(() => witness.page("p1")).toThrow("released")
    expect(() => bound!.sources.holdPageInput("p1")).toThrow("released")
    expect(() => fixed.getPages()).toThrow("released")
    for (const read of [() => operation.dependencies, () => operation.language, () => operation.preparePage("p1"), () => operation.fixedStorage(storage),
      () => operation.fixedReferenceWidth(), () => operation.prepareFixedPage("p1"), () => operation.forgetDecodedCurrent("p1")]) expect(read).toThrow("unavailable")
    operation.dispose()
    expect(release).toHaveBeenCalledOnce()
    captureCurrentBookWriter(path.join(root, "book")).assertActive()
  })
})

it.each(["outside", "duplicate", "async"])("forwards invalid %s requests to the real protected preparation before policy binding", async kind => {
  const request = { pageId: "p1", origin: { kind: "stage" as const, scope: "page" as const }, sectionIds: [] }
  const bind = vi.fn(() => undefined), dispose = vi.fn()
  const requests = kind === "outside" ? [{ ...request, pageId: "outside" }] : kind === "duplicate" ? [request, request]
    : (() => Promise.resolve([request])) as unknown as NonNullable<Parameters<typeof start>[0]>["requests"]
  await expect(start({ requests, createPolicy: () => ({ bind, eligibleAi: () => true, accept: () => undefined, dispose }) })).rejects.toThrow()
  expect(bind).not.toHaveBeenCalled()
  expect(dispose).toHaveBeenCalledOnce()
  expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
})

it("retains the operation's original global admission timecut across a real stale preparation retry", async () => {
  fs.rmSync(path.join(root, "book", "prompts"), { recursive: true, force: true })
  const globalRoot = path.join(root, "global"), dir = path.join(globalRoot, ".versions", "web_generation_html")
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, ".current"), "selected.liquid")
  fs.writeFileSync(path.join(dir, "selected.liquid"), '{% chat role: "user" %}{% include section_id %}{% endchat %}')
  fs.writeFileSync(path.join(dir, "p1_sec001.liquid"), "ORIGINAL INITIAL")
  fs.appendFileSync(configPath, "default_render_strategy: activity\nrender_strategies:\n  activity:\n    render_type: activity\n    config:\n      prompt: web_generation_html\n      answer_prompt: web_generation_html\n")
  const base = Date.now(), file = path.join(dir, "late.liquid")
  await withBookWriter(path.join(root, "book"), async () => {
    let clock = base + 5000
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock)
    const bind = vi.fn(() => {
      if (bind.mock.calls.length === 1) {
        fs.writeFileSync(file, "LATE GLOBAL")
        fs.utimesSync(file, new Date(base + 7000), new Date(base + 7000))
        clock = base + 20000
        throw new StoryboardPreparationStaleError("retry with same original cut")
      }
      return undefined
    })
    const operation = await start({ enablePromptPhases: true, inputSources: { ...sources, promptsDir: globalRoot },
      createPolicy: () => ({ bind, eligibleAi: () => true, accept: () => undefined, dispose() {} }) })
    expect(bind).toHaveBeenCalledTimes(2)
    const attempt = operation.beginPageAttempt("p1", phaseFactory()), model = attempt.phaseModel({ pageId: "p1", sectionId: "p1_sec001", role: "answer" }, {} as LLMModel)
    await expect(model.renderPrompt("web_generation_html", { section_id: "late" })).rejects.toMatchObject({ code: "STORYBOARD_INPUT_CHANGED", details: { kind: "global-prompt-ambiguous", promptName: ".versions/web_generation_html/late.liquid" } })
    operation.dispose()
    // Fresh admission at the later deterministic clock is a valid positive;
    // this is not a claim about every platform's timestamp precision.
    const fresh = await start({ enablePromptPhases: true, inputSources: { ...sources, promptsDir: globalRoot } })
    const next = fresh.beginPageAttempt("p1", phaseFactory())
    expect(JSON.stringify(await next.phaseModel({ pageId: "p1", sectionId: "p1_sec001", role: "answer" }, model).renderPrompt("web_generation_html", { section_id: "late" }))).toContain("LATE GLOBAL")
    fresh.dispose(); now.mockRestore()
  })
})

it("refuses fixed acceptance after the original writer expires even inside a newly acquired writer", async () => {
  targetFixed(); positioned()
  const accept = vi.fn(() => undefined)
  let operation!: Awaited<ReturnType<typeof start>>
  await withBookWriter(path.join(root, "book"), async () => {
    operation = await start({ enablePromptPhases: true, accept })
    await processFixedLayoutPages(operation.fixedStorage(operation.publication.storage), "/images", ["p1"], { beforePage: id => { operation.prepareFixedPage(id); return true } })
  })
  await withBookWriter(path.join(root, "book"), async () => {
    expect(() => operation.publication.publishPage("p1")).toThrow(/BOOK_BUSY/)
    expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
    expect(storage.getLatestNodeData("fixed-layout-sectioning", "p1")).toBeNull()
    expect(accept).not.toHaveBeenCalled()
    operation.dispose()
  })
})

it.each(["native", "custom", "value"])("observes invalid %s external acceptance inside the operation wrapper without committing output", async kind => {
  writePrompt("Static prompt")
  const observed = vi.fn(), invalid = () => kind === "native" ? Promise.reject(new Error("async external accept"))
    : kind === "custom" ? { then(_resolve: unknown, reject: (error: Error) => void) { observed(); reject(new Error("custom external accept")) } } : true
  const operation = await start({ accept: invalid as unknown as NonNullable<NonNullable<Parameters<typeof start>[0]>["accept"]> })
  operation.preparePage("p1")
  operation.publication.storage.putNodeData("web-rendering", "p1", generated())
  expect(() => operation.publication.publishPage("p1")).toThrow("synchronous")
  expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
  await Promise.resolve(); await Promise.resolve()
  if (kind === "custom") expect(observed).toHaveBeenCalledOnce()
  operation.dispose()
})

it("owns valid request arrays and nested origins before an awaited font preparation", async () => {
  writePrompt("Static prompt"); addPage("p2", 2)
  const snapshot = observeStoryboardProtection(storage, "book", root, configPath, sources).snapshot
  const requestFor = (pageId: string, userInstruction: string) => ({ pageId, origin: { kind: "page-rerender" as const, scope: "page" as const, userInstruction }, sectionIds: [] as string[],
    consent: StoryboardConsent.parse({ action: "stage", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => page.pageId === pageId), sectionIds: [] }) })
  const original = requestFor("p1", "original"), alternate = requestFor("p2", "alternate")
  const positive = await start({ requests: [alternate] })
  expect(positive.publication.work.map(item => item.pageId)).toEqual(["p2"])
  positive.dispose()
  const entered = gate<void>(), release = gate<void>(), requests = [original]
  const options = { storage, label: "book", booksDir: root, configPath, inputSources: sources, requests,
    prepareFonts: async () => { entered.resolve(); await release.promise } }
  const pending = prepareAndAdmitStoryboardOperation(options)
  await entered.promise
  Object.assign(original, structuredClone(alternate)); requests.splice(0, 1, structuredClone(alternate))
  release.resolve()
  const operation = await pending
  expect(operation.publication.work.map(item => item.pageId)).toEqual(["p1"])
  expect(operation.preparePage("p1").userPrompt).toBe("original")
  operation.dispose()
})

it("owns nested selected consent and evaluated closures before font preparation awaits", async () => {
  addPage("p2", 2)
  for (const id of ["p1", "p2"]) storage.putNodeData("web-rendering", id, { ...generated("protected", id), source: "manual" })
  const snapshot = observeStoryboardProtection(storage, "book", root, configPath, sources).snapshot
  const consentFor = async (pageId: string) => {
    const priorConsent = StoryboardConsent.parse({ action: "stage", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => page.pageId === pageId), sectionIds: [] })
    const preview = await prepareStoryboardContextEvidence(storage, "book", root, configPath, sources, { intent: { kind: "stage", priorConsent } })
    return StoryboardConsent.parse({ ...priorConsent, contextClosures: preview.snapshot.contextClosures })
  }
  const consent = await consentFor("p1"), alternate = await consentFor("p2"), originalClosures = structuredClone(consent.contextClosures)
  expect(consent.contextClosures).toHaveLength(1)
  expect(alternate.contextClosures).toHaveLength(1)
  const positive = await start({ consent: alternate })
  expect(positive.publication.work.map(item => item.pageId)).toEqual(["p2"])
  positive.dispose()
  const entered = gate<void>(), release = gate<void>()
  const options = { storage, label: "book", booksDir: root, configPath, inputSources: sources, consent,
    prepareFonts: async () => { entered.resolve(); await release.promise } }
  const pending = prepareAndAdmitStoryboardOperation(options)
  await entered.promise
  Object.assign(consent.pages[0], structuredClone(alternate.pages[0]))
  Object.assign(consent.contextClosures![0], structuredClone(alternate.contextClosures![0]))
  release.resolve()
  const operation = await pending
  expect(operation.publication.work.map(item => item.pageId)).toEqual(["p1"])
  expect(operation.publication.admission.snapshot.contextClosures).toEqual(originalClosures)
  operation.dispose()
})

it("retains a request callback's entry identity without invoking it before font preparation", async () => {
  writePrompt("Static prompt"); addPage("p2", 2)
  const request = (pageId: string) => ({ pageId, origin: { kind: "stage" as const, scope: "page" as const }, sectionIds: [] })
  const original = vi.fn(() => [request("p1")]), alternate = vi.fn(() => [request("p2")]), entered = gate<void>(), release = gate<void>()
  const options = { storage, label: "book", booksDir: root, configPath, inputSources: sources, requests: original,
    prepareFonts: async () => { entered.resolve(); await release.promise } }
  const pending = prepareAndAdmitStoryboardOperation(options)
  await entered.promise
  expect(original).not.toHaveBeenCalled(); expect(alternate).not.toHaveBeenCalled()
  options.requests = alternate
  release.resolve()
  const operation = await pending
  expect(operation.publication.work.map(item => item.pageId)).toEqual(["p1"])
  expect(original).toHaveBeenCalledOnce(); expect(alternate).not.toHaveBeenCalled()
  operation.dispose()
})

it("caches the identical executable-supplement failure after successful narrow raw acquisition", async () => {
  writePrompt("Static prompt")
  const raw = vi.fn((context: Parameters<NonNullable<NonNullable<Parameters<typeof start>[0]>["acquireStaticInput"]>>[0]) =>
    readStoryboardRenderPageInput(context.storage, context.label, context.request, { mode: "stage", shared: context.shared }))
  const operation = await start({ mode: "cli", acquireStaticInput: raw, createPolicy: () => ({
    bind(context) { context.sources.holdPageInput("p1"); return undefined }, eligibleAi: () => true, accept: () => undefined, dispose() {},
  }) })
  expect(raw).toHaveBeenCalledOnce()
  let first: unknown, second: unknown
  try { operation.preparePage("p1") } catch (error) { first = error }
  try { operation.preparePage("p1") } catch (error) { second = error }
  expect(first).toMatchObject({ code: "STORYBOARD_PAGE_INPUT_MISSING" })
  expect(second).toBe(first)
  expect(raw).toHaveBeenCalledOnce()
  expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
  operation.dispose()
  storage.putNodeData("image-filtering", "p1", { images: [] })
  const fresh = await start({ mode: "cli", acquireStaticInput: raw })
  expect(fresh.preparePage("p1").sectioning.sections).toHaveLength(1)
  fresh.dispose()
})

it("reprepares once after real review validation detects changed held bundle evidence", async () => {
  enableReview()
  const { workspace, seam } = await realReview(), originalPrepare = seam.prepare, originalValidate = seam.validate, originalRelease = seam.release
  const handles: Awaited<ReturnType<typeof originalPrepare>>[] = [], validate = vi.fn(originalValidate), release = vi.fn(originalRelease)
  seam.prepare = async (...args) => {
    const prepared = await originalPrepare(...args)
    handles.push(prepared)
    if (handles.length === 1) fs.appendFileSync(workspace.files.bundle, '\nconst changedAfterFirstCapture = "new";\n')
    return prepared
  }
  seam.validate = validate; seam.release = release
  const bind = vi.fn(() => undefined), dispose = vi.fn(), createPolicy = vi.fn(() => ({ bind, eligibleAi: () => true, accept: () => undefined, dispose }))
  await withBookWriter(path.join(root, "book"), async () => {
    const operation = await start({ enablePromptPhases: true, review: seam, createPolicy })
    expect(handles).toHaveLength(2)
    expect(validate).toHaveBeenCalledTimes(2)
    expect(validate.mock.results[0]).toMatchObject({ type: "throw", value: { reason: "changed", reprepare: true } })
    expect(createPolicy).toHaveBeenCalledTimes(2)
    expect(bind).toHaveBeenCalledOnce()
    expect(dispose).toHaveBeenCalledOnce()
    expect(release).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenNthCalledWith(1, handles[0])
    expect(handles[0].resources.frozen).toBe(false)
    expect(handles[1].resources.frozen).toBe(true)
    expect(operation.dependencies.reviewResources!.screenshotResources).toBe(handles[1].resources)
    operation.dispose()
    expect(release).toHaveBeenNthCalledWith(2, handles[1])
    expect(handles[1].resources.frozen).toBe(false)
  })
})


it("review decision excludes fixed books even with an enabled mapped review strategy", () => {
  const config = AppConfig.parse({ structure_types: {}, role_types: {}, default_render_strategy: "fixed",
    section_render_strategies: { text: "review" }, render_strategies: {
      fixed: { render_type: "fixed_layout" }, review: { render_type: "llm", config: { visual_refinement: { enabled: true } } },
    } })
  expect(storyboardReviewsScreenshots(config)).toBe(false)
  expect(storyboardReviewsScreenshots(AppConfig.parse({ ...config, default_render_strategy: "review" }))).toBe(true)
})

it.each([false, true])("review decision recognizes activity-only enabled=%s without an enabled LLM fallback", enabled => {
  const config = AppConfig.parse({ structure_types: {}, role_types: {}, default_render_strategy: "plain",
    section_render_strategies: { activity: "exercise" }, render_strategies: {
      plain: { render_type: "template", config: { template: "plain" } },
      exercise: { render_type: "activity", config: { visual_refinement: { enabled } } },
    } })
  expect(storyboardReviewsScreenshots(config)).toBe(enabled)
})

it("retries the review-only stale-work guard without phase or font preparation masking", async () => {
  enableReview()
  storage.putNodeData("web-rendering", "p1", { ...generated("protected"), source: "manual" })
  const { seam } = await realReview(), prepare = vi.fn(seam.prepare), release = vi.fn(seam.release)
  const needsWork = vi.fn(() => {
    if (needsWork.mock.calls.length === 1) {
      storage.putNodeData("web-rendering", "p1", { ...generated("eligible"), source: "ai" })
      return false
    }
    return true
  })
  const operation = await start({ review: { ...seam, prepare, release }, needsWork })
  expect(needsWork).toHaveBeenCalledTimes(2)
  expect(operation.publication.work.map(page => page.pageId)).toEqual(["p1"])
  expect(prepare).toHaveBeenCalledOnce()
  expect(operation.dependencies.reviewResources?.screenshotResources).toBe((await prepare.mock.results[0].value).resources)
  operation.dispose()
  expect(release.mock.calls.filter(([value]) => value !== undefined)).toHaveLength(1)
})

it("retries the font-only stale-work guard after a protected observation becomes actual AI work", async () => {
  writePrompt("Static prompt")
  storage.putNodeData("web-rendering", "p1", { ...generated("protected"), source: "manual" })
  const needsWork = vi.fn(() => {
    if (needsWork.mock.calls.length === 1) {
      storage.putNodeData("web-rendering", "p1", { ...generated("eligible"), source: "ai" })
      return false
    }
    return true
  })
  const prepareFonts = vi.fn(async () => undefined)
  const operation = await start({ needsWork, prepareFonts })
  expect(needsWork).toHaveBeenCalledTimes(2)
  expect(prepareFonts).toHaveBeenCalledOnce()
  expect(operation.publication.work.map(page => page.pageId)).toEqual(["p1"])
  operation.dispose()
})


it("render dependencies require complete evidence, a live handle, and a descriptor to enable review", async () => {
  enableReview()
  const { seam } = await realReview()
  const operation = await start(), captured = operation.publication.captured
  const descriptor = seam.readDescriptor(seam.source, seam.budget)
  expect(descriptor.complete).toBe(true)
  const prepared = await seam.prepare(seam.source, descriptor, { contentStagingDir: seam.contentStagingDir })
  try {
    const live = createStoryboardRenderDependencies(captured, { descriptor, resources: prepared.resources })
    expect(live.reviewResources?.screenshotResources).toBe(prepared.resources)
    expect(live.resolveRenderConfig("text").visualRefinement?.enabled).toBe(true)
    expect(createStoryboardRenderDependencies(captured).resolveRenderConfig("text").visualRefinement).toBeUndefined()
    const incomplete = ReviewDescriptor.parse({ ...descriptor, complete: false, digest: null, gaps: ["Required resource could not be inspected"] })
    expect(incomplete.complete).toBe(false)
    expect(incomplete.digest).toBeNull()
    expect(() => createStoryboardRenderDependencies(captured, { descriptor: incomplete, resources: prepared.resources })).toThrow("incomplete")
    seam.release(prepared)
    expect(() => createStoryboardRenderDependencies(captured, { descriptor, resources: prepared.resources })).toThrow()
  } finally { seam.release(prepared); operation.dispose() }
})

it.each([false, true])("handles actual fixed processor operational image-filtering failure=%s without missing continuation", async injectedFailure => {
  targetFixed(); positioned()
  const get = storage.getLatestNodeData, reason = new Error("operational classification read failed")
  let fail = false
  vi.spyOn(storage, "getLatestNodeData").mockImplementation((node, id) => {
    if (fail && node === "image-filtering" && id === "p1") throw reason
    return get(node, id)
  })
  const operation = await start()
  // Valid geometry is observed before the independent operational failure.
  expect(operation.fixedStorage(operation.publication.storage).getLatestNodeData("positioned-text", "p1")?.data).toMatchObject({ pageWidth: 40 })
  fail = injectedFailure
  const unavailable = vi.fn(), published = vi.fn()
  try {
    if (injectedFailure) {
      let failure: unknown
      try { operation.prepareFixedPage("p1") } catch (error) { failure = error }
      expect(Object.is(failure, reason)).toBe(true)
    }
    else expect(() => operation.prepareFixedPage("p1")).not.toThrow()
    const processing = processFixedLayoutPages(operation.fixedStorage(operation.publication.storage), "/images", ["p1"], {
      beforePage: id => { operation.prepareFixedPage(id); return true }, onUnavailable: unavailable, onPage: published,
    })
    if (injectedFailure) { await expect(processing).rejects.toBe(reason); expect(published).not.toHaveBeenCalled() }
    else { await processing; expect(published).toHaveBeenCalledOnce() }
    expect(unavailable).not.toHaveBeenCalled()
    expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
  } finally { operation.dispose() }
})

it.each(["observer", "policy", "both"] as const)("kept protected/no-content work needs no review descriptor with %s hooks", async hooks => {
  enableReview()
  storage.putNodeData("web-rendering", "p1", { ...generated("retained manual"), source: "manual" })
  for (const [pageId, pageNumber] of [["unknown", 2], ["empty", 3]] as const) {
    storage.putExtractedPage({ pageId, pageNumber, text: "Words", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [], pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from(pageId), hash: pageId, width: 1, height: 1, format: "png" } })
    storage.putNodeData("page-sectioning", pageId, PageSectioningOutput.parse({ reasoning: "fixture", sections: pageId === "empty" ? [] : [{ sectionId: `${pageId}_sec001`, sectionType: "text", pageNumber, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: `${pageId}_text`, role: "text", text: "Words", isPruned: false }] }] }))
    storage.putNodeData("web-rendering", pageId, pageId === "empty" ? { sections: [] } : generated("retained unknown", pageId))
  }
  const before = ["p1", "unknown", "empty"].map(pageId => storage.getAllNodeVersions("web-rendering", pageId))
  const workspace = createWorkspace(path.join(root, "application")), missing = new Error("No process application context is available")
  const readDescriptor = vi.fn(() => { throw missing }), prepare = vi.fn(async () => { throw missing }), validate = vi.fn(), release = vi.fn(releasePreparedReviewResources)
  const needsWork = vi.fn(() => false), bind = vi.fn(() => undefined), eligibleAi = vi.fn(() => false)
  const image = vi.spyOn(storage, "getPageImageBase64")
  const operation = await start({ review: { source: workspace.source, budget: REVIEW_READ_BUDGET_CEILING, contentStagingDir: path.join(root, "book", ".cache", "review"), readDescriptor, prepare, validate, release },
    ...(hooks !== "policy" ? { needsWork } : {}), ...(hooks !== "observer" ? { createPolicy: () => ({ bind, eligibleAi, accept: () => undefined, dispose() {} }) } : {}) })
  expect(operation.publication.work).toEqual([])
  expect(readDescriptor).not.toHaveBeenCalled(); expect(prepare).not.toHaveBeenCalled(); expect(validate).not.toHaveBeenCalled()
  expect(eligibleAi).not.toHaveBeenCalled(); expect(image).not.toHaveBeenCalled()
  expect(needsWork).toHaveBeenCalledTimes(hooks === "policy" ? 0 : 1)
  operation.dispose()
  expect(release.mock.calls.every(([prepared]) => prepared === undefined)).toBe(true)
  expect(["p1", "unknown", "empty"].map(pageId => storage.getAllNodeVersions("web-rendering", pageId))).toEqual(before)
})

it("observes real review evidence for eligible current AI before reuse narrows work to zero", async () => {
  enableReview()
  storage.putNodeData("web-rendering", "p1", { ...generated("current AI"), source: "ai" })
  const { seam } = await realReview(), readDescriptor = vi.fn(seam.readDescriptor), prepare = vi.fn(seam.prepare), validate = vi.fn(seam.validate)
  const needsWork = vi.fn((_observation: unknown, descriptor?: unknown) => { expect(ReviewDescriptor.parse(descriptor).complete).toBe(true); return false })
  const eligibleAi = vi.fn(() => false), bind = vi.fn(() => undefined)
  const operation = await start({ review: { ...seam, readDescriptor, prepare, validate }, needsWork,
    createPolicy: () => ({ bind, eligibleAi, accept: () => undefined, dispose() {} }) })
  expect(needsWork).toHaveBeenCalledOnce(); expect(readDescriptor).toHaveBeenCalledTimes(2)
  expect(needsWork.mock.calls[0][1]).toBe(readDescriptor.mock.results[0].value)
  expect(operation.dependencies.reviewDescriptor).toBe(readDescriptor.mock.results[1].value)
  expect(eligibleAi).toHaveBeenCalledOnce(); expect(bind).toHaveBeenCalledOnce()
  expect(operation.publication.work).toEqual([]); expect(prepare).not.toHaveBeenCalled(); expect(validate).not.toHaveBeenCalled()
  operation.dispose()
})

it.each(["selected", "missing", "layout", "targeted"] as const)("preservation-eligible %s work still requires and prepares real review resources", async kind => {
  enableReview()
  let consent: ReturnType<typeof StoryboardConsent.parse> | undefined
  let requests: Parameters<typeof prepareAndAdmitStoryboardOperation>[0]["requests"]
  if (kind === "selected" || kind === "targeted") storage.putNodeData("web-rendering", "p1", { ...generated("manual"), source: "manual" })
  if (kind === "layout") {
    const tree = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
    const version = storage.putNodeData("fixed-layout-sectioning", "p1", { ...tree, sections: tree.sections.map(section => ({ ...section, sectionType: "fixed-layout-page", viewport: { width: 1, height: 1 }, placement: {} })) })
    storage.putNodeData("web-rendering", "p1", { source: "ai", renderTreeVersion: version, sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "fixed-layout-page", reasoning: "retained fixed", html: "Old fixed" }] })
  }
  if (kind !== "missing") {
    const snapshot = observeStoryboardProtection(storage, "book", root, configPath, sources).snapshot
    expect(snapshot.layoutSwitch).toBe(kind === "layout")
    consent = StoryboardConsent.parse({ action: kind === "layout" ? "layout-switch" : kind === "targeted" ? "section" : "stage", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: kind === "targeted" ? ["p1_sec001"] : [] })
    if (kind === "targeted") requests = [{ pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["p1_sec001"], consent }]
  }
  const { seam } = await realReview(), missing = new Error("Review context is unavailable"), missingRead = vi.fn(() => { throw missing }), unavailablePrepare = vi.fn(seam.prepare)
  const needsWork = vi.fn(() => true), before = storage.getAllNodeVersions("web-rendering", "p1")
  const options = { consent: kind === "targeted" ? undefined : consent, requests, ...(kind === "targeted" ? { mode: "targeted" as const } : {}), needsWork }
  await expect(start({ ...options, review: { ...seam, readDescriptor: missingRead, prepare: unavailablePrepare } })).rejects.toBe(missing)
  expect(missingRead).toHaveBeenCalledOnce(); expect(unavailablePrepare).not.toHaveBeenCalled()
  const readDescriptor = vi.fn(seam.readDescriptor), prepare = vi.fn(seam.prepare), validate = vi.fn(seam.validate)
  needsWork.mockClear()
  const operation = await start({ ...options, review: { ...seam, readDescriptor, prepare, validate } })
  expect(operation.publication.work.map(page => page.pageId)).toEqual(["p1"])
  expect(needsWork).toHaveBeenCalledTimes(kind === "targeted" ? 0 : 1)
  expect(readDescriptor).toHaveBeenCalledTimes(kind === "targeted" ? 2 : 3)
  expect(prepare).toHaveBeenCalledOnce(); expect(validate).toHaveBeenCalledOnce()
  const held = await prepare.mock.results[0].value
  expect(operation.dependencies.reviewResources?.screenshotResources).toBe(held.resources)
  operation.dispose(); expect(held.resources.frozen).toBe(false)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it("does not read an observation descriptor or invoke an explicit request callback before real preparation", async () => {
  enableReview()
  storage.putNodeData("web-rendering", "p1", { ...generated("manual"), source: "manual" })
  const snapshot = observeStoryboardProtection(storage, "book", root, configPath, sources).snapshot
  const consent = StoryboardConsent.parse({ action: "section", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: ["p1_sec001"] })
  const { seam } = await realReview(), readDescriptor = vi.fn(seam.readDescriptor), prepare = vi.fn(seam.prepare)
  const requests = vi.fn(() => {
    expect(prepare).toHaveBeenCalledOnce()
    return [{ pageId: "p1", origin: { kind: "section-rerender" as const, scope: "section" as const }, sectionIds: ["p1_sec001"], consent }]
  })
  const needsWork = vi.fn(() => { throw new Error("Explicit requests bypass observation planning") })
  const operation = await start({ requests, needsWork, review: { ...seam, readDescriptor, prepare } })
  expect(needsWork).not.toHaveBeenCalled(); expect(requests).toHaveBeenCalledOnce()
  expect(readDescriptor).toHaveBeenCalledTimes(2); expect(prepare).toHaveBeenCalledOnce()
  expect(operation.publication.work.map(page => page.pageId)).toEqual(["p1"])
  operation.dispose()
})

it("uses the resolved empty request scope rather than callback presence for final review evidence", async () => {
  writePrompt("Static prompt")
  storage.putNodeData("web-rendering", "p1", { ...generated("current AI"), source: "ai" })
  const workspace = createWorkspace(path.join(root, "application")), readDescriptor = vi.fn(() => { throw new Error("No context required for empty resolved scope") })
  const prepare = vi.fn(async () => { throw new Error("No work to materialize") }), validate = vi.fn(), requests = vi.fn(() => [])
  const prepareFonts = vi.fn(async () => { enableReview() })
  const before = storage.getAllNodeVersions("web-rendering", "p1")
  const operation = await start({ requests, prepareFonts,
    review: { source: workspace.source, budget: REVIEW_READ_BUDGET_CEILING, contentStagingDir: root, readDescriptor, prepare, validate, release: releasePreparedReviewResources },
    createPolicy: () => ({ bind: () => undefined, eligibleAi: () => false, accept: () => undefined, dispose() {} }) })
  expect(requests).toHaveBeenCalledOnce(); expect(prepareFonts).toHaveBeenCalledOnce()
  expect(operation.publication.captured.config.render_strategies?.page.config?.visual_refinement?.enabled).toBe(true)
  expect(operation.publication.work).toEqual([])
  expect(readDescriptor).not.toHaveBeenCalled(); expect(prepare).not.toHaveBeenCalled(); expect(validate).not.toHaveBeenCalled()
  operation.dispose()
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})
