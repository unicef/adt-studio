// SPEC-0011 (#1367): the Translate stage's catalog translation renders, signs and
// compares with the prompt it admitted; an edit made after admission affects
// the next operation. Offline: synthetic book, stubbed transport.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { loadBookConfig, readOutputCatalog } from "@adt/pipeline"
import type { TextCatalogOutput } from "@adt/types"
import { createStageRoutes } from "../routes/stages.js"
import { errorHandler } from "../middleware/error-handler.js"
import { createStageRunner } from "./stage-runner.js"
import { createStageService } from "./stage-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"

let root: string, app: Hono
let bus: ReturnType<typeof createBookEventBus>
let releaseAll: boolean
const transport = vi.fn<typeof fetch>()
const requests: Array<{ language: string; version: string; model: string; release: () => void }> = []
let ended: { type: string; code?: string; error?: string } | undefined
let onTranslationStepStart: (() => void) | undefined
const label = "translation-admission"
const languages = ["fr", "es"]
const book = () => createBookStorage(label, path.join(root, "books"))
const texts = Array.from({ length: 120 }, (_, i) => ({ id: `t${i}`, text: `Text ${i}` }))
const promptFile = () => path.join(root, "prompts/translation.liquid")
const writePrompt = (version: string) => fs.writeFileSync(promptFile(),
  `{% chat role: "user" %}LANG|{{ target_language_code }}\nVERSION|${version}\n{% for t in texts %}TEXT|{{ t.text }}\n{% endfor %}{% endchat %}`)

function history(language: string) {
  const db = book()
  try { return db.getAllNodeVersions("text-catalog-translation", language) } finally { db.close() }
}
/** The live catalog's translation statuses for the prompt currently on disk. */
function statuses() {
  const storage = book()
  try {
    const config = loadBookConfig(label, path.join(root, "books"), path.join(root, "config.yaml"))
    return readOutputCatalog({ storage, config, bookDir: path.join(root, "books", label), promptsDir: path.join(root, "prompts"), booksRoot: path.join(root, "books"),
      configDir: path.join(root, "config"), kinds: ["translation"] }).filter(status => status.identity.kind === "translation")
  } finally { storage.close() }
}
/** Per language: published versions, and whether every stored entry carries the
 * signature the live catalog computes for the prompt on disk, and is current. */
function stored() {
  const live = new Map(statuses().map(status => [`${status.identity.language}:${status.identity.id}`, status]))
  return Object.fromEntries(languages.map(language => {
    const versions = history(language)
    const entries = (versions.at(-1)?.data as TextCatalogOutput | undefined)?.entries ?? []
    const matching = entries.length === texts.length && entries.every(entry => entry.input?.signature === live.get(`${language}:${entry.id}`)?.signature)
    const current = entries.length === texts.length && entries.every(entry => live.get(`${language}:${entry.id}`)?.current === true)
    return [language, { published: versions.length, matching, current }]
  }))
}
async function start() {
  const finished = new Promise<string>(resolve => {
    const dispose = bus.addListener(label, event => {
      if (["stage-run-complete", "stage-run-error", "stage-run-cancelled"].includes(event.type)) { dispose(); ended = event as typeof ended; resolve(event.type) }
    })
  })
  const response = await app.request(`/books/${label}/stages/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromStage: "translate", toStage: "translate" }) })
  expect(response.status, await response.clone().text()).toBe(200)
  return finished
}
function release() { releaseAll = true; requests.forEach(request => request.release()) }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "translation-admission-"))
  fs.mkdirSync(path.join(root, "prompts"))
  fs.writeFileSync(path.join(root, "config.yaml"), "default_model: ollama:tinyllama\nrole_types: {}\nstructure_types: {}\nconcurrency: 2\noutput_languages: [fr, es]\ntranslation:\n  max_retries: 0\ncore_tts:\n  latex_to_speech: false\n  language_normalization: false\n")
  writePrompt("A")
  fs.writeFileSync(path.join(root, "prompts/core_tts_preparation.liquid"), '{% chat role: "user" %}unused{% endchat %}')
  const seed = book()
  seed.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "source", pageImage: { pageId: "pg001", imageId: "pg001_page", buffer: Buffer.from("fixture"), format: "png", hash: "fixture", width: 1, height: 1 }, images: [], positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 } })
  seed.putNodeData("metadata", "book", { language_code: "en" })
  seed.putNodeData("page-sectioning", "pg001", { source: "ai", reasoning: "", sections: [{ sectionId: "pg001_sec001", sectionType: "text_only", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [] }] })
  seed.putNodeData("web-rendering", "pg001", { sections: [{ sectionIndex: 0, sectionId: "pg001_sec001", sectionType: "text_only", reasoning: "", html: `<section data-section-id="pg001_sec001">${texts.map(entry => `<p data-id="${entry.id}">${entry.text}</p>`).join("")}</section>` }] })
  seed.close()
  requests.length = 0; releaseAll = false; ended = undefined; onTranslationStepStart = undefined
  transport.mockReset().mockImplementation(async (_url, request) => {
    const body = JSON.parse(String(request?.body))
    const prompt = body.messages.map((message: { content: string }) => message.content).join("\n") as string
    const language = /LANG\|([^\n]+)/.exec(prompt)![1]
    const version = /VERSION\|([^\n]+)/.exec(prompt)?.[1] ?? "none"
    const source = [...prompt.matchAll(/TEXT\|([^\n]+)/g)].map(([, text]) => text)
    await new Promise<void>(resolve => {
      requests.push({ language, version, model: String(body.model), release: resolve })
      if (releaseAll) resolve()
    })
    return Response.json({ id: "fixture", object: "chat.completion", created: 0, model: "fixture", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({ translations: source.map(text => `${language} ${text}`) }) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
  })
  vi.stubGlobal("fetch", transport)
  bus = createBookEventBus()
  const decisions = createPageErrorDecisions(bus)
  const service = createStageService(createStageRunner(), bus, decisions)
  app = new Hono().route("/", createStageRoutes(service, bus, decisions, path.join(root, "books"), path.join(root, "prompts"), path.join(root, "web-assets"), path.join(root, "config.yaml")))
  app.onError(errorHandler)
  // Synchronous: runs after admission, before the step's existing error point.
  bus.addListener(label, event => {
    if (event.type === "progress" && event.data.type === "step-start" && event.data.step === "catalog-translation") onTranslationStepStart?.()
  })
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

it("control: an unchanged prompt signs with the bytes it sent, and a rerun is a no-op", async () => {
  releaseAll = true
  expect(await start()).toBe("stage-run-complete")
  expect({ versions: [...new Set(requests.map(request => request.version))], requests: requests.length, stored: stored() }).toEqual({
    versions: ["A"], requests: 6,
    stored: { fr: { published: 1, matching: true, current: true }, es: { published: 1, matching: true, current: true } },
  })
  expect(await start()).toBe("stage-run-complete")
  expect(requests).toHaveLength(6)
  expect(stored()).toEqual({ fr: { published: 1, matching: true, current: true }, es: { published: 1, matching: true, current: true } })
})

it("an edit after admission is not sent or signed by this operation; it affects the next one", async () => {
  const finished = start()
  try {
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    // Both languages are admitted and their first requests are in flight.
    writePrompt("B")
  } finally { release() }
  const outcome = await finished
  const versions = requests.map(request => request.version)
  writePrompt("A")
  const signedWithAdmitted = stored()
  writePrompt("B")
  const afterEdit = stored()
  expect({ outcome, versions, signedWithAdmitted, nextOperationSeesEdit: languages.map(language => afterEdit[language].current) }).toEqual({
    outcome: "stage-run-complete",
    versions: ["A", "A", "A", "A", "A", "A"],
    signedWithAdmitted: { fr: { published: 1, matching: true, current: true }, es: { published: 1, matching: true, current: true } },
    nextOperationSeesEdit: [false, false],
  })
})

const allCurrent = { fr: { published: 1, matching: true, current: true }, es: { published: 1, matching: true, current: true } }
function seedPrior() {
  const seed = book()
  for (const language of languages) seed.putNodeData("text-catalog-translation", language, { entries: [{ id: "t0", text: "Correction", source: "manual" }], generatedAt: "old" })
  seed.close()
  return languages.map(history)
}

it("the next operation admits the edit: it sends and signs the edited bytes", async () => {
  releaseAll = true
  expect(await start()).toBe("stage-run-complete")
  writePrompt("B")
  expect(stored()).toEqual({ fr: { published: 1, matching: false, current: false }, es: { published: 1, matching: false, current: false } })
  expect(await start()).toBe("stage-run-complete")
  expect({ versions: requests.slice(6).map(request => request.version), stored: stored() }).toEqual({
    versions: ["B", "B", "B", "B", "B", "B"],
    stored: { fr: { published: 2, matching: true, current: true }, es: { published: 2, matching: true, current: true } },
  })
})

it("a missing static prompt fails the step before any request and preserves prior outputs", async () => {
  const before = seedPrior()
  fs.rmSync(promptFile())
  expect(await start()).toBe("stage-run-error")
  expect({ ended, requests: requests.length, history: languages.map(history) }).toEqual({
    ended: expect.objectContaining({ code: "PROMPT_INPUT_UNAVAILABLE", error: "Prompt not found: translation" }), requests: 0, history: before,
  })
})

it("an unreadable static prompt stays unavailable for its operation even when restored after admission", async () => {
  const before = seedPrior()
  releaseAll = true
  fs.chmodSync(promptFile(), 0o000)
  onTranslationStepStart = () => fs.chmodSync(promptFile(), 0o644)
  try { expect(await start()).toBe("stage-run-error") } finally { fs.chmodSync(promptFile(), 0o644) }
  expect({ ended, requests: requests.length, history: languages.map(history) }).toEqual({
    ended: expect.objectContaining({ code: "PROMPT_INPUT_UNAVAILABLE", error: "Prompt translation could not be read. Fix or restore the saved prompt, then retry." }), requests: 0, history: before,
  })
  // The restored file is admitted by the next operation.
  onTranslationStepStart = undefined
  expect(await start()).toBe("stage-run-complete")
  expect({ versions: [...new Set(requests.map(request => request.version))], requests: requests.length }).toEqual({ versions: ["A"], requests: 6 })
})

it("dynamic include: keeps the existing refusal before any request (compatibility control)", async () => {
  const before = seedPrior()
  fs.writeFileSync(path.join(root, "prompts/translation_part.liquid"), "VERSION|A")
  fs.writeFileSync(promptFile(), '{% chat role: "user" %}LANG|{{ target_language_code }}\n{% assign part = "translation_part" %}{% include part %}\n{% for t in texts %}TEXT|{{ t.text }}\n{% endfor %}{% endchat %}')
  expect(await start()).toBe("stage-run-error")
  expect({ error: ended?.error, requests: requests.length, history: languages.map(history) }).toEqual({
    error: expect.stringMatching(/Dynamic prompt includes need an explicit input basis/), requests: 0, history: before,
  })
})

it("a model change during the operation is neither sent nor compared by it; it affects the next operation", async () => {
  const configPath = path.join(root, "config.yaml")
  const admitted = fs.readFileSync(configPath, "utf8")
  const finished = start()
  try {
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    fs.writeFileSync(configPath, admitted.replace("translation:\n  max_retries: 0", "translation:\n  max_retries: 0\n  model: ollama:changed"))
  } finally { release() }
  const outcome = await finished
  const models = [...new Set(requests.map(request => request.model))]
  const changed = fs.readFileSync(configPath, "utf8")
  fs.writeFileSync(configPath, admitted)
  const signedWithAdmitted = stored()
  fs.writeFileSync(configPath, changed)
  expect({ outcome, models, signedWithAdmitted, nextOperationSeesChange: stored() }).toEqual({
    outcome: "stage-run-complete", models: ["tinyllama"], signedWithAdmitted: allCurrent,
    nextOperationSeesChange: { fr: { published: 1, matching: false, current: false }, es: { published: 1, matching: false, current: false } },
  })
})
