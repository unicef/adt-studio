/**
 * SPEC-0011 C (#1367): the API prompt read and both Easy Read entry points
 * consume one captured prompt input. Provider traffic is a stubbed `fetch`
 * (an `ollama:` model, so no key or paid call); books are temp fixtures.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage } from "@adt/storage"
import { readPromptNamespace, savePromptVersion } from "@adt/llm/internal/prompt-store"
import { createEasyReadRoutes } from "./easy-read.js"
import { createPromptRoutes } from "./prompts.js"
import { createStageRunner } from "../services/stage-runner.js"
import { errorHandler } from "../middleware/error-handler.js"

const label = "prompt-inputs"
const transport = vi.fn<typeof fetch>()
let root: string
let booksDir: string
let promptsDir: string
let configPath: string
let sent: Array<{ model: string; text: string }>

const TEMPLATE = (marker: string) =>
  `{% chat role: "user" %}${marker} {% for t in texts %}<<{{ t.text }}>>{% endfor %}{% endchat %}`

function writePrompt(relative: string, marker: string) {
  const file = path.join(promptsDir, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, TEMPLATE(marker))
  return file
}

let reseed = () => {}
function seedBook(sections: number, bookConfig: string) {
  reseed = () => { fs.rmSync(path.join(booksDir, label), { recursive: true, force: true }); seedBook(sections, bookConfig) }
  const db = createBookStorage(label, booksDir)
  db.putNodeData("metadata", "book", { language_code: "en" })
  db.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "", pageImage: { pageId: "pg001", imageId: "pg001_page", buffer: Buffer.from("page"), format: "png", hash: "page", width: 100, height: 100 }, images: [] } as unknown as Parameters<typeof db.putExtractedPage>[0])
  const ids = Array.from({ length: sections }, (_, i) => i)
  db.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: ids.map((i) => ({ sectionId: `section${i}`, sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [] })) })
  db.putNodeData("web-rendering", "pg001", { sections: ids.map((i) => ({ sectionId: `section${i}`, sectionIndex: i, sectionType: "text", reasoning: "", html: `<p data-id="text${i}">Source ${i}</p>` })) })
  fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), `editing_language: en\noutput_languages: [en]\nconcurrency: 1\n${bookConfig}`)
  db.close()
}

function completion(texts: string[]) {
  return Response.json({ id: "t", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({ texts }) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-easy-read-inputs-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(booksDir)
  fs.mkdirSync(promptsDir)
  fs.writeFileSync(configPath, "default_model: ollama:default-model\nrole_types:\n  section_text: Main body text\nstructure_types:\n  paragraph: Paragraph\n")
  sent = []
  transport.mockReset()
  transport.mockImplementation(async (_url, request) => {
    const body = JSON.parse(String(request?.body)) as { model: string; messages: Array<{ content: unknown }> }
    const text = body.messages.map((message) => typeof message.content === "string" ? message.content : JSON.stringify(message.content)).join("\n")
    sent.push({ model: body.model, text })
    return completion([...text.matchAll(/<<(.*?)>>/g)].map((match) => `Easy ${match[1]}`))
  })
  vi.stubGlobal("fetch", transport)
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

function apiApp() {
  const app = new Hono()
  app.onError(errorHandler)
  app.route("/", createPromptRoutes(promptsDir, booksDir, configPath))
  app.route("/", createEasyReadRoutes(booksDir, promptsDir, configPath))
  return app
}

async function readTaskPrompt(app: Hono) {
  const response = await app.request(`/books/${label}/prompts/easy_read?task=easy_read`)
  expect(response.status, await response.clone().text()).toBe(200)
  return response.json() as Promise<{ content: string; source: string; resolvedName: string; modelId: string | null; input: { model: { effective: string; source: unknown }; content: { sha256: string }; selection: { sourceId: string }; revision: string; legacyBookObservations: unknown } }>
}

async function runStage(toStage: "easy-read" | "translate" = "easy-read") {
  const events: Array<{ type: string; step?: string; stage?: string; error?: string }> = []
  let error: unknown = null
  await createStageRunner().run(label, { booksDir, promptsDir, configPath, credentials: {}, fromStage: "easy-read", toStage }, { emit: (event) => events.push(event as never) })
    .catch((caught: unknown) => { error = caught })
  return { events, error }
}

function easyReadOutput() {
  const db = createBookStorage(label, booksDir)
  try { return db.getLatestNodeData("easy-read", "book") } finally { db.close() }
}

/** Every path and byte under the prompts and books roots, minus SQLite and LLM cache files. */
function promptTree(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const dir of [promptsDir, booksDir]) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
      const file = path.join(entry.parentPath, entry.name)
      if (/\.db(-wal|-shm)?$|[\\/]\.cache([\\/]|$)/.test(file)) continue
      out[path.relative(root, file)] = entry.isFile() ? fs.readFileSync(file, "utf8") : "<dir>"
    }
  }
  return out
}

/** A fresh copy of the book (no output, no LLM cache), so this entry point has its own calls. */
async function regenerate(app: Hono) {
  reseed()
  return app.request(`/books/${label}/easy-read/regenerate`, { method: "POST" })
}

describe("AC-3/4/12 Easy Read prompt input parity", () => {
  it("Translation-only: API task read, stage and targeted transport use the inherited Translation variant", async () => {
    seedBook(1, "translation:\n  model: ollama:trans-model\n")
    writePrompt("easy_read.liquid", "BASE")
    writePrompt("ollama_default_model/easy_read.liquid", "DEFAULT-VARIANT")
    writePrompt("ollama_trans_model/easy_read.liquid", "TRANSLATION-VARIANT")
    const app = apiApp()

    const read = await readTaskPrompt(app)
    expect(read).toMatchObject({ source: "global", resolvedName: "easy_read__ollama_trans_model", modelId: "ollama:trans-model" })
    expect(read.content).toBe(TEMPLATE("TRANSLATION-VARIANT"))
    expect(read.input.model).toEqual({ effective: "ollama:trans-model", source: { kind: "task", taskId: "translation" }, promptModelId: "ollama:trans-model" })

    await runStage()
    expect((await regenerate(app)).status).toBe(200)
    expect(sent.map((call) => call.model)).toEqual(["trans-model", "trans-model"])
    for (const call of sent) expect(call.text).toContain("TRANSLATION-VARIANT")

    // The historical client-model read is unchanged: without a model it is the base.
    const legacy = await (await app.request(`/books/${label}/prompts/easy_read`)).json()
    expect(legacy).toEqual({ name: "easy_read", resolvedName: "easy_read", content: TEMPLATE("BASE"), source: "global", modelId: null })
  })

  it("task/default divergence: the task's own model beats both the inherited Translation model and the default", async () => {
    seedBook(1, "translation:\n  model: ollama:trans-model\neasy_read:\n  model: ollama:task-model\n")
    writePrompt("easy_read.liquid", "BASE")
    writePrompt("ollama_default_model/easy_read.liquid", "DEFAULT-VARIANT")
    writePrompt("ollama_trans_model/easy_read.liquid", "TRANSLATION-VARIANT")
    writePrompt("easy_read__ollama_task_model.liquid", "TASK-VARIANT")
    const app = apiApp()

    const read = await readTaskPrompt(app)
    expect(read).toMatchObject({ resolvedName: "easy_read__ollama_task_model", modelId: "ollama:task-model", content: TEMPLATE("TASK-VARIANT") })
    expect(read.input.model).toMatchObject({ effective: "ollama:task-model", source: { kind: "own" } })

    await runStage()
    expect((await regenerate(app)).status).toBe(200)
    expect(sent.map((call) => call.model)).toEqual(["task-model", "task-model"])
    for (const call of sent) expect(call.text).toContain("TASK-VARIANT")
    // The API read of the same config reports the same selection and bytes.
    expect((await readTaskPrompt(app)).input.selection).toEqual(read.input.selection)
  })

  it("an admitted run renders its captured bytes; publication refuses the edit; the next admission sees it", async () => {
    seedBook(2, "")
    const prompt = writePrompt("easy_read.liquid", "ORIGINAL")
    const editOnFirstCall = () => {
      const inner = transport.getMockImplementation()!
      transport.mockImplementation(async (url, request) => {
        if (sent.length === 0) fs.writeFileSync(prompt, TEMPLATE("EDITED"))
        return inner(url, request)
      })
      return () => transport.mockImplementation(inner)
    }

    let restore = editOnFirstCall()
    const stage = await runStage()
    restore()
    expect(sent.map((call) => call.text.includes("ORIGINAL"))).toEqual([true, true])
    expect(stage.error).toBeTruthy()
    expect(stage.events).toContainEqual(expect.objectContaining({ type: "step-error", step: "easy-read" }))
    expect(easyReadOutput()).toBeNull()

    await runStage()
    expect(sent.slice(2).map((call) => call.text.includes("EDITED"))).toEqual([true, true])
    expect(easyReadOutput()).not.toBeNull()

    // Targeted route: same frozen behaviour, existing 409 on publication.
    fs.writeFileSync(prompt, TEMPLATE("ORIGINAL"))
    sent = []
    const app = apiApp()
    reseed()
    restore = editOnFirstCall()
    const response = await app.request(`/books/${label}/easy-read/regenerate`, { method: "POST" })
    restore()
    expect(response.status).toBe(409)
    expect(sent.map((call) => call.text.includes("ORIGINAL"))).toEqual([true, true])
    expect(easyReadOutput()).toBeNull()
  })

  it("a stranded prompt gate and a committed book namespace change nothing before D, and nothing is written", async () => {
    seedBook(1, "")
    writePrompt("easy_read.liquid", "LEGACY-GLOBAL")
    fs.writeFileSync(path.join(promptsDir, ".global-prompt-writer.json"), JSON.stringify({ token: "stranded", pid: 2147483646, host: "elsewhere" }))
    const commitNamespace = () => {
      const bookPrompts = path.join(booksDir, label, "prompts")
      fs.mkdirSync(bookPrompts)
      const target = { scope: "book" as const, family: "easy_read" }
      const bound = "0".repeat(64)
      savePromptVersion({ rootDir: bookPrompts, rootId: "fixture", externallySerialized: true, legacyRetentionVerified: true }, target, {
        expectedRevision: readPromptNamespace({ rootDir: bookPrompts, rootId: "fixture" }, target, bound).revision, boundInputsDigest: bound,
        content: TEMPLATE("NAMESPACE-EDIT"), intent: "save", savedModel: null, shippedBase: { status: "unknown" }, currentEffectiveContentSha256: null,
      })
    }
    commitNamespace()
    const app = apiApp()
    let before = promptTree()

    const read = await readTaskPrompt(app)
    expect(read).toMatchObject({ content: TEMPLATE("LEGACY-GLOBAL"), input: { precedence: "legacy", namespace: { status: "not-observed" }, selection: { kind: "legacy-file" } } })
    expect((await runStage()).error).toBeNull()
    expect(promptTree()).toEqual(before)

    reseed()
    commitNamespace()
    before = promptTree()
    expect((await app.request(`/books/${label}/easy-read/regenerate`, { method: "POST" })).status).toBe(200)
    expect(promptTree()).toEqual(before)
    expect(sent.map((call) => call.text.includes("LEGACY-GLOBAL"))).toEqual([true, true])
  })

  it("an unreadable required prompt fails every entry point before any provider call", async () => {
    seedBook(1, "")
    writePrompt("easy_read.liquid", "GLOBAL")
    fs.mkdirSync(path.join(booksDir, label, "prompts", "easy_read.liquid"), { recursive: true })
    const app = apiApp()

    const read = await app.request(`/books/${label}/prompts/easy_read?task=easy_read`)
    expect(read.status).toBe(409)
    expect(await read.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "easy_read", reason: "unreadable" })
    const stage = await runStage()
    expect(stage.events).toContainEqual(expect.objectContaining({ type: "stage-error", stage: "easy-read", error: expect.stringContaining("easy_read") }))
    const response = await app.request(`/books/${label}/easy-read/regenerate`, { method: "POST" })
    expect(response.status).toBe(409)
    expect(transport).not.toHaveBeenCalled()
    expect(easyReadOutput()).toBeNull()
  })

  it("an unreadable shadowed book base blocks neither the read nor either run of a valid exact-model edit", async () => {
    seedBook(1, "easy_read:\n  model: ollama:task-model\n")
    writePrompt("easy_read.liquid", "GLOBAL")
    const bookPrompts = path.join(booksDir, label, "prompts")
    fs.mkdirSync(path.join(bookPrompts, "easy_read.liquid"), { recursive: true })
    fs.mkdirSync(path.join(bookPrompts, "ollama_task_model"), { recursive: true })
    fs.writeFileSync(path.join(bookPrompts, "ollama_task_model", "easy_read.liquid"), TEMPLATE("BOOK-TASK-VARIANT"))
    reseed = ((inner) => () => {
      inner()
      fs.mkdirSync(path.join(bookPrompts, "easy_read.liquid"), { recursive: true })
      fs.mkdirSync(path.join(bookPrompts, "ollama_task_model"), { recursive: true })
      fs.writeFileSync(path.join(bookPrompts, "ollama_task_model", "easy_read.liquid"), TEMPLATE("BOOK-TASK-VARIANT"))
    })(reseed)
    const app = apiApp()

    const read = await readTaskPrompt(app)
    expect(read).toMatchObject({ source: "book", content: TEMPLATE("BOOK-TASK-VARIANT") })
    expect(read.input.legacyBookObservations).toMatchObject({ modelEdit: { status: "present" }, baseEdit: { status: "not-observed" } })
    expect((await runStage()).error).toBeNull()
    expect((await regenerate(app)).status).toBe(200)
    expect(sent.map((call) => [call.model, call.text.includes("BOOK-TASK-VARIANT")])).toEqual([["task-model", true], ["task-model", true]])
  })

  it("the API read revision changes when the same flat file's bytes change", async () => {
    seedBook(1, "")
    const prompt = writePrompt("easy_read.liquid", "ONE")
    const app = apiApp()
    const first = await readTaskPrompt(app)
    fs.writeFileSync(prompt, TEMPLATE("TWO"))
    const second = await readTaskPrompt(app)
    expect(second.input.selection).toEqual(first.input.selection)
    expect(second.input.revision).not.toBe(first.input.revision)
    expect(JSON.stringify(second)).not.toContain(root)
  })

  it("a disabled Easy Read step skips without capturing or validating its prompt input; an explicit run still fails", async () => {
    // Accepted by AppConfig (`StepConfig.model` is a plain string), rejected by the prompt-input request schema.
    seedBook(1, "translation:\n  model: \"openai:my deploy\"\neasy_read:\n  enabled: false\n")
    writePrompt("easy_read.liquid", "BASE")
    const ordinary = await runStage("translate")
    expect(ordinary.events).toContainEqual(expect.objectContaining({ type: "step-complete", step: "text-catalog" }))
    expect(ordinary.events).toContainEqual(expect.objectContaining({ type: "step-skip", step: "easy-read" }))
    expect(ordinary.events).not.toContainEqual(expect.objectContaining({ stage: "easy-read", type: "stage-error" }))
    expect(transport).not.toHaveBeenCalled()

    const explicit = await runStage()
    expect(explicit.events).toContainEqual(expect.objectContaining({ type: "stage-error", stage: "easy-read", error: expect.stringContaining("my deploy") }))
    expect(explicit.events).not.toContainEqual(expect.objectContaining({ type: "step-start", step: "easy-read" }))
    expect(transport).not.toHaveBeenCalled()
    expect(easyReadOutput()).toBeNull()
  })

  it("keeps the task read an explicit, Easy Read-only boundary", async () => {
    seedBook(1, "")
    writePrompt("easy_read.liquid", "BASE")
    const app = apiApp()
    expect((await app.request(`/books/${label}/prompts/translation?task=translation`)).status).toBe(400)
    expect((await app.request(`/books/${label}/prompts/easy_read?task=easy_read&model=ollama:x`)).status).toBe(400)
    expect((await app.request(`/books/${label}/prompts/translation?task=easy_read`)).status).toBe(400)
    expect((await app.request(`/books/missing/prompts/easy_read?task=easy_read`)).status).toBe(404)
  })
})

describe("C2 editor draft preview: the task read with unsaved Easy Read fields", () => {
  const draftRead = async (app: Hono, query: string) => {
    const response = await app.request(`/books/${label}/prompts/easy_read?task=easy_read&${query}`)
    expect(response.status, await response.clone().text()).toBe(200)
    return response.json() as ReturnType<typeof readTaskPrompt>
  }

  it("blank-to-inherit previews what Save would persist, writes nothing, and the saved config's run renders it", async () => {
    seedBook(1, "translation:\n  model: ollama:trans-model\neasy_read:\n  model: ollama:task-model\n")
    writePrompt("easy_read.liquid", "BASE")
    writePrompt("ollama_trans_model/easy_read.liquid", "TRANSLATION-VARIANT")
    writePrompt("easy_read__ollama_task_model.liquid", "TASK-VARIANT")
    const app = apiApp()
    const persisted = await readTaskPrompt(app)
    // The persisted fields as a draft are the persisted read.
    expect(await draftRead(app, "draftModel=ollama%3Atask-model&draftPrompt=easy_read")).toEqual(persisted)

    const before = promptTree()
    const preview = await draftRead(app, "draftModel=&draftPrompt=easy_read")
    expect(preview.content).toBe(TEMPLATE("TRANSLATION-VARIANT"))
    expect(preview.input.model).toEqual({ effective: "ollama:trans-model", source: { kind: "task", taskId: "translation" }, promptModelId: "ollama:trans-model" })
    expect(promptTree()).toEqual(before)
    expect(await readTaskPrompt(app)).toEqual(persisted)

    // Save: the settings screen writes easy_read without its own model.
    fs.writeFileSync(path.join(booksDir, label, "config.yaml"), "editing_language: en\noutput_languages: [en]\nconcurrency: 1\ntranslation:\n  model: ollama:trans-model\neasy_read:\n  enabled: true\n  prompt: easy_read\n")
    expect(await readTaskPrompt(app)).toEqual(preview)
    await runStage()
    expect(sent.map((call) => call.model)).toEqual(["trans-model"])
    expect(sent[0].text).toContain("TRANSLATION-VARIANT")
  })

  it("an unsaved pin the default provider does not apply previews the model that would actually run", async () => {
    seedBook(1, "translation:\n  model: ollama:trans-model\n")
    writePrompt("easy_read.liquid", "BASE")
    writePrompt("ollama_trans_model/easy_read.liquid", "TRANSLATION-VARIANT")
    writePrompt("openai_gpt_6_1_sol/easy_read.liquid", "SOL-VARIANT")
    const app = apiApp()
    // A non-OpenAI default drops OpenAI task pins (withApplicableTaskModels), so the run inherits Translation.
    const preview = await draftRead(app, "draftModel=openai%3Agpt-6.1-sol&draftPrompt=easy_read")
    expect(preview.content).toBe(TEMPLATE("TRANSLATION-VARIANT"))
    expect(preview.input.model.effective).toBe("ollama:trans-model")
  })

  it("rejects a draft prompt that is not the prompt read, an oversized model and a model query alongside", async () => {
    seedBook(1, "")
    writePrompt("easy_read.liquid", "BASE")
    const app = apiApp()
    expect((await app.request(`/books/${label}/prompts/easy_read?task=easy_read&draftPrompt=other`)).status).toBe(400)
    expect((await app.request(`/books/${label}/prompts/easy_read?task=easy_read&draftModel=${"x".repeat(257)}`)).status).toBe(400)
    expect((await app.request(`/books/${label}/prompts/easy_read?task=easy_read&draftModel=&model=ollama:x`)).status).toBe(400)
    // The configured-prompt check still applies when no draft prompt is given.
    writePrompt("easy_read_plain.liquid", "PLAIN")
    expect((await app.request(`/books/${label}/prompts/easy_read_plain?task=easy_read&draftModel=`)).status).toBe(400)
    expect((await app.request(`/books/${label}/prompts/easy_read_plain?task=easy_read&draftPrompt=easy_read_plain`)).status).toBe(200)
  })
})
