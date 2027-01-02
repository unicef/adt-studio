// SPEC-0001 #1205 A1 B7 / A6 #131 acceptance: an explicit Speech run never
// implicitly starts Translate. A Speech request for a book whose French
// translation is stale and whose Spanish translation is absent is admitted and
// executed through the real POST /books/:label/stages/run route, stage service
// queue, stage runner and Speech worker. The existing contract is retained:
// Speech uses each language's currently displayed text (the stale French text;
// no Spanish audio), with deterministic preparation fallback.
//
// Mock boundaries: the Translate generators (translateCatalog,
// translatePageTree) and the Speech Preparation generator
// (prepareCoreTtsCatalog) are recording, throwing wrappers; the LLM client
// factory is a recording, throwing spy; global fetch answers only the speech
// provider's /audio/speech endpoint with synthetic bytes and throws for any
// other URL. Everything else (route admission, credentials preflight, book
// writer, stage scheduling, real OpenAI speech synthesizer adapter, storage)
// is real. Synthetic book in a temp directory; no network.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { loadBookConfig, outputEvidence, readOutputCatalog } from "@adt/pipeline"
import { PIPELINE, type OutputIdentity, type OutputStatus, type ProgressEvent, type TTSOutput } from "@adt/types"
import { createStageRoutes } from "./stages.js"
import { createStageRunner } from "../services/stage-runner.js"
import { createStageService } from "../services/stage-service.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import { errorHandler } from "../middleware/error-handler.js"

const spies = vi.hoisted(() => ({ translateCatalog: 0, translatePageTree: 0, prepareCoreTtsCatalog: 0, createLLMModel: 0 }))
vi.mock("@adt/pipeline", async original => {
  const real = await original<typeof import("@adt/pipeline")>()
  return { ...real,
    translateCatalog: async () => { spies.translateCatalog++; throw new Error("Speech must not run catalog translation") },
    translatePageTree: async () => { spies.translatePageTree++; throw new Error("Speech must not run page translation") },
    prepareCoreTtsCatalog: async () => { spies.prepareCoreTtsCatalog++; throw new Error("Speech must not run Speech Preparation") },
  }
})
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  return { ...real, createLLMModel: () => { spies.createLLMModel++; throw new Error("Speech must not create an LLM client") } }
})

const label = "b7speech"
const T1 = "pg001_t001", T2 = "pg001_t002"
const promptsDir = path.resolve("prompts")
const TRANSLATE_STEPS = PIPELINE.find(stage => stage.name === "translate")!.steps.map(step => step.name)

let root: string
let app: Hono
let service: ReturnType<typeof createStageService>
let events: ProgressEvent[]
let outcomes: string[]
const transport = vi.fn<typeof fetch>()

const storage = () => createBookStorage(label, root)
function read<T>(fn: (db: ReturnType<typeof storage>) => T): T {
  const db = storage()
  try { return fn(db) } finally { db.close() }
}
const statuses = () => read(db => readOutputCatalog({ storage: db, config: loadBookConfig(label, root), bookDir: db.bookDir!, promptsDir, booksRoot: root, configDir: path.resolve("config") }))
const key = (identity: OutputIdentity) => `${identity.kind}:${identity.id}:${identity.language ?? ""}`
const find = (items: OutputStatus[], identity: OutputIdentity) => {
  const found = items.find(item => key(item.identity) === key(identity))
  expect(found, key(identity)).toBeDefined()
  return found!
}
const translation = (id: string, language: string): OutputIdentity => ({ kind: "translation", id, language })
const translationState = (items: OutputStatus[]) => Object.fromEntries([T1, T2].flatMap(id => ["fr", "es"].map(language => {
  const { usable, current, missing, updateNeeded, contentHash } = find(items, translation(id, language))
  return [key(translation(id, language)), { usable, current, missing, updateNeeded, contentHash }]
})))
const translateAttempts = () => read(db => db.getStepRuns().filter(run => TRANSLATE_STEPS.includes(run.step as typeof TRANSLATE_STEPS[number])))
const translationHistory = () => read(db => ({ fr: db.getAllNodeVersionsRaw("text-catalog-translation", "fr"), es: db.getAllNodeVersionsRaw("text-catalog-translation", "es") }))
const speechInputs = () => transport.mock.calls.map(([url, init]) => ({ url: String(url), input: (JSON.parse(String(init?.body)) as { input: string }).input }))

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-b7-speech-admission-"))
  for (const name of Object.keys(spies) as Array<keyof typeof spies>) spies[name] = 0
  events = []
  outcomes = []
  vi.stubEnv("OPENAI_API_KEY", undefined)
  transport.mockReset().mockImplementation(async (url, init) => {
    if (!String(url).endsWith("/audio/speech")) throw new Error(`Unexpected provider URL: ${String(url)}`)
    const input = (JSON.parse(String(init?.body)) as { input: string }).input
    return new Response(Buffer.from(`synthetic:${input}`), { status: 200, headers: { "Content-Type": "audio/mpeg" } })
  })
  vi.stubGlobal("fetch", transport)
  read(db => {
    db.putNodeData("metadata", "book", { language_code: "en" })
    db.putNodeData("text-catalog", "book", { entries: [
      { id: T1, text: "Hello", locations: [{ pageId: "pg001", sectionId: "s1" }] },
      { id: T2, text: "World", locations: [{ pageId: "pg001", sectionId: "s1" }] },
    ], generatedAt: "seed" })
    fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), "editing_language: en\noutput_languages: [en, fr, es]\ncore_tts:\n  language_normalization: true\n  latex_to_speech: false\nspeech:\n  default_provider: openai\n  batch_by_page: false\n  word_highlighting: false\n")
  })
  // fr translation generated for the current source, with the generator's
  // evidence and a completed Translate attempt; es has never been translated.
  const initial = statuses()
  read(db => {
    db.putNodeData("text-catalog-translation", "fr", { entries: [
      { id: T1, text: "Bonjour", source: "ai", input: outputEvidence(find(initial, translation(T1, "fr")).signature, "Bonjour") },
      { id: T2, text: "Monde", source: "ai", input: outputEvidence(find(initial, translation(T2, "fr")).signature, "Monde") },
    ], generatedAt: "seed" })
    db.markStepCompleted("catalog-translation", "seeded translation attempt")
    // The English source of T1 later changes: its fr translation is now stale.
    db.putNodeData("text-catalog", "book", { entries: [
      { id: T1, text: "Hello again", locations: [{ pageId: "pg001", sectionId: "s1" }] },
      { id: T2, text: "World", locations: [{ pageId: "pg001", sectionId: "s1" }] },
    ], generatedAt: "source-changed" })
  })
  const eventBus = createBookEventBus()
  eventBus.addListener(label, event => { if (event.type === "progress") events.push(event.data); else if (event.type.startsWith("stage-run-")) outcomes.push(event.type) })
  const decisions = createPageErrorDecisions(eventBus)
  service = createStageService(createStageRunner(), eventBus, decisions)
  app = new Hono().route("/", createStageRoutes(service, eventBus, decisions, root, promptsDir, path.resolve("assets")))
  app.onError(errorHandler)
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }) })

it("B7: an explicit Speech run with stale and absent translations speaks the displayed text and never runs Translate", async () => {
  // Baseline: fr T1 stale (usable, needs update), fr T2 current, es missing.
  const before = translationState(statuses())
  expect(before).toMatchObject({
    [key(translation(T1, "fr"))]: { usable: true, current: false, missing: false, updateNeeded: true },
    [key(translation(T2, "fr"))]: { usable: true, current: true, missing: false, updateNeeded: false },
    [key(translation(T1, "es"))]: { usable: false, current: false, missing: true },
    [key(translation(T2, "es"))]: { usable: false, current: false, missing: true },
  })
  const historyBefore = translationHistory()
  expect(historyBefore.fr).toHaveLength(1)
  expect(historyBefore.es).toEqual([])
  const attemptsBefore = translateAttempts()
  expect(attemptsBefore).toEqual([expect.objectContaining({ step: "catalog-translation", status: "done", message: "seeded translation attempt" })])
  expect(read(db => db.getLatestNodeData("tts", "fr"))).toBeNull()

  // Explicit Speech request through the real route admission and stage service.
  const response = await app.request(`/books/${label}/stages/run`, { method: "POST",
    headers: { "Content-Type": "application/json", "X-OpenAI-Key": "synthetic-offline-key" },
    body: JSON.stringify({ fromStage: "speech", toStage: "speech" }) })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(await response.json()).toMatchObject({ status: "started", fromStage: "speech", toStage: "speech" })
  await vi.waitFor(() => expect(outcomes).toEqual(["stage-run-complete"]), { timeout: 15_000 })
  expect(service.getStatus(label).queue).toEqual([])

  // Actual stage identities: only Speech's own stage and steps executed.
  expect(events.filter(event => event.type === "stage-complete").map(event => event.stage)).toEqual(["speech"])
  expect(events.some(event => event.type === "stage-error" || event.type === "step-error")).toBe(false)
  const started = events.flatMap(event => event.type === "step-start" ? [event.step] : [])
  expect(started).toContain("tts")
  expect(started.filter(step => TRANSLATE_STEPS.includes(step as typeof TRANSLATE_STEPS[number]))).toEqual([])
  expect(read(db => db.getStepRuns().find(run => run.step === "tts"))).toMatchObject({ status: "done" })

  // Zero implicit translation or preparation generation, no LLM client, only
  // the speech provider endpoint.
  expect(spies).toEqual({ translateCatalog: 0, translatePageTree: 0, prepareCoreTtsCatalog: 0, createLLMModel: 0 })
  expect(new Set(speechInputs().map(call => new URL(call.url).pathname.endsWith("/audio/speech")))).toEqual(new Set([true]))
  // Displayed-text contract: en current source, fr the currently displayed
  // (stale) translation, es nothing — no other language substituted.
  expect(speechInputs().map(call => call.input).sort()).toEqual(["Bonjour", "Hello again", "Monde", "World"].sort())
  const audio = (language: string) => read(db => db.getLatestNodeData("tts", language)?.data as TTSOutput | undefined)
  expect(audio("en")!.entries.map(entry => entry.textId).sort()).toEqual([T1, T2])
  expect(audio("fr")!.entries.map(entry => entry.textId).sort()).toEqual([T1, T2])
  expect(audio("es")?.entries ?? []).toEqual([])
  for (const language of ["en", "fr"]) {
    for (const entry of audio(language)!.entries) {
      expect(fs.readFileSync(path.join(root, label, "audio", language, entry.fileName), "utf8")).toMatch(/^synthetic:/)
    }
  }
  // Preparation fallback contract: deterministic, displayed text, marked missing.
  const preparation = (language: string) => read(db => db.getLatestNodeData("core-tts-catalog", language)?.data as { entries: Array<{ id: string; speechText: string | null; fallbackReason?: string }> } | undefined)
  expect(preparation("fr")!.entries.map(({ id, speechText, fallbackReason }) => ({ id, speechText, fallbackReason })))
    .toEqual([{ id: T1, speechText: "Bonjour", fallbackReason: "missing" }, { id: T2, speechText: "Monde", fallbackReason: "missing" }])
  expect(preparation("es")?.entries ?? []).toEqual([])

  // Translate's content, history, readmodel status and attempts are unchanged.
  expect(translationHistory()).toEqual(historyBefore)
  expect(translationState(statuses())).toEqual(before)
  expect(translateAttempts()).toEqual(attemptsBefore)
})
