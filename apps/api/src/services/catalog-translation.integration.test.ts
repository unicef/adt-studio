import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import type { ProgressEvent, TextCatalogOutput } from "@adt/types"
import { createStageRoutes } from "../routes/stages.js"
import { errorHandler } from "../middleware/error-handler.js"
import { createStageRunner } from "./stage-runner.js"
import { createStageService } from "./stage-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"

let root: string, app: Hono
let service: ReturnType<typeof createStageService>
let bus: ReturnType<typeof createBookEventBus>
let releaseAll: boolean, active: number, peak: number
const transport = vi.fn<typeof fetch>()
const requests: Array<{ language: string; texts: string[]; release: () => void; fail: () => void }> = []
const events: ProgressEvent[] = []
const label = "translation-fixture"
const book = () => createBookStorage(label, path.join(root, "books"))
const texts = Array.from({ length: 120 }, (_, i) => ({ id: `t${i}`, text: `Text ${i}` }))
const rendering = (entries = texts) => ({ sections: [{ sectionIndex: 0, sectionId: "pg001_sec001", sectionType: "text_only", reasoning: "", html: `<section data-section-id="pg001_sec001">${entries.map(entry => `<p data-id="${entry.id}">${entry.text}</p>`).join("")}</section>` }] })
function history(language: string) {
  const db = book()
  try { return db.getAllNodeVersions("text-catalog-translation", language) } finally { db.close() }
}
const batchEvents = () => events.filter((event): event is Extract<ProgressEvent, { type: "step-progress" }> => event.type === "step-progress" && event.step === "catalog-translation")
async function start() {
  const finished = new Promise<string>(resolve => {
    const dispose = bus.addListener(label, event => {
      if (["stage-run-complete", "stage-run-error", "stage-run-cancelled"].includes(event.type)) {
        dispose()
        resolve(event.type)
      }
    })
  })
  const response = await app.request(`/books/${label}/stages/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromStage: "translate", toStage: "translate" }) })
  expect(response.status, await response.clone().text()).toBe(200)
  return { finished }
}
function release() { releaseAll = true; requests.forEach(request => request.release()) }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "translation-concurrency-"))
  fs.mkdirSync(path.join(root, "prompts"))
  fs.writeFileSync(path.join(root, "config.yaml"), "default_model: ollama:tinyllama\nrole_types: {}\nstructure_types: {}\nconcurrency: 2\noutput_languages: [fr, es]\ntranslation:\n  max_retries: 0\ncore_tts:\n  latex_to_speech: false\n  language_normalization: false\n")
  fs.writeFileSync(path.join(root, "prompts/translation.liquid"), '{% chat role: "user" %}LANG|{{ target_language_code }}\n{% for t in texts %}TEXT|{{ t.text }}\n{% endfor %}{% endchat %}')
  fs.writeFileSync(path.join(root, "prompts/core_tts_preparation.liquid"), '{% chat role: "user" %}unused{% endchat %}')
  const seed = book()
  seed.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "source", pageImage: { imageId: "pg001_page", buffer: Buffer.from("fixture"), format: "png", hash: "fixture", width: 1, height: 1 }, images: [] })
  seed.putNodeData("metadata", "book", { language_code: "en" })
  seed.putNodeData("page-sectioning", "pg001", { source: "ai", reasoning: "", sections: [{ sectionId: "pg001_sec001", sectionType: "text_only", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [] }] })
  seed.putNodeData("web-rendering", "pg001", rendering())
  seed.close()
  requests.length = 0; events.length = 0; active = 0; peak = 0; releaseAll = false
  transport.mockReset().mockImplementation(async (_url, request) => {
    const body = JSON.parse(String(request?.body))
    const prompt = body.messages.map((message: { content: string }) => message.content).join("\n") as string
    const language = /LANG\|([^\n]+)/.exec(prompt)![1]
    const source = [...prompt.matchAll(/TEXT\|([^\n]+)/g)].map(([, text]) => text)
    peak = Math.max(peak, ++active)
    const success = await new Promise<boolean>(resolve => {
      requests.push({ language, texts: source, release: () => resolve(true), fail: () => resolve(false) })
      if (releaseAll) resolve(true)
    })
    active--
    if (!success) return Response.json({ error: { message: "Fixture provider rejected this language", type: "invalid_request_error" } }, { status: 400 })
    return Response.json({ id: "fixture", object: "chat.completion", created: 0, model: "fixture", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({ translations: source.map(text => `${language} ${text}`) }) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
  })
  vi.stubGlobal("fetch", transport)
  bus = createBookEventBus()
  const decisions = createPageErrorDecisions(bus)
  service = createStageService(createStageRunner(), bus, decisions)
  bus.addListener(label, event => { if (event.type === "progress") events.push(event.data) })
  app = new Hono().route("/", createStageRoutes(service, bus, decisions, path.join(root, "books"), path.join(root, "prompts"), undefined, path.join(root, "config.yaml")))
  app.onError(errorHandler)
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

it.each(["[fr, es]", "[fr, fr, es, es]"])("#1201: HTTP Translate shares its bound and exposes live progress with configured languages %s", async languages => {
  const configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, fs.readFileSync(configPath, "utf8").replace("[fr, es]", languages))
  const run = await start()
  try {
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    expect(peak).toBe(2)
    expect(batchEvents().map(event => event.message)).toEqual(["0/6"])
    requests[1].release()
    await vi.waitFor(() => expect(batchEvents().at(-1)?.message).toBe("1/6"))
    const status = await app.request(`/books/${label}/step-status`)
    expect(status.status).toBe(200)
    expect(await status.json()).toMatchObject({ steps: { "catalog-translation": "running" }, stepMessages: { "catalog-translation": "1/6" } })
    expect(history("fr")).toHaveLength(0)
    expect(history("es")).toHaveLength(0)
    expect(events.some(event => event.type === "step-complete" && event.step === "catalog-translation")).toBe(false)
  } finally { release(); await run.finished }
  expect(await run.finished).toBe("stage-run-complete")
  expect(peak).toBe(2)
  expect(requests).toHaveLength(6)
  expect(batchEvents().map(event => event.message)).toEqual(["0/6", "1/6", "2/6", "3/6", "4/6", "5/6", "6/6"])
  for (const language of ["fr", "es"]) {
    expect(history(language)).toHaveLength(1)
    expect((history(language)[0].data as TextCatalogOutput).entries.map(entry => entry.id)).toEqual(texts.map(entry => entry.id))
  }
  const logs = () => events.filter((event): event is Extract<ProgressEvent, { type: "llm-log" }> => event.type === "llm-log" && event.step === "catalog-translation")
  expect(logs().filter(log => !log.cacheHit)).toHaveLength(6)
  // Current-output reuse is zero requests, not six cache hits.
  events.length = 0
  expect(await (await start()).finished).toBe("stage-run-complete")
  expect(batchEvents().map(event => event.message)).toEqual(["0/0"])
  expect(logs()).toHaveLength(0)
  expect(requests).toHaveLength(6)
})

it("#1201: cancellation drains admitted requests, stops queued calls and retains both language versions", async () => {
  const seed = book()
  for (const language of ["fr", "es"]) seed.putNodeData("text-catalog-translation", language, { entries: [{ id: "t0", text: "Correction", source: "manual" }, { id: "t1", text: "Legacy" }], generatedAt: "old" })
  seed.close()
  const before = [history("fr"), history("es")]
  const run = await start()
  try {
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    expect(requests.flatMap(request => request.texts)).not.toContain("Text 0")
    expect(requests.flatMap(request => request.texts)).not.toContain("Text 1")
    service.cancelStageRun(label)
  } finally { release(); await run.finished }
  expect(await run.finished).toBe("stage-run-cancelled")
  expect(requests).toHaveLength(2)
  expect(active).toBe(0)
  expect([history("fr"), history("es")]).toEqual(before)
  expect(batchEvents().map(event => event.message)).toEqual(["0/6"])
})

it.each(["source", "target"])("#1201: rejects a concurrent %s change at the existing publication guard", async changed => {
  const run = await start()
  let changedHistory: ReturnType<typeof history> | undefined
  try {
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    const seed = book()
    if (changed === "source") seed.putNodeData("web-rendering", "pg001", rendering(texts.map(entry => ({ ...entry, text: `${entry.text} changed` }))))
    else seed.putNodeData("text-catalog-translation", "fr", { entries: [{ id: "t0", text: "Concurrent correction", source: "manual" }], generatedAt: "concurrent" })
    seed.close()
    changedHistory = history("fr")
  } finally { release(); await run.finished }
  expect(await run.finished).toBe("stage-run-error")
  expect(history("fr")).toEqual(changedHistory)
  if (changed === "source") expect(history("es")).toHaveLength(0)
  else {
    expect(history("es")).toHaveLength(1)
    expect((history("es")[0].data as TextCatalogOutput).entries.map(entry => entry.id)).toEqual(texts.map(entry => entry.id))
  }
  expect(events.some(event => event.type === "step-complete" && event.step === "catalog-translation")).toBe(false)
  expect(active).toBe(0)
})

it("#1201: a completed language publishes once and survives cancellation of the remaining language", async () => {
  const seed = book()
  const protectedEntries = texts.slice(50).map((entry, i) => ({ ...entry, text: `Kept ${entry.id}`, ...(i % 2 ? { source: "manual" as const } : {}) }))
  seed.putNodeData("text-catalog-translation", "fr", { entries: protectedEntries, generatedAt: "old" })
  seed.close()
  const before = history("fr")
  const run = await start()
  try {
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    expect(batchEvents()[0].message).toBe("0/4")
    requests.find(request => request.language === "fr")!.release()
    await vi.waitFor(() => expect(history("fr")).toHaveLength(2))
    expect(history("es")).toHaveLength(0)
    service.cancelStageRun(label)
  } finally { release(); await run.finished }
  expect(await run.finished).toBe("stage-run-cancelled")
  const after = history("fr")
  expect(after).toHaveLength(2)
  expect(after[0]).toEqual(before[0])
  expect((after[1].data as TextCatalogOutput).entries.slice(0, 70)).toEqual(protectedEntries)
  expect(history("es")).toHaveLength(0)
})

it("#1201: a non-cancellation language failure drains the other admitted language before reporting stage error", async () => {
  const seed = book()
  const protectedEntries = texts.slice(50).map((entry, i) => ({ ...entry, text: `Kept ${entry.id}`, ...(i % 2 ? { source: "manual" as const } : {}) }))
  seed.putNodeData("text-catalog-translation", "fr", { entries: protectedEntries, generatedAt: "old" })
  seed.close()
  const before = history("fr")
  const run = await start()
  let settled = false
  void run.finished.then(() => { settled = true })
  try {
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    expect(requests.map(request => request.language)).toEqual(["fr", "es"])
    expect(batchEvents()[0].message).toBe("0/4")
    requests[0].fail()
    // A provider failure does not cancel the independently admitted language.
    // Its waiting second request starts, and its third window is still queued.
    await vi.waitFor(() => expect(requests).toHaveLength(3))
    expect(requests.filter(request => request.language === "es")).toHaveLength(2)
    expect(settled).toBe(false)
    expect(history("fr")).toEqual(before)
    expect(history("es")).toHaveLength(0)
    requests[1].release()
    await vi.waitFor(() => expect(requests).toHaveLength(4))
    expect(requests[3].language).toBe("es")
    expect(batchEvents().at(-1)?.message).toBe("1/4")
    expect(settled).toBe(false)
    expect(history("es")).toHaveLength(0)
  } finally { release(); await run.finished }
  expect(await run.finished).toBe("stage-run-error")
  expect(active).toBe(0)
  expect(peak).toBe(2)
  expect(requests.filter(request => request.language === "fr")).toHaveLength(1)
  expect(requests.filter(request => request.language === "es")).toHaveLength(3)
  expect(history("fr")).toEqual(before)
  const completed = history("es")
  expect(completed).toHaveLength(1)
  expect((completed[0].data as TextCatalogOutput).entries.map(entry => entry.id)).toEqual(texts.map(entry => entry.id))
  expect(batchEvents().map(event => event.message)).toEqual(["0/4", "1/4", "2/4", "3/4"])
  expect(events.some(event => event.type === "step-complete" && event.step === "catalog-translation")).toBe(false)
  const status = await app.request(`/books/${label}/step-status`)
  expect(await status.json()).toMatchObject({ steps: { "catalog-translation": "error" } })
})
