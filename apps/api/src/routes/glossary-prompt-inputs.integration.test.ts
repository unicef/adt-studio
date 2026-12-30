/**
 * SPEC-0011 C3 (#1367): the targeted glossary term call (`POST
 * /books/:label/glossary/generate-one`) renders the `glossary_one` input
 * captured at its admission, through the real route and LLM client. Provider
 * traffic is a stubbed `fetch` (an `ollama:` model, so no key or paid call);
 * books are temp fixtures.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage } from "@adt/storage"
import { createGlossaryRoutes } from "./glossary.js"
import { errorHandler } from "../middleware/error-handler.js"

const label = "glossary-inputs"
const transport = vi.fn<typeof fetch>()
let root: string
let booksDir: string
let promptsDir: string
let configPath: string
let sent: Array<{ model: string; text: string }>
/** Replies in order; the last one repeats. */
let replies: Array<() => Response>
let onSend: ((index: number) => void) | null

const TEMPLATE = (marker: string) => `{% chat role: "user" %}${marker} <<{{ word }}>>{% endchat %}`

function writePrompt(dir: string, relative: string, marker: string) {
  const file = path.join(dir, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, TEMPLATE(marker))
  return file
}

function seedBook(bookConfig: string) {
  const db = createBookStorage(label, booksDir)
  db.putNodeData("metadata", "book", { language_code: "en" })
  fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), `editing_language: en\noutput_languages: [en]\n${bookConfig}`)
  db.close()
}
const bookPrompts = () => path.join(booksDir, label, "prompts")

function completion(content: unknown) {
  return Response.json({ id: "t", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
}
const valid = () => completion({ reasoning: "r", items: [{ word: "atom", definition: "A small unit.", variations: ["atoms"], emojis: ["⚛️"] }] })
/** Fails the glossary schema (no reasoning), so the client retries. */
const invalid = () => completion({ items: [] })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-glossary-inputs-"))
  booksDir = path.join(root, "books")
  promptsDir = path.join(root, "prompts")
  configPath = path.join(root, "config.yaml")
  fs.mkdirSync(booksDir)
  fs.mkdirSync(promptsDir)
  fs.writeFileSync(configPath, "default_model: ollama:default-model\nrole_types:\n  section_text: Main body text\nstructure_types:\n  paragraph: Paragraph\n")
  sent = []
  replies = [valid]
  onSend = null
  transport.mockReset()
  transport.mockImplementation(async (_url, request) => {
    const body = JSON.parse(String(request?.body)) as { model: string; messages: Array<{ content: unknown }> }
    const text = body.messages.map((message) => typeof message.content === "string" ? message.content : JSON.stringify(message.content)).join("\n")
    const index = sent.length
    sent.push({ model: body.model, text })
    onSend?.(index)
    return (replies[index] ?? replies.at(-1)!)()
  })
  vi.stubGlobal("fetch", transport)
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

function apiApp() {
  const app = new Hono()
  app.onError(errorHandler)
  app.route("/", createGlossaryRoutes(booksDir, promptsDir, configPath))
  return app
}
const generateOne = (app: Hono, word = "atom") => app.request(`/books/${label}/glossary/generate-one`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ word, candidateVariations: ["atoms"] }),
})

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

describe("POST /books/:label/glossary/generate-one — captured glossary_one input (SPEC-0011 C3)", () => {
  it("sends the legacy model-first winner for the task model, not the default; a stranded prompt gate writes nothing", async () => {
    seedBook("glossary:\n  model: ollama:task-model\n")
    writePrompt(promptsDir, "glossary_one.liquid", "GLOBAL-BASE")
    writePrompt(promptsDir, "ollama_default_model/glossary_one.liquid", "GLOBAL-DEFAULT")
    writePrompt(bookPrompts(), "ollama_task_model/glossary_one.liquid", "BOOK-TASK")
    fs.writeFileSync(path.join(promptsDir, ".global-prompt-writer.json"), JSON.stringify({ token: "stranded", pid: 2147483646, host: "elsewhere" }))
    const before = promptTree()

    const response = await generateOne(apiApp())
    expect(response.status, await response.clone().text()).toBe(200)
    expect(await response.json()).toEqual({ definition: "A small unit.", variations: ["atoms"], emojis: ["⚛️"] })
    expect(sent).toHaveLength(1)
    expect(sent[0].model).toBe("task-model")
    expect(sent[0].text).toContain("BOOK-TASK <<atom>>")
    expect(promptTree()).toEqual(before)
  })

  it("a retry after an in-flight edit sends the same captured bytes; the next admission sends the edit", async () => {
    seedBook("glossary:\n  max_retries: 1\n")
    const prompt = writePrompt(promptsDir, "ollama_default_model/glossary_one.liquid", "ORIGINAL")
    writePrompt(promptsDir, "glossary_one.liquid", "GLOBAL-BASE")
    replies = [invalid, valid]
    onSend = (index) => { if (index === 0) fs.writeFileSync(prompt, TEMPLATE("EDITED")) }
    const app = apiApp()

    expect((await generateOne(app)).status).toBe(200)
    expect(sent.map((call) => call.model)).toEqual(["default-model", "default-model"])
    expect(sent[0].text).toContain("ORIGINAL <<atom>>")
    expect(sent[1].text).toContain("ORIGINAL <<atom>>")
    expect(sent[1].text).not.toContain("EDITED")

    onSend = null
    replies = [valid]
    sent = []
    expect((await generateOne(app, "ion")).status).toBe(200)
    expect(sent).toHaveLength(1)
    expect(sent[0].text).toContain("EDITED <<ion>>")
  })

  it("an unreadable required glossary_one is reported precisely before any provider call", async () => {
    seedBook("")
    writePrompt(promptsDir, "glossary_one.liquid", "GLOBAL-BASE")
    fs.mkdirSync(path.join(bookPrompts(), "glossary_one.liquid"), { recursive: true })
    const response = await generateOne(apiApp())
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "glossary_one", reason: "unreadable" })
    expect(transport).not.toHaveBeenCalled()
  })

  it("a missing glossary_one is reported as missing before any provider call", async () => {
    seedBook("")
    writePrompt(promptsDir, "glossary.liquid", "STAGE-PROMPT-ONLY")
    const response = await generateOne(apiApp())
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "glossary_one", reason: "missing" })
    expect(transport).not.toHaveBeenCalled()
  })
})
