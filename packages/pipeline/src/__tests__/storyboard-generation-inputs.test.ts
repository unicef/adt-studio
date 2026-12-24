import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { PageSectioningOutput, type AppConfig } from "@adt/types"
import { captureStoryboardInputs } from "../storyboard-captured-inputs.js"
import { captureFixedStoryboardGeneration, captureReflowableStoryboardInputs, createStoryboardGenerationDependencies } from "../storyboard-generation-inputs.js"
import { createStoryboardImageWitness } from "../storyboard-image-witness.js"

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
  return { storage, sectioning, options: { storage, label: "book", pageId: "p1", language: "en",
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
