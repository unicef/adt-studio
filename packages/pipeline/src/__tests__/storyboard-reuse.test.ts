import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createAcceptedCacheSession, createLLMModel, createProviderRegistry, type PromptEngine, type StructuredTextRequest } from "@adt/llm"
import { PageSectioningOutput, type AcceptedLLMCacheEntry, type WebRenderingOutput } from "@adt/types"
import { acceptStoryboardGeneration, buildStoryboardGenerationRecipe } from "../storyboard-generation.js"
import { renderOrdinaryStoryboardPage } from "../storyboard-reuse.js"
import { buildRenderStrategyResolver, renderPage, type RenderPageInput } from "../web-rendering.js"
import { inputSignature } from "../output-freshness.js"

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
function fixture(pageId = "p1") {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-reuse-")); dirs.push(cacheDir)
  const calls: StructuredTextRequest[] = []
  const accepted = new Map<string, AcceptedLLMCacheEntry>()
  const registry = createProviderRegistry().register({ manifest: {
    id: "fixture", displayName: "fixture", defaultModels: { "structured-text": "render" }, modalities: ["structured-text"], credentialFields: [],
    capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: true } },
  }, credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "fixture-v1" }),
  createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
    calls.push(request)
    const context = JSON.parse(request.messages[0].content as string) as { section_id: string; leaf_texts: Array<{ text_id: string; text: string }> }
    return { object: { reasoning: "fixture", content: `<section data-section-id="${context.section_id}" data-section-type="text">${context.leaf_texts.map(leaf =>
      `<p data-id="${leaf.text_id}">${leaf.text}</p>`).join("")}</section>` } as T, usage: { inputTokens: 5, outputTokens: 8 } }
  } }) }).freeze()
  const prompt: PromptEngine = { fingerprint: () => inputSignature("fixture prompt"),
    resolvePrompt: name => ({ requestedName: name, resolvedName: name, modelId: null, filePath: "fixture" }),
    renderPrompt: async (_name, context) => [{ role: "user", content: JSON.stringify(context) }], renderText: async () => "fixture" }
  const create = (policy: "ordinary" | "fresh") => {
    const session = createAcceptedCacheSession({ policy, cacheDir, accepted: { read: key => accepted.get(key) } })
    return { session, model: createLLMModel({ modelId: "fixture:render", registry, cacheAccess: session.cache, promptEngine: prompt, logLevel: "silent" }) }
  }
  const input: RenderPageInput = { label: "fixture", pageId, pageImageBase64: "", images: new Map(),
    sectioning: PageSectioningOutput.parse({ reasoning: "", sections: [1, 2].map(n => ({ sectionId: `${pageId}s${n}`, sectionType: "text",
      backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false,
      nodes: [{ nodeId: `${pageId}t${n}`, role: "text", text: `Text ${n}`, isPruned: false }] })) }) }
  const resolve = buildRenderStrategyResolver({ role_types: {}, structure_types: {}, default_model: "fixture:render" })
  const recipe = () => buildStoryboardGenerationRecipe(input, resolve, () => ({ prompt: inputSignature("fixture prompt"), model: inputSignature("fixture model") }))
  return { input, resolve, create, calls, recipe, cacheDir, accepted }
}

it("AC-25: accepted fresh A survives B's missing evidence through the real render/client chain", async () => {
  const f = fixture(), fresh = f.create("fresh")
  const input = { ...f.input, sectioning: { ...f.input.sectioning, sections: f.input.sectioning.sections.map((section, i) =>
    i === 0 ? section : { ...section, isPruned: true }) } }
  const rendering = await renderPage(input, f.resolve, fresh.model)
  expect(f.calls).toHaveLength(1)
  for (const { key, entry } of fresh.session.snapshot()) f.accepted.set(key, entry)
  const evidence = acceptStoryboardGeneration({ recipe: f.recipe(), rendering, renderingVersion: 1, freshSectionId: "p1s1" })
  expect(evidence.page).toBeUndefined()
  const ordinary = f.create("ordinary")
  const generated = vi.spyOn(ordinary.model, "generateObject")
  const result = await renderOrdinaryStoryboardPage({ recipe: f.recipe(), rendering, renderingVersion: 1, evidence }, f.input, f.resolve, ordinary.model)
  expect(f.calls).toHaveLength(2)
  expect(JSON.parse(f.calls[1].messages[0].content as string).section_id).toBe("p1s2")
  expect(result.retainedSectionIds).toEqual(["p1s1"])
  expect(generated.mock.calls.map(([request]) => request.context?.section_id)).toEqual(["p1s2"])
  expect(result.rendering.sections[0]).toEqual(rendering.sections[0])
  expect(result.rendering.sections).toHaveLength(2)
  const complete = acceptStoryboardGeneration({ recipe: f.recipe(), rendering: result.rendering, renderingVersion: 2,
    previous: { rendering, renderingVersion: 1, evidence } })
  const next = await renderOrdinaryStoryboardPage({ recipe: f.recipe(), rendering: result.rendering, renderingVersion: 2, evidence: complete }, f.input, f.resolve, ordinary.model)
  expect(next.reused).toBe(true)
  expect(f.calls).toHaveLength(2)
  f.input.sectioning.sections[0].nodes[0].text = "Changed A"
  const changed = await renderOrdinaryStoryboardPage({ recipe: f.recipe(), rendering: result.rendering, renderingVersion: 2, evidence: complete }, f.input, f.resolve, ordinary.model)
  expect(changed.retainedSectionIds).toEqual([])
  expect(f.calls).toHaveLength(3) // A changed; B's exact ordinary request cache still works.
})

it("AC-25: Sectioning inserts X before retained fresh A; the real chain renders only X and B and re-indexes A in owner order", async () => {
  const f = fixture(), fresh = f.create("fresh")
  const input = { ...f.input, sectioning: { ...f.input.sectioning, sections: f.input.sectioning.sections.map((section, i) =>
    i === 0 ? section : { ...section, isPruned: true }) } }
  const rendering = await renderPage(input, f.resolve, fresh.model)
  expect(f.calls).toHaveLength(1)
  for (const { key, entry } of fresh.session.snapshot()) f.accepted.set(key, entry)
  const evidence = acceptStoryboardGeneration({ recipe: f.recipe(), rendering, renderingVersion: 1, freshSectionId: "p1s1" })
  const acceptedA = structuredClone(rendering.sections[0])
  expect(acceptedA).toMatchObject({ sectionId: "p1s1", sectionIndex: 0 })
  // A valid, consumed (unpruned) owner X is inserted before A by Sectioning.
  const [a] = f.input.sectioning.sections
  f.input.sectioning = PageSectioningOutput.parse({ ...f.input.sectioning, sections: [
    { ...a, sectionId: "p1s0", nodes: [{ ...a.nodes[0], nodeId: "p1t0", text: "Inserted" }] }, ...f.input.sectioning.sections] })
  expect(f.recipe().owners.map(owner => owner.sectionId)).toEqual(["p1s0", "p1s1", "p1s2"])
  const ordinary = f.create("ordinary")
  // A's exact request is an accepted overlay entry, so provider counts alone
  // cannot tell retention from a cache hit: observe the model before its cache.
  const generated = vi.spyOn(ordinary.model, "generateObject")
  const result = await renderOrdinaryStoryboardPage({ recipe: f.recipe(), rendering, renderingVersion: 1, evidence }, f.input, f.resolve, ordinary.model)
  expect(result.reused).toBe(false)
  expect(result.retainedSectionIds).toEqual(["p1s1"])
  expect(generated.mock.calls.map(([request]) => request.context?.section_id)).toEqual(["p1s0", "p1s2"])
  expect(f.calls.slice(1).map(call => JSON.parse(call.messages[0].content as string).section_id)).toEqual(["p1s0", "p1s2"])
  expect(result.rendering.sections.map(section => [section.sectionId, section.sectionIndex])).toEqual([["p1s0", 0], ["p1s1", 1], ["p1s2", 2]])
  expect(result.rendering.sections[0].html).toContain("Inserted")
  expect(result.rendering.sections[1]).toEqual({ ...acceptedA, sectionIndex: 1 })
  expect(rendering.sections[0]).toEqual(acceptedA)
})

it("AC-22h: failed/cancelled B cannot mutate retained A or publish completion evidence", async () => {
  const f = fixture(), first = f.create("ordinary")
  const rendering = await renderPage(f.input, f.resolve, first.model)
  const evidence = acceptStoryboardGeneration({ recipe: f.recipe(), rendering, renderingVersion: 1, freshSectionId: "p1s1" })
  const original = structuredClone(rendering)
  const failing = { renderPrompt: first.model.renderPrompt, generateObject: vi.fn(async () => { throw new Error("B failed") }) }
  await expect(renderOrdinaryStoryboardPage({ recipe: f.recipe(), rendering, renderingVersion: 1, evidence }, f.input, f.resolve, failing)).rejects.toThrow("B failed")
  expect(rendering).toEqual(original)
  expect(evidence.page).toBeUndefined()
  const controller = new AbortController(); controller.abort(new Error("cancelled"))
  await expect(renderOrdinaryStoryboardPage({ recipe: f.recipe(), rendering, renderingVersion: 1, evidence }, f.input, f.resolve, failing, undefined, undefined,
    { signal: controller.signal })).rejects.toThrow("cancelled")
  expect(failing.generateObject).toHaveBeenCalledTimes(1)
})

