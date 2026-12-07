import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createProviderRegistry, type StructuredTextRequest } from "@adt/llm"
import { createBookStorage, type Storage } from "@adt/storage"
import { PageSectioningOutput, WebRenderingOutput } from "@adt/types"
import { readStoryboardProtection } from "@adt/pipeline"
import { reRenderPage } from "./page-edit-service.js"
import { createDebugRoutes } from "../routes/debug.js"

// Replace only the screenshot device. The renderer, review loop, client,
// provider port, guarded publication and SQLite acceptance remain real.
const device = vi.hoisted(() => ({ failed: false, calls: 0 }))
vi.mock("@adt/pipeline", async () => ({
  ...await vi.importActual<typeof import("@adt/pipeline")>("@adt/pipeline"),
  createScreenshotRenderer: async () => ({ screenshot: async () => {
    device.calls++
    if (device.failed) throw new Error("fixture screenshot unavailable")
    return "aGVsbG8="
  }, close: async () => {} }),
}))

let root: string, promptsDir: string, configPath: string, webAssetsDir: string
let calls: Array<"render" | "review" | "answers">, reviews: Array<{ approved: boolean; reasoning: string; content: string }>, failAnswers: boolean
let abortAnswers: AbortController | undefined
let providerHook: (() => void) | undefined
const html = (className = "") => `<section data-section-id="p1_sec001" data-section-type="text" class="${className}"><p data-id="p1_t1">Text</p></section>`
const registry = createProviderRegistry().register({ manifest: {
  id: "fixture", displayName: "Fixture", modalities: ["structured-text"], credentialFields: [],
  capabilities: { "structured-text": { strategies: ["native-schema", "json-mode"], recursiveSchemas: true, imageInput: true, temperature: true } },
}, credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "fixture-v1" }),
createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
  const review = request.system === "review fixture"
  const answers = request.messages.some(message => typeof message.content === "string" ? message.content.trim().startsWith("answers fixture")
    : message.content.some(part => part.type === "text" && part.text.trim().startsWith("answers fixture")))
  calls.push(review ? "review" : answers ? "answers" : "render")
  providerHook?.()
  if (answers) abortAnswers?.abort(new Error("cancel during answers"))
  if (answers && failAnswers) throw new Error("fixture answers failed")
  const object = review ? reviews.shift() ?? { approved: false, reasoning: "no approval", content: "" }
    : answers ? { reasoning: "answers", answers: [{ id: "answer1", value: true }] }
    : { reasoning: "render", content: html() }
  return { object: object as T, usage: { inputTokens: 5, outputTokens: 8 } }
} }) }).freeze()
const read = <T>(fn: (storage: Storage) => T) => { const storage = createBookStorage("book", root); try { return fn(storage) } finally { storage.close() } }
const options = () => ({ label: "book", pageId: "p1", booksDir: root, promptsDir, configPath, webAssetsDir, credentials: {}, registry })
const output = () => read(storage => storage.getLatestNodeData("web-rendering", "p1")!)
const fresh = () => {
  const snapshot = read(storage => readStoryboardProtection(storage, "book", root, configPath, promptsDir))
  return reRenderPage({ ...options(), sectionIndex: 0, targetSectionId: "p1_sec001",
    origin: { kind: "section-rerender", scope: "section", userInstruction: "" },
    consent: { action: "section", inputReceipt: snapshot.inputReceipt, pages: [snapshot.pages[0]], sectionIds: ["p1_sec001"] } })
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-review-"))
  promptsDir = path.join(root, "prompts"); fs.mkdirSync(promptsDir)
  webAssetsDir = path.join(root, "assets"); fs.mkdirSync(webAssetsDir)
  configPath = path.join(root, "global.yaml")
  fs.writeFileSync(configPath, "role_types: {}\nstructure_types: {}\ndefault_model: fixture:render\ndefault_render_strategy: llm\nrender_strategies:\n  llm:\n    render_type: llm\n    config:\n      prompt: render\n      max_retries: 0\n      visual_refinement:\n        enabled: true\n        prompt: review\n        max_iterations: 2\n")
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), '{% chat role: "user" %}render fixture{% endchat %}')
  fs.writeFileSync(path.join(promptsDir, "review.liquid"), '{% chat role: "system" %}review fixture{% endchat %}')
  fs.writeFileSync(path.join(promptsDir, "answers.liquid"), '{% chat role: "user" %}answers fixture{% endchat %}')
  read(storage => {
    storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Text", images: [], pageImage: { imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "pixels", width: 100, height: 100, format: "png" } })
    storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "", sections: [{
      sectionId: "p1_sec001", sectionType: "text", pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black",
      nodes: [{ nodeId: "p1_t1", role: "text", text: "Text", isPruned: false }],
    }] }))
    storage.putNodeData("web-rendering", "p1", { source: "ai", sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text", reasoning: "prior", html: html("prior") }] })
  })
  calls = []; reviews = []; failAnswers = false; abortAnswers = undefined; providerHook = undefined; device.calls = 0; device.failed = false
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

it.each(["failure", "cancel"])("AC-24a: ordinary render/review calls survive answer %s without output or overlay publication", async failure => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("render_type: llm", "render_type: activity").replace("prompt: render", "prompt: render\n      answer_prompt: answers"))
  const before = output()
  failAnswers = true
  if (failure === "cancel") abortAnswers = new AbortController()
  await expect(reRenderPage({ ...options(), signal: abortAnswers?.signal })).rejects.toThrow()
  expect(calls).toEqual(["render", "review", "answers"])
  expect(output()).toEqual(before)
  expect(read(storage => storage.getNodeItemIds("accepted-llm-cache"))).toEqual([])
  expect(read(storage => storage.getNodeItemIds("storyboard-generation-evidence"))).toEqual([])
  expect(fs.readdirSync(path.join(root, "book", ".cache"))).toHaveLength(2)
  const response = await createDebugRoutes(root, promptsDir, configPath).request("/books/book/debug/llm-logs")
  const logs = await response.json() as { logs: Array<{ data: { params: { cache: { acceptance: string } } } }> }
  expect(logs.logs.map(log => log.data.params.cache.acceptance)).toEqual(["not-cached", "file-cache", "file-cache"])
  if (failure === "cancel") expect(logs.logs[0].data.params).toHaveProperty("publication", "cancelled")
  failAnswers = false; abortAnswers = undefined
  await reRenderPage(options())
  expect(calls).toEqual(["render", "review", "answers", "answers"])
  expect(WebRenderingOutput.parse(output().data).sections[0].activityAnswers).toEqual({ answer1: true })
  expect(read(storage => storage.getNodeItemIds("accepted-llm-cache"))).toEqual([])
  expect(read(storage => storage.getNodeItemIds("storyboard-generation-evidence"))).toHaveLength(1)
  const acceptedResponse = await createDebugRoutes(root, promptsDir, configPath).request("/books/book/debug/llm-logs")
  const acceptedLogs = await acceptedResponse.json() as { logs: Array<{ data: { params: { cache: { acceptance: string }; publication?: { renderingVersion: number } } } }> }
  expect(acceptedLogs.logs[0].data.params).toMatchObject({ cache: { acceptance: "file-cache" }, publication: { renderingVersion: output().version } })
})

it("debug keeps accepted-overlay hits truthful when the new ordinary page fails", async () => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("render_type: llm", "render_type: activity").replace("prompt: render", "prompt: render\n      answer_prompt: answers"))
  await fresh()
  const before = output()
  // New answer input makes the page outdated; render/review exact requests still
  // hit their earlier fresh acceptance before the new answer request fails.
  fs.writeFileSync(path.join(promptsDir, "answers.liquid"), '{% chat role: "user" %}answers fixture changed{% endchat %}')
  failAnswers = true
  await expect(reRenderPage(options())).rejects.toThrow("fixture answers failed")
  expect(output()).toEqual(before)
  expect(calls).toEqual(["render", "review", "answers", "answers"])
  const response = await createDebugRoutes(root, promptsDir, configPath).request("/books/book/debug/llm-logs")
  const logs = await response.json() as { logs: Array<{ data: { params: { cache: { disposition: string; acceptance: string }; publication?: unknown } } }> }
  const hits = logs.logs.filter(log => log.data.params.cache.disposition === "overlay-hit")
  expect(hits).toHaveLength(2)
  expect(hits.every(log => log.data.params.cache.acceptance === "accepted-overlay" && !log.data.params.publication)).toBe(true)
})

it.each(["invalid-first", "invalid-later", "unapproved", "screenshot"] as const)(
  "AC-23: AC-25: %s review preserves last-valid output and result history without repeat ordinary calls", async scenario => {
    const invalid = { approved: false, reasoning: "invalid revision", content: "<div>missing required content</div>" }
    const valid = { approved: false, reasoning: "last valid revision", content: html("reviewed") }
    const script = () => scenario === "invalid-first" ? [invalid, valid]
      : scenario === "invalid-later" ? [valid, invalid] : [valid, { approved: false, reasoning: "unapproved", content: "" }]
    device.failed = scenario === "screenshot"
    reviews = script()
    await fresh()
    const first = output(), firstCalls = calls.length, firstScreenshots = device.calls
    const acceptedHtml = WebRenderingOutput.parse(first.data).sections[0].html
    expect(acceptedHtml).toContain('<p data-id="p1_t1">Text</p>')
    if (scenario !== "screenshot") expect(acceptedHtml).toContain('class="reviewed"')
    else expect(calls).toEqual(["render"])
    const acceptedRows = read(storage => storage.getNodeItemIds("accepted-llm-cache").map(key => storage.getLatestNodeData("accepted-llm-cache", key)!.data))
    if (scenario.startsWith("invalid")) {
      expect(acceptedRows).toEqual(expect.arrayContaining([expect.objectContaining({ state: "superseded" })]))
      expect(acceptedRows).not.toEqual(expect.arrayContaining([expect.objectContaining({ state: "accepted", value: expect.objectContaining({ content: invalid.content }) })]))
    }
    await reRenderPage(options())
    expect(output()).toEqual(first)
    expect(calls).toHaveLength(firstCalls)
    expect(device.calls).toBe(firstScreenshots)
    reviews = script()
    await fresh()
    expect(calls).toHaveLength(firstCalls * 2)
    expect(device.calls).toBe(firstScreenshots * 2)
    expect(output().version).toBe(first.version)
  },
)

it("AC-20a: AC-22h: AC-23: AC-24: AC-25: answers also bypass fresh cache; answer failure cannot accept prior render/review candidates", async () => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("render_type: llm", "render_type: activity").replace("prompt: render", "prompt: render\n      answer_prompt: answers"))
  await fresh()
  expect(calls).toEqual(["render", "review", "answers"])
  const accepted = output(), versions = read(storage => storage.getNodeVersionFingerprint())
  failAnswers = true
  await expect(fresh()).rejects.toThrow("fixture answers failed")
  expect(calls).toEqual(["render", "review", "answers", "render", "review", "answers"])
  expect(output()).toEqual(accepted)
  expect(read(storage => storage.getNodeVersionFingerprint())).toEqual(versions)
  failAnswers = false
  await reRenderPage(options())
  expect(calls).toHaveLength(6)
  expect(WebRenderingOutput.parse(output().data).sections[0].activityAnswers).toEqual({ answer1: true })
})


it("AC-18: AC-22d: automatic edit-diff fresh review retains its actual flexible prompt dependency", async () => {
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("prompt: review", "prompt: visual_review"))
  const reviewPrompt = '{% chat role: "system" %}review fixture{% endchat %}'
  fs.writeFileSync(path.join(promptsDir, "visual_review.liquid"), reviewPrompt)
  fs.writeFileSync(path.join(promptsDir, "visual_review_flexible.liquid"), reviewPrompt)
  const snapshot = read(storage => readStoryboardProtection(storage, "book", root, configPath, promptsDir))
  reviews = [{ approved: true, reasoning: "accepted", content: "" }]
  await reRenderPage({ ...options(), sectionIndex: 0, targetSectionId: "p1_sec001",
    origin: { kind: "section-rerender", scope: "section", automaticInstruction: "Update changed text" },
    consent: { action: "section", inputReceipt: snapshot.inputReceipt, pages: [snapshot.pages[0]], sectionIds: ["p1_sec001"] } })
  expect(WebRenderingOutput.parse(output().data).source).toBe("ai")
  const first = output(); expect(calls).toEqual(["render", "review"])
  await reRenderPage(options()); expect(calls).toHaveLength(2); expect(output()).toEqual(first)
  fs.appendFileSync(path.join(promptsDir, "visual_review_flexible.liquid"), '{% comment %}edited flexible policy{% endcomment %}')
  reviews = [{ approved: true, reasoning: "accepted strict", content: "" }]
  await reRenderPage(options())
  expect(device.calls).toBeGreaterThan(1) // Exact equivalent strict requests may hit accepted cache.
  const after = calls.length, screenshotsAfter = device.calls
  await reRenderPage(options()); expect(calls).toHaveLength(after); expect(device.calls).toBe(screenshotsAfter)
})


it("AC-18: AC-24: asset mutation during a fresh call retains accepted output and cache history", async () => {
  const bundle = path.join(webAssetsDir, "base.bundle.min.js"); fs.writeFileSync(bundle, "one")
  await fresh()
  const before = output(), versions = read(storage => storage.getNodeVersionFingerprint())
  providerHook = () => fs.writeFileSync(bundle, "two")
  await expect(fresh()).rejects.toThrow("Generation inputs changed")
  expect(output()).toEqual(before)
  expect(read(storage => storage.getNodeVersionFingerprint())).toEqual(versions)
})
