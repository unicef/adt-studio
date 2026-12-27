import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { PageSectioningOutput, WebRenderingOutput, StoryboardRenderRequest, StoryboardConsent } from "@adt/types"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import { isCapturedPromptContexts } from "@adt/llm"
import { storyboardContextClosureReceipt, assertStoryboardContextClosures } from "../storyboard-context-receipts.js"
import { readStoryboardProtection, observeStoryboardProtection } from "../storyboard-admission.js"
import { prepareStoryboardOperationEvidence, validatePreparedStoryboardOperation, prepareStoryboardContextEvidence, preparedStoryboardPageInput, releasePreparedStoryboardPageInput, preparedStoryboardPageFailure, isStoryboardMissingPromptPreparation, preparedStoryboardContextSections, assertPreparedStoryboardPage, preparedStoryboardOperationRequests } from "../storyboard-context-preparation.js"
import { buildRenderSectionInputs, buildRenderStrategyResolver } from "../web-rendering.js"
import { buildLlmRenderPromptContext } from "../llm-render-context.js"
import * as renderInputs from "../storyboard-render-input.js"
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
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [],
    pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("page pixels"), hash: "fixture", width: 1, height: 1, format: "png" } })
  storage.putNodeData("page-sectioning", "p1", { reasoning: "", sections: [{ sectionId: "p1_sec001", sectionType: "text", pageNumber: 1,
    isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "p1_text", role: "text", text: "Words", isPruned: false }] }] })
  writeSectioningLifecycle(path.join(root, "book"), "page", true)
  versionDir = path.join(root, "book", "prompts", ".versions", "web_generation_html")
  fs.mkdirSync(versionDir, { recursive: true })
  fs.writeFileSync(path.join(versionDir, ".current"), `${selected}.liquid`)
  fs.writeFileSync(path.join(versionDir, `${old}.liquid`), "HISTORICAL HELD BODY")
  writePrompt(`{% assign target = "${old}" %}{% include target %} {{ section_id }}`)
  PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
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
  storage.putExtractedPage({ pageId: "p2", pageNumber: 2, text: "Other page", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [],
    pageImage: { pageId: "p2", imageId: "p2_page", buffer: Buffer.from("pixels two"), hash: "fixture", width: 1, height: 1, format: "png" } })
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


it("classifies a real missing computed include privately and refuses preview evidence", async () => {
  writePrompt('{% assign target = "absent_dependency" %}{% include target %}')
  const failure = await prepare().catch(error => error)
  expect(failure).toMatchObject({ code: "STORYBOARD_PAGE_INPUT_MISSING" })
  expect(isStoryboardMissingPromptPreparation(failure)).toBe(true)
  expect(isStoryboardMissingPromptPreparation({ ...failure })).toBe(false)
  expect(JSON.stringify(failure)).not.toContain(versionDir)
  expect(failure.message).not.toContain(root)
})

it("separates evaluated dynamic identity from original protection identity and keeps static completeness", async () => {
  const original = observeStoryboardProtection(storage, "book", root, configPath, noGuide)
  const dynamic = await prepare()
  expect(dynamic.captured.protectionDigest).toBe(original.captured.digest)
  expect(dynamic.captured.digest).not.toBe(original.captured.digest)
  expect(dynamic.captured.complete).toBe(false)
  expect((await prepare()).captured.digest).toBe(dynamic.captured.digest)
  writePrompt("static {{ section_id }}")
  const plain = await prepare()
  expect(plain.captured.complete).toBe(true)
  expect(plain.snapshot.contextClosures).toBeUndefined()
})

it("hydrates and evaluates only the requested preview page with a real neighboring page", async () => {
  storage.putExtractedPage({ pageId: "p2", pageNumber: 2, text: "Second", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [],
    pageImage: { pageId: "p2", imageId: "p2_page", buffer: Buffer.from("second pixels"), hash: "fixture", width: 1, height: 1, format: "png" } })
  const tree = structuredClone(storage.getLatestNodeData("page-sectioning", "p1")!.data) as { sections: Array<Record<string, unknown>> }
  tree.sections[0].sectionId = "p2_sec001"
  storage.putNodeData("page-sectioning", "p2", tree)
  const reads = vi.spyOn(storage, "getPageImageBase64")
  const selected = await prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "stage" }, requestPageIds: ["p2"] })
  expect(reads.mock.calls.map(call => call[0])).toEqual(["p2"])
  expect(preparedStoryboardContextSections(selected).map(scope => scope.request.pageId)).toEqual(["p2"])
  reads.mockClear()
  const both = await prepare()
  expect(reads.mock.calls.map(call => call[0]).sort()).toEqual(["p1", "p2"])
  expect(preparedStoryboardContextSections(both)).toHaveLength(2)
})


it("holds selected guide content in both execution input and the actual prepared prompt", async () => {
  fs.appendFileSync(configPath, "styleguide: house\n")
  writePrompt(`{% assign target = "${old}" %}{% include target %} {{ styleguide }}`)
  let guide = "ORIGINAL GUIDE WORDS"
  const sources = { resolveStyleguide: () => guide }
  const admission = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, sources, { mode: "stage" })
  guide = "CHANGED GUIDE WORDS"
  const input = preparedStoryboardPageInput(admission, "p1")!
  expect(input.styleguide).toBe("ORIGINAL GUIDE WORDS")
  const [section] = [...buildRenderSectionInputs(input, buildRenderStrategyResolver(admission.captured.config))]
  const context = buildLlmRenderPromptContext(section.sectionInput, section.config).promptContext
  expect(context.styleguide).toBe("ORIGINAL GUIDE WORDS")
  expect(await createStoryboardPromptEngine(admission.captured).renderText(section.config.promptName, context, { modelId: section.config.modelId }))
    .toContain("ORIGINAL GUIDE WORDS")
  const fresh = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, sources, { mode: "stage" })
  expect(preparedStoryboardPageInput(fresh, "p1")!.styleguide).toBe("CHANGED GUIDE WORDS")
})

it("isolates both the acquired reader object and each returned execution view", async () => {
  const realRead = renderInputs.readStoryboardRenderPageInput
  let acquired: ReturnType<typeof realRead> | undefined
  vi.spyOn(renderInputs, "readStoryboardRenderPageInput").mockImplementation((...args) => {
    const input = realRead(...args)
    acquired = input
    // Deliberate internal retained-reader alias; this probes the hold barrier,
    // separately from the public accessor's renderer-mutation barrier below.
    queueMicrotask(() => { input.pageImageBase64 = "changed retained reader alias" })
    return input
  })
  const pair = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide, { mode: "stage" })
  expect(acquired!.pageImageBase64).toBe("changed retained reader alias")
  const first = preparedStoryboardPageInput(pair, "p1")!
  expect(first.pageImageBase64).toBe(Buffer.from("page pixels").toString("base64"))
  first.pageImageBase64 = "renderer changed bytes"
  first.sectioning.sections[0].nodes.length = 0
  const second = preparedStoryboardPageInput(pair, "p1")!
  expect(second.pageImageBase64).toBe(Buffer.from("page pixels").toString("base64"))
  expect(second.sectioning.sections[0].nodes).toHaveLength(1)
})

it("uses the operation image facade while retaining original metadata and static no-read behavior", async () => {
  const live = vi.spyOn(storage, "getPageImageBase64").mockImplementation(() => { throw new Error("live bytes forbidden") })
  const facade = vi.fn(() => ({ getImageBase64: () => "held image", getPageImageBase64: (id: string) => `held-${id}` }))
  const pair = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "stage", pageInputStorage: facade })
  expect(preparedStoryboardPageInput(pair, "p1")!.pageImageBase64).toBe("held-p1")
  expect(preparedStoryboardContextSections(pair)).toHaveLength(1)
  expect(facade).toHaveBeenCalledExactlyOnceWith("p1")
  expect(live).not.toHaveBeenCalled()
  writePrompt("static {{ section_id }}")
  facade.mockClear()
  await prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide, { mode: "stage", pageInputStorage: facade })
  expect(facade).not.toHaveBeenCalled()
})

it("rejects preview as operation authority and enforces page scope and exact entry abort reason", async () => {
  const preview = await prepare()
  expect(() => assertPreparedStoryboardPage(preview, "p1")).toThrow("outside")
  expect(() => preparedStoryboardOperationRequests(preview)).toThrow("not been prepared")
  const pair = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide, { mode: "stage" })
  expect(() => assertPreparedStoryboardPage(pair, "p1")).not.toThrow()
  expect(() => assertPreparedStoryboardPage(pair, "outside")).toThrow("outside")
  const controller = new AbortController(), reason = new Error("unique operation stop")
  controller.abort(reason)
  const reads = vi.spyOn(storage, "getPageImageBase64")
  const metadata = vi.spyOn(storage, "getLatestNodeData")
  await expect(prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "stage", signal: controller.signal })).rejects.toBe(reason)
  expect(reads).not.toHaveBeenCalled()
  expect(metadata).not.toHaveBeenCalled()
})


function addSecondPage() {
  storage.putExtractedPage({ pageId: "p2", pageNumber: 2, text: "Second", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [],
    pageImage: { pageId: "p2", imageId: "p2_page", buffer: Buffer.from("second pixels"), hash: "fixture", width: 1, height: 1, format: "png" } })
  const tree = structuredClone(storage.getLatestNodeData("page-sectioning", "p1")!.data) as { sections: Array<Record<string, unknown>> }
  tree.sections[0].sectionId = "p2_sec001"
  storage.putNodeData("page-sectioning", "p2", tree)
}

it("retains a hydrated evaluation failure per page while the genuine successful neighbor remains usable", async () => {
  addSecondPage()
  fs.writeFileSync(path.join(versionDir, "broken.liquid"), "{% genuinely_unknown_liquid_tag %}")
  writePrompt(`{% if section_id == "p1_sec001" %}{% assign target = "broken" %}{% else %}{% assign target = "${old}" %}{% endif %}{% include target %}`)
  const images = vi.spyOn(storage, "getPageImageBase64")
  const pair = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide, { mode: "stage" })
  expect(images.mock.calls.map(call => call[0])).toEqual(["p1", "p2"])
  const failure = preparedStoryboardPageFailure(pair, "p1")!
  expect(failure).toMatchObject({ code: "STORYBOARD_PAGE_INPUT_MISSING" })
  expect(isStoryboardMissingPromptPreparation(failure)).toBe(false)
  expect(Object.keys(failure)).not.toContain("cause")
  let assertedFailure: unknown
  try { assertPreparedStoryboardPage(pair, "p1") } catch (error) { assertedFailure = error }
  expect(assertedFailure).toBe(failure)
  expect(() => assertPreparedStoryboardPage(pair, "p2")).not.toThrow()
  expect(preparedStoryboardPageInput(pair, "p1")).toBeUndefined()
  expect(preparedStoryboardPageInput(pair, "p2")).toBeDefined()
  expect(preparedStoryboardContextSections(pair).map(scope => scope.request.pageId)).toEqual(["p2"])
  expect(pair.snapshot.contextClosures!.map(closure => closure.pageId)).toEqual(["p2"])
  let issuedPreview = false
  await expect(prepare().then(value => { issuedPreview = true; return value })).rejects.toBeInstanceOf(Error)
  expect(issuedPreview).toBe(false)
})

it.each(["stage", "targeted", "cli"] as const)("forwards actual operation mode %s to classification handling", async mode => {
  const pair = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide, { mode })
  if (mode === "cli") {
    expect(preparedStoryboardPageFailure(pair, "p1")).toMatchObject({ code: "STORYBOARD_PAGE_INPUT_MISSING" })
    expect(preparedStoryboardPageInput(pair, "p1")).toBeUndefined()
  } else {
    expect(preparedStoryboardPageFailure(pair, "p1")).toBeUndefined()
    expect(preparedStoryboardPageInput(pair, "p1")).toBeDefined()
  }
})

it("preserves an exact abort reason raised during actual initial image acquisition", async () => {
  addSecondPage()
  const controller = new AbortController(), reason = { stop: "during real input work" }
  const read = storage.getPageImageBase64
  const images = vi.spyOn(storage, "getPageImageBase64").mockImplementation(id => {
    const result = read(id)
    controller.abort(reason)
    return result
  })
  await expect(prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "stage", signal: controller.signal })).rejects.toBe(reason)
  expect(images.mock.calls.map(call => call[0])).toEqual(["p1"])
})

it.each([false, true])("validates supplied page scopes independently of a callback (%s)", async callback => {
  const valid = { pageId: "p1", origin: { kind: "stage" as const, scope: "page" as const }, sectionIds: [] }
  const run = (requests: typeof valid[]) => prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "stage", requests: callback ? () => requests : requests })
  await expect(run([valid])).resolves.toHaveProperty("snapshot.contextClosures")
  await expect(run([valid, valid])).rejects.toThrow("Duplicate rendering scope")
  await expect(run([{ ...valid, pageId: "outside" }])).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
})

it.each(["promise", "thenable"])("refuses and observes a rejected asynchronous scope %s before image work", async kind => {
  const observed = vi.fn()
  const images = vi.spyOn(storage, "getPageImageBase64")
  const value = kind === "promise" ? Promise.reject(new Error("native rejected planner")) : {
    then(_resolve: unknown, reject: (error: Error) => void) { observed(); reject(new Error("custom rejected planner")) },
  }
  await expect(prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "stage", requests: (() => value) as never })).rejects.toThrow("must be synchronous")
  await new Promise(resolve => setImmediate(resolve))
  if (kind === "thenable") expect(observed).toHaveBeenCalledOnce()
  expect(images).not.toHaveBeenCalled()
})


function unpruneRequest(snapshot: ReturnType<typeof readStoryboardProtection>, sectionId = "p1_sec001") {
  return { pageId: "p1", origin: { kind: "unprune" as const, scope: "section" as const }, sectionIds: [sectionId],
    consent: { action: "unprune" as const, inputReceipt: snapshot.inputReceipt,
      pages: snapshot.pages.filter(page => page.pageId === "p1"), sectionIds: [sectionId] } }
}

it("registers only synchronously, attaches fresh evidence without mutating caller consent, and freezes the returned request", async () => {
  addSecondPage()
  const snapshot = readStoryboardProtection(storage, "book", root, configPath, noGuide)
  const later = { pageId: "p2", origin: { kind: "unprune" as const, scope: "section" as const }, sectionIds: ["p2_sec001"],
    consent: { action: "unprune" as const, inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => page.pageId === "p2"), sectionIds: ["p2_sec001"] } }
  const request = unpruneRequest(readStoryboardProtection(storage, "book", root, configPath, noGuide))
  const original = structuredClone(request)
  let retained!: { authorize(request: ReturnType<typeof unpruneRequest>): void }
  const pair = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide, { mode: "stage", requests: (_snapshot, transitions) => {
    retained = transitions
    transitions.authorize(request)
    return [structuredClone(request)]
  } })
  expect(request).toEqual(original)
  const owned = preparedStoryboardOperationRequests(pair)![0]
  expect(owned.consent!.contextClosures).toEqual(pair.snapshot.contextClosures)
  expect(owned.consent!.contextClosures).toHaveLength(1)
  expect(Object.isFrozen(owned)).toBe(true)
  expect(Object.isFrozen(owned.consent!.contextClosures)).toBe(true)
  expect(() => retained.authorize(later)).toThrow("Invalid internal transition scope")
  await Promise.resolve()
  expect(() => retained.authorize(later)).toThrow("Invalid internal transition scope")
  await expect(prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "stage", requests: [request] })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
})

it("closes transition authority when the synchronous planner throws", async () => {
  const request = unpruneRequest(readStoryboardProtection(storage, "book", root, configPath, noGuide))
  let authorize!: (value: StoryboardRenderRequest) => void
  const failure = new Error("planner failure")
  await expect(prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "stage", requests: (_snapshot, transitions) => { authorize = transitions.authorize; throw failure } })).rejects.toBe(failure)
  expect(() => authorize(request)).toThrow("Invalid internal transition scope")
})

it.each(["kind", "duplicate", "omitted", "returned-duplicate"])("refuses invalid registered transition %s before hydration", async variant => {
  const request = unpruneRequest(readStoryboardProtection(storage, "book", root, configPath, noGuide))
  const images = vi.spyOn(storage, "getPageImageBase64")
  await expect(prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "stage", requests: (_snapshot, transitions) => {
      const returned = variant === "kind" ? { ...request, origin: { kind: "section-rerender" as const, scope: "section" as const }, consent: { ...request.consent, action: "section" as const } } : request
      transitions.authorize(returned)
      if (variant === "duplicate") transitions.authorize(request)
      return variant === "omitted" ? [] : variant === "returned-duplicate" ? [returned, returned] : [returned]
    } })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  expect(images).not.toHaveBeenCalled()
})

it("snapshots supplied requests and keeps one-shot validation after original source drift", async () => {
  const requests = [{ pageId: "p1", origin: { kind: "stage" as const, scope: "page" as const }, sectionIds: [] as string[] }]
  const promise = prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide, { mode: "stage", requests })
  requests[0].pageId = "outside"
  requests.push({ ...requests[0] })
  const pair = await promise
  expect(preparedStoryboardOperationRequests(pair)!.map(request => request.pageId)).toEqual(["p1"])
  expect(() => assertPreparedStoryboardPage(pair, "p1")).not.toThrow()
  storage.putNodeData("page-sectioning", "p1", { reasoning: "changed", sections: [] })
  expect(() => validatePreparedStoryboardOperation(pair)).toThrow("STORYBOARD_INPUT_CHANGED")
  expect(() => validatePreparedStoryboardOperation(pair)).toThrow("must be prepared again")
  expect(preparedStoryboardPageInput(pair, "p1")!.sectioning.sections).toHaveLength(1)
})


it("avoids hydration for a static page and evaluates only dynamic sections on a mixed page", async () => {
  fs.appendFileSync(configPath, "section_render_strategies:\n  static_text: static\nrender_strategies:\n  static:\n    render_type: llm\n    config:\n      prompt: plain_static\n")
  fs.writeFileSync(path.join(root, "book", "prompts", "plain_static.liquid"), "static {{ section_id }}")
  addSecondPage()
  const p1 = structuredClone(storage.getLatestNodeData("page-sectioning", "p1")!.data) as { sections: Array<Record<string, unknown>> }
  p1.sections.push({ ...p1.sections[0], sectionId: "p1_sec002", sectionType: "static_text" })
  storage.putNodeData("page-sectioning", "p1", p1)
  const p2 = structuredClone(storage.getLatestNodeData("page-sectioning", "p2")!.data) as typeof p1
  p2.sections[0].sectionType = "static_text"
  storage.putNodeData("page-sectioning", "p2", p2)
  const images = vi.spyOn(storage, "getPageImageBase64")
  const pair = await prepare()
  expect(images.mock.calls.map(call => call[0])).toEqual(["p1"])
  const scopes = preparedStoryboardContextSections(pair)
  expect(scopes.map(scope => scope.request.pageId)).toEqual(["p1"])
  expect(scopes[0].evaluations.map(evaluation => evaluation.sectionId)).toEqual(["p1_sec001"])
  expect(isCapturedPromptContexts(pair.captured.prompts)).toBe(true)
  if (isCapturedPromptContexts(pair.captured.prompts)) expect(pair.captured.prompts.evaluations).toHaveLength(1)
  const snapshot = readStoryboardProtection(storage, "book", root, configPath, noGuide)
  const targeted = (sectionId: string) => prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide, {
    intent: { kind: "targeted", request: { pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: [sectionId] },
      priorConsent: { action: "section", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => page.pageId === "p1"), sectionIds: [sectionId] } },
  })
  images.mockClear()
  expect(preparedStoryboardContextSections(await targeted("p1_sec002"))).toEqual([])
  expect(images).not.toHaveBeenCalled()
  expect(preparedStoryboardContextSections(await targeted("p1_sec001"))).toHaveLength(1)
  expect(images).toHaveBeenCalledExactlyOnceWith("p1")
})

it("excludes a real no-content legacy page from preview hydration and refuses it as targeted authority", async () => {
  addSecondPage()
  storage.putNodeData("page-sectioning", "p2", { reasoning: "blank", sections: [] })
  storage.putNodeData("web-rendering", "p2", WebRenderingOutput.parse({ sections: [] }))
  const snapshot = readStoryboardProtection(storage, "book", root, configPath, noGuide)
  expect(snapshot.pages.find(page => page.pageId === "p2")!.legacyBlank).toBe("no-content")
  const images = vi.spyOn(storage, "getPageImageBase64")
  const pair = await prepare()
  expect(preparedStoryboardContextSections(pair).map(scope => scope.request.pageId)).toEqual(["p1"])
  expect(images.mock.calls.map(call => call[0])).toEqual(["p1"])
  await expect(prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide, { mode: "stage",
    requests: [{ pageId: "p2", origin: { kind: "stage", scope: "page" }, sectionIds: [] }] })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
})

it.each(["duplicate", "outside"])("refuses %s receipt envelope before filtering a valid current page closure", async kind => {
  const pair = await prepare()
  const closure = pair.snapshot.contextClosures![0]
  const consent = { action: "stage" as const, inputReceipt: pair.snapshot.inputReceipt, pages: pair.snapshot.pages, sectionIds: [],
    contextClosures: [closure, kind === "duplicate" ? closure : { ...closure, pageId: "outside" }] }
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "stage", priorConsent: { ...consent, contextClosures: [closure] } } })).resolves.toHaveProperty("snapshot.contextClosures")
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "stage", priorConsent: consent } })).rejects.toThrow("Invalid context receipt scope")
})


it("rejects a returned transition changed to another independently valid current section request", async () => {
  const tree = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
  tree.sections.push({ ...tree.sections[0], sectionId: "p1_sec002" })
  storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse(tree))
  const snapshot = readStoryboardProtection(storage, "book", root, configPath, noGuide)
  const first = StoryboardRenderRequest.parse(unpruneRequest(snapshot))
  const other = StoryboardRenderRequest.parse(unpruneRequest(snapshot, "p1_sec002"))
  const preview = await prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "targeted", request: other, priorConsent: other.consent! } })
  other.consent!.contextClosures = preview.snapshot.contextClosures
  await expect(prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "stage", requests: [other] })).resolves.toHaveProperty("snapshot.contextClosures")
  await expect(prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "stage", requests: (_snapshot, transitions) => { transitions.authorize(first); return [other] } }))
    .rejects.toThrow("registered transition request changed")
})

it("requires original transition consent even for an allowed internal kind", async () => {
  const request = unpruneRequest(readStoryboardProtection(storage, "book", root, configPath, noGuide))
  request.consent.inputReceipt = "0".repeat(64)
  const images = vi.spyOn(storage, "getPageImageBase64")
  await expect(prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "stage", requests: (_snapshot, transitions) => { transitions.authorize(request); return [request] } }))
    .rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  expect(images).not.toHaveBeenCalled()
})

it("requires layout-switch action with an otherwise identical complete current window", async () => {
  storage.putNodeData("web-rendering", "p1", WebRenderingOutput.parse({ source: "manual", sections: [{ sectionId: "p1_sec001", sectionIndex: 0,
    sectionType: "text", html: "<p>Selected output</p>", reasoning: "" }] }))
  fs.appendFileSync(configPath, "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  const snapshot = readStoryboardProtection(storage, "book", root, configPath, noGuide)
  expect(snapshot.layoutSwitch).toBe(true)
  const consent = StoryboardConsent.parse({ action: "layout-switch", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: [] })
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "stage", priorConsent: consent } })).resolves.toHaveProperty("snapshot.layoutSwitch", true)
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "stage", priorConsent: { ...consent, action: "stage" } } })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
})

it("rejects forbidden targeted origin or mismatched section consent before input acquisition", async () => {
  const snapshot = readStoryboardProtection(storage, "book", root, configPath, noGuide)
  const consent = StoryboardConsent.parse({ action: "section", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: ["p1_sec001"] })
  const request = StoryboardRenderRequest.parse({ pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["p1_sec001"] })
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "targeted", priorConsent: consent, request } })).resolves.toHaveProperty("snapshot.contextClosures")
  const images = vi.spyOn(storage, "getPageImageBase64")
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "targeted", priorConsent: consent, request: { ...request, origin: { kind: "editor", scope: "section" } } } })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  await expect(prepareStoryboardContextEvidence(storage, "book", root, configPath, noGuide,
    { intent: { kind: "targeted", priorConsent: { ...consent, sectionIds: [] }, request } })).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  expect(images).not.toHaveBeenCalled()
})


it("keeps callback snapshot mutation separate and attaches only each registered page's own fresh closure", async () => {
  addSecondPage()
  const snapshot = readStoryboardProtection(storage, "book", root, configPath, noGuide)
  const one = unpruneRequest(snapshot)
  const two = { pageId: "p2", origin: { kind: "unprune" as const, scope: "section" as const }, sectionIds: ["p2_sec001"],
    consent: { action: "unprune" as const, inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => page.pageId === "p2"), sectionIds: ["p2_sec001"] } }
  const pair = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide, { mode: "stage", requests: (view, transitions) => {
    view.pages.length = 0
    transitions.authorize(one)
    transitions.authorize(two)
    return [one, two]
  } })
  expect(pair.snapshot.pages.map(page => page.pageId)).toEqual(["p1", "p2"])
  const requests = preparedStoryboardOperationRequests(pair)!
  expect(requests.map(request => request.consent!.contextClosures!.map(closure => closure.pageId))).toEqual([["p1"], ["p2"]])
  expect(one.consent).not.toHaveProperty("contextClosures")
  expect(two.consent).not.toHaveProperty("contextClosures")
  const scope = preparedStoryboardContextSections(pair)
  scope[0].evaluations[0].sectionId = "renderer changed scope"
  expect(preparedStoryboardContextSections(pair)[0].evaluations[0].sectionId).toBe("p1_sec001")
})

it("never replaces an existing stale registered closure with newly evaluated evidence", async () => {
  const request = unpruneRequest(readStoryboardProtection(storage, "book", root, configPath, noGuide))
  const run = (value: StoryboardRenderRequest) => prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "stage", requests: (_snapshot, transitions) => { transitions.authorize(value); return [value] } })
  const first = await run(request)
  const withEvidence = structuredClone(preparedStoryboardOperationRequests(first)![0])
  await expect(run(withEvidence)).resolves.toHaveProperty("snapshot.contextClosures")
  fs.writeFileSync(path.join(versionDir, `${old}.liquid`), "new historical source")
  expect(readStoryboardProtection(storage, "book", root, configPath, noGuide).inputReceipt).toBe(request.consent.inputReceipt)
  await expect(run(withEvidence)).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
})

it("forwards source-page images through the operation-owned facade and filters valid CLI inventory", async () => {
  const tree = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
  tree.sections[0].sourcePageIds = ["source_neighbor"]
  storage.putNodeData("page-sectioning", "p1", tree)
  storage.putNodeData("image-filtering", "p1", { images: [] })
  const live = vi.spyOn(storage, "getPageImageBase64").mockImplementation(() => { throw new Error("unexpected live image source") })
  const image = vi.fn((id: string) => `held-${id}`)
  const pair = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "cli", pageInputStorage: () => ({ getPageImageBase64: image, getImageBase64: image }) })
  expect(preparedStoryboardPageFailure(pair, "p1")).toBeUndefined()
  expect(image.mock.calls).toEqual([["p1"], ["source_neighbor"]])
  expect(preparedStoryboardPageInput(pair, "p1")!.sourcePageImages).toEqual(new Map([["source_neighbor", "held-source_neighbor"]]))
  expect(live).not.toHaveBeenCalled()
})


it("preserves mode-specific external-image failures through actual operation preparation", async () => {
  const tree = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "p1")!.data)
  tree.sections[0].nodes.push({ nodeId: "missing_external", role: "image", isPruned: false })
  storage.putNodeData("page-sectioning", "p1", tree)
  storage.putNodeData("image-filtering", "p1", { images: [] })
  for (const mode of ["stage", "cli", "targeted"] as const) {
    const pair = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide, { mode })
    if (mode === "targeted") {
      expect(preparedStoryboardPageFailure(pair, "p1")).toMatchObject({ code: "STORYBOARD_PAGE_INPUT_MISSING" })
      expect(preparedStoryboardPageInput(pair, "p1")).toBeUndefined()
    } else {
      expect(preparedStoryboardPageFailure(pair, "p1")).toBeUndefined()
      expect(preparedStoryboardPageInput(pair, "p1")!.images.has("missing_external")).toBe(false)
    }
  }
})

it("keeps valid CLI pruned inventory filtered in the held operation payload", async () => {
  storage.putNodeData("image-filtering", "p1", { images: [{ imageId: "kept", isPruned: false }, { imageId: "filtered", isPruned: true }] })
  const image = vi.fn((id: string) => `held-${id}`)
  const pair = await prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "cli", pageInputStorage: () => ({ getPageImageBase64: image, getImageBase64: image }) })
  expect(preparedStoryboardPageFailure(pair, "p1")).toBeUndefined()
  expect([...preparedStoryboardPageInput(pair, "p1")!.images.keys()]).toEqual(["kept"])
  expect(image.mock.calls.map(call => call[0])).toEqual(["kept", "p1"])
  preparedStoryboardPageInput(pair, "p1")!.images.set("kept", { base64: "changed renderer map" })
  expect(preparedStoryboardPageInput(pair, "p1")!.images.get("kept")!.base64).toBe("held-kept")
})

it("preserves cancellation from the actual async capture boundary rather than recording page failure", async () => {
  const controller = new AbortController(), reason = new Error("during async include capture")
  const read = fs.readFileSync
  let reached = false
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof read>) => {
    const value = read(...args)
    if (!reached && String(args[0]) === path.join(versionDir, `${old}.liquid`)) {
      reached = true
      queueMicrotask(() => controller.abort(reason))
    }
    return value
  }) as typeof read)
  await expect(prepareStoryboardOperationEvidence(storage, "book", root, configPath, noGuide,
    { mode: "stage", signal: controller.signal })).rejects.toBe(reason)
  expect(reached).toBe(true)
})
