import { describe, expect, it, vi } from "vitest"
import type { Storage } from "@adt/storage"
import { AppConfig, DEFAULT_TYPOGRAPHY, PageSectioningOutput, type StoryboardRenderRequest } from "@adt/types"
import { readStoryboardRenderPageInput } from "../storyboard-render-input.js"
import { renderPage, buildRenderStrategyResolver, type RenderSectionInput, type RenderConfig } from "../web-rendering.js"
import type { LLMModel } from "@adt/llm"
import { buildLlmRenderPromptContext } from "../llm-render-context.js"

const captured = vi.hoisted(() => [] as { input: RenderSectionInput; config: RenderConfig }[])
vi.mock("../render-llm.js", () => ({ renderSectionLlm: async (input: RenderSectionInput, config: RenderConfig) => {
  captured.push({ input, config })
  return { sectionId: input.section.sectionId, sectionIndex: input.sectionIndex, sectionType: input.section.sectionType, reasoning: "fixture", html: "<p>Words</p>" }
} }))
async function sectionInputs(input: Parameters<typeof renderPage>[0]) {
  captured.length = 0
  await renderPage(input, buildRenderStrategyResolver(config), {} as LLMModel)
  return [...captured]
}

const config = AppConfig.parse({ structure_types: {}, role_types: {}, editing_language: "ar" })
const shared = { typography: DEFAULT_TYPOGRAPHY, bookFonts: [], pageDirection: "rtl" as const }
function thrown(run: () => unknown): unknown {
  try { run() } catch (error) { return error }
  throw new Error("Expected the operation to throw")
}
const request: Pick<StoryboardRenderRequest, "pageId" | "origin" | "sectionIds"> = {
  pageId: "p1", origin: { kind: "stage", scope: "page" }, sectionIds: [],
}
function fixture() {
  const section = (id: string) => ({ sectionId: id, sectionType: "text", pageNumber: 1, isPruned: false,
    backgroundColor: "white", textColor: "black", sourcePageIds: ["p2"],
    nodes: [{ nodeId: `${id}_text`, role: "text", text: "Words", isPruned: false }, { nodeId: "external", role: "image", isPruned: false }],
  })
  const tree = { reasoning: "fixture", sections: [section("first"), section("second")] }
  PageSectioningOutput.parse(tree)
  const rows = new Map<string, unknown>([["page-sectioning", tree]])
  const image = vi.fn((id: string) => `image-${id}`)
  const pageImage = vi.fn((id: string) => `page-${id}`)
  const storage = {
    getLatestNodeData: (node: string) => rows.has(node) ? { version: 1, data: rows.get(node) } : null,
    getPageImages: () => [{ imageId: "kept", width: 11, height: 12 }, { imageId: "filtered", width: 21, height: 22 }],
    getImageDimensions: () => ({ width: 31, height: 32 }),
    getImageBase64: image, getPageImageBase64: pageImage,
  } as unknown as Storage
  return { storage, tree, rows, image, pageImage }
}

describe("shared Storyboard initial inputs", () => {
  it("preserves stage fallback, CLI required classification, and targeted all-image semantics", () => {
    const { storage, rows } = fixture()
    expect([...readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "stage" }).images.keys()])
      .toEqual(["kept", "filtered", "external"])
    expect(() => readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "cli" })).toThrow("Required page inputs")
    rows.set("image-filtering", { images: [{ imageId: "kept", isPruned: false }, { imageId: "filtered", isPruned: true }] })
    expect([...readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "stage" }).images.keys()])
      .toEqual(["kept", "external"])
    expect([...readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "targeted" }).images.keys()])
      .toEqual(["kept", "filtered", "external"])
  })

  it("retains exact instruction combination, original indices and source-page bytes in the real context builder", async () => {
    const { storage, tree } = fixture()
    const targeted = { ...request, origin: { kind: "stage" as const, scope: "section" as const,
      userInstruction: "  user words  ", automaticInstruction: " \n automatic words\n " }, sectionIds: ["second"] }
    const input = readStoryboardRenderPageInput(storage, "book", targeted, { mode: "targeted", shared: { ...shared, styleguide: "held guide" } })
    const sections = await sectionInputs(input)
    expect(sections).toHaveLength(1)
    expect(sections[0].input.sectionIndex).toBe(1)
    const context = buildLlmRenderPromptContext(sections[0].input, sections[0].config).promptContext
    expect(context).toMatchObject({ user_instructions: "automatic words\n\nuser words", styleguide: "held guide",
      page_image_base64: "page-p1", source_pages: [{ page_id: "p2", image_base64: "page-p2" }], page_direction: "rtl" })
    expect(tree.sections[0].isPruned).toBe(false)
    expect(input.images.get("external")).toEqual({ base64: "image-external", width: 31, height: 32 })
  })

  it("preserves per-executor missing-reference behavior and propagates cancellation", () => {
    const { storage, image } = fixture()
    image.mockImplementation(id => { if (id === "external") throw new Error("missing external"); return id })
    expect(readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "stage" }).images.has("external")).toBe(false)
    let refusal: unknown
    try { readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "targeted" }) } catch (error) { refusal = error }
    expect(refusal).toMatchObject({ code: "STORYBOARD_PAGE_INPUT_MISSING", cause: expect.objectContaining({ message: "missing external" }) })
    const controller = new AbortController()
    controller.abort(new Error("stopped"))
    image.mockClear()
    expect(() => readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "stage", signal: controller.signal })).toThrow("stopped")
    expect(image).not.toHaveBeenCalled()
  })

  it("passes through operation-owned getter witnesses without a second image read", async () => {
    const { storage, image, pageImage } = fixture()
    const input = readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "targeted" })
    const reads = image.mock.calls.length + pageImage.mock.calls.length
    image.mockImplementation(() => { throw new Error("live read after preparation") })
    pageImage.mockImplementation(() => { throw new Error("live read after preparation") })
    const contexts = (await sectionInputs(input))
      .map(section => buildLlmRenderPromptContext(section.input, section.config).promptContext)
    expect(contexts).toHaveLength(2)
    expect(contexts.every(context => context.page_image_base64 === "page-p1")).toBe(true)
    expect(image.mock.calls.length + pageImage.mock.calls.length).toBe(reads)
  })
})

it("preserves a null classification row as an empty classified image list", () => {
  const { storage, rows } = fixture()
  rows.set("image-filtering", null)
  expect([...readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "stage" }).images.keys()]).toEqual(["external"])
  expect(() => readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "cli" })).toThrow("Required page inputs")
})


it.each([[], ["outside"], ["first", "first"]].map(sectionIds => ({ sectionIds })))("refuses invalid section IDs $sectionIds before reading any images", ({ sectionIds }) => {
  const { storage, image, pageImage } = fixture()
  const invalid = { ...request, origin: { kind: "section-rerender" as const, scope: "section" as const }, sectionIds }
  expect(() => readStoryboardRenderPageInput(storage, "book", invalid, { shared, mode: "targeted" })).toThrow("STORYBOARD_INPUT_CHANGED")
  expect(image).not.toHaveBeenCalled()
  expect(pageImage).not.toHaveBeenCalled()
})

it("uses listed dimensions and only falls back for external references", () => {
  const { storage } = fixture()
  const dimensions = vi.spyOn(storage, "getImageDimensions")
  const input = readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "stage" })
  expect(input.images.get("kept")).toEqual({ base64: "image-kept", width: 11, height: 12 })
  expect(input.images.get("filtered")).toEqual({ base64: "image-filtered", width: 21, height: 22 })
  expect(dimensions.mock.calls).toEqual([["external"]])
})

it("preserves private missing-image cause and exact cancellation after a referenced-image exception", () => {
  const { storage, image, pageImage } = fixture()
  const cause = new Error("private physical path")
  image.mockImplementation(id => { if (id === "external") throw cause; return id })
  let failure: unknown
  try { readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "targeted" }) } catch (error) { failure = error }
  expect(failure).toMatchObject({ code: "STORYBOARD_PAGE_INPUT_MISSING", cause })
  expect((failure as Error & { cause: unknown }).cause).toBe(cause)
  expect(Object.keys(failure as object)).not.toContain("cause")
  expect(JSON.stringify(failure)).not.toContain("private physical path")
  expect((failure as Error).message).not.toContain("private physical path")
  const controller = new AbortController(), reason = new Error("during missing referenced bytes")
  image.mockImplementation(id => { if (id === "external") { controller.abort(reason); throw cause }; return id })
  expect(thrown(() => readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "stage", signal: controller.signal }))).toBe(reason)
  expect(pageImage).not.toHaveBeenCalled()
})

it("checks cancellation between individual image acquisitions", () => {
  const { storage, image, pageImage } = fixture()
  const controller = new AbortController(), reason = new Error("first image cancelled")
  image.mockImplementation(id => { controller.abort(reason); return id })
  expect(thrown(() => readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "stage", signal: controller.signal }))).toBe(reason)
  expect(image.mock.calls).toEqual([["kept"]])
  expect(pageImage).not.toHaveBeenCalled()
})


it.each(["absent", "null", "invalid", "syntax", "other"])("validates sectioning %s before images without normalizing unrelated storage errors", kind => {
  const { storage, rows, image, pageImage } = fixture()
  const other = new Error("unrelated storage failure")
  if (kind === "absent") rows.delete("page-sectioning")
  if (kind === "null") rows.set("page-sectioning", null)
  if (kind === "invalid") rows.set("page-sectioning", { reasoning: "bad", sections: "invalid" })
  if (kind === "syntax" || kind === "other") vi.spyOn(storage, "getLatestNodeData").mockImplementation(() => { throw kind === "syntax" ? new SyntaxError("bad JSON") : other })
  if (kind === "other") expect(thrown(() => readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "stage" }))).toBe(other)
  else expect(() => readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "stage" })).toThrow("STORYBOARD_PAGE_INPUT_MISSING")
  expect(image).not.toHaveBeenCalled()
  expect(pageImage).not.toHaveBeenCalled()
})

it.each(["absent", "null", "invalid", "syntax"])("requires valid CLI classification for %s while targeted ignores it", kind => {
  const { storage, rows } = fixture()
  if (kind === "null") rows.set("image-filtering", null)
  if (kind === "invalid") rows.set("image-filtering", { images: "invalid" })
  if (kind === "syntax") {
    const read = storage.getLatestNodeData
    vi.spyOn(storage, "getLatestNodeData").mockImplementation((...args) => {
      if (args[0] === "image-filtering") throw new SyntaxError("classification JSON")
      return read(...args)
    })
  }
  expect(() => readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "cli" })).toThrow("STORYBOARD_PAGE_INPUT_MISSING")
  expect([...readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "targeted" }).images.keys()]).toEqual(["kept", "filtered", "external"])
})

it("does not turn malformed stage classification into fallback image inventory", () => {
  const { storage, rows, image } = fixture()
  rows.set("image-filtering", { images: "invalid" })
  expect(() => readStoryboardRenderPageInput(storage, "book", request, { shared, mode: "stage" })).toThrow(TypeError)
  expect(image).not.toHaveBeenCalled()
})
