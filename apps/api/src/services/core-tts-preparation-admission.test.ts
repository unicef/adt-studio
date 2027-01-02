import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { loadBookConfig, readOutputCatalog } from "@adt/pipeline"
import type { CoreTtsCatalogOutput } from "@adt/types"
import { createStageRunner } from "./stage-runner.js"

// SPEC-0011 (#1367): a Translate operation's Core TTS
// preparation sends, signs and compares the prompt, model, flags and profiles
// admitted with the operation; a later edit affects the next operation, and an
// unavailable required prompt is reported before its provider call. Offline: a
// temporary synthetic book and a stubbed transport, no provider or network.

const hooks = vi.hoisted(() => ({
  afterAdmission: null as null | (() => void),
  duringFirstPreparation: null as null | (() => void),
}))

// Observation point only (as in the image-translation admission test): the
// text-catalog rebuild that opens the operation's work, after its admission and
// before any preparation read, render or publication read.
vi.mock("@adt/pipeline", async () => {
  const actual = await vi.importActual<typeof import("@adt/pipeline")>("@adt/pipeline")
  return {
    ...actual,
    buildTextCatalog: (...args: Parameters<typeof actual.buildTextCatalog>) => {
      hooks.afterAdmission?.()
      hooks.afterAdmission = null
      return actual.buildTextCatalog(...args)
    },
  }
})

const LABEL = "prep"
const ADMITTED = "ADMITTED preparation instructions."
const EDITED = "EDITED after admission: must not be sent."
// Distinct per-language guidance, so each language's request is its own call (no LLM cache hit).
const PROFILE = "en: ADMITTED profile guidance.\nen-GB: ADMITTED profile guidance (British).\n"
const PROFILE_EDITED = "en: EDITED profile guidance.\nen-GB: EDITED profile guidance (British).\n"
const template = (marker: string) =>
  `{% chat role: "user" %}${marker}\n{% for e in entries %}ENTRY|{{ e.id }}|{{ e.display_text }}\n{% endfor %}{{ profile_guidance }}{% endchat %}`
const LANGUAGES = ["en", "en-GB"] as const

describe("Core TTS preparation admission (Translate stage, actual caller)", () => {
  let root: string
  let booksDir: string
  let promptsDir: string
  let configPath: string
  let promptPath: string
  let profilePath: string
  const config = "role_types: {}\nstructure_types: {}\ndefault_model: ollama:tinyllama\noutput_languages: [en, en-GB]\ncore_tts:\n  max_retries: 0\n  language_normalization: true\n"
  const transport = vi.fn<typeof fetch>()

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-core-tts-admission-"))
    booksDir = path.join(root, "books")
    promptsDir = path.join(root, "prompts")
    const configDir = path.join(root, "config")
    fs.mkdirSync(promptsDir); fs.mkdirSync(configDir)
    configPath = path.join(root, "config.yaml")
    fs.writeFileSync(configPath, config)
    profilePath = path.join(configDir, "core_tts_profiles.yaml")
    fs.writeFileSync(profilePath, PROFILE)
    promptPath = path.join(promptsDir, "core_tts_preparation.liquid")
    fs.writeFileSync(promptPath, template(ADMITTED))
    const db = createBookStorage(LABEL, booksDir)
    try {
      db.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "", positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 }, pageImage: { imageId: "pg001_page", pageId: "pg001", buffer: Buffer.from("page"), format: "png", hash: "page", width: 100, height: 100 }, images: [] })
      db.putNodeData("metadata", "book", { language_code: "en" })
      db.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [{ sectionId: "S", sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [] }] })
      db.putNodeData("web-rendering", "pg001", { sections: [{ sectionIndex: 0, sectionId: "S", sectionType: "text", reasoning: "", html: '<section data-section-id="S"><p data-id="a">Hello world.</p><p data-id="b">Next phrase.</p></section>' }] })
    } finally { db.close() }
    transport.mockReset().mockImplementation(async (_url, request) => {
      const body = JSON.parse(String(request?.body))
      const prompt = body.messages.map((message: { content: string }) => message.content).join("\n") as string
      hooks.duringFirstPreparation?.()
      hooks.duringFirstPreparation = null
      const object = { entries: [...prompt.matchAll(/ENTRY\|([^|\n]+)\|([^\n]+)/g)].map(([, id, text]) => ({ id, speech_text: `${text} spoken`, transformation_kinds: [], failure_reason: null })) }
      return Response.json({ id: "test", object: "chat.completion", created: 0, model: body.model, choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(object) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
    })
    vi.stubGlobal("fetch", transport)
    hooks.afterAdmission = null
    hooks.duringFirstPreparation = null
  })

  afterEach(() => {
    hooks.afterAdmission = null
    hooks.duringFirstPreparation = null
    vi.unstubAllGlobals()
    if (fs.existsSync(promptPath)) fs.chmodSync(promptPath, 0o644)
    fs.rmSync(root, { recursive: true, force: true })
  })

  const run = () => createStageRunner().run(LABEL, { booksDir, promptsDir, configPath, fromStage: "translate", toStage: "translate", credentials: { openai: { apiKey: "stub" } } }, { emit() {} })

  /** Every preparation request the stubbed transport received, in order. */
  const sent = () => transport.mock.calls.map(([, request]) => {
    const body = JSON.parse(String(request?.body))
    return { model: body.model as string, prompt: body.messages.map((message: { content: string }) => message.content).join("\n") as string }
  })

  const stored = (language: string) => {
    const db = createBookStorage(LABEL, booksDir)
    try { return db.getLatestNodeData("core-tts-catalog", language) as { version: number; data: CoreTtsCatalogOutput } | null }
    finally { db.close() }
  }

  /** The live catalog's preparation statuses (no admitted inputs), as every other reader sees them. */
  const live = (language: string) => {
    const db = createBookStorage(LABEL, booksDir)
    try {
      return readOutputCatalog({ storage: db, config: loadBookConfig(LABEL, booksDir, configPath), bookDir: path.join(booksDir, LABEL), promptsDir, booksRoot: booksDir, configDir: path.join(root, "config"), kinds: ["preparation"] })
        .filter((status) => status.identity.kind === "preparation" && status.identity.language === language)
    } finally { db.close() }
  }

  it("control: an unchanged prompt is sent once per language with the admitted model, signed as the catalog compares, and reused on rerun", async () => {
    await run()
    const requests = sent()
    expect(requests).toHaveLength(2)
    for (const request of requests) {
      expect(request.model).toBe("tinyllama")
      expect(request.prompt).toContain(ADMITTED)
      expect(request.prompt).toContain("ADMITTED profile guidance")
    }
    for (const language of LANGUAGES) {
      const statuses = live(language)
      expect(statuses.map((status) => status.identity.id).sort()).toEqual(["a", "b"])
      for (const status of statuses) {
        expect(status.current).toBe(true)
        expect(stored(language)?.data.entries.find((entry) => entry.id === status.identity.id)?.input?.signature).toBe(status.signature)
      }
    }
    const versions = LANGUAGES.map((language) => stored(language)?.version)
    await run()
    expect(transport).toHaveBeenCalledTimes(2)
    expect(LANGUAGES.map((language) => stored(language)?.version)).toEqual(versions)
  })

  it("sends and signs the prompt and profile admitted with the operation; their edits affect the next operation", async () => {
    const edit = () => { fs.writeFileSync(promptPath, template(EDITED)); fs.writeFileSync(profilePath, PROFILE_EDITED) }
    hooks.afterAdmission = edit
    await run()
    const requests = sent()
    expect(requests).toHaveLength(2)
    for (const request of requests) {
      expect(request.prompt).toContain(ADMITTED)
      expect(request.prompt).not.toContain(EDITED)
      expect(request.prompt).toContain("ADMITTED profile guidance")
      expect(request.prompt).not.toContain("EDITED profile guidance")
    }
    const signatures = (language: string) => stored(language)?.data.entries.map((entry) => entry.input?.signature)
    // The live inputs (the edits) differ from what was published, so the next operation prepares them.
    for (const language of LANGUAGES) expect(live(language).map((status) => status.signature)).not.toEqual(signatures(language))
    // Published with the signature of what was sent: with the admitted bytes back, the catalog matches exactly.
    fs.writeFileSync(promptPath, template(ADMITTED)); fs.writeFileSync(profilePath, PROFILE)
    for (const language of LANGUAGES) {
      expect(live(language).map((status) => status.signature)).toEqual(signatures(language))
      expect(live(language).every((status) => status.current)).toBe(true)
    }
    edit()
    // The next operation admits the edits.
    await run()
    const next = sent().slice(2)
    expect(next).toHaveLength(2)
    for (const request of next) {
      expect(request.prompt).toContain(EDITED)
      expect(request.prompt).toContain("EDITED profile guidance")
    }
    for (const language of LANGUAGES) expect(live(language).every((status) => status.current)).toBe(true)
  })

  it("an edit during the source language's provider call neither reaches the next language nor refuses the operation's publication", async () => {
    hooks.duringFirstPreparation = () => fs.writeFileSync(promptPath, template(EDITED))
    await run()
    const requests = sent()
    expect(requests).toHaveLength(2)
    expect(requests[1].prompt).toContain(ADMITTED)
    expect(requests[1].prompt).not.toContain(EDITED)
    for (const language of LANGUAGES) expect(stored(language)?.data.entries.map((entry) => entry.speechText)).toEqual(["Hello world. spoken", "Next phrase. spoken"])
  })

  it("control: keeps the admitted model after a mid-run config change and preserves prior and manual output", async () => {
    await run()
    const db = createBookStorage(LABEL, booksDir)
    const prior = db.getLatestNodeData("core-tts-catalog", "en")!
    const manual = { ...prior.data as CoreTtsCatalogOutput }
    manual.entries = manual.entries.map((entry) => entry.id === "a" ? { ...entry, speechText: "Manually spoken.", generation: { ...entry.generation, mode: "manual" as const } } : entry)
    db.putNodeData("core-tts-catalog", "en", manual)
    const manualVersion = db.getLatestNodeData("core-tts-catalog", "en")!
    db.close()
    fs.writeFileSync(promptPath, template(`${ADMITTED} v2`))
    hooks.afterAdmission = () => fs.writeFileSync(configPath, config.replace("ollama:tinyllama", "ollama:llama3.2"))
    await run()
    const next = sent().slice(2)
    expect(next.length).toBeGreaterThan(0)
    for (const request of next) expect(request.model).toBe("tinyllama")
    const en = stored("en")!
    expect(en.data.entries.find((entry) => entry.id === "a")?.speechText).toBe("Manually spoken.")
    const reopened = createBookStorage(LABEL, booksDir)
    try {
      const history = reopened.getAllNodeVersions("core-tts-catalog", "en")
      expect(history.find((row) => row.version === prior.version)?.data).toEqual(prior.data)
      expect(history.find((row) => row.version === manualVersion.version)?.data).toEqual(manualVersion.data)
    } finally { reopened.close() }
  })

  it("dynamic include: keeps the existing live render path (behavior control)", async () => {
    fs.writeFileSync(path.join(promptsDir, "prep_partial.liquid"), "PARTIAL v1")
    fs.writeFileSync(promptPath, template(`${ADMITTED} {% assign part = "prep_partial" %}{% include part %}`))
    // Existing behaviour, unchanged by admission: the live fingerprint has no
    // input basis for a render-time include and stops before any preparation call.
    await expect(run()).rejects.toThrow(/Dynamic prompt includes need an explicit input basis/)
    expect(transport).not.toHaveBeenCalled()
  })

  it("reports a missing preparation prompt precisely before its provider call", async () => {
    fs.rmSync(promptPath)
    await expect(run()).rejects.toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", reason: "missing", prompt: "core_tts_preparation" })
    expect(transport).not.toHaveBeenCalled()
  })

  it("keeps an unreadable admitted preparation prompt unavailable even when it is restored after admission", async () => {
    fs.chmodSync(promptPath, 0o000)
    hooks.afterAdmission = () => fs.chmodSync(promptPath, 0o644)
    await expect(run()).rejects.toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", reason: "unreadable", prompt: "core_tts_preparation" })
    expect(transport).not.toHaveBeenCalled()
  })
})
