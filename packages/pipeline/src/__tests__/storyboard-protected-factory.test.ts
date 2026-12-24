import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, writeSectioningLifecycle } from "@adt/storage"
import { PageSectioningOutput, WebRenderingOutput } from "@adt/types"
import { prepareStoryboardPublication } from "../storyboard-protected-publication.js"
import { preparedStoryboardPageFailure } from "../storyboard-context-preparation.js"
import { readStoryboardProtection, type StoryboardAdmission } from "../storyboard-admission.js"

const sources = { resolveStyleguide: () => undefined }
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

it("validates the exact prepared pair before final binding and eligibility callbacks", async () => {
  storage.putNodeData("web-rendering", "p1", WebRenderingOutput.parse({ source: "ai", sections: [{ sectionId: "p1_sec001", sectionIndex: 0,
    sectionType: "text", html: "<p>Saved</p>", reasoning: "" }] }))
  const order: string[] = [], eligibleAi = vi.fn(() => { order.push("eligibility"); return true })
  let bound: unknown
  const publication = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources, eligibleAi,
    onPrepared(admission) { order.push("binding"); bound = admission } })
  expect(bound).toBe(publication.admission)
  expect(publication.captured).toBe(publication.admission.captured)
  expect(order).toEqual(["binding", "eligibility"])
  const onPrepared = vi.fn(() => undefined), after = vi.fn(() => true)
  const preparing = prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources, onPrepared, eligibleAi: after })
  queueMicrotask(() => storage.putNodeData("web-rendering", "p1", { source: "manual", sections: [] }))
  await expect(preparing).rejects.toThrow("STORYBOARD_INPUT_CHANGED")
  expect(onPrepared).not.toHaveBeenCalled()
  expect(after).not.toHaveBeenCalled()
})

it.each(["native", "custom", "value", "throw"])("refuses invalid final binding %s before eligibility", async kind => {
  const reason = { original: "binding refusal" }, observed = vi.fn(), eligibleAi = vi.fn(() => true)
  const onPrepared = () => {
    if (kind === "throw") throw reason
    return kind === "native" ? Promise.reject(new Error("invalid binding promise")) : kind === "custom" ? {
      then(_resolve: unknown, reject: (error: Error) => void) { observed(); reject(new Error("invalid binding thenable")) },
    } : 42
  }
  const pending = prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources, eligibleAi,
    onPrepared: onPrepared as unknown as NonNullable<Parameters<typeof prepareStoryboardPublication>[4]["onPrepared"]> })
  if (kind === "throw") await expect(pending).rejects.toBe(reason)
  else await expect(pending).rejects.toThrow("final admission callback must be synchronous and return undefined")
  await new Promise(resolve => setImmediate(resolve))
  if (kind === "custom") expect(observed).toHaveBeenCalledOnce()
  expect(eligibleAi).not.toHaveBeenCalled()
  expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
})

it("refuses an unconfirmed actual layout switch before input acquisition and final binding", async () => {
  storage.putNodeData("web-rendering", "p1", WebRenderingOutput.parse({ source: "manual", sections: [{ sectionId: "p1_sec001", sectionIndex: 0,
    sectionType: "text", html: "<p>Protected</p>", reasoning: "" }] }))
  fs.appendFileSync(configPath, "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  const images = vi.spyOn(storage, "getPageImageBase64"), onPrepared = vi.fn(() => undefined)
  await expect(prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources, onPrepared })).rejects.toThrow("Review the complete layout switch")
  expect(images).not.toHaveBeenCalled()
  expect(onPrepared).not.toHaveBeenCalled()
})


it("snapshots consent, supplied requests and binding options before the asynchronous factory returns", async () => {
  writePrompt("Static prompt")
  storage.putNodeData("web-rendering", "p1", { source: "manual", sections: [] })
  const snapshot = readStoryboardProtection(storage, "book", root, configPath, sources)
  const consent = { action: "stage" as const, inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: [] }
  const request = { pageId: "p1", origin: { kind: "stage" as const, scope: "page" as const }, sectionIds: [], consent }
  const onPrepared = vi.fn((_admission: StoryboardAdmission) => undefined), options = { promptsDir: sources, consent, requests: [request], onPrepared }
  const preparing = prepareStoryboardPublication(storage, "book", root, configPath, options)
  consent.pages.length = 0
  request.pageId = "outside"
  options.onPrepared = vi.fn(() => { throw new Error("late callback replacement") })
  const publication = await preparing
  expect(publication.work).toEqual([{ pageId: "p1" }])
  expect(onPrepared).toHaveBeenCalledOnce()
  expect(options.onPrepared).not.toHaveBeenCalled()
  expect(onPrepared.mock.calls[0][0]).toBe(publication.admission)
  const callbackReason = { original: "scope callback refusal" }
  await expect(prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources,
    requests: () => { throw callbackReason } })).rejects.toBe(callbackReason)
})


it("refuses staging and admission of a failed prepared page without hiding its retained failure", async () => {
  writePrompt('{% assign target = "missing" %}{% include target %}')
  const publication = await prepareStoryboardPublication(storage, "book", root, configPath, { promptsDir: sources })
  const failure = preparedStoryboardPageFailure(publication.admission, "p1")
  expect(failure).toBeDefined()
  for (const run of [() => publication.assertPageAdmission(["p1"]), () => publication.storage.putNodeData("web-rendering", "p1", { sections: [] })]) {
    let observed: unknown
    try { run() } catch (error) { observed = error }
    expect(observed).toBe(failure)
  }
  expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
})
