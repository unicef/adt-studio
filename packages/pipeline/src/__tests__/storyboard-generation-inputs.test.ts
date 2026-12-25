import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { fingerprintStructuredTextRequest, type GenerateObjectOptions, type LLMModel } from "@adt/llm"
import { PageSectioningOutput, type AppConfig } from "@adt/types"
import { captureStoryboardInputs } from "../storyboard-captured-inputs.js"
import { captureFixedStoryboardGeneration, captureReflowableStoryboardInputs, captureReflowableStoryboardGeneration, createStoryboardGenerationDependencies } from "../storyboard-generation-inputs.js"
import { createStoryboardImageWitness } from "../storyboard-image-witness.js"
import { renderSectionLlm } from "../render-llm.js"
import { buildStoryboardGenerationRecipe } from "../storyboard-generation.js"
import { buildRenderSectionInputs, buildRenderStrategyResolver } from "../web-rendering.js"

const cleanups: Array<() => void> = []
afterEach(() => { vi.restoreAllMocks(); for (const cleanup of cleanups.splice(0).reverse()) cleanup() })

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "recipe-inputs-"))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  const prompts = path.join(root, "prompts")
  fs.mkdirSync(prompts)
  fs.writeFileSync(path.join(prompts, "render.liquid"), '{% chat role: "user" %}Render{% endchat %}')
  const storage = createBookStorage("book", root)
  cleanups.push(() => storage.close())
  for (const n of [1, 2]) storage.putExtractedPage({ pageId: `p${n}`, pageNumber: n, text: "Text", images: [], positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 },
    pageImage: { pageId: `p${n}`, imageId: `p${n}_page`, buffer: Buffer.from(`pixels-${n}`), hash: `pixels-${n}`, width: 100, height: 100, format: "png" } })
  const sectioning = PageSectioningOutput.parse({ reasoning: "fixture", sections: [1, 2].map(n => ({
    sectionId: `s${n}`, sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false,
    sourcePageIds: n === 2 ? ["p2"] : [], nodes: [{ nodeId: `t${n}`, role: "text", text: `Text ${n}`, isPruned: false }],
  })) })
  storage.putNodeData("page-sectioning", "p1", sectioning)
  const config: AppConfig = { role_types: {}, structure_types: {}, default_model: "openai:gpt-4o", default_render_strategy: "llm",
    render_strategies: { llm: { render_type: "llm", config: { prompt: "render", visual_refinement: { enabled: false } } } } }
  const captured = captureStoryboardInputs(path.join(root, "book"), config, { promptsDir: prompts, resolveStyleguide: () => undefined })
  const capture = (nextConfig = config) => createStoryboardGenerationDependencies(captureStoryboardInputs(path.join(root, "book"), nextConfig,
    { promptsDir: prompts, resolveStyleguide: () => undefined }))
  return { storage, sectioning, root, prompts, config, capture, options: { storage, label: "book", pageId: "p1", language: "en",
    shared: { styleguide: "held guide", bookFonts: [] }, dependencies: createStoryboardGenerationDependencies(captured) } }
}

it("projects selected owners without shifting indices or acquiring unselected source pages", () => {
  const { storage, sectioning, options } = fixture()
  const page = vi.spyOn(storage, "getPageImageBase64")
  const all = captureReflowableStoryboardInputs(options)
  expect(all.input.sourcePageImages?.get("p2")).toBe(Buffer.from("pixels-2").toString("base64"))
  expect(page.mock.calls).toEqual([["p1"], ["p2"]])
  page.mockClear()
  const selected = captureReflowableStoryboardInputs({ ...options, sectionIds: ["s1"] })
  expect(selected.input.sectioning.sections.map(s => [s.sectionId, s.isPruned])).toEqual([["s1", false], ["s2", true]])
  expect(page.mock.calls).toEqual([["p1"]])
  expect(selected.input.sourcePageImages).toBeUndefined()
  expect(storage.getLatestNodeData("page-sectioning", "p1")?.data).toEqual(sectioning)
  page.mockClear()
  expect(captureReflowableStoryboardInputs({ ...options, sectionIds: [] }).input.pageImageBase64).toBe("")
  expect(page).not.toHaveBeenCalled()
})

it("prompt evidence stays held and static while dynamic dependencies remain uncertified", () => {
  const { prompts, capture, options } = fixture()
  const original = options.dependencies.promptDigest("render", "openai:gpt-4o")
  expect(original.certified).toBe(true)
  expect(() => options.dependencies.promptDigest("absent", "openai:gpt-4o")).toThrow("not captured")
  fs.writeFileSync(path.join(prompts, "render.liquid"), '{% chat role: "user" %}Changed{% endchat %}')
  expect(options.dependencies.promptDigest("render", "openai:gpt-4o")).toEqual(original)
  expect(capture().promptDigest("render", "openai:gpt-4o").digest).not.toBe(original.digest)
  fs.writeFileSync(path.join(prompts, "render.liquid"), '{% chat role: "user" %}{% include selected %}{% endchat %}')
  expect(capture().promptDigest("render", "openai:gpt-4o").certified).toBe(false)
  expect(() => options.dependencies.screenshotRuntime("en")).toThrow("needs a review descriptor")
})

it("one mixed capture certifies the static request independently of its dynamic neighbor", () => {
  const { prompts, config, capture } = fixture()
  const dynamicPath = path.join(prompts, "dynamic.liquid")
  fs.writeFileSync(dynamicPath, '{% chat role: "user" %}First {% include selected %}{% endchat %}')
  const mixedConfig: AppConfig = { ...config, section_render_strategies: { activity_multiple_choice: "dynamic" },
    render_strategies: { ...config.render_strategies, dynamic: { render_type: "llm", config: { prompt: "dynamic" } } } }
  const mixed = capture(mixedConfig)
  expect(mixed.captured.complete).toBe(false)
  expect(mixed.captured.prompts.complete).toBe(false)
  const staticRequest = mixed.promptDigest("render", "openai:gpt-4o")
  const dynamicRequest = mixed.promptDigest("dynamic", "openai:gpt-4o")
  expect(staticRequest.certified).toBe(true)
  expect(dynamicRequest.certified).toBe(false)
  expect(staticRequest).toEqual(capture(config).promptDigest("render", "openai:gpt-4o"))
  fs.writeFileSync(dynamicPath, '{% chat role: "user" %}Changed {% include selected %}{% endchat %}')
  const next = capture(mixedConfig)
  expect(next.captured.complete).toBe(false)
  expect(next.promptDigest("render", "openai:gpt-4o")).toEqual(staticRequest)
  expect(next.promptDigest("dynamic", "openai:gpt-4o")).toMatchObject({ certified: false })
  expect(next.promptDigest("dynamic", "openai:gpt-4o").digest).not.toBe(dynamicRequest.digest)
  expect(mixed.promptDigest("dynamic", "openai:gpt-4o")).toEqual(dynamicRequest)
})

it("template recipes need no model credentials and retain captured template bytes", () => {
  const { root, config, capture, options } = fixture()
  fs.mkdirSync(path.join(root, "templates"))
  const file = path.join(root, "templates", "layout.liquid")
  fs.writeFileSync(file, "<p>Original</p>")
  const templateConfig: AppConfig = { ...config, render_strategies: { llm: { render_type: "template", config: { template: "layout" } } } }
  const dependencies = capture(templateConfig)
  const heldInputs = captureReflowableStoryboardInputs({ ...options, dependencies })
  const first = captureReflowableStoryboardGeneration({ ...options, dependencies, heldInputs })
  expect(first.uncertifiedSectionIds).toEqual([])
  expect(first.recipe.owners).toHaveLength(2)
  expect(() => dependencies.templateDigest("absent")).toThrow("not captured")
  fs.writeFileSync(file, "<p>Changed</p>")
  expect(captureReflowableStoryboardGeneration({ ...options, dependencies, heldInputs }).recipe).toEqual(first.recipe)
  expect(captureReflowableStoryboardGeneration({ ...options, dependencies: capture(templateConfig), heldInputs }).recipe.signature).not.toBe(first.recipe.signature)
  fs.writeFileSync(file, "{% include chosen %}")
  expect(captureReflowableStoryboardGeneration({ ...options, dependencies: capture(templateConfig), heldInputs }).uncertifiedSectionIds).toEqual(["s1", "s2"])
})

it("missing historical flexible review invalidates only its receipt; an instructed trial must refuse", () => {
  const { prompts, config, capture, options } = fixture()
  fs.writeFileSync(path.join(prompts, "visual_review.liquid"), '{% chat role: "user" %}Review{% endchat %}')
  const reviewConfig: AppConfig = { ...config, render_strategies: { llm: { render_type: "llm", config: {
    prompt: "render", visual_refinement: { enabled: true, prompt: "visual_review" },
  } } } }
  // Resource capability is tested with real contexts in the companion suite;
  // this fixture isolates selection of the captured one-shot prompt.
  const dependencies = { ...capture(reviewConfig), resolveRenderConfig: buildRenderStrategyResolver(reviewConfig),
    screenshotRuntime: () => ({ digest: "a".repeat(64), certified: true }) }
  expect(dependencies.resolveRenderConfig("text").visualRefinement?.promptName).toBe("visual_review")
  expect(() => dependencies.promptDigest("visual_review_flexible", "openai:gpt-4o")).toThrow("not captured")
  const heldInputs = captureReflowableStoryboardInputs(options)
  const collect = (extra = {}) => captureReflowableStoryboardGeneration({ ...options, dependencies, heldInputs,
    credentials: { openai: { apiKey: "fixture-never-sent" } }, ...extra })
  const ordinary = collect()
  const historical = collect({ freshReviewPrompts: new Map([["s1", "visual_review_flexible"]]) })
  expect(historical.recipe).toEqual(ordinary.recipe)
  expect(() => collect({ instructedSectionIds: ["s1"] })).toThrow("not captured")
  fs.writeFileSync(path.join(prompts, "visual_review_flexible.liquid"), '{% chat role: "user" %}Flexible{% endchat %}')
  const fresh = collect({ dependencies: { ...capture(reviewConfig), resolveRenderConfig: dependencies.resolveRenderConfig,
    screenshotRuntime: dependencies.screenshotRuntime }, instructedSectionIds: ["s1"] })
  expect(fresh.recipe.owners[0].freshReviewPrompt?.name).toBe("visual_review_flexible")
  expect(fresh.recipe.owners[1].freshReviewPrompt).toBeUndefined()
  expect(fresh.recipe.signature).toBe(ordinary.recipe.signature)
})

it("collector binds effective reasoning effort and preserves explicit call-level precedence", () => {
  const { config, capture, options } = fixture()
  const heldInputs = captureReflowableStoryboardInputs(options)
  const collect = (defaultEffort: "low" | "high", requestEffort?: "low" | "high") => {
    const next: AppConfig = { ...config, default_model: "openai:o3", default_reasoning_effort: defaultEffort,
      render_strategies: { llm: { render_type: "llm", config: { prompt: "render", reasoning_effort: requestEffort } } } }
    return captureReflowableStoryboardGeneration({ ...options, dependencies: capture(next), heldInputs,
      credentials: { openai: { apiKey: "fixture-never-sent" } } }).recipe
  }
  const low = collect("low"), high = collect("high")
  expect(low.owners).toHaveLength(2)
  expect(high.owners.map(o => o.signature)).not.toEqual(low.owners.map(o => o.signature))
  expect(collect("high", "low")).toEqual(low)
  expect(collect("low", "high")).toEqual(high)
  expect(() => captureReflowableStoryboardGeneration({ ...options, heldInputs })).toThrow()
})

it("ordering activities omit the answer request while other activities bind it", () => {
  const { config, prompts, capture, options } = fixture()
  fs.writeFileSync(path.join(prompts, "answers.liquid"), '{% chat role: "user" %}Answers{% endchat %}')
  const activityConfig: AppConfig = { ...config, render_strategies: { llm: { render_type: "activity", config: { prompt: "render", answer_prompt: "answers" } } } }
  const dependencies = capture(activityConfig), held = captureReflowableStoryboardInputs(options)
  const prompt = vi.spyOn(dependencies, "promptDigest")
  const run = (sectionType: string) => captureReflowableStoryboardGeneration({ ...options, dependencies,
    heldInputs: { ...held, input: { ...held.input, sectioning: PageSectioningOutput.parse({ ...held.input.sectioning,
      sections: [{ ...held.input.sectioning.sections[0], sectionType }] }) } },
    credentials: { openai: { apiKey: "fixture-never-sent" } } })
  expect(run("activity_multiple_choice").recipe.owners).toHaveLength(1)
  expect(prompt.mock.calls).toContainEqual(["answers", "openai:gpt-4o"])
  prompt.mockClear()
  expect(run("activity_ordering").recipe.owners).toHaveLength(1)
  expect(prompt.mock.calls).toEqual([["render", "openai:gpt-4o"]])
})

it("reuses prepared input bytes and shared context without reopening book inputs", () => {
  const { storage, options } = fixture()
  const held = captureReflowableStoryboardInputs(options)
  const readers = [vi.spyOn(storage, "getLatestNodeData"), vi.spyOn(storage, "getPageImages"),
    vi.spyOn(storage, "getImageDimensions"), vi.spyOn(storage, "getPageImageBase64"), vi.spyOn(storage, "getImageBase64")]
  for (const reader of readers) reader.mockImplementation(() => { throw new Error("unexpected reacquisition") })
  const projected = captureReflowableStoryboardInputs({ ...options, preparedInput: held.input, sectionIds: ["s2"] })
  expect(projected.input.images).toBe(held.input.images)
  expect(projected.input.sourcePageImages).toBe(held.input.sourcePageImages)
  expect(projected.input.pageImageBase64).toBe(held.input.pageImageBase64)
  expect(projected.input.styleguide).toBe("held guide")
  expect(projected.input.sectioning.sections.map(s => s.isPruned)).toEqual([true, false])
  expect(held.input.sectioning.sections.map(s => s.isPruned)).toEqual([false, false])
  for (const reader of readers) expect(reader).not.toHaveBeenCalled()
})

it("required missing references refuse with their original cause; optional references remain omitted", () => {
  const { storage, sectioning, options } = fixture()
  sectioning.sections[0].nodes = [{ nodeId: "external", role: "image", isPruned: false }]
  storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse(sectioning))
  const cause = new Error("missing pixels")
  const reader = vi.spyOn(storage, "getImageBase64").mockImplementation(() => { throw cause })
  const witness = createStoryboardImageWitness(storage)
  const optional = captureReflowableStoryboardInputs({ ...options, imageWitness: witness })
  expect(optional.input.images.size).toBe(0)
  expect(optional.imageWitness).toContainEqual({ kind: "image", id: "external", digest: null })
  let caught: unknown
  try { captureReflowableStoryboardInputs({ ...options, imageWitness: witness, requireReferencedImages: true }) } catch (error) { caught = error }
  expect(caught).toMatchObject({ code: "STORYBOARD_PAGE_INPUT_MISSING", cause })
  expect(Object.keys(caught as object)).not.toContain("cause")
  expect(reader).toHaveBeenCalledTimes(1)
  const successful = captureReflowableStoryboardInputs({ ...options, sectionIds: ["s2"], requireReferencedImages: true })
  expect(successful.input.images.size).toBe(0)
  expect(successful.input.pageImageBase64).not.toBe("")
})

it("fixed collection uses the shared reference scalar and original image witness", () => {
  const { storage } = fixture()
  storage.putNodeData("positioned-text", "p1", { drawItems: [{ kind: "image", imageId: "kept", bounds: { x: 0, y: 0, width: 10, height: 10 } },
    { kind: "image", imageId: "pruned", bounds: { x: 0, y: 0, width: 10, height: 10 } }], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 })
  storage.putNodeData("image-filtering", "p1", { images: [{ imageId: "kept", isPruned: false }, { imageId: "pruned", isPruned: true }] })
  storage.putNodeData("positioned-text", "p2", { drawItems: [], pageWidth: 240, pageHeight: 100, renderWidth: 240, renderHeight: 100 })
  const physical = vi.spyOn(storage, "getImageBase64").mockReturnValue("first bytes")
  const witness = createStoryboardImageWitness(storage)
  const first = captureFixedStoryboardGeneration(storage, "book", "p1", ["p1", "p2"], witness)
  expect(physical.mock.calls).toEqual([["kept"]])
  physical.mockReturnValue("later bytes")
  const read = vi.spyOn(storage, "getLatestNodeData")
  const scalar = vi.fn(() => 240)
  const same = captureFixedStoryboardGeneration(storage, "book", "p1", ["p1", "p2"], witness, scalar)
  expect(same.recipe).toEqual(first.recipe)
  expect(same.imageWitness).toEqual(first.imageWitness)
  expect(scalar).toHaveBeenCalledTimes(1)
  expect(read.mock.calls).not.toContainEqual(["positioned-text", "p2"])
  expect(physical).toHaveBeenCalledTimes(1)
  expect(captureFixedStoryboardGeneration(storage, "book", "p1", ["p1", "p2"], witness, () => 300).recipe.signature).not.toBe(first.recipe.signature)
  expect(captureFixedStoryboardGeneration(storage, "book", "p1", ["p1", "p2"]).recipe.signature).not.toBe(first.recipe.signature)
  expect(() => captureFixedStoryboardGeneration(storage, "book", "p1", ["p2"])).toThrow("outside the captured window")
})

it("fixed fallback ignores malformed neighbors but propagates operational errors", () => {
  const { storage } = fixture()
  storage.putNodeData("positioned-text", "p1", { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 })
  storage.putNodeData("image-filtering", "p1", { images: [] })
  const original = storage.getLatestNodeData.bind(storage)
  let failure: unknown = new SyntaxError("malformed neighbor")
  vi.spyOn(storage, "getLatestNodeData").mockImplementation((...args) => {
    if (args[0] === "positioned-text" && args[1] === "p2") throw failure
    return original(...args)
  })
  const alone = captureFixedStoryboardGeneration(storage, "book", "p1", ["p1"])
  expect(captureFixedStoryboardGeneration(storage, "book", "p1", ["p1", "p2"]).recipe).toEqual(alone.recipe)
  failure = new Error("disk unavailable")
  expect(() => captureFixedStoryboardGeneration(storage, "book", "p1", ["p1", "p2"])).toThrow(failure)
})


function reviewedActivityFixture() {
  const f = fixture()
  for (const name of ["answers", "visual_review"]) fs.writeFileSync(path.join(f.prompts, `${name}.liquid`),
    '{% chat role: "system" %}Fixture{% endchat %}')
  f.storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ ...f.sectioning,
    sections: f.sectioning.sections.map((s, i) => ({ ...s, sectionType: i === 0 ? "activity_multiple_choice" : "text" })) }))
  const config: AppConfig = { ...f.config, default_model: "openai:o4-mini", default_reasoning_effort: "low",
    visual_review: { model: "openai:o3", reasoning_effort: "high" },
    section_render_strategies: { activity_multiple_choice: "activity" },
    // The non-review strategy also captures this prompt under the render model,
    // so substituting that model reaches the recipe assertion rather than a capture miss.
    render_strategies: { llm: { render_type: "llm", config: { prompt: "visual_review" } }, activity: { render_type: "activity", config: {
      prompt: "render", answer_prompt: "answers", reasoning_effort: "low",
      visual_refinement: { enabled: true, prompt: "visual_review", max_iterations: 1 },
    } } } }
  const credentials = { openai: { apiKey: "fixture-never-sent" } }
  const collect = (next = config) => {
    // Resource capture is covered separately; retain the real enabled strategy for request parity.
    const dependencies = { ...f.capture(next), resolveRenderConfig: buildRenderStrategyResolver(next), screenshotRuntime: () => ({ digest: "a".repeat(64), certified: true }) }
    return { dependencies, ...captureReflowableStoryboardGeneration({ ...f.options, dependencies, credentials }) }
  }
  return { ...f, config, credentials, collect }
}

it("isolated review model and effort changes invalidate exactly the review owner", () => {
  const { config, collect } = reviewedActivityFixture()
  const original = collect()
  expect(original.uncertifiedSectionIds).toEqual([])
  expect(original.recipe.owners.map(o => o.sectionId)).toEqual(["s1", "s2"])
  expect(original.resolveConfig("text").visualRefinement).toBeUndefined()
  expect(original.resolveConfig("activity_multiple_choice").reasoningEffort).toBe("low")
  expect(original.resolveConfig("activity_multiple_choice").visualRefinement?.reasoningEffort).toBe("high")
  for (const visual_review of [
    { ...config.visual_review, model: "openai:o4-mini" },
    { ...config.visual_review, reasoning_effort: "low" as const },
  ]) {
    const changed = collect({ ...config, visual_review })
    expect(changed.uncertifiedSectionIds).toEqual([])
    expect(changed.recipe.owners[0].signature).not.toBe(original.recipe.owners[0].signature)
    expect(changed.recipe.owners[1]).toEqual(original.recipe.owners[1])
    expect(changed.recipe.signature).not.toBe(original.recipe.signature)
  }
  expect(collect().recipe).toEqual(original.recipe)
})

it("collector fingerprints match actual render, answer and review requests", async () => {
  const { root, config, credentials, collect } = reviewedActivityFixture()
  const collected = collect()
  const requests = new Map<string, { options: GenerateObjectOptions; fingerprint: string; modelId: string }>()
  // Execute the real section renderer and review loop. Only provider responses
  // and screenshot pixels are synthetic; request schemas/options come from the caller.
  const model = (modelId: string): LLMModel => ({
    renderPrompt: async () => [{ role: "system", content: "Review fixture" }],
    generateObject: async <T>(options: GenerateObjectOptions) => {
      const task = options.log!.taskType
      expect(requests.has(task)).toBe(false)
      requests.set(task, { options, modelId, fingerprint: fingerprintStructuredTextRequest({ modelId,
        providerCredentials: credentials }, options) })
      const object = task === "visual-review" ? { approved: true, reasoning: "valid", content: "" }
        : task === "activity-answers" ? { reasoning: "valid", answers: [{ id: "answer", value: true }] }
          : { reasoning: "valid", content: '<p data-id="t1">Text 1</p>' }
      // Every synthetic response satisfies the actual request's schema.
      const schema = options.schema as { parse(value: unknown): unknown }
      return { object: schema.parse(object) as T }
    },
  })
  const [invocation] = [...buildRenderSectionInputs(collected.input, collected.resolveConfig)]
  await renderSectionLlm(invocation.sectionInput, invocation.config, model(invocation.config.modelId), {
    llmModel: model(config.visual_review!.model!), webAssetsDir: path.join(root, "absent-assets"),
    screenshotRenderer: { screenshot: async () => "aGVsbG8=", close: async () => {} },
  })
  expect([...requests.keys()]).toEqual(["activity-rendering", "visual-review", "activity-answers"])
  const render = requests.get("activity-rendering")!, answer = requests.get("activity-answers")!, review = requests.get("visual-review")!
  expect(render.options.maxTokens).toBe(32768)
  expect(answer.options).toMatchObject({ maxTokens: 4096, looseSchema: true })
  expect(review.modelId).not.toBe(render.modelId)
  expect([render.options.reasoningEffort, review.options.reasoningEffort]).toEqual(["low", "high"])
  expect(answer.fingerprint).not.toBe(render.fingerprint)
  const actualRecipe = buildStoryboardGenerationRecipe({ ...collected.input, sectioning: {
    ...collected.input.sectioning, sections: [invocation.section],
  } }, collected.resolveConfig, () => ({
    prompt: collected.dependencies.promptDigest("render", render.modelId).digest, model: render.fingerprint,
    answerPrompt: collected.dependencies.promptDigest("answers", answer.modelId).digest, answerModel: answer.fingerprint,
    reviewPrompt: collected.dependencies.promptDigest("visual_review", review.modelId).digest, reviewModel: review.fingerprint,
    screenshotRuntime: collected.dependencies.screenshotRuntime().digest,
  }))
  expect(actualRecipe.owners).toEqual([collected.recipe.owners[0]])
})
