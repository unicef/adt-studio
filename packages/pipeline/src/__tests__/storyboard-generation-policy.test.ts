import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, writeSectioningLifecycle, withBookWriter } from "@adt/storage"
import { REVIEW_READ_BUDGET_CEILING, STORYBOARD_GENERATION_EVIDENCE_NODE, StoryboardGenerationEvidence, StoryboardConsent, ACCEPTED_LLM_CACHE_NODE, PageSectioningOutput, WebRenderingOutput, webRenderingLLMSchema, type StoryboardRenderRequest } from "@adt/types"
import { createLLMModel, createProviderRegistry, type StructuredTextResult } from "@adt/llm"
import { z } from "zod"
import { observeStoryboardProtection, readStoryboardProtection } from "../storyboard-admission.js"
import { createStoryboardGenerationRun, readStoryboardGenerationPlan, StoryboardGenerationBindingError } from "../storyboard-generation-run.js"
import { captureReflowableStoryboardInputs } from "../storyboard-generation-inputs.js"
import { prepareAndAdmitStoryboardGeneration } from "../storyboard-generation-policy.js"
import { readStoryboardGenerationEvidence } from "../storyboard-generation-state.js"
import { createReviewApplicationContext, defaultReviewResourceSource, readStoryboardReviewDescriptor,
  prepareStoryboardReviewResources, releasePreparedReviewResources, validatePreparedReviewResources } from "../storyboard-review-resources.js"
import type { StoryboardReviewSeam } from "../storyboard-review-seam.js"
import { preparedStoryboardPageFailure } from "../storyboard-context-preparation.js"
import { processFixedLayoutPages } from "../fixed-layout-rendering.js"
import { inputSignature } from "../output-freshness.js"

let root: string, configPath: string, promptsDir: string, storage: ReturnType<typeof createBookStorage>
const credentials = { openai: { apiKey: "fixture-never-sent" } }
const source = () => ({ promptsDir, resolveStyleguide: () => undefined })
const options = () => ({ storage, label: "book", booksDir: root, configPath, credentials })
const observe = () => observeStoryboardProtection(storage, "book", root, configPath, source())
const output = (html = "old") => WebRenderingOutput.parse({ source: "ai", sections: [1, 2].map(n => ({
  sectionId: `s${n}`, sectionIndex: n - 1, sectionType: "text", reasoning: "fixture", html: `<p>${html}${n}</p>`,
})) })
const sectioning = () => PageSectioningOutput.parse({ reasoning: "fixture", sections: [1, 2].map(n => ({
  sectionId: `s${n}`, sectionType: "text", pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black",
  nodes: [{ nodeId: `t${n}`, role: "text", text: `Text${n}`, isPruned: false }],
})) })
const bind = () => { const run = createStoryboardGenerationRun(options()), pair = observe(); run.bind(pair); return { run, pair } }
const seed = () => {
  const { run } = bind()
  try { run.prepare("p1"); storage.transaction(() => run.accept(storage, { pageId: "p1", renderingVersion: 1, sectionIds: ["s1", "s2"], contentChanged: false })) }
  finally { run.discard() }
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "reuse-policy-")); configPath = path.join(root, "config.yaml"); promptsDir = path.join(root, "prompts")
  fs.mkdirSync(promptsDir)
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), '{% chat role: "user" %}Render {{ section_id }}{% endchat %}')
  fs.writeFileSync(configPath, "role_types: {}\nstructure_types: {}\ndefault_model: openai:gpt-4o\ndefault_render_strategy: llm\nrender_strategies:\n  llm:\n    render_type: llm\n    config:\n      prompt: render\n")
  storage = createBookStorage("book", root)
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Text", images: [],
    positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 },
    pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "pixels", width: 1, height: 1, format: "png" } })
  storage.putNodeData("page-sectioning", "p1", sectioning()); storage.putNodeData("web-rendering", "p1", output())
  writeSectioningLifecycle(path.join(root, "book"), "page", true)
})
afterEach(() => { vi.restoreAllMocks(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })

it("requires the original admission identity and terminally refuses all execution entrypoints", () => {
  const run = createStoryboardGenerationRun(options()), pair = observe()
  for (const use of [() => run.prepare("p1"), () => run.dependencies, () => run.fixedStorage(storage)]) expect(use).toThrow(StoryboardGenerationBindingError)
  run.bind(pair); run.bind(pair)
  expect(run.prepare("p1").captured.kind).toBe("reflowable")
  expect(() => run.bind({ snapshot: pair.snapshot, captured: pair.captured })).toThrow("different admission")
  run.discard(); run.discard()
  for (const use of [() => run.prepare("p1"), () => run.dependencies, () => run.bind(pair), () => run.eligibleAi(pair.snapshot.pages[0], pair)]) expect(use).toThrow("disposed")
})

it("owns nested requests and refuses conflicting or late request rebinding", () => {
  const run = createStoryboardGenerationRun(options()), pair = observe()
  const request: StoryboardRenderRequest = { pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["s1"] }
  run.bind(pair, [request]); request.sectionIds[0] = "s2"
  expect(run.prepare("p1").freshSectionId).toBe("s1")
  expect(() => run.bind(pair, [request])).toThrow("different rendering requests")
  run.discard()
  const late = createStoryboardGenerationRun(options()); late.bind(pair); late.prepare("p1")
  expect(() => late.bind(pair, [request])).toThrow("before any page")
  late.discard()
})

it("keeps the constructor's signal and admission callback when caller options are mutated", () => {
  const controller = new AbortController(), original = vi.fn(), replacement = vi.fn()
  const supplied: Parameters<typeof createStoryboardGenerationRun>[0] = { ...options(), signal: controller.signal, assertPageAdmission: original }
  const run = createStoryboardGenerationRun(supplied), pair = observe()
  supplied.signal = undefined; supplied.assertPageAdmission = replacement
  run.bind(pair); run.prepare("p1")
  expect(original).toHaveBeenCalledWith("p1")
  expect(replacement).not.toHaveBeenCalled()
  const refusal = new Error("original operation aborted")
  controller.abort(refusal)
  expect(() => run.prepare("p1")).toThrow(refusal)
  run.discard()
})

it("read-only planning keeps the original pair and treats missing credentials conservatively", () => {
  seed()
  const observation = observe(), fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("provider forbidden"))
  const plan = readStoryboardGenerationPlan({ ...options(), observation })
  expect(plan.observation).toBe(observation)
  expect(plan.plan.workCount).toBe(0)
  expect(plan.snapshot.workPageIds).toEqual([])
  expect(readStoryboardGenerationPlan({ ...options(), credentials: undefined, observation }).snapshot.workPageIds).toEqual(["p1"])
  storage.putNodeData("web-rendering", "p1", { ...output(), source: "manual" })
  expect(readStoryboardGenerationPlan({ ...options(), credentials: undefined, observation: observe() }).plan.workCount).toBe(0)
  expect(fetch).not.toHaveBeenCalled()
})

it("read-only planning composes each page's recipe from its per-page credential selection", () => {
  seed()
  const observation = observe(), fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("provider forbidden"))
  // The selection, not the operation-wide scalar, decides the page's identity.
  expect(readStoryboardGenerationPlan({ ...options(), credentials: undefined, credentialsForPage: () => ({ openai: { apiKey: "separately-allocated" } }), observation }).plan.workCount).toBe(0)
  expect(readStoryboardGenerationPlan({ ...options(), credentialsForPage: () => undefined, observation }).snapshot.workPageIds).toEqual(["p1"])
  expect(fetch).not.toHaveBeenCalled()
})

it("page discard retires the cache session while preserving the original held recipe", () => {
  const run = createStoryboardGenerationRun(options()), pair = observe()
  run.bind(pair, [{ pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["s1"] }])
  const first = run.prepare("p1"), key = inputSignature("request")
  expect(first.session.cache.policy).toBe("fresh")
  first.session.cache.write(key, { answer: "private" })
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), "later prompt")
  run.discard("p1")
  const next = run.prepare("p1")
  expect(first.session.snapshot()).toEqual([])
  expect(() => first.session.cache.write(key, {})).toThrow("closed")
  expect(next.session.cache.operationId).not.toBe(first.session.cache.operationId)
  expect(next.recipe).toEqual(first.recipe)
  expect(next.captured).toBe(first.captured)
  run.discard()
})

it.each([{ ids: [] }, { ids: ["s1", "s2"] }, { ids: ["missing"] }])("refuses a section trial without exactly one existing target: %j", ({ ids }) => {
  const run = createStoryboardGenerationRun(options()), pair = observe()
  run.bind(pair, [{ pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ids }])
  expect(() => run.prepare("p1")).toThrow(/one stable target|ownership changed/)
  run.discard()
})

function deferredBackend() {
  let release!: (value: { reasoning: string; content: string }) => void, reject!: (error: Error) => void, started!: () => void
  const gate = new Promise<{ reasoning: string; content: string }>((resolve, refuse) => { release = resolve; reject = refuse })
  const entered = new Promise<void>(resolve => { started = resolve })
  const generate = vi.fn(async () => { started(); return { object: await gate, usage: { inputTokens: 1, outputTokens: 1 } } })
  const registry = createProviderRegistry().register({
    manifest: { id: "fixture", displayName: "fixture", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "model" },
      capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
    credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "1" }),
    createStructuredTextBackend: () => ({ async generateStructured<T>() { return await generate() as StructuredTextResult<T> } }),
  }).freeze()
  return { registry, generate, entered, release, reject }
}

it.each([false, true].flatMap(fresh => [false, true].map(fails => ({ fresh, fails }))))("owner revokes and drains pending $fresh/$fails call before discarding its session", async ({ fresh, fails }) => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("default_model: openai:gpt-4o", "default_model: fixture:model"))
  const backend = deferredBackend(), controller = new AbortController()
  await withBookWriter(path.join(root, "book"), async () => {
    const pair = observe()
    const requests: StoryboardRenderRequest[] | undefined = fresh ? [{ pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["s1"],
      consent: { action: "section", inputReceipt: pair.snapshot.inputReceipt, pages: pair.snapshot.pages, sectionIds: ["s1"] } }] : undefined
    const operation = await prepareAndAdmitStoryboardGeneration({ ...options(), inputSources: source(), registry: backend.registry, enablePromptPhases: true,
      requests })
    const prepared = operation.generation.prepare("p1"), logs = vi.fn()
    const attempt = operation.beginPageAttempt("p1", (modelId, promptEngine, assertActive) => createLLMModel({ modelId, promptEngine, assertActive,
      registry: backend.registry, cacheAccess: prepared.session.cache, signal: controller.signal, onLog: logs, logLevel: "silent" }), controller.signal)
    const model = attempt.phaseModel({ pageId: "p1", sectionId: "s1", role: "initial" }, {} as ReturnType<typeof createLLMModel>)
    let settled = false
    const pending = model.generateObject({ schema: webRenderingLLMSchema, prompt: "render", context: {}, maxRetries: 2 }).finally(() => { settled = true })
    const refusal = expect(pending).rejects.toBeDefined()
    try {
      await backend.entered
      expect(prepared.session.cache.policy).toBe(fresh ? "fresh" : "ordinary")
      attempt.revoke(); controller.abort(new Error("cancel page"))
      expect(settled).toBe(false)
      expect(() => attempt.complete()).toThrow()
      if (fails) backend.reject(new Error("transient provider failure"))
      else backend.release({ reasoning: "fixture", content: "<p>late</p>" })
      await refusal
      expect(settled).toBe(true)
      expect(backend.generate).toHaveBeenCalledTimes(1)
      expect(logs).not.toHaveBeenCalled()
      const consulted = prepared.session.snapshot()
      expect(consulted).toHaveLength(fresh ? 2 : 0)
      for (const candidate of consulted) {
        expect(candidate).toEqual({ key: expect.stringMatching(/^[a-f0-9]{64}$/), expected: null,
          entry: { version: 1, state: "superseded", operationId: prepared.session.cache.operationId } })
      }
      expect(new Set(consulted.map(candidate => candidate.key)).size).toBe(consulted.length)
      operation.generation.discard("p1")
      expect(prepared.session.snapshot()).toEqual([])
      expect(storage.getLatestNodeData("web-rendering", "p1")?.version).toBe(1)
      expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toBeUndefined()
      const cacheDir = path.join(root, "book", ".cache")
      expect(fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir).filter(name => name.endsWith(".json")) : []).toEqual([])
    } finally {
      attempt.revoke(); backend.release({ reasoning: "cleanup", content: "" }); await pending.catch(() => undefined); operation.dispose()
    }
  })
})

it.each([{ fresh: false, rollback: false }, { fresh: true, rollback: false }, { fresh: true, rollback: true }])(
  "owner awaits successful work before seal and transactional cache acceptance: %j", async ({ fresh, rollback }) => {
    fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("default_model: openai:gpt-4o", "default_model: fixture:model"))
    const backend = deferredBackend()
    await withBookWriter(path.join(root, "book"), async () => {
      const pair = observe()
      const requests: StoryboardRenderRequest[] | undefined = fresh ? [{ pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["s1"],
        consent: { action: "section", inputReceipt: pair.snapshot.inputReceipt, pages: pair.snapshot.pages, sectionIds: ["s1"] } }] : undefined
      const operation = await prepareAndAdmitStoryboardGeneration({ ...options(), inputSources: source(), registry: backend.registry,
        enablePromptPhases: true, requests, accept: () => { if (rollback) throw new Error("refuse publication"); return undefined } })
      const prepared = operation.generation.prepare("p1")
      const attempt = operation.beginPageAttempt("p1", (modelId, promptEngine, assertActive) => createLLMModel({ modelId, promptEngine, assertActive,
        registry: backend.registry, cacheAccess: prepared.session.cache, logLevel: "silent" }))
      const model = attempt.phaseModel({ pageId: "p1", sectionId: "s1", role: "initial" }, {} as ReturnType<typeof createLLMModel>)
      let settled = false
      const snapshot = prepared.session.snapshot.bind(prepared.session)
      const seal = vi.spyOn(prepared.session, "snapshot").mockImplementation(() => { expect(settled).toBe(true); return snapshot() })
      const pending = model.generateObject({ schema: webRenderingLLMSchema, prompt: "render", context: {} }).finally(() => { settled = true })
      try {
        await backend.entered; backend.release({ reasoning: "fixture", content: "<p>new</p>" })
        await pending
        expect(settled).toBe(true)
        expect(seal).not.toHaveBeenCalled()
        attempt.complete(); attempt.revoke()
        expect(() => attempt.assertActive()).toThrow()
        const rendered = output("new")
        if (fresh) rendered.sections[1] = output().sections[1]
        operation.publication.storage.putNodeData("web-rendering", "p1", rendered)
        const publish = () => operation.publication.publishPage("p1", fresh ? ["s1"] : ["s1", "s2"])
        if (rollback) expect(publish).toThrow("refuse publication")
        else publish()
        expect(seal).toHaveBeenCalledTimes(1)
        expect(storage.getSelectedNodeVersion("web-rendering", "p1")).toBe(rollback ? 1 : 2)
        const evidence = readStoryboardGenerationEvidence(storage, "p1", 2)
        if (rollback) expect(evidence).toBeUndefined()
        else expect(evidence).toMatchObject({ pageId: "p1", renderingVersion: 2 })
        const cacheRows = storage.getNodeItemIds(ACCEPTED_LLM_CACHE_NODE)
        expect(cacheRows.length).toBe(fresh && !rollback ? 2 : 0)
        if (fresh && !rollback) {
          const entries = cacheRows.map(key => storage.getLatestNodeData(ACCEPTED_LLM_CACHE_NODE, key)?.data)
          expect(entries).toEqual(expect.arrayContaining([
            expect.objectContaining({ state: "accepted", value: { reasoning: "fixture", content: "<p>new</p>" } }),
            expect.objectContaining({ state: "superseded" }),
          ]))
        }
        const raw = path.join(root, "book", ".cache")
        expect(fs.existsSync(raw) ? fs.readdirSync(raw).filter(name => name.endsWith(".json")).length : 0).toBe(fresh ? 0 : 1)
      } finally { attempt.revoke(); backend.release({ reasoning: "cleanup", content: "" }); await pending.catch(() => undefined); operation.dispose() }
    })
  })

it("the common operation and reuse policy publish evidence atomically and then select no work", async () => {
  const operation = await prepareAndAdmitStoryboardGeneration({ ...options(), inputSources: source() })
  try {
    expect(operation.publication.work.map(p => p.pageId)).toEqual(["p1"])
    const first = operation.generation.prepare("p1")
    expect(first.captured.kind).toBe("reflowable")
    const next = output("new")
    operation.publication.storage.putNodeData("web-rendering", "p1", next)
    operation.publication.publishPage("p1", ["s1", "s2"])
    expect(readStoryboardGenerationEvidence(storage, "p1", 2)).toMatchObject({ renderingVersion: 2, pageId: "p1" })
  } finally { operation.dispose() }
  const next = await prepareAndAdmitStoryboardGeneration({ ...options(), inputSources: source() })
  try {
    expect(next.publication.work).toEqual([])
    expect(next.generation.verifyCurrent("p1", ids => readStoryboardProtection(storage, "book", root, configPath, source(), undefined, ids))).toBe(true)
    expect(() => next.generation.prepare("p1")).toThrow()
  } finally { next.dispose() }
})


it("keeps facade dependencies owned before asynchronous preparation", async () => {
  let release!: () => void, entered!: () => void
  const gate = new Promise<void>(resolve => { release = resolve }), started = new Promise<void>(resolve => { entered = resolve })
  const controller = new AbortController(), originalCache = path.join(root, "original-cache")
  const supplied: Parameters<typeof prepareAndAdmitStoryboardGeneration>[0] = {
    ...options(), inputSources: source(), signal: controller.signal, cacheDir: originalCache,
    prepareFonts: async () => { entered(); await gate },
  }
  const pending = prepareAndAdmitStoryboardGeneration(supplied)
  await started
  supplied.cacheDir = path.join(root, "replacement-cache"); supplied.credentials = undefined; supplied.signal = undefined
  release()
  const operation = await pending
  try {
    expect(() => operation.generation.prepare("p1")).not.toThrow()
    const prepared = operation.generation.prepare("p1")
    expect(prepared.uncertifiedSectionIds).toEqual([])
    prepared.session.cache.write(inputSignature("owned cache"), { answer: "original" })
    expect(fs.readdirSync(originalCache)).toHaveLength(1)
    expect(fs.existsSync(path.join(root, "replacement-cache"))).toBe(false)
    controller.abort(new Error("original signal"))
    expect(() => operation.generation.prepare("p1")).toThrow("original signal")
  } finally { operation.dispose() }
})


it("retains the supplied consent pages for current-acknowledgement restrictions", () => {
  seed()
  const pair = observe(), consent = StoryboardConsent.parse({ action: "stage", inputReceipt: pair.snapshot.inputReceipt, pages: structuredClone(pair.snapshot.pages) })
  const run = createStoryboardGenerationRun({ ...options(), consent })
  run.bind(pair)
  expect(run.eligibleAi(pair.snapshot.pages[0], pair)).toBe(false)
  const recheck = () => pair.snapshot
  expect(run.verifyCurrent("p1", recheck)).toBe(false)
  consent.pages.length = 0
  expect(run.verifyCurrent("p1", recheck)).toBe(false)
  run.discard()
})

it.each(["receipt", "version", "image", "evidence"])("current acknowledgement rechecks live %s without reviving decoded inputs", field => {
  seed()
  const { run, pair } = bind()
  expect(run.eligibleAi(pair.snapshot.pages[0], pair)).toBe(false)
  const recheck = () => pair.snapshot
  expect(run.verifyCurrent("p1", recheck)).toBe(true)
  expect(() => run.prepare("p1")).toThrow("released")
  if (field === "receipt") expect(run.verifyCurrent("p1", () => ({ ...pair.snapshot, inputReceipt: inputSignature("changed") }))).toBe(false)
  else {
    if (field === "version") storage.putNodeData("web-rendering", "p1", output("changed"))
    if (field === "image") vi.spyOn(storage, "getPageImageBase64").mockReturnValue("changed physical bytes")
    if (field === "evidence") {
      storage.putNodeData(STORYBOARD_GENERATION_EVIDENCE_NODE, JSON.stringify(["p1", 1]), { malformed: true })
      expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toEqual({ malformed: true })
    }
    expect(run.verifyCurrent("p1", recheck)).toBe(false)
  }
  run.discard()
})

it("retains a certified fresh owner but reconciles changed page membership as a whole", () => {
  const first = bind()
  first.run.bind(first.pair, [{ pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["s1"] }])
  first.run.prepare("p1")
  first.run.accept(storage, { pageId: "p1", renderingVersion: 1, sectionIds: ["s1"], contentChanged: false })
  first.run.discard()
  const second = bind()
  expect(second.run.eligibleAi(second.pair.snapshot.pages[0], second.pair)).toEqual(["s2"])
  second.run.discard()
  const expanded = sectioning(), added = structuredClone(expanded.sections[1])
  added.sectionId = "s3"; added.nodes[0].nodeId = "t3"
  expanded.sections.push(added)
  storage.putNodeData("page-sectioning", "p1", expanded)
  const third = bind()
  expect(third.run.eligibleAi(third.pair.snapshot.pages[0], third.pair)).toBe(true)
  third.run.discard()
})

it("matching dynamic recipes remain work and cannot emit current evidence", () => {
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), '{% chat role: "user" %}{% include selected %}{% endchat %}')
  seed()
  expect(StoryboardGenerationEvidence.parse(readStoryboardGenerationEvidence(storage, "p1", 1)).page).toBeUndefined()
  const { run, pair } = bind()
  expect(run.eligibleAi(pair.snapshot.pages[0], pair)).toBe(true)
  expect(run.prepare("p1").uncertifiedSectionIds).toEqual(["s1", "s2"])
  expect(run.verifyCurrent("p1", () => pair.snapshot)).toBe(false)
  run.discard()
})

it("refuses custom-activity section regeneration before creating a fresh session", () => {
  const sections = sectioning(); sections.sections[0].sectionType = "activity_custom_quiz"
  storage.putNodeData("page-sectioning", "p1", sections)
  const { run, pair } = bind()
  run.bind(pair, [{ pageId: "p1", origin: { kind: "activity-regenerate", scope: "section" }, sectionIds: ["s1"] }])
  expect(() => run.prepare("p1")).toThrow("Custom activities")
  run.discard()
})

it.each(["version", "image", "unprepared"])("acceptance refuses %s and leaves evidence absent", field => {
  const { run } = bind()
  if (field !== "unprepared") run.prepare("p1")
  if (field === "version") storage.putNodeData("web-rendering", "p1", output("other"))
  if (field === "image") vi.spyOn(storage, "getPageImageBase64").mockReturnValue("changed")
  expect(() => run.accept(storage, { pageId: "p1", renderingVersion: 1, sectionIds: ["s1", "s2"], contentChanged: false })).toThrow()
  expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toBeUndefined()
  run.discard()
})

it("a competing accepted response rolls back staged output and evidence together", async () => {
  const pair = observe(), operation = await prepareAndAdmitStoryboardGeneration({ ...options(), inputSources: source(), requests: [{
    pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["s1"],
    consent: { action: "section", inputReceipt: pair.snapshot.inputReceipt, pages: pair.snapshot.pages, sectionIds: ["s1"] },
  }] })
  try {
    const prepared = operation.generation.prepare("p1"), key = inputSignature("same exact request")
    expect(prepared.session.cache.read(key)).toBeNull()
    prepared.session.cache.write(key, { answer: "own" })
    const competitor = { version: 1, operationId: "11111111-1111-4111-8111-111111111111", state: "accepted", value: { answer: "other" } }
    storage.putNodeData(ACCEPTED_LLM_CACHE_NODE, key, competitor)
    const rendered = output(); rendered.sections[0].html = "<p>own</p>"
    operation.publication.storage.putNodeData("web-rendering", "p1", rendered)
    expect(() => operation.publication.publishPage("p1", ["s1"])).toThrow("accepted cache changed")
    expect(storage.getSelectedNodeVersion("web-rendering", "p1")).toBe(1)
    expect(readStoryboardGenerationEvidence(storage, "p1", 2)).toBeUndefined()
    expect(storage.getLatestNodeData(ACCEPTED_LLM_CACHE_NODE, key)?.data).toEqual(competitor)
    operation.generation.discard("p1")
    expect(prepared.session.snapshot()).toEqual([])
  } finally { operation.dispose() }
})


it("binds held-input identity before using any foreign capability", () => {
  const pair = observe(), foreign = observe(), forbidden = vi.fn(() => { throw new Error("foreign capability used") })
  const run = createStoryboardGenerationRun({ ...options(), operationInputs: { admission: pair, readHeldInputs: forbidden, fixedStorage: forbidden } })
  expect(() => run.bind(foreign)).toThrow("different admission")
  expect(forbidden).not.toHaveBeenCalled()
  expect(() => run.bind(pair)).not.toThrow()
  run.discard()
})

it("forwards actual fixed preparation and publication through the common held storage", async () => {
  fs.writeFileSync(configPath, "role_types: {}\nstructure_types: {}\ndefault_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  storage.putNodeData("positioned-text", "p1", { drawItems: [], pageWidth: 40, pageHeight: 20, renderWidth: 40, renderHeight: 20 })
  storage.putNodeData("image-filtering", "p1", { images: [] })
  const snapshot = observe().snapshot
  expect(snapshot.layoutSwitch).toBe(true)
  const consent = StoryboardConsent.parse({ action: "layout-switch", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages })
  const operation = await prepareAndAdmitStoryboardGeneration({ ...options(), inputSources: source(), consent })
  try {
    const prepared = operation.generation.prepare("p1")
    expect(prepared.captured.kind).toBe("fixed")
    const held = operation.generation.fixedStorage(operation.publication.storage)
    await processFixedLayoutPages(held, "/images", ["p1"], { beforePage: id => { expect(operation.generation.prepare(id).recipe).toEqual(prepared.recipe); return true } })
    operation.publication.publishPage("p1")
    operation.publication.publish()
    const version = storage.getSelectedNodeVersion("web-rendering", "p1")!
    expect(readStoryboardGenerationEvidence(storage, "p1", version)).toMatchObject({ pageId: "p1", renderingVersion: version })
  } finally { operation.dispose() }
  const next = await prepareAndAdmitStoryboardGeneration({ ...options(), inputSources: source() })
  try { expect(next.publication.work).toEqual([]) } finally { next.dispose() }
})


it.each([undefined, "fixed-custom-v1"])("binds real held review resources and gates currentness by supplied identity %s", async suppliedIdentity => {
  const assets = path.join(root, "assets"), fonts = path.join(assets, "fonts")
  fs.mkdirSync(fonts, { recursive: true })
  fs.writeFileSync(path.join(assets, "custom.cjs"), "module.exports = {}")
  fs.writeFileSync(path.join(assets, "tailwind_css.css"), '@import "tailwindcss";\n@config ' + JSON.stringify(path.join(assets, "custom.cjs")) + ';\n')
  fs.writeFileSync(path.join(promptsDir, "review.liquid"), '{% chat role: "user" %}Review{% endchat %}')
  fs.appendFileSync(configPath, "      visual_refinement:\n        enabled: true\n        prompt: review\n")
  fs.writeFileSync(path.join(assets, "base.bundle.min.js"), 'const classes = "underline"')
  fs.writeFileSync(path.join(fonts, "Merriweather-VariableFont.woff2"), "fixture-font")
  const context = await createReviewApplicationContext({ webAssetsDir: assets, suppliedIdentity }), source = defaultReviewResourceSource(assets)
  const descriptor = readStoryboardReviewDescriptor(source, REVIEW_READ_BUDGET_CEILING, context)
  expect(descriptor.complete, JSON.stringify(descriptor.gaps)).toBe(true)
  const held = await prepareStoryboardReviewResources(source, descriptor, { contentStagingDir: path.join(root, "book", ".cache", "review"), applicationContext: context })
  const pair = observe(), valid = createStoryboardGenerationRun({ ...options(), review: held })
  try {
    valid.bind(pair)
    expect(valid.dependencies.reviewDescriptor).toBe(held.descriptor)
    expect(descriptor.reviewReuse.reusable).toBe(!!suppliedIdentity)
    const prepared = valid.prepare("p1")
    expect(prepared.uncertifiedSectionIds).toEqual(suppliedIdentity ? [] : ["s1", "s2"])
    valid.accept(storage, { pageId: "p1", renderingVersion: 1, sectionIds: ["s1", "s2"], contentChanged: false })
    const plan = readStoryboardGenerationPlan({ ...options(), observation: pair, review: descriptor })
    expect(plan.plan.workCount).toBe(suppliedIdentity ? 0 : 1)
    const ambiguous = createStoryboardGenerationRun({ ...options(), review: held, reviewEvidence: descriptor })
    expect(() => ambiguous.bind(pair)).toThrow("not both")
    ambiguous.discard()
    const incomplete = readStoryboardReviewDescriptor(source, { ...REVIEW_READ_BUDGET_CEILING, maxBytes: 1 }, context)
    expect(incomplete.complete).toBe(false)
    const refused = createStoryboardGenerationRun({ ...options(), review: { ...held, descriptor: incomplete } })
    expect(() => refused.bind(pair)).toThrow("incomplete")
    refused.discard()
  } finally { valid.discard(); releasePreparedReviewResources(held) }
  // Exercise the facade's actual materializer-to-policy wiring, not a run bound by this test.
  storage.putNodeData("web-rendering", "p1", output("outdated"))
  const seam: StoryboardReviewSeam = {
    source, budget: REVIEW_READ_BUDGET_CEILING, contentStagingDir: path.join(root, "book", ".cache", "facade-review"),
    readDescriptor: (source, budget) => readStoryboardReviewDescriptor(source, budget, context),
    prepare: (source, expected, opts) => prepareStoryboardReviewResources(source, expected, { ...opts, applicationContext: context }),
    validate: validatePreparedReviewResources, release: releasePreparedReviewResources,
  }
  const prepare = vi.spyOn(seam, "prepare")
  const pendingFacade = prepareAndAdmitStoryboardGeneration({ ...options(), inputSources: { promptsDir, resolveStyleguide: () => undefined }, review: seam })
  await expect(pendingFacade).resolves.toHaveProperty("generation")
  const facade = await pendingFacade
  try {
    expect(prepare).toHaveBeenCalledOnce()
    const actual = await prepare.mock.results[0].value
    expect(facade.generation.dependencies.reviewResources?.screenshotResources).toBe(actual.resources)
    expect(facade.generation.dependencies.reviewDescriptor).toBe(actual.descriptor)
    expect(actual.resources.frozen).toBe(true)
    expect(facade.generation.dependencies.resolveRenderConfig("text").visualRefinement?.enabled).toBe(true)
    expect(facade.generation.prepare("p1").uncertifiedSectionIds).toEqual(suppliedIdentity ? [] : ["s1", "s2"])
  } finally { facade.dispose() }
  const released = createStoryboardGenerationRun({ ...options(), review: held })
  expect(() => released.bind(pair)).toThrow()
  released.discard()
})

it("retains a prepared prompt failure as work but never hands executable inputs to the caller", async () => {
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), '{% include section_id %}')
  const operation = await prepareAndAdmitStoryboardGeneration({ ...options(), inputSources: source() })
  try {
    expect(preparedStoryboardPageFailure(operation.publication.admission, "p1")).toMatchObject({ code: "STORYBOARD_PAGE_INPUT_MISSING" })
    expect(operation.publication.work.map(page => page.pageId)).toEqual(["p1"])
    expect(() => operation.generation.prepare("p1")).toThrow()
    fs.writeFileSync(path.join(promptsDir, "render.liquid"), '{% chat role: "user" %}repaired{% endchat %}')
    expect(() => operation.generation.prepare("p1")).toThrow()
    expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toBeUndefined()
  } finally { operation.dispose() }
  const fresh = await prepareAndAdmitStoryboardGeneration({ ...options(), inputSources: source() })
  try { expect(fresh.generation.prepare("p1").captured.kind).toBe("reflowable") } finally { fresh.dispose() }
})


it.each([
  { instruction: { userInstruction: "change this" }, retained: ["s2"] },
  { instruction: { userInstruction: "  " }, retained: ["s1", "s2"] },
  { instruction: { automaticInstruction: "regenerate activity" }, retained: ["s1", "s2"] },
])("accepts instruction scope without borrowing a reusable user-instructed target receipt: %j", ({ instruction, retained }) => {
  const neighbor = bind()
  neighbor.run.bind(neighbor.pair, [{ pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["s2"] }])
  neighbor.run.prepare("p1"); neighbor.run.accept(storage, { pageId: "p1", renderingVersion: 1, sectionIds: ["s2"], contentChanged: false })
  neighbor.run.discard()
  const target = bind()
  target.run.bind(target.pair, [{ pageId: "p1", origin: { kind: "section-rerender", scope: "section", ...instruction }, sectionIds: ["s1"] }])
  target.run.prepare("p1")
  const rendered = output(); rendered.sections[0].html = "<p>accepted target</p>"
  const version = storage.putNodeData("web-rendering", "p1", rendered)
  target.run.accept(storage, { pageId: "p1", renderingVersion: version, sectionIds: ["s1"], contentChanged: true })
  const evidence = StoryboardGenerationEvidence.parse(readStoryboardGenerationEvidence(storage, "p1", version))
  expect(evidence.freshSections.map(owner => owner.sectionId)).toEqual(retained)
  expect(evidence.page).toBeUndefined()
  expect(storage.getLatestNodeData("web-rendering", "p1")?.data).toEqual(rendered)
  target.run.discard()
})

it("a valid section trial can omit an unrelated missing neighbor prompt", () => {
  const sections = sectioning(); sections.sections[1].sectionType = "neighbor"
  storage.putNodeData("page-sectioning", "p1", sections)
  fs.appendFileSync(configPath, "  broken:\n    render_type: llm\n    config:\n      prompt: absent_neighbor\nsection_render_strategies:\n  neighbor: broken\n")
  const ordinary = bind()
  expect(() => ordinary.run.prepare("p1")).toThrow()
  ordinary.run.discard()
  const target = bind()
  target.run.bind(target.pair, [{ pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["s1"] }])
  expect(() => target.run.prepare("p1")).not.toThrow()
  const prepared = target.run.prepare("p1")
  expect(prepared.recipe.owners.map(owner => owner.sectionId)).toEqual(["s1"])
  expect(prepared.sectionIds).toEqual(["s1"])
  expect(prepared.captured.kind === "reflowable" && prepared.captured.input.sectioning.sections[1].isPruned).toBe(true)
  target.run.discard()
})

it("binding and required-image failures cannot retry through section fallback", () => {
  const pair = observe(), failure = new StoryboardGenerationBindingError("wrong held input")
  const readHeldInputs = vi.fn(() => { throw failure })
  const run = createStoryboardGenerationRun({ ...options(), operationInputs: { admission: pair, readHeldInputs, fixedStorage: actual => actual } })
  const request: StoryboardRenderRequest = { pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["s1"] }
  run.bind(pair, [request])
  expect(() => run.prepare("p1")).toThrow(failure)
  expect(readHeldInputs).toHaveBeenCalledTimes(1)
  run.discard()
  const sections = sectioning(); sections.sections[1].nodes = [{ nodeId: "missing-image", role: "image", isPruned: false }]
  storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse(sections))
  const guarded = createStoryboardGenerationRun({ ...options(), requireReferencedImages: true }), images = vi.spyOn(storage, "getImageBase64")
  guarded.bind(observe(), [request])
  expect(() => guarded.prepare("p1")).toThrow("STORYBOARD_PAGE_INPUT_MISSING")
  expect(images).toHaveBeenCalledTimes(1)
  guarded.discard()
})

it("the facade returns common executable classified images absent from the narrower recipe input", async () => {
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Text", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 },
    pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "pixels", width: 1, height: 1, format: "png" },
    images: [{ pageId: "p1", imageId: "unreferenced", buffer: Buffer.from("extra image"), hash: "extra", width: 3, height: 4, format: "png" }] })
  storage.putNodeData("image-filtering", "p1", { images: [{ imageId: "unreferenced", isPruned: false }] })
  const operation = await prepareAndAdmitStoryboardGeneration({ ...options(), inputSources: source() })
  try {
    const narrow = captureReflowableStoryboardInputs({ storage, label: "book", pageId: "p1", dependencies: operation.generation.dependencies })
    expect([...narrow.input.images.keys()]).toEqual([])
    const prepared = operation.generation.prepare("p1")
    expect(prepared.captured.kind).toBe("reflowable")
    if (prepared.captured.kind !== "reflowable") throw new Error("expected reflowable fixture")
    expect([...prepared.captured.input.images.keys()]).toEqual(["unreferenced"])
    expect(prepared.captured.input.images.get("unreferenced")).toEqual({ base64: storage.getImageBase64("unreferenced"), width: 3, height: 4 })
    expect(prepared.captured.input).toEqual(operation.preparePage("p1"))
  } finally { operation.dispose() }
})


it.each([
  { userInstruction: " ", automaticInstruction: " ", current: true },
  { userInstruction: "Change this", automaticInstruction: "", current: false },
  { userInstruction: "", automaticInstruction: "Regenerate", current: false },
])("current acknowledgement refuses stage instructions independently: %j", ({ current, ...instruction }) => {
  seed()
  const { run, pair } = bind()
  run.bind(pair, [{ pageId: "p1", sectionIds: [], origin: { kind: "stage", scope: "page", ...instruction } }])
  expect(run.eligibleAi(pair.snapshot.pages[0], pair)).toBe(false)
  const recheck = vi.fn(() => readStoryboardProtection(storage, "book", root, configPath, source(), undefined, ["p1"]))
  expect(run.verifyCurrent("p1", recheck)).toBe(current)
  expect(recheck).toHaveBeenCalledTimes(current ? 1 : 0)
  run.discard()
})

it("current acknowledgement refuses an actual mixed-layout snapshot before live recheck", () => {
  seed()
  const positive = bind()
  expect(positive.run.eligibleAi(positive.pair.snapshot.pages[0], positive.pair)).toBe(false)
  expect(positive.run.verifyCurrent("p1", () => positive.pair.snapshot)).toBe(true)
  positive.run.discard()
  storage.putExtractedPage({ pageId: "p2", pageNumber: 2, text: "Fixed", images: [],
    positionedText: { drawItems: [], pageWidth: 40, pageHeight: 20, renderWidth: 40, renderHeight: 20 },
    pageImage: { pageId: "p2", imageId: "p2_page", buffer: Buffer.from("fixed pixels"), hash: "fixed", width: 40, height: 20, format: "png" } })
  storage.putNodeData("page-sectioning", "p2", PageSectioningOutput.parse({ reasoning: "fixed", sections: [{
    sectionId: "fixed-p2", sectionType: "fixed-layout-page", pageNumber: 2, backgroundColor: "white", textColor: "black",
    viewport: { width: 40, height: 20 }, placement: {}, nodes: [], isPruned: false,
  }] }))
  storage.putNodeData("web-rendering", "p2", WebRenderingOutput.parse({ source: "ai", sections: [{
    sectionId: "fixed-p2", sectionType: "fixed-layout-page", sectionIndex: 0, html: "<p>Fixed</p>", reasoning: "fixed",
  }] }))
  const { run, pair } = bind()
  expect(pair.snapshot.layoutSwitch).toBe(true)
  expect(run.eligibleAi(pair.snapshot.pages.find(p => p.pageId === "p1")!, pair)).toBe(false)
  const recheck = vi.fn(() => readStoryboardProtection(storage, "book", root, configPath, source(), undefined, ["p1"]))
  expect(run.verifyCurrent("p1", recheck)).toBe(false)
  expect(recheck).not.toHaveBeenCalled()
  run.discard()
})

it("current acknowledgement propagates an actual binding failure instead of returning false", () => {
  seed()
  const { run, pair } = bind(), unbound = createStoryboardGenerationRun(options())
  expect(run.eligibleAi(pair.snapshot.pages[0], pair)).toBe(false)
  expect(run.verifyCurrent("p1", () => pair.snapshot)).toBe(true)
  let binding: unknown
  try { unbound.prepare("p1") } catch (error) { binding = error }
  expect(binding).toBeInstanceOf(StoryboardGenerationBindingError)
  const provider = vi.fn()
  expect(() => { run.verifyCurrent("p1", () => { throw binding }); provider() }).toThrow(binding as Error)
  expect(provider).not.toHaveBeenCalled()
  run.discard(); unbound.discard()
})

it("eligibility propagates the held-input binding failure before provider continuation", () => {
  const pair = observe(), unbound = createStoryboardGenerationRun(options())
  const readHeldInputs = () => {
    const prepared = unbound.prepare("p1")
    if (prepared.captured.kind !== "reflowable") throw new Error("Unexpected fixed fixture")
    return { input: prepared.captured.input, language: "en", imageWitness: prepared.imageWitness }
  }
  const run = createStoryboardGenerationRun({ ...options(), operationInputs: {
    admission: pair, readHeldInputs, fixedStorage: actual => actual,
  } })
  run.bind(pair)
  const provider = vi.fn()
  expect(() => { run.eligibleAi(pair.snapshot.pages[0], pair); provider() }).toThrow(StoryboardGenerationBindingError)
  expect(provider).not.toHaveBeenCalled()
  unbound.bind(pair)
  expect(run.eligibleAi(pair.snapshot.pages[0], pair)).toBe(true)
  run.discard(); unbound.discard()
})

it.each([false, true])("facade policy rechecks real publication admission after common preparation (changed=%s)", async changed => {
  const operation = await prepareAndAdmitStoryboardGeneration({ ...options(), inputSources: source() })
  try {
    const original = operation.publication.assertPageAdmission
    const admission = vi.spyOn(operation.publication, "assertPageAdmission").mockImplementation(ids => {
      original(ids)
      // Simulate a competing actual output write between the two barriers.
      if (changed && admission.mock.calls.length === 1) storage.putNodeData("web-rendering", "p1", output("competing"))
    })
    const provider = vi.fn()
    const prepare = () => { const result = operation.generation.prepare("p1"); provider(); return result }
    if (changed) {
      expect(prepare).toThrow("STORYBOARD_INPUT_CHANGED")
      expect(provider).not.toHaveBeenCalled()
    } else {
      expect(prepare().captured.kind).toBe("reflowable")
      expect(provider).toHaveBeenCalledOnce()
    }
    expect(admission).toHaveBeenCalledTimes(2)
    expect(() => operation.generation.prepare("unadmitted")).toThrow("STORYBOARD_INPUT_CHANGED")
  } finally { operation.dispose() }
})

it.each([false, true])("facade fixed preparation preserves common typed validation (invalid=%s)", async invalid => {
  fs.writeFileSync(configPath, "role_types: {}\nstructure_types: {}\ndefault_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  storage.putNodeData("positioned-text", "p1", { drawItems: [], pageWidth: 40, pageHeight: 20, renderWidth: 40, renderHeight: 20 })
  storage.putNodeData("image-filtering", "p1", invalid ? { images: "invalid" } : { images: [] })
  const snapshot = observe().snapshot
  const consent = StoryboardConsent.parse({ action: "layout-switch", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages })
  const operation = await prepareAndAdmitStoryboardGeneration({ ...options(), inputSources: source(), consent })
  try {
    if (invalid) expect(() => operation.generation.prepare("p1")).toThrow("STORYBOARD_PAGE_INPUT_MISSING")
    else expect(operation.generation.prepare("p1").captured.kind).toBe("fixed")
  } finally { operation.dispose() }
})
