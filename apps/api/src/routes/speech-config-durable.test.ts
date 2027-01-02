// SPEC-0011 S G3: the three global Speech maps are durable user choices.
// Real routes with the app's error handler, then the same loaders and
// resolvers every runtime reader calls. Offline, synthetic files only.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ModelChoicesDocumentV2, ModelChoicesDocumentV3 } from "@adt/types"
import {
  loadCoreTtsProfiles,
  loadSpeechInstructions,
  loadVoicesConfig,
  resolveCoreTtsProfile,
  resolveInstructions,
  resolveVoice,
} from "@adt/pipeline"
import { readModelChoices } from "@adt/storage"
import { errorHandler } from "../middleware/error-handler.js"
import { createSpeechConfigRoutes } from "./speech-config.js"

let root: string
let configPath: string
let configDir: string
let booksDir: string
const shippedFile = (name: string) => path.join(configDir, name)
const settings = () => path.join(booksDir, ".adt-studio", "settings")

function app() {
  const server = new Hono()
  server.onError(errorHandler)
  server.route("/", createSpeechConfigRoutes(configPath, booksDir))
  return server
}
const put = async (route: string, body: unknown) => {
  const res = await app().request(`/speech-config/${route}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  return { status: res.status, body: await res.json() as Record<string, any> }
}
const get = async (route: string) => (await app().request(`/speech-config/${route}`)).json() as Promise<Record<string, any>>
const revision = () => readModelChoices(booksDir).revision
/** An update: the app replaces its shipped files; the books folder is kept. */
const ship = (name: string, content: string) => fs.writeFileSync(shippedFile(name), content)

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-g3-durable-"))
  configPath = path.join(root, "app", "config.yaml")
  configDir = path.join(root, "app", "config")
  booksDir = path.join(root, "books")
  fs.mkdirSync(configDir, { recursive: true })
  fs.mkdirSync(booksDir)
  fs.writeFileSync(configPath, "role_types: {}\n")
  ship("core_tts_profiles.yaml", "default: a\nsw-tz: b\n")
  ship("speech_instructions.yaml", "default: speak clearly\nes: spanish rules\n")
  ship("voices.yaml", "openai:\n  default: alloy\n  fr: onyx\ngemini:\n  default: Puck\n")
})
afterEach(() => {
  try { fs.chmodSync(path.join(settings(), "history"), 0o700) } catch { /* not created */ }
  fs.rmSync(root, { recursive: true, force: true })
})

describe("Core TTS profiles", () => {
  it("keeps an explicit empty value across restart and shipped replacement; untouched entries follow the update", async () => {
    const before = fs.readFileSync(shippedFile("core_tts_profiles.yaml"))
    const saved = await put("core-tts-profiles", { expectedRevision: 0, changes: [{ language: "fr", action: "set", value: "" }] })
    expect(saved.status).toBe(200)
    expect(fs.readFileSync(shippedFile("core_tts_profiles.yaml"))).toEqual(before)

    ship("core_tts_profiles.yaml", "default: a2\nsw-tz: b\n")
    const loaded = loadCoreTtsProfiles(configDir, booksDir)
    expect(await get("core-tts-profiles")).toEqual({ default: "a2", "sw-tz": "b", fr: "" })
    expect(loaded).toEqual({ default: "a2", "sw-tz": "b", fr: "" })
    expect(resolveCoreTtsProfile("fr", loaded)).toEqual({ key: "fr", guidance: "" })
    expect(resolveCoreTtsProfile("fr-CA", loaded).guidance).toBe("")
  })

  it("keeps an explicit choice equal to the shipped value after the shipped value changes", async () => {
    await put("core-tts-profiles", { expectedRevision: 0, changes: [{ language: "default", action: "set", value: "a" }] })
    expect(readModelChoices(booksDir).speech?.core_tts_profiles.default).toMatchObject({ state: "user", value: "a" })
    ship("core_tts_profiles.yaml", "default: a2\nsw-tz: b\n")
    expect(loadCoreTtsProfiles(configDir, booksDir).default).toBe("a")
  })

  it("removes a shipped entry as a null choice and Reset restores the shipped entry", async () => {
    const removed = await put("core-tts-profiles", { expectedRevision: 0, changes: [{ language: "sw-tz", action: "remove" }] })
    expect(removed.body.choices.speech.core_tts_profiles["sw-tz"]).toEqual({ state: "user", value: null, changedAt: 1 })
    expect(removed.body.effective.core_tts_profiles).toEqual({ default: "a" })
    expect(resolveCoreTtsProfile("sw-TZ", loadCoreTtsProfiles(configDir, booksDir))).toEqual({ key: "default", guidance: "a" })

    const reset = await put("core-tts-profiles", { expectedRevision: 1, changes: [{ language: "sw-tz", action: "reset" }] })
    expect(reset.body.choices.speech.core_tts_profiles["sw-tz"]).toEqual({ state: "absent", changedAt: 2 })
    expect(loadCoreTtsProfiles(configDir, booksDir)["sw-tz"]).toBe("b")
  })

  it("removing an entry the file does not ship drops the user's own choice (absent), not a null pin", async () => {
    await put("core-tts-profiles", { expectedRevision: 0, changes: [{ language: "pt-br", action: "set", value: "x" }] })
    const removed = await put("core-tts-profiles", { expectedRevision: 1, changes: [{ language: "pt-br", action: "remove" }] })
    expect(removed.body.choices.speech.core_tts_profiles["pt-br"]).toEqual({ state: "absent", changedAt: 2 })
    ship("core_tts_profiles.yaml", "default: a\nsw-tz: b\npt-br: shipped later\n")
    expect(loadCoreTtsProfiles(configDir, booksDir)["pt-br"]).toBe("shipped later")
  })
})

describe("speech instructions", () => {
  it("validates the existing string map only and persists exact keys, empty values and removals", async () => {
    expect((await put("instructions", { expectedRevision: 0, changes: [{ language: "es", action: "set", value: 42 }] })).status).toBe(400)
    expect((await put("instructions", { expectedRevision: 0, changes: [{ language: "__proto__", action: "set", value: "x" }] })).status).toBe(400)
    expect(fs.existsSync(settings())).toBe(false)

    const saved = await put("instructions", { expectedRevision: 0, changes: [
      { language: "es", action: "set", value: "" },
      { language: "pt.br", action: "set", value: "dotted key kept as written" },
      { language: "default", action: "remove" },
    ] })
    expect(saved.status).toBe(200)
    ship("speech_instructions.yaml", "default: speak clearly v2\nes: spanish rules v2\nsq: albanian\n")
    const map = loadSpeechInstructions(configDir, booksDir)
    expect(map).toEqual({ es: "", "pt.br": "dotted key kept as written", sq: "albanian" })
    expect(resolveInstructions("es-UY", map)).toBe("")
    expect(resolveInstructions("fr", map)).toBe("")
    expect(await get("instructions")).toEqual(map)
  })
})

describe("voices", () => {
  it("stores only the primary mapping, keeps untouched providers, and removes and resets one cell", async () => {
    const saved = await put("voices", { expectedRevision: 0, changes: [
      { provider: "elevenlabs", language: "fr", action: "set", value: { primary: { voice: "v1", label: "Ana" }, secondary: { voice: "v2" } } },
      { provider: "openai", language: "fr", action: "remove" },
    ] })
    expect(saved.status).toBe(200)
    expect(fs.readFileSync(shippedFile("voices.yaml"), "utf8")).toBe("openai:\n  default: alloy\n  fr: onyx\ngemini:\n  default: Puck\n")
    ship("voices.yaml", "openai:\n  default: nova\n  fr: onyx\ngemini:\n  default: Kore\n")
    const maps = loadVoicesConfig(configDir, booksDir)
    expect(maps).toEqual({ openai: { default: "nova" }, gemini: { default: "Kore" }, elevenlabs: { fr: { primary: { voice: "v1", label: "Ana" } } } })
    expect(resolveVoice("openai", "fr-FR", maps)).toBe("nova")
    expect(resolveVoice("elevenlabs", "fr", maps)).toBe("v1")
    expect(await get("voices")).toEqual(maps)

    await put("voices", { expectedRevision: 1, changes: [{ provider: "openai", language: "fr", action: "reset" }] })
    expect(loadVoicesConfig(configDir, booksDir).openai).toEqual({ default: "nova", fr: "onyx" })
  })
})

describe("revisions, conflicts and failures", () => {
  it("checks each entry on its own: a stale write of one entry conflicts with evidence, others commit; a Reset still conflicts a stale write", async () => {
    await put("instructions", { expectedRevision: 0, changes: [{ language: "es", action: "set", value: "mine" }] })
    const other = await put("instructions", { expectedRevision: 0, changes: [{ language: "sq", action: "set", value: "other window" }] })
    expect(other.status).toBe(200)

    const before = fs.readFileSync(path.join(settings(), "models.json"))
    const stale = await put("instructions", { expectedRevision: 0, changes: [{ language: "es", action: "set", value: "stale" }, { language: "fr", action: "set", value: "ok" }] })
    expect(stale.status).toBe(409)
    expect(stale.body.code).toBe("SETTINGS_CONFLICT")
    expect(stale.body.details.fields).toEqual([{ map: "instructions", language: "es" }])
    expect(stale.body.details.choices.speech.instructions.es).toMatchObject({ value: "mine", changedAt: 1 })
    expect(fs.readFileSync(path.join(settings(), "models.json"))).toEqual(before)

    await put("instructions", { expectedRevision: 2, changes: [{ language: "es", action: "reset" }] })
    const afterReset = await put("instructions", { expectedRevision: 2, changes: [{ language: "es", action: "set", value: "stale again" }] })
    expect(afterReset.status).toBe(409)
    expect(loadSpeechInstructions(configDir, booksDir).es).toBe("spanish rules")
  })

  it("a failed publication keeps the committed choices and reports SETTINGS_NOT_SAVED", async () => {
    if (process.platform === "win32" || process.getuid?.() === 0) return
    await put("core-tts-profiles", { expectedRevision: 0, changes: [{ language: "fr", action: "set", value: "kept" }] })
    const committed = fs.readFileSync(path.join(settings(), "models.json"))
    // Revision 1 must be retained in history before revision 2 replaces it.
    const history = path.join(settings(), "history")
    fs.mkdirSync(history)
    fs.chmodSync(history, 0o500)
    const failed = await put("core-tts-profiles", { expectedRevision: 1, changes: [{ language: "fr", action: "set", value: "lost" }] })
    fs.chmodSync(history, 0o700)
    expect(failed.status).toBe(500)
    expect(failed.body.code).toBe("SETTINGS_NOT_SAVED")
    expect(fs.readFileSync(path.join(settings(), "models.json"))).toEqual(committed)
    expect(loadCoreTtsProfiles(configDir, booksDir).fr).toBe("kept")
    expect(revision()).toBe(1)
  })

  it("an unreadable pointer fails closed in the route and in every loader", async () => {
    fs.mkdirSync(settings(), { recursive: true })
    fs.writeFileSync(path.join(settings(), "models.json"), "{ not json")
    const res = await app().request("/speech-config/voices")
    expect(res.status).toBe(500)
    expect((await res.json()).code).toBe("SETTINGS_UNREADABLE")
    expect(() => loadCoreTtsProfiles(configDir, booksDir)).toThrow(/SETTINGS_UNREADABLE/)
    expect(() => loadSpeechInstructions(configDir, booksDir)).toThrow(/SETTINGS_UNREADABLE/)
  })
})

describe("v1 and v2 documents", () => {
  it("reads a v2 pointer with Models and task choices, writes v3 keeping them, and retains the v2 bytes; a v2-only reader refuses v3", async () => {
    fs.mkdirSync(settings(), { recursive: true })
    const v2 = Buffer.from(`${JSON.stringify({
      format: "adt-settings-model-choices-v2", revision: 2,
      fields: { default_model: { state: "user", value: "openai:gpt-5.4" } }, changedAt: { default_model: 1 },
      tasks: { translation: { model: { state: "user", value: "openai:gpt-6.1-sol" } } }, taskChangedAt: { translation: { model: 2 } },
    }, null, 2)}\n`)
    fs.writeFileSync(path.join(settings(), "models.json"), v2)
    expect(loadCoreTtsProfiles(configDir, booksDir)).toEqual({ default: "a", "sw-tz": "b" })

    const saved = await put("core-tts-profiles", { expectedRevision: 2, changes: [{ language: "fr", action: "set", value: "" }] })
    expect(saved.body.choices.revision).toBe(3)
    const written = JSON.parse(fs.readFileSync(path.join(settings(), "models.json"), "utf8"))
    expect(written.format).toBe("adt-settings-model-choices-v3")
    expect(ModelChoicesDocumentV3.safeParse(written).success).toBe(true)
    expect(ModelChoicesDocumentV2.safeParse(written).success).toBe(false)
    expect(fs.readFileSync(path.join(settings(), "history", "2.json"))).toEqual(v2)
    const choices = readModelChoices(booksDir)
    expect(choices.fields.default_model).toMatchObject({ state: "user", value: "openai:gpt-5.4", changedAt: 1 })
    expect(choices.tasks?.translation.model).toMatchObject({ state: "user", value: "openai:gpt-6.1-sol", changedAt: 2 })
  })

  it("reads a v1 pointer as having no Speech choices", async () => {
    fs.mkdirSync(settings(), { recursive: true })
    fs.writeFileSync(path.join(settings(), "models.json"), JSON.stringify({ format: "adt-settings-model-choices-v1", revision: 1, fields: {}, changedAt: {} }))
    expect(await get("instructions")).toEqual({ default: "speak clearly", es: "spanish rules" })
    const choices = await get("choices")
    expect(choices.choices.revision).toBe(1)
    expect(choices.choices.speech).toEqual({ voices: {}, instructions: {}, core_tts_profiles: {} })
  })
})
