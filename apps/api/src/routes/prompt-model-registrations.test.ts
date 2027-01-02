// SPEC-0011 slice S (#1367): custom prompt models through the real routes.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PromptModelsResponse } from "@adt/types"
import { commitModelChoices, settingsDirFor } from "@adt/storage"
import { errorHandler } from "../middleware/error-handler.js"
import { createPromptRoutes, validateBookPromptOverride } from "./prompts.js"

const A = "ollama:alpha", B = "ollama:beta", HIDDEN = "openai:gpt_6_1_sol"
let base: string, books: string, prompts: string
beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), "adt-registration-routes-"))
  books = path.join(base, "books"); prompts = path.join(base, "prompts")
  fs.mkdirSync(books); fs.mkdirSync(prompts)
  fs.writeFileSync(path.join(prompts, "section.liquid"), "Base")
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.chmodSync(prompts, 0o755)
  fs.rmSync(base, { recursive: true, force: true })
})

const send = (url: string, method = "GET", body?: unknown) => createPromptRoutes(prompts, books).onError(errorHandler)
  .request(url, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) })
const read = async () => PromptModelsResponse.parse(await (await send("/prompt-models")).json())
const initialize = async () => PromptModelsResponse.parse(await (await send("/prompt-models/initialize", "POST")).json())
const save = (models: unknown, expectedRegistrationRevision?: string | null, settle = {}) => send("/prompt-models", "PUT", { models, expectedRegistrationRevision, ...settle })
const legacyFile = () => path.join(prompts, ".models.json")
const legacy = (models: string[]) => { const text = JSON.stringify({ models }); fs.writeFileSync(legacyFile(), text); return createHash("sha256").update(text).digest("hex") }
const pointer = () => path.join(settingsDirFor(books), "models.json")

describe("custom prompt models", () => {
  it.skipIf(process.getuid?.() === 0)("works on a read-only install, and the list outlives a replaced prompts folder", async () => {
    legacy([A])
    fs.chmodSync(prompts, 0o555)
    const { registrationRevision } = await initialize()
    const saved = await save([A, B], registrationRevision)
    expect(saved.status).toBe(200)
    expect(await saved.json()).toEqual(await read())
    fs.chmodSync(prompts, 0o755)
    fs.rmSync(prompts, { recursive: true }); fs.mkdirSync(prompts)
    expect(await read()).toMatchObject({ models: [A, B], registrationState: "user", complete: true, legacyChange: null, initialization: null })
  })

  it("reading writes nothing, and reports the missing set-up from disk", async () => {
    legacy([A])
    expect(await read()).toMatchObject({ models: [A], registrationRevision: null, registrationState: "legacy-unknown", initialization: { reason: "root-missing" } })
    expect(fs.readdirSync(books)).toEqual([])
    await initialize()
    fs.rmSync(pointer())
    expect(await read()).toMatchObject({ models: [A], initialization: { reason: "not-imported" } })
    expect(await initialize()).toMatchObject({ initialization: null })
  })

  it("a second client's stale save is refused with the current list", async () => {
    const { registrationRevision } = await initialize()
    expect((await save([A], registrationRevision)).status).toBe(200)
    const stale = await save([B], registrationRevision)
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ code: "SETTINGS_CONFLICT", details: { fields: ["prompt_model_registrations"], registrations: await read() } })
    expect((await read()).models).toEqual([A])
  })

  it("an unrelated Settings save is no conflict", async () => {
    const { registrationRevision } = await initialize()
    const { registrationRevision: saved } = PromptModelsResponse.parse(await (await save([A], registrationRevision)).json())
    commitModelChoices(books, 1, [{ field: "default_model", action: "set", value: "openai:gpt-5.4" }])
    expect((await save([B], saved)).status).toBe(200)
  })

  it("answers a missing revision, malformed fields and a missing set-up distinctly", async () => {
    const early = await save([A], "pmr2.none")
    expect([early.status, (await early.json()).code]).toEqual([500, "SETTINGS_ROOT_UNAVAILABLE"])
    const { registrationRevision } = await initialize()
    for (const revision of [undefined, null]) {
      const response = await save([A], revision)
      expect([response.status, (await response.json()).code]).toEqual([428, "SETTINGS_REVISION_REQUIRED"])
    }
    for (const settle of [{ settleLegacy: "nope", legacyAction: "use-other" }, { settleLegacy: "a".repeat(64) }, { legacyAction: "use-other" }]) {
      expect((await save([A], registrationRevision, settle)).status).toBe(400)
    }
    expect((await save([A, "no-provider"], registrationRevision)).status).toBe(400)
    expect((await save([HIDDEN], registrationRevision)).status).toBe(400)
    expect(fs.existsSync(pointer())).toBe(false)
  })

  it("keeps or uses a changed older file only when told to", async () => {
    legacy([A]); await initialize()
    const other = legacy([B, HIDDEN])
    const shown = await read()
    expect(shown).toMatchObject({ models: [A], legacyChange: { status: "changed", sha256: other, models: [B] } })
    const used = await save([B], shown.registrationRevision, { settleLegacy: other, legacyAction: "use-other" })
    expect(await used.json()).toMatchObject({ models: [B], legacyChange: null })
    expect(JSON.parse(fs.readFileSync(pointer(), "utf8")).promptModelRegistrations.value).toEqual([B, HIDDEN])
  })

  it("a stop after the older list was recorded says so", async () => {
    await initialize(); legacy([A])
    const { registrationRevision } = await read()
    const rename = fs.renameSync
    let commits = 0
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to) === fs.realpathSync(books) + pointer().slice(books.length) || String(to) === pointer()) { if (++commits === 2) throw Object.assign(new Error("disk full"), { code: "ENOSPC" }) }
      return rename.call(fs, from, to)
    })
    const response = await save([A, B], registrationRevision), body = await response.json()
    expect(response.status).toBe(500)
    expect(body).toMatchObject({ code: "SETTINGS_NOT_SAVED", details: { registrations: { models: [A], registrationState: "legacy-unknown" } } })
    expect(body.error).toMatch(/existing list .* recorded/)

    // The same stop at a differing history copy also names what to move.
    vi.restoreAllMocks()
    vi.spyOn(console, "error").mockImplementation(() => {})
    fs.rmSync(pointer())
    const history = path.join(path.dirname(pointer()), "history", "1.json")
    fs.rmSync(path.dirname(history), { recursive: true, force: true })
    const expected = (await read()).registrationRevision
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      rename.call(fs, from, to)
      if (path.basename(String(to)) === "models.json") { fs.mkdirSync(path.dirname(history), { recursive: true }); fs.writeFileSync(history, "something else") }
    })
    const stopped = await (await save([A, B], expected)).json()
    expect(stopped).toMatchObject({ code: "SETTINGS_NOT_SAVED", details: { registrations: { models: [A] }, historyCopy: { revision: 1, file: expect.stringMatching(/1\.json$/) } } })
  })

  it("the collision check uses the same list, and refuses only what an unknown list could decide", async () => {
    const { registrationRevision } = await initialize()
    await save(["ollama:a.b"], registrationRevision)
    const check = (model: string | null) => () => validateBookPromptOverride(prompts, books, "section", model, "openai:gpt-5.4")
    expect(check("ollama:a_b")).toThrow(/Invalid model id/)
    expect(check("ollama:a.b")()).toMatchObject({ modelId: "ollama:a.b" })
    expect((await send("/prompts/section?model=ollama%3Aa_b")).status).toBe(400)

    fs.writeFileSync(pointer(), "{")
    const unreadable = await send("/prompt-models")
    expect([unreadable.status, (await unreadable.json()).code]).toEqual([500, "SETTINGS_UNREADABLE"])
    expect(check("ollama:other")).toThrow(/SETTINGS_UNREADABLE/)
    for (const model of [null, "openai:gpt-6.1-sol"]) expect(check(model)).not.toThrow()

    fs.rmSync(settingsDirFor(books), { recursive: true })
    fs.writeFileSync(legacyFile(), "{ nope")
    expect(check("ollama:other")).not.toThrow()
    fs.rmSync(legacyFile()); fs.mkdirSync(legacyFile())
    expect(check("ollama:other")).toThrow(/cannot be read/)
  })
})
