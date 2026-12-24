import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage, withBookWriter } from "@adt/storage"
import { captureCurrentBookWriter } from "@adt/storage/internal/book-writer"
import { createLLMModel, createProviderRegistry, promptNameForModel, type AnyProviderModule, type ProviderModule, type StructuredTextRequest, type StructuredTextResult, type PromptEngine, type LLMModel } from "@adt/llm"
import { DEFAULT_TYPOGRAPHY, PageSectioningOutput, StoryboardGlobalPromptAmbiguityDetail, STORYBOARD_INPUT_DETAIL_MARKER } from "@adt/types"
import { prepareStoryboardOperationEvidence, assertPreparedStoryboardPage, preparedStoryboardPageInput } from "../storyboard-context-preparation.js"
import { createStoryboardPromptEngine, type StoryboardInputSources } from "../storyboard-captured-inputs.js"
import { readStoryboardRenderPageInput } from "../storyboard-render-input.js"
import { buildRenderStrategyResolver, buildRenderSectionInputs } from "../web-rendering.js"
import { buildLlmRenderPromptContext } from "../llm-render-context.js"
import { StoryboardGlobalPromptAmbiguityError } from "../sectioning-errors.js"
import { createStoryboardPromptPhases } from "../storyboard-prompt-phases.js"

let root: string, configPath: string, storage: ReturnType<typeof createBookStorage>
const sources = { resolveStyleguide: () => undefined }
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-phase-controller-"))
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\ndefault_model: fake:one\ndefault_render_strategy: activity\nrender_strategies:\n  activity:\n    render_type: activity\n    config:\n      prompt: shared\n      answer_prompt: shared\n")
  storage = createBookStorage("book", root)
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [],
    pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("page"), hash: "fixture", width: 1, height: 1, format: "png" } })
  storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "fixture", sections: [{ sectionId: "p1_sec001", sectionType: "activity_fill_in_the_blank", pageNumber: 1,
    isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "p1_text", role: "text", text: "Words", isPruned: false }] }] }))
  fs.mkdirSync(path.join(root, "book", "prompts"), { recursive: true })
  fs.writeFileSync(path.join(root, "book", "prompts", "shared.liquid"), '{% chat role: "user" %}PHASE {{ phase | default: "initial" }}{% endchat %}')
})
afterEach(() => { vi.restoreAllMocks(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })

function provider() {
  const requests: StructuredTextRequest[] = []
  const generate = vi.fn(async (_request: StructuredTextRequest) => ({ object: { ok: true }, usage: { inputTokens: 1, outputTokens: 1 } }))
  const module: ProviderModule<{}> = {
    manifest: { id: "fake", displayName: "Fake", modalities: ["structured-text"], credentialFields: [],
      capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: false, temperature: true } },
      defaultModels: { "structured-text": "one" } },
    credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "fixture" }),
    createStructuredTextBackend: () => ({ async generateStructured<T>(request: StructuredTextRequest) {
      requests.push(request)
      return await generate(request) as StructuredTextResult<T>
    } }),
  }
  return { requests, generate, registry: createProviderRegistry().register(module as AnyProviderModule).freeze() }
}

it("uses the real evaluator, writer and client for distinct initial and answer roles sharing one prompt name", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const pair = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, sources, { mode: "stage" })
    const input = readStoryboardRenderPageInput(storage, "book", { pageId: "p1", origin: { kind: "stage", scope: "page" }, sectionIds: [] },
      { mode: "stage", shared: { typography: DEFAULT_TYPOGRAPHY, bookFonts: [], pageDirection: "ltr" } })
    const phases = createStoryboardPromptPhases(pair, captureCurrentBookWriter(path.join(root, "book")), Date.now(), ["p1"],
      createStoryboardPromptEngine(pair.captured), buildRenderStrategyResolver(pair.captured.config), "stage")
    const backend = provider(), models: string[] = []
    const attempt = phases.begin(input, (modelId, promptEngine, assertActive) => {
      models.push(modelId)
      return createLLMModel({ modelId, promptEngine, assertActive, registry: backend.registry, logLevel: "silent" })
    })
    const fallback = createLLMModel({ modelId: "fake:one", registry: backend.registry, logLevel: "silent" })
    const scope = { pageId: "p1", sectionId: "p1_sec001" }
    const initial = attempt.phaseModel({ ...scope, role: "initial" }, fallback)
    const answer = attempt.phaseModel({ ...scope, role: "answer" }, fallback)
    expect(initial).not.toBe(answer)
    expect(attempt.phaseModel({ ...scope, role: "answer" }, fallback)).toBe(answer)
    expect((await initial.generateObject({ schema: z.object({ ok: z.boolean() }), prompt: "shared", context: { phase: "initial" } })).object).toEqual({ ok: true })
    expect((await answer.generateObject({ schema: z.object({ ok: z.boolean() }), prompt: "shared", context: { phase: "answer" } })).object).toEqual({ ok: true })
    expect(models).toEqual(["fake:one", "fake:one"])
    expect(backend.requests.map(request => JSON.stringify(request.messages))).toEqual([expect.stringContaining("PHASE initial"), expect.stringContaining("PHASE answer")])
    attempt.complete()
    phases.assertPage("p1")
    await expect(answer.generateObject({ schema: z.object({ ok: z.boolean() }), prompt: "shared", context: { phase: "answer" } })).rejects.toThrow("no longer active")
    expect(backend.requests).toHaveLength(2)
    phases.dispose()
  })
})


async function admitted(mode: "stage" | "targeted" | "cli" = "stage", signal?: AbortSignal, inputSources: StoryboardInputSources = sources, admittedAtMs = Date.now()) {
  const pair = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, inputSources, { mode: "stage" })
  assertPreparedStoryboardPage(pair, "p1")
  const input = preparedStoryboardPageInput(pair, "p1") ?? readStoryboardRenderPageInput(storage, "book", { pageId: "p1", origin: { kind: "stage", scope: "page" }, sectionIds: [] },
    { mode: "stage", shared: { typography: DEFAULT_TYPOGRAPHY, bookFonts: [], pageDirection: "ltr" } })
  const originalEngine = createStoryboardPromptEngine(pair.captured), resolve = buildRenderStrategyResolver(pair.captured.config)
  const phases = createStoryboardPromptPhases(pair, captureCurrentBookWriter(path.join(root, "book")), admittedAtMs, ["p1"], originalEngine, resolve, mode, signal)
  const backend = provider(), created: Array<{ modelId: string; engine: PromptEngine; assertActive(): void; model: LLMModel }> = []
  const factory = (modelId: string, engine: PromptEngine, assertActive: () => void) => {
    const model = createLLMModel({ modelId, promptEngine: engine, assertActive, registry: backend.registry, logLevel: "silent" })
    created.push({ modelId, engine, assertActive, model })
    return model
  }
  const fallback = createLLMModel({ modelId: "fake:one", registry: backend.registry, logLevel: "silent" })
  return { pair, input, phases, backend, created, factory, fallback, originalEngine, resolve }
}
const scope = { pageId: "p1", sectionId: "p1_sec001" }
const call = (model: LLMModel, context: Record<string, unknown> = {}) => model.generateObject({ schema: z.object({ ok: z.boolean() }), prompt: "shared", context })
function dynamicBook() {
  const dir = path.join(root, "book", "prompts", ".versions", "shared")
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, ".current"), "selected.liquid")
  fs.writeFileSync(path.join(dir, "selected.liquid"), '{% chat role: "user" %}{% include section_id %}{% endchat %}')
  fs.writeFileSync(path.join(dir, "p1_sec001.liquid"), "INITIAL HELD")
  fs.writeFileSync(path.join(dir, "late.liquid"), "FIRST LATE")
  return dir
}

it("shares real first-held late book bytes across replacement attempts and keeps original capture immutable", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const dir = dynamicBook(), f = await admitted(), digest = f.pair.captured.digest
    const one = f.phases.begin(f.input, f.factory)
    await call(one.phaseModel({ ...scope, role: "answer" }, f.fallback), { section_id: "late" })
    one.complete(); one.revoke(); f.phases.assertPage("p1")
    fs.writeFileSync(path.join(dir, "late.liquid"), "CHANGED LATE")
    const two = f.phases.begin(f.input, f.factory)
    await call(two.phaseModel({ ...scope, role: "answer" }, f.fallback), { section_id: "late" })
    expect(f.backend.requests.map(request => JSON.stringify(request.messages))).toEqual([expect.stringContaining("FIRST LATE"), expect.stringContaining("FIRST LATE")])
    expect(f.pair.captured.digest).toBe(digest)
    two.complete(); f.phases.assertPage("p1")
    const fresh = await admitted(), next = fresh.phases.begin(fresh.input, fresh.factory)
    await call(next.phaseModel({ ...scope, role: "answer" }, fresh.fallback), { section_id: "late" })
    expect(JSON.stringify(fresh.backend.requests[0].messages)).toContain("CHANGED LATE")
    f.phases.dispose(); fresh.phases.dispose()
  })
})

it("does not turn late answer observations into an initial dynamic context grant", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    dynamicBook()
    const f = await admitted(), attempt = f.phases.begin(f.input, f.factory)
    const [section] = [...buildRenderSectionInputs(f.input, f.resolve)]
    const initialContext = buildLlmRenderPromptContext(section.sectionInput, section.config).promptContext
    await call(attempt.phaseModel({ ...scope, role: "initial" }, f.fallback), initialContext)
    await call(attempt.phaseModel({ ...scope, role: "answer" }, f.fallback), { section_id: "late" })
    await expect(call(attempt.phaseModel({ ...scope, role: "initial" }, f.fallback), { ...initialContext, section_id: "late" })).rejects.toThrow()
    expect(f.backend.requests).toHaveLength(2)
    expect(() => attempt.complete()).toThrow("no longer active")
    f.phases.dispose()
  })
})

it("refuses mismatched grants and checks every engine entry without evaluating or invoking a backend", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    fs.appendFileSync(configPath, "  alternative:\n    render_type: llm\n    config:\n      prompt: other\n      model: fake:one\n  variant:\n    render_type: llm\n    config:\n      prompt: shared\n      model: fake:other\nsection_render_strategies:\n  text: alternative\n  chapter: variant\n")
    fs.writeFileSync(path.join(root, "book", "prompts", "other.liquid"), '{% chat role: "user" %}CAPTURED ALTERNATIVE{% endchat %}')
    const variant = promptNameForModel("shared", "fake:other")
    fs.writeFileSync(path.join(root, "book", "prompts", `${variant}.liquid`), '{% chat role: "user" %}CAPTURED OTHER MODEL{% endchat %}')
    const f = await admitted(), attempt = f.phases.begin(f.input, f.factory)
    expect(JSON.stringify(await f.originalEngine.renderPrompt("other", {}, { modelId: "fake:one" }))).toContain("CAPTURED ALTERNATIVE")
    expect(f.originalEngine.resolvePrompt("shared", { modelId: "fake:other" }).resolvedName).toBe(variant)
    expect(JSON.stringify(await f.originalEngine.renderPrompt("shared", {}, { modelId: "fake:other" }))).toContain("CAPTURED OTHER MODEL")
    for (const candidate of [{ ...scope, pageId: "outside", role: "answer" as const }, { ...scope, sectionId: "outside", role: "answer" as const }, { ...scope, role: "review" as const }])
      expect(() => attempt.phaseModel(candidate, f.fallback)).toThrow("no longer active")
    const model = attempt.phaseModel({ ...scope, role: "answer" }, f.fallback), engine = f.created[0].engine
    // Both alternatives exist in this operation's real capture but are not this grant.
    await expect(model.generateObject({ schema: z.object({ ok: z.boolean() }), prompt: "other" })).rejects.toThrow("no longer active")
    expect(f.backend.requests).toHaveLength(0)
    expect(() => engine.fingerprint("other")).toThrow("no longer active")
    expect(() => engine.resolvePrompt("shared", { modelId: "fake:other" })).toThrow("no longer active")
    await expect(engine.renderPrompt("other", {})).rejects.toThrow("no longer active")
    await expect(engine.renderText("shared", {})).rejects.toThrow("Text rendering is unavailable")
    await expect(model.generateObject({ schema: z.object({ ok: z.boolean() }), prompt: "other" })).rejects.toThrow("no longer active")
    expect(f.backend.requests).toHaveLength(0)
    f.phases.dispose()
  })
})

it("revokes replaced and sealed models, refuses failed completion, and keeps sealed publication checks live", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const f = await admitted(), first = f.phases.begin(f.input, f.factory)
    const old = first.phaseModel({ ...scope, role: "answer" }, f.fallback)
    const next = f.phases.begin(f.input, f.factory)
    await expect(call(old)).rejects.toThrow("no longer active")
    expect(() => f.phases.assertPage("p1")).toThrow("no longer active")
    await call(next.phaseModel({ ...scope, role: "answer" }, f.fallback))
    next.complete(); next.revoke()
    expect(() => f.phases.assertPage("p1")).not.toThrow()
    const third = f.phases.begin(f.input, f.factory)
    expect(() => f.phases.assertPage("p1")).toThrow("no longer active")
    third.revoke()
    expect(() => third.complete()).toThrow("no longer active")
    expect(f.backend.requests).toHaveLength(1)
    f.phases.dispose(); f.phases.dispose()
    expect(() => f.phases.begin(f.input, f.factory)).toThrow("no longer active")
  })
})

it("preserves the exact final abort reason even when a page had no phase evaluations", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const controller = new AbortController(), reason = { abort: "after last page" }, f = await admitted("stage", controller.signal)
    const attempt = f.phases.begin(f.input, f.factory)
    attempt.complete(); f.phases.assertPage("p1")
    controller.abort(reason)
    let observed: unknown
    try { f.phases.assertPage("p1") } catch (error) { observed = error }
    expect(observed).toBe(reason)
    f.phases.dispose()
  })
})

it("does not retain prior sealed authority when a replacement attempt is already aborted", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const f = await admitted(), first = f.phases.begin(f.input, f.factory)
    await call(first.phaseModel({ ...scope, role: "answer" }, f.fallback))
    first.complete()
    expect(() => f.phases.assertPage("p1")).not.toThrow()
    const controller = new AbortController(), reason = new Error("replacement already aborted")
    controller.abort(reason)
    expect(() => f.phases.begin(f.input, f.factory, controller.signal)).toThrow(reason)
    expect(() => f.phases.assertPage("p1")).toThrow("no longer active")
    const recovered = f.phases.begin(f.input, f.factory)
    await call(recovered.phaseModel({ ...scope, role: "answer" }, f.fallback))
    recovered.complete()
    expect(() => f.phases.assertPage("p1")).not.toThrow()
    f.phases.dispose()
  })
})


it("binds omitted model options to the exact granted prompt variant", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const variant = promptNameForModel("shared", "fake:one")
    fs.writeFileSync(path.join(root, "book", "prompts", `${variant}.liquid`), '{% chat role: "user" %}VARIANT ONE{% endchat %}')
    const f = await admitted(), attempt = f.phases.begin(f.input, f.factory)
    const model = attempt.phaseModel({ ...scope, role: "initial" }, f.fallback), engine = f.created[0].engine
    await call(model)
    expect(JSON.stringify(f.backend.requests[0].messages)).toContain("VARIANT ONE")
    const explicit = engine.resolvePrompt("shared", { modelId: "fake:one" })
    expect(explicit.resolvedName).toBe(variant)
    expect(engine.resolvePrompt("shared")).toEqual(explicit)
    expect(engine.fingerprint("shared")).toBe(engine.fingerprint("shared", { modelId: "fake:one" }))
    expect(await engine.renderText("shared", {})).toContain("VARIANT ONE")
    expect(JSON.stringify(await engine.renderPrompt("shared", {}))).toContain("VARIANT ONE")
    f.phases.dispose()
  })
})


it("refuses completion during actual prompt evaluation and refuses its provider after attempt revocation", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    dynamicBook()
    const f = await admitted(), attempt = f.phases.begin(f.input, f.factory)
    const pending = call(attempt.phaseModel({ ...scope, role: "answer" }, f.fallback), { section_id: "late" })
    expect(() => attempt.complete()).toThrow("no longer active")
    attempt.revoke()
    await expect(pending).rejects.toThrow("no longer active")
    expect(f.backend.requests).toHaveLength(0)
    expect(() => f.phases.assertPage("p1")).toThrow("no longer active")
    const next = f.phases.begin(f.input, f.factory)
    await call(next.phaseModel({ ...scope, role: "answer" }, f.fallback), { section_id: "late" })
    next.complete(); f.phases.assertPage("p1")
    expect(f.backend.requests).toHaveLength(1)
    f.phases.dispose()
  })
})

it("preserves the exact attempt abort reason while the real evaluator is pending", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    dynamicBook()
    const f = await admitted(), controller = new AbortController(), reason = { cancelled: "attempt pending evaluation" }
    const attempt = f.phases.begin(f.input, f.factory, controller.signal)
    const pending = call(attempt.phaseModel({ ...scope, role: "answer" }, f.fallback), { section_id: "late" })
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
    expect(f.backend.requests).toHaveLength(0)
    f.phases.dispose()
  })
})

it("does not revive a model after its actual original writer scope expires or is reacquired", async () => {
  let retained!: Awaited<ReturnType<typeof admitted>>, model!: LLMModel
  await withBookWriter(path.join(root, "book"), async () => {
    retained = await admitted()
    const attempt = retained.phases.begin(retained.input, retained.factory)
    model = attempt.phaseModel({ ...scope, role: "answer" }, retained.fallback)
  })
  await expect(call(model)).rejects.toMatchObject({ code: "BOOK_BUSY" })
  await withBookWriter(path.join(root, "book"), async () => {
    await expect(call(model)).rejects.toMatchObject({ code: "BOOK_BUSY" })
  })
  expect(retained.backend.requests).toHaveLength(0)
  retained.phases.dispose()
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

it("distinguishes evaluation sealing from backend settlement and prevents a late cache write", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const f = await admitted(), started = deferred<void>(), release = deferred<{ object: { ok: boolean }; usage: { inputTokens: number; outputTokens: number } }>()
    const cacheDir = path.join(root, "cache"), successLog = vi.fn()
    f.backend.generate.mockImplementationOnce(async () => { started.resolve(undefined); return release.promise })
    const attempt = f.phases.begin(f.input, (modelId, promptEngine, assertActive) => createLLMModel({ modelId, promptEngine, assertActive,
      registry: f.backend.registry, cacheDir, onLog: successLog, logLevel: "silent" }))
    const pending = call(attempt.phaseModel({ ...scope, role: "answer" }, f.fallback))
    await started.promise
    // complete tracks prompt evaluation, not an arbitrary backend promise.
    // Actual callers must await rendering/model settlement before sealing.
    attempt.complete()
    release.resolve({ object: { ok: true }, usage: { inputTokens: 1, outputTokens: 1 } })
    await expect(pending).rejects.toThrow("no longer active")
    expect(f.backend.requests).toHaveLength(1)
    expect(fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir) : []).toEqual([])
    expect(successLog).not.toHaveBeenCalled()
    f.phases.dispose()
  })
})


it.each(["stage", "cli"] as const)("uses the effective review model and strict-to-flexible prompt only when review is allowed in %s", async mode => {
  await withBookWriter(path.join(root, "book"), async () => {
    fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("      answer_prompt: shared\n", "      answer_prompt: shared\n      visual_refinement:\n        enabled: true\n        prompt: visual_review\n") + "visual_review:\n  model: fake:review\n")
    for (const name of ["visual_review", "visual_review_flexible"]) fs.writeFileSync(path.join(root, "book", "prompts", `${name}.liquid`), `{% chat role: "user" %}${name}{% endchat %}`)
    const f = await admitted(mode)
    f.input.userPrompt = "Use yellow"
    const attempt = f.phases.begin(f.input, f.factory)
    if (mode === "cli") {
      expect(() => attempt.phaseModel({ ...scope, role: "review" }, f.fallback)).toThrow("no longer active")
      expect(f.created).toHaveLength(0)
    } else {
      const review = attempt.phaseModel({ ...scope, role: "review" }, f.fallback)
      expect(f.created[0].modelId).toBe("fake:review")
      expect(JSON.stringify(await review.renderPrompt("visual_review_flexible", {}))).toContain("visual_review_flexible")
      await expect(review.renderPrompt("visual_review", {})).rejects.toThrow("no longer active")
    }
    expect(f.backend.requests).toHaveLength(0)
    f.phases.dispose()
  })
})

it("does not grant an answer model for the real deterministic ordering section type", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const tree = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
    tree.sections[0].sectionType = "activity_ordering"
    storage.putNodeData("page-sectioning", "p1", tree)
    const f = await admitted(), attempt = f.phases.begin(f.input, f.factory)
    expect(() => attempt.phaseModel({ ...scope, role: "answer" }, f.fallback)).toThrow("no longer active")
    expect(attempt.phaseModel({ ...scope, role: "initial" }, f.fallback)).toBeDefined()
    expect(f.created).toHaveLength(1)
    f.phases.dispose()
  })
})

it.each(["safe", "unsafe"])("translates only the real producer ambiguity into strict logical diagnostic details (%s)", async kind => {
  await withBookWriter(path.join(root, "book"), async () => {
    fs.rmSync(path.join(root, "book", "prompts", "shared.liquid"))
    const globalRoot = path.join(root, "global"), dir = path.join(globalRoot, ".versions", "shared")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, ".current"), "selected.liquid")
    fs.writeFileSync(path.join(dir, "selected.liquid"), '{% chat role: "user" %}{% include section_id %}{% endchat %}')
    fs.writeFileSync(path.join(dir, "p1_sec001.liquid"), "known initial")
    const f = await admitted("stage", undefined, { ...sources, promptsDir: globalRoot })
    const name = kind === "safe" ? "fresh_global" : "bad\nname"
    fs.writeFileSync(path.join(dir, `${name}.liquid`), "new input after admission")
    const attempt = f.phases.begin(f.input, f.factory)
    const failure = await call(attempt.phaseModel({ ...scope, role: "answer" }, f.fallback), { section_id: name }).catch(error => error)
    expect(failure).toBeInstanceOf(StoryboardGlobalPromptAmbiguityError)
    expect(failure.code).toBe("STORYBOARD_INPUT_CHANGED")
    if (kind === "safe") {
      expect(StoryboardGlobalPromptAmbiguityDetail.parse(failure.details)).toEqual({ kind: "global-prompt-ambiguous", promptName: `.versions/shared/${name}.liquid` })
      expect(failure.message).toContain(STORYBOARD_INPUT_DETAIL_MARKER)
    } else {
      expect(failure.details).toBeUndefined()
      expect(failure.message).not.toContain(STORYBOARD_INPUT_DETAIL_MARKER)
    }
    expect(failure.message).not.toContain(root)
    expect(f.backend.requests).toHaveLength(0)
    f.phases.dispose()
  })
})

it("does not promote an unbranded code-shaped error from a real supplemental read", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const dir = dynamicBook(), f = await admitted(), open = fs.openSync, observed = vi.fn()
    const forged = Object.assign(new Error("unbranded read failure"), { code: "GLOBAL_INPUT_AMBIGUOUS", details: { promptName: "/private/forged" } })
    const targets = new Set([path.join(dir, "late.liquid"), fs.realpathSync(path.join(dir, "late.liquid"))])
    const trap = vi.spyOn(fs, "openSync").mockImplementation(((...args: Parameters<typeof open>) => {
      if (targets.has(String(args[0]))) { observed(); throw forged }
      return open(...args)
    }) as typeof open)
    const attempt = f.phases.begin(f.input, f.factory)
    const failure = await call(attempt.phaseModel({ ...scope, role: "answer" }, f.fallback), { section_id: "late" }).catch(error => error)
    expect(observed).toHaveBeenCalledOnce()
    expect(failure).toBeInstanceOf(Error)
    expect(failure).not.toBeInstanceOf(StoryboardGlobalPromptAmbiguityError)
    expect(failure.message).not.toContain(STORYBOARD_INPUT_DETAIL_MARKER)
    expect(f.backend.requests).toHaveLength(0)
    trap.mockRestore()
    fs.writeFileSync(path.join(dir, "late.liquid"), "REPAIRED LATE")
    const retry = f.phases.begin(f.input, f.factory)
    const retained = await call(retry.phaseModel({ ...scope, role: "answer" }, f.fallback), { section_id: "late" }).catch(error => error)
    expect(retained.message).toBe(failure.message)
    expect(retained).not.toBeInstanceOf(StoryboardGlobalPromptAmbiguityError)
    expect(f.backend.requests).toHaveLength(0)
    const fresh = await admitted(), next = fresh.phases.begin(fresh.input, fresh.factory)
    await call(next.phaseModel({ ...scope, role: "answer" }, fresh.fallback), { section_id: "late" })
    expect(JSON.stringify(fresh.backend.requests[0].messages)).toContain("REPAIRED LATE")
    f.phases.dispose(); fresh.phases.dispose()
  })
})


it("snapshots a real late evaluation context before its first await", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    dynamicBook()
    const f = await admitted(), attempt = f.phases.begin(f.input, f.factory), context = { section_id: "late" }
    const pending = call(attempt.phaseModel({ ...scope, role: "answer" }, f.fallback), context)
    context.section_id = "p1_sec001"
    await pending
    expect(JSON.stringify(f.backend.requests[0].messages)).toContain("FIRST LATE")
    expect(JSON.stringify(f.backend.requests[0].messages)).not.toContain("INITIAL HELD")
    attempt.complete(); f.phases.assertPage("p1")
    f.phases.dispose()
  })
})

it("caches models per stable section and grants only sections actually selected by the real iterator", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const tree = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
    tree.sections.push({ ...tree.sections[0], sectionId: "p1_sec002" })
    storage.putNodeData("page-sectioning", "p1", tree)
    const f = await admitted(), first = f.phases.begin(f.input, f.factory)
    const one = first.phaseModel({ ...scope, role: "answer" }, f.fallback)
    const two = first.phaseModel({ ...scope, sectionId: "p1_sec002", role: "answer" }, f.fallback)
    expect(one).not.toBe(two)
    expect(first.phaseModel({ ...scope, role: "answer" }, f.fallback)).toBe(one)
    const selected = readStoryboardRenderPageInput(storage, "book", { pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["p1_sec001"] },
      { mode: "targeted", shared: { typography: DEFAULT_TYPOGRAPHY, bookFonts: [], pageDirection: "ltr" } })
    const next = f.phases.begin(selected, f.factory)
    expect(() => next.phaseModel({ ...scope, sectionId: "p1_sec002", role: "answer" }, f.fallback)).toThrow("no longer active")
    expect(next.phaseModel({ ...scope, role: "answer" }, f.fallback)).not.toBe(one)
    expect(f.backend.requests).toHaveLength(0)
    f.phases.dispose()
  })
})


it("retains observed book absence across retries while a genuinely fresh operation sees the new file", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const dir = dynamicBook(), f = await admitted()
    const one = f.phases.begin(f.input, f.factory)
    await expect(call(one.phaseModel({ ...scope, role: "answer" }, f.fallback), { section_id: "absent_late" })).rejects.toThrow()
    expect(() => one.complete()).toThrow("no longer active")
    fs.writeFileSync(path.join(dir, "absent_late.liquid"), "NOW PRESENT")
    const retry = f.phases.begin(f.input, f.factory)
    await expect(call(retry.phaseModel({ ...scope, role: "answer" }, f.fallback), { section_id: "absent_late" })).rejects.toThrow()
    expect(f.backend.requests).toHaveLength(0)
    const fresh = await admitted(), next = fresh.phases.begin(fresh.input, fresh.factory)
    await call(next.phaseModel({ ...scope, role: "answer" }, fresh.fallback), { section_id: "absent_late" })
    expect(JSON.stringify(fresh.backend.requests[0].messages)).toContain("NOW PRESENT")
    f.phases.dispose(); fresh.phases.dispose()
  })
})

it("keeps the diagnostic schema strict and rejects host paths without restricting source lookup names", () => {
  const safe = new StoryboardGlobalPromptAmbiguityError({ kind: "global-prompt-ambiguous", promptName: "nested/école.liquid" })
  expect(safe.details).toEqual({ kind: "global-prompt-ambiguous", promptName: "nested/école.liquid" })
  expect(Object.isFrozen(safe.details)).toBe(true)
  for (const promptName of ["/private/host", "../outside", "https://host/path", "C:\\host", "bad\nname"]) {
    const error = new StoryboardGlobalPromptAmbiguityError({ kind: "global-prompt-ambiguous", promptName })
    expect(error.details).toBeUndefined()
    expect(error.message).not.toContain(STORYBOARD_INPUT_DETAIL_MARKER)
  }
  expect(StoryboardGlobalPromptAmbiguityDetail.safeParse({ kind: "global-prompt-ambiguous", promptName: "safe", extra: true }).success).toBe(false)
})


it("guards explicit review messages after the real limiter and preserves valid cache reuse across checked attempts", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("      answer_prompt: shared\n", "      answer_prompt: shared\n      visual_refinement:\n        enabled: true\n        prompt: custom_review\n") + "visual_review:\n  model: fake:review\n")
    fs.writeFileSync(path.join(root, "book", "prompts", "custom_review.liquid"), '{% chat role: "user" %}CUSTOM REVIEW{% endchat %}')
    const f = await admitted(), cacheDir = path.join(root, "review-cache"), onLog = vi.fn()
    let waiting = false
    const started = deferred<void>(), release = deferred<void>()
    const acquire = vi.fn(async () => { if (waiting) { started.resolve(); await release.promise } })
    const factory = (modelId: string, promptEngine: PromptEngine, assertActive: () => void) => createLLMModel({
      modelId, promptEngine, assertActive, registry: f.backend.registry, cacheDir, rateLimiter: { acquire }, onLog, logLevel: "silent" })
    const first = f.phases.begin(f.input, factory), model = first.phaseModel({ ...scope, role: "review" }, f.fallback)
    const messages = await model.renderPrompt("custom_review", {})
    expect(JSON.stringify(messages)).toContain("CUSTOM REVIEW")
    const options = { schema: z.object({ ok: z.boolean() }), messages, maxRetries: 4 }
    expect((await model.generateObject(options)).object).toEqual({ ok: true })
    expect(f.backend.requests).toHaveLength(1)
    expect(acquire).toHaveBeenCalledOnce()
    first.complete()
    const second = f.phases.begin(f.input, factory), cached = second.phaseModel({ ...scope, role: "review" }, f.fallback)
    expect((await cached.generateObject(options)).object).toEqual({ ok: true })
    expect(f.backend.requests).toHaveLength(1)
    expect(acquire).toHaveBeenCalledOnce()
    second.revoke()
    await expect(cached.generateObject(options)).rejects.toThrow("no longer active")
    const beforeFiles = fs.readdirSync(cacheDir), beforeLogs = onLog.mock.calls.length
    const third = f.phases.begin(f.input, factory), pendingModel = third.phaseModel({ ...scope, role: "review" }, f.fallback)
    waiting = true
    const pending = pendingModel.generateObject({ ...options, messages: [...messages, { role: "user", content: "different exact request" }] })
    await started.promise
    third.revoke(); release.resolve()
    await expect(pending).rejects.toThrow("no longer active")
    expect(f.backend.requests).toHaveLength(1)
    expect(acquire).toHaveBeenCalledTimes(2)
    expect(fs.readdirSync(cacheDir)).toEqual(beforeFiles)
    expect(onLog).toHaveBeenCalledTimes(beforeLogs)
    f.phases.dispose()
  })
})


it.each(["template", "fixed_layout"])("does not manufacture LLM phases for actual %s configuration", async renderType => {
  await withBookWriter(path.join(root, "book"), async () => {
    fs.writeFileSync(configPath, `structure_types: {}\nrole_types: {}\ndefault_model: fake:one\ndefault_render_strategy: plain\nrender_strategies:\n  plain:\n    render_type: ${renderType}\n${renderType === "template" ? "    config:\n      template: plain\n" : ""}`)
    const templatesDir = path.join(root, "templates")
    fs.mkdirSync(templatesDir)
    fs.writeFileSync(path.join(templatesDir, "plain.liquid"), "<section>Template</section>")
    const f = await admitted("stage", undefined, { ...sources, templatesDir }), attempt = f.phases.begin(f.input, f.factory)
    for (const role of ["initial", "answer", "review"] as const)
      expect(() => attempt.phaseModel({ ...scope, role }, f.fallback)).toThrow("no longer active")
    attempt.complete(); f.phases.assertPage("p1")
    expect(f.created).toHaveLength(0)
    expect(f.backend.requests).toHaveLength(0)
    f.phases.dispose()
  })
})

it("terminal disposal revokes live models and page checks without reacquiring original writer authority", async () => {
  await withBookWriter(path.join(root, "book"), async () => {
    const f = await admitted(), attempt = f.phases.begin(f.input, f.factory)
    const model = attempt.phaseModel({ ...scope, role: "answer" }, f.fallback)
    f.phases.dispose(); f.phases.dispose()
    await expect(call(model)).rejects.toThrow("no longer active")
    expect(() => f.phases.assertPage("p1")).toThrow("no longer active")
    expect(() => f.phases.begin(f.input, f.factory)).toThrow("no longer active")
    expect(f.backend.requests).toHaveLength(0)
  })
})
