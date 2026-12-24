import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import yaml from "js-yaml"
import { createBookStorage } from "@adt/storage"
import { outputEvidence, reconcileTextCatalog } from "@adt/pipeline"
import type { OutputKind, OutputStatus } from "@adt/types"
import { createOutputRoutes } from "./outputs.js"
import { errorHandler } from "../middleware/error-handler.js"

/**
 * The screens' "… again" button trusts `/outputs` to say whether a run would redo anything. So a setting or a prompt a
 * step uses has to make its items out of date.
 */
let root: string
let app: Hono
const label = "settings"
const prompts = path.resolve("prompts")
const base = { output_languages: ["en", "fr"], easy_read: { enabled: true }, speech: { default_provider: "openai", model: "gpt-4o-mini-tts" } }
const storage = () => createBookStorage(label, root)
const write = (config: object) => fs.writeFileSync(path.join(root, label, "config.yaml"), yaml.dump(config))
async function outputs(): Promise<OutputStatus[]> {
  const response = await app.request(`/books/${label}/outputs`)
  expect(response.status).toBe(200)
  return (await response.json()).outputs
}
const of = (items: OutputStatus[], kind: OutputKind) => items.filter((item) => !item.excluded && item.identity.kind === kind)

/** Everything as a run leaves it: made by the AI from the inputs as they are now. */
async function settle() {
  const db = storage()
  try {
    const signature = (items: OutputStatus[], kind: OutputKind, id: string) => of(items, kind).find((item) => item.identity.id === id)!.signature
    let now = await outputs()
    db.putNodeData("image-captioning", "pg001", {
      captions: [{ imageId: "pg001_im001", caption: "A cat", reasoning: "", source: "ai", input: outputEvidence(signature(now, "caption", "pg001_im001"), { caption: "A cat", decorative: false }) }],
    })
    db.putNodeData("easy-read", "book", {
      generatedAt: "then",
      blocks: [{ pageId: "pg001", pageNumber: 1, sectionId: "pg001_sec001", sectionIndex: 0, sectionType: "text",
        entries: of(now, "easy-read").map((item) => ({ pageId: "pg001", sectionId: "pg001_sec001", sectionIndex: 0, sourceId: item.identity.id.replace("_easy_read", ""), easyReadId: item.identity.id, originalText: item.sourceText, text: "Easy", source: "ai", input: outputEvidence(item.signature, "Easy") })) }],
    })
    reconcileTextCatalog(db)
    now = await outputs()
    db.putNodeData("text-catalog-translation", "fr", { generatedAt: "then", entries: of(now, "translation").map((item) => ({ id: item.identity.id, text: "Bonjour", source: "ai", input: outputEvidence(item.signature, "Bonjour") })) })
    now = await outputs()
    for (const language of ["en", "fr"]) {
      const dir = path.join(root, label, "audio", language)
      fs.mkdirSync(dir, { recursive: true })
      const clips = of(now, "audio").filter((item) => item.identity.language === language)
      for (const clip of clips) fs.writeFileSync(path.join(dir, `${clip.identity.id}.mp3`), "clip")
      db.putNodeData("tts", language, { generatedAt: "then", entries: clips.map((clip) => ({ textId: clip.identity.id, language, voice: "v", model: "m", provider: "openai", cached: false, source: "ai", fileName: `${clip.identity.id}.mp3`, speechInputSignature: clip.signature })) })
    }
  } finally { db.close() }
}

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-settings-freshness-"))
  const db = storage()
  db.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "Hello", pageImage: { imageId: "pg001_page", buffer: Buffer.from("page"), format: "png", hash: "page", width: 100, height: 100 }, images: [{ imageId: "pg001_im001", buffer: Buffer.from("image"), format: "png", hash: "image", width: 20, height: 20 }] })
  db.putNodeData("metadata", "book", { language_code: "en" })
  db.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [{ sectionId: "pg001_sec001", sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [{ nodeId: "pg001_t001", role: "body_text", text: "Hello", isPruned: false }] }] })
  db.putNodeData("web-rendering", "pg001", { sections: [{ sectionIndex: 0, sectionId: "pg001_sec001", sectionType: "text", reasoning: "", html: `<section data-section-id="pg001_sec001"><p data-id="pg001_t001">Hello $x^2$</p><img data-id="pg001_im001" /></section>` }] })
  reconcileTextCatalog(db)
  db.close()
  write(base)
  app = new Hono().route("/", createOutputRoutes(root, prompts))
  app.onError(errorHandler)
  await settle()
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const speech = (extra: object) => ({ speech: { ...base.speech, ...extra } })
const NOTICED: [kind: OutputKind, setting: string, config: object][] = [
  ["caption", "model", { image_captioning: { model: "openai:other" } }],
  ["caption", "default model", { default_model: "openai:other" }],
  ["caption", "prompt picked", { image_captioning: { prompt: "translation" } }],
  ["caption", "book language", { editing_language: "es" }],
  ["caption", "own instructions", { image_captioning_user_prompt: "Name the animals." }],
  ["caption", "reading level", { image_captioning_grade_level: "early" }],
  ["easy-read", "model", { easy_read: { enabled: true, model: "openai:other" } }],
  ["easy-read", "default model", { default_model: "openai:other" }],
  ["easy-read", "prompt picked", { easy_read: { enabled: true, prompt: "translation" } }],
  ["translation", "model", { translation: { model: "openai:other" } }],
  ["translation", "default model", { default_model: "openai:other" }],
  ["translation", "prompt picked", { translation: { prompt: "easy_read" } }],
  ["translation", "book language", { editing_language: "es" }],
  ["audio", "model", speech({ model: "tts-1" })],
  ["audio", "voice", speech({ primary_voices: { openai: { en: { voice: "onyx" }, fr: { voice: "onyx" } } } })],
  ["audio", "provider", speech({ default_provider: "azure" })],
  ["audio", "file format", speech({ format: "wav" })],
  ["preparation", "model", { core_tts: { model: "openai:other" } }],
  ["preparation", "prompt picked", { core_tts: { prompt: "translation" } }],
  ["preparation", "maths read aloud", { core_tts: { latex_to_speech: false } }],
]
const PROMPT: [kind: OutputKind, prompt: string][] = [
  ["caption", "image_captioning"],
  ["easy-read", "easy_read"],
  ["translation", "translation"],
  ["preparation", "core_tts_preparation"],
]

describe("a setting a step uses makes its items out of date", () => {
  it("has nothing to redo right after a run", async () => {
    const now = await outputs()
    for (const kind of ["caption", "easy-read", "translation", "audio"] as const) {
      expect(of(now, kind).length, kind).toBeGreaterThan(0)
      expect(of(now, kind).filter((item) => item.missing || item.updateNeeded || item.protected), kind).toEqual([])
    }
  })

  it.each(NOTICED)("%s: %s", async (kind, _setting, config) => {
    const before = of(await outputs(), kind)
    write({ ...base, ...config })
    const after = of(await outputs(), kind)
    const changed = after.filter((item) => before.find((old) => old.identity.id === item.identity.id && old.identity.language === item.identity.language)?.signature !== item.signature)
    expect(changed.length).toBeGreaterThan(0)
    if (kind !== "preparation") expect(changed.every((item) => item.missing || item.updateNeeded)).toBe(true)
  })

  it.each(PROMPT)("%s: the text of its prompt (%s)", async (kind, prompt) => {
    const before = of(await outputs(), kind)
    fs.mkdirSync(path.join(root, label, "prompts"), { recursive: true })
    fs.writeFileSync(path.join(root, label, "prompts", `${prompt}.liquid`), "Other words.")
    const after = of(await outputs(), kind)
    expect(after.some((item, index) => item.signature !== before[index].signature)).toBe(true)
  })

  it("a new language and a second voice are missing items", async () => {
    write({ ...base, output_languages: ["en", "fr", "es"], ...speech({ secondary_voices: { en: { provider: "openai", voice: "nova" } } }) })
    const now = await outputs()
    expect(of(now, "translation").some((item) => item.identity.language === "es" && item.missing)).toBe(true)
    expect(of(now, "audio").some((item) => item.identity.voiceSlot === "secondary" && item.missing)).toBe(true)
  })

  it("Languages owes Read aloud's text a new preparation after its settings change, and only says so in a warning", async () => {
    const reasons = (items: OutputStatus[]) => of(items, "preparation").flatMap((item) => item.warnings.filter((warning) => !warning.source).map((warning) => warning.reason))
    write({ ...base, core_tts: { model: "openai:other" } })
    expect(new Set(reasons(await outputs()))).toEqual(new Set(["preparation-missing"]))
  })

  // B37 (BACKEND-CHANGES.md): how hard the model thinks goes to the model, but no step's freshness looks at it. A run
  // picks its items the same way, so it redoes nothing either. When the server starts to notice it, this fails: turn it round.
  it.each([
    ["caption", { image_captioning: { reasoning_effort: "high" } }],
    ["easy-read", { easy_read: { enabled: true, reasoning_effort: "high" } }],
    ["translation", { translation: { reasoning_effort: "high" } }],
    ["preparation", { core_tts: { reasoning_effort: "high" } }],
    ["caption", { default_reasoning_effort: "high" }],
    ["easy-read", { default_reasoning_effort: "high" }],
    ["translation", { default_reasoning_effort: "high" }],
    ["audio", { default_reasoning_effort: "high" }],
  ] as const)("B37: %s doesn't notice the reasoning effort %j", async (kind, config) => {
    const before = of(await outputs(), kind).map((item) => item.signature)
    write({ ...base, ...config })
    expect(of(await outputs(), kind).map((item) => item.signature)).toEqual(before)
  })
})
