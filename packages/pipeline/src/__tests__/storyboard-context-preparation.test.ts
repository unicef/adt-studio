import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import { isCapturedPromptContexts } from "@adt/llm"
import { storyboardContextClosureReceipt, assertStoryboardContextClosures } from "../storyboard-context-receipts.js"
import { readStoryboardProtection } from "../storyboard-admission.js"
import { prepareStoryboardOperationEvidence, validatePreparedStoryboardOperation, prepareStoryboardContextEvidence, preparedStoryboardPageInput, releasePreparedStoryboardPageInput, preparedStoryboardPageFailure } from "../storyboard-context-preparation.js"
import { buildRenderSectionInputs, buildRenderStrategyResolver } from "../web-rendering.js"
import { buildLlmRenderPromptContext } from "../llm-render-context.js"
import { createStoryboardPromptEngine } from "../storyboard-captured-inputs.js"

const noGuide = { resolveStyleguide: () => undefined }
let root: string, configPath: string, versionDir: string
let storage: ReturnType<typeof createBookStorage>
const old = "20260101T000000000Z", selected = "20261221T000000000Z"
const writePrompt = (text: string) => fs.writeFileSync(path.join(versionDir, `${selected}.liquid`), text)
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-context-preparation-"))
  configPath = path.join(root, "global.yaml")
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\n")
  storage = createBookStorage("book", root)
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", images: [],
    pageImage: { imageId: "p1_page", buffer: Buffer.from("page pixels"), hash: "fixture", width: 1, height: 1, format: "png" } })
  storage.putNodeData("page-sectioning", "p1", { reasoning: "", sections: [{ sectionId: "p1_sec001", sectionType: "text", pageNumber: 1,
    isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "p1_text", role: "text", text: "Words", isPruned: false }] }] })
  writeSectioningLifecycle(path.join(root, "book"), "page", true)
  versionDir = path.join(root, "book", "prompts", ".versions", "web_generation_html")
  fs.mkdirSync(versionDir, { recursive: true })
  fs.writeFileSync(path.join(versionDir, ".current"), `${selected}.liquid`)
  fs.writeFileSync(path.join(versionDir, `${old}.liquid`), "HISTORICAL HELD BODY")
  writePrompt(`{% assign target = "${old}" %}{% include target %} {{ section_id }}`)
})
afterEach(() => { vi.restoreAllMocks(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })
const prepare = () => prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide, { intent: { kind: "stage" } })

it("renders the exact prepared initial context from held historical bytes without refreshing its receipt", async () => {
  const admission = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide, { mode: "stage" })
  validatePreparedStoryboardOperation(admission)
  expect(() => validatePreparedStoryboardOperation(admission)).toThrow("must be prepared again")
  expect(isCapturedPromptContexts(admission.captured.prompts)).toBe(true)
  expect(admission.snapshot.contextClosures).toHaveLength(1)
  const receipt = JSON.stringify(admission.snapshot)
  const input = preparedStoryboardPageInput(admission, "p1")!
  const [section] = [...buildRenderSectionInputs(input, buildRenderStrategyResolver(admission.captured.config))]
  const context = buildLlmRenderPromptContext(section.sectionInput, section.config).promptContext
  fs.writeFileSync(path.join(versionDir, `${old}.liquid`), "later saved bytes")
  const text = await createStoryboardPromptEngine(admission.captured).renderText(section.config.promptName, context, { modelId: section.config.modelId })
  expect(text).toContain("HISTORICAL HELD BODY")
  expect(text).not.toContain("later saved bytes")
  expect(JSON.stringify(admission.snapshot)).toBe(receipt)
  releasePreparedStoryboardPageInput(admission, "p1")
  expect(preparedStoryboardPageInput(admission, "p1")).toBeUndefined()
})

it("rejects a relevant source mutation after async evaluation starts", async () => {
  const original = fs.readFileSync
  let scheduled = false
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof original>) => {
    const result = original(...args)
    if (!scheduled && String(args[0]) === path.join(versionDir, `${old}.liquid`)) {
      scheduled = true
      queueMicrotask(() => fs.writeFileSync(path.join(versionDir, `${old}.liquid`), "changed during preparation"))
    }
    return result
  }) as typeof original)
  await expect(prepare()).rejects.toMatchObject({ code: "STORYBOARD_INPUT_CHANGED", cause: { code: "CONTEXT_INPUT_CHANGED" } })
  expect(scheduled).toBe(true)
})

it("does not silently refresh an already issued closure when the base protection still matches", async () => {
  storage.putNodeData("web-rendering", "p1", { source: "manual", sections: [] })
  const initial = await prepare()
  const consent = { action: "stage" as const, inputReceipt: initial.snapshot.inputReceipt, pages: initial.snapshot.pages,
    sectionIds: [], contextClosures: initial.snapshot.contextClosures }
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "stage", priorConsent: consent } })).resolves.toHaveProperty("snapshot.contextClosures")
  fs.writeFileSync(path.join(versionDir, `${old}.liquid`), "relevant dependency changed")
  expect(readStoryboardProtection(storage, "book", root, configPath, noGuide).inputReceipt).toBe(consent.inputReceipt)
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "stage", priorConsent: consent } })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
})

it("rechecks original protected output after the asynchronous preparation", async () => {
  storage.putNodeData("web-rendering", "p1", { source: "manual", sections: [] })
  const originalState = readStoryboardProtection(storage, "book", root, configPath, noGuide)
  const consent = { action: "stage" as const, inputReceipt: originalState.inputReceipt, pages: originalState.pages, sectionIds: [] }
  const read = fs.readFileSync
  let scheduled = false
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof read>) => {
    const result = read(...args)
    if (!scheduled && String(args[0]) === path.join(versionDir, `${old}.liquid`)) {
      scheduled = true
      queueMicrotask(() => storage.putNodeData("web-rendering", "p1", { source: "manual", sections: [], note: "new protected version" }))
    }
    return result
  }) as typeof read)
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "stage", priorConsent: consent } })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  expect(scheduled).toBe(true)
})

it.each(["static", "pruned"])("does not materialize images for %s initial work", async kind => {
  if (kind === "static") writePrompt("static {{ section_id }}")
  else {
    const tree = storage.getLatestNodeData("page-sectioning", "p1")!.data as { sections: { isPruned: boolean }[] }
    tree.sections[0].isPruned = true
    storage.putNodeData("page-sectioning", "p1", tree)
  }
  const image = vi.spyOn(storage, "getImageBase64").mockImplementation(() => { throw new Error("unexpected image read") })
  const page = vi.spyOn(storage, "getPageImageBase64").mockImplementation(() => { throw new Error("unexpected page read") })
  const admission = await prepare()
  expect(admission.snapshot.contextClosures).toBeUndefined()
  expect(image).not.toHaveBeenCalled()
  expect(page).not.toHaveBeenCalled()
  expect(preparedStoryboardPageInput(admission, "p1")).toBeUndefined()
})

it.each([[], ["outside"], ["p1", "p1"]].map(requestPageIds => ({ requestPageIds })))("refuses invalid internal preview scope $requestPageIds", async ({ requestPageIds }) => {
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "stage" }, requestPageIds })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
})

it("keeps full-window layout consent when final preparation is scoped", async () => {
  storage.putExtractedPage({ pageId: "p2", pageNumber: 2, text: "Other page", images: [],
    pageImage: { imageId: "p2_page", buffer: Buffer.from("pixels two"), hash: "fixture", width: 1, height: 1, format: "png" } })
  storage.putNodeData("web-rendering", "p1", { source: "manual", sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text", html: '<section data-section-id="p1_sec001">saved reflowable</section>', reasoning: "" }] })
  fs.appendFileSync(configPath, "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  const snapshot = readStoryboardProtection(storage, "book", root, configPath, noGuide)
  expect(snapshot.layoutSwitch).toBe(true)
  expect(snapshot.pages).toHaveLength(2)
  const priorConsent = { action: "layout-switch" as const, inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.slice(0, 1), sectionIds: [] }
  const images = vi.spyOn(storage, "getPageImageBase64")
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "stage", priorConsent } })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  expect(images).not.toHaveBeenCalled()
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "stage" }, requestPageIds: ["p1"] })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
})

it("does not reinterpret targeted consent or a supplied scope as stage replacement authority", async () => {
  const snapshot = readStoryboardProtection(storage, "book", root, configPath, noGuide)
  const priorConsent = { action: "section" as const, inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: ["p1_sec001"] }
  const images = vi.spyOn(storage, "getPageImageBase64")
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "stage", priorConsent } })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "stage", priorConsent: { ...priorConsent, action: "stage", sectionIds: [] } }, requestPageIds: ["p1"] })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "targeted", priorConsent, request: { pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["p1_sec001"] } }, requestPageIds: ["p1"] })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  expect(images).not.toHaveBeenCalled()
})

it("refuses required s1 evidence evaluated for s2 even with equal counts", async () => {
  const source = storage.getLatestNodeData("page-sectioning", "p1")!.data as { sections: Array<Record<string, unknown>> }
  storage.putNodeData("page-sectioning", "p1", { ...source, sections: [...source.sections, { ...source.sections[0], sectionId: "p1_sec002" }] })
  const pair = await prepare()
  if (!isCapturedPromptContexts(pair.captured.prompts)) throw new Error("Expected evaluated contexts")
  const request = { pageId: "p1", origin: { kind: "stage" as const, scope: "page" as const }, sectionIds: [] }
  const evidence = { ...pair.captured.prompts.evaluations[0], sectionId: "p1_sec001" }
  expect(() => storyboardContextClosureReceipt(pair.snapshot, request, pair.captured.digest, [evidence], ["p1_sec001"])).not.toThrow()
  expect(() => storyboardContextClosureReceipt(pair.snapshot, request, pair.captured.digest, [{ ...evidence, sectionId: "p1_sec002" }], ["p1_sec001"])).toThrow("STORYBOARD_INPUT_CHANGED")
})
it("static preparation refuses supplied obsolete dynamic evidence with fresh ordinary guards", async () => {
  const dynamic = await prepare()
  expect(dynamic.snapshot.contextClosures).toHaveLength(1)
  writePrompt("static {{ section_id }}")
  const current = readStoryboardProtection(storage, "book", root, configPath, noGuide)
  const priorConsent = { action: "stage" as const, inputReceipt: current.inputReceipt, pages: current.pages, sectionIds: [] }
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide, { intent: { kind: "stage", priorConsent } })).resolves.toHaveProperty("snapshot")
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide, { intent: { kind: "stage", priorConsent: { ...priorConsent, contextClosures: dynamic.snapshot.contextClosures } } })).rejects.toThrow("Review the current Storyboard inputs before retrying.")
})
it("configuration receipt alone invalidates the old closure while all other guard fields remain equal", async () => {
  const pair = await prepare()
  if (!isCapturedPromptContexts(pair.captured.prompts)) throw new Error("Expected evaluated contexts")
  const request = { pageId: "p1", origin: { kind: "stage" as const, scope: "page" as const }, sectionIds: [] }
  const evidence = [{ ...pair.captured.prompts.evaluations[0], sectionId: "p1_sec001" }]
  const old = storyboardContextClosureReceipt(pair.snapshot, request, pair.captured.digest, evidence, ["p1_sec001"])
  expect(() => assertStoryboardContextClosures([old], [old], ["p1"], ["p1"])).not.toThrow()
  const changed = { ...pair.snapshot, configurationReceipt: "0".repeat(64) }
  const fresh = storyboardContextClosureReceipt(changed, request, pair.captured.digest, evidence, ["p1_sec001"])
  expect(fresh.requestDigest).not.toBe(old.requestDigest)
  expect(() => assertStoryboardContextClosures([fresh], [old], ["p1"], ["p1"])).toThrow("STORYBOARD_INPUT_CHANGED")
})
