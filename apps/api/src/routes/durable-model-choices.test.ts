import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import yaml from "js-yaml"
import { spawnSync } from "node:child_process"
import { pathToFileURL } from "node:url"
import { Hono } from "hono"
import { loadBookConfig } from "@adt/pipeline"
import { errorHandler } from "../middleware/error-handler.js"
import { createPresetRoutes } from "./presets.js"
import { createProviderRoutes } from "./providers.js"
import { setupChatModelId } from "./setup-chat.js"
import { listBooks } from "../services/book-service.js"

// SPEC-0011 S (transition contract, S-1/S-2) for the global model defaults
// (G1): a Settings choice is the user's, stored apart from the shipped
// defaults, so replacing the shipped config.yaml (an app update or container
// recreation) and starting a new app keeps it, including a choice equal to
// the shipped default and an explicit "none" (null). Offline: the repository's
// own shipped config.yaml in a disposable directory, the real preset routes
// and the real runtime reader; no provider, network or private book.

const REPO_CONFIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../config.yaml")
const SHIPPED_DEFAULT_MODEL = "openai:gpt-6.1-sol"
const OTHER_MODEL = "anthropic:claude-sonnet-4-6"
const BOOK = "choice-book"

let tmpDir: string
let booksDir: string
let configPath: string

const sha256 = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex")

/** Install shipped defaults, as the installer or image does: a whole-file replacement. */
function installShipped(overrides: Record<string, unknown> = {}) {
  const shipped = { ...(yaml.load(fs.readFileSync(REPO_CONFIG, "utf-8")) as Record<string, unknown>), ...overrides }
  fs.writeFileSync(configPath, yaml.dump(shipped, { lineWidth: -1 }), "utf-8")
}

/** A new API instance over the same directories (a restart). */
const app = () => createPresetRoutes(configPath, booksDir)
/** A Save sends the revision the client loaded, as Studio does. */
const put = async (routes: ReturnType<typeof app>, route: string, body: object) => {
  const { revision } = await read<{ revision: number }>(routes, "/config/model-choices")
  return routes.request(route, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, expectedRevision: revision }) })
}
const runtime = () => loadBookConfig(BOOK, booksDir, configPath)
async function read<T>(routes: ReturnType<typeof app>, route: string): Promise<T> {
  return await (await routes.request(route)).json() as T
}
const defaultModel = (routes = app()) => read<{ model: string }>(routes, "/config/default-model").then((body) => body.model)

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-durable-model-choices-"))
  booksDir = path.join(tmpDir, "books")
  configPath = path.join(tmpDir, "resources", "config.yaml")
  fs.mkdirSync(path.join(booksDir, BOOK), { recursive: true })
  fs.mkdirSync(path.dirname(configPath), { recursive: true })
  installShipped()
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe("durable global model defaults (SPEC-0011 S, G1)", () => {
  it("fixture: the shipped defaults are the repository's", async () => {
    expect(await defaultModel()).toBe(SHIPPED_DEFAULT_MODEL)
    expect(runtime().default_model).toBe(SHIPPED_DEFAULT_MODEL)
  })

  it("a Models save leaves the shipped defaults file unchanged", async () => {
    const shipped = sha256(configPath)
    const response = await put(app(), "/config/default-model", { model: OTHER_MODEL })
    expect(response.status).toBe(200)
    // Control: the choice is in effect for Settings and the runtime.
    expect(await defaultModel()).toBe(OTHER_MODEL)
    expect(runtime().default_model).toBe(OTHER_MODEL)
    expect(sha256(configPath)).toBe(shipped)
  })

  it("keeps a differing choice when the shipped file is replaced and a new app starts", async () => {
    expect((await put(app(), "/config/default-model", { model: OTHER_MODEL })).status).toBe(200)
    expect(runtime().default_model).toBe(OTHER_MODEL)
    installShipped()
    expect(await defaultModel()).toBe(OTHER_MODEL)
    expect(runtime().default_model).toBe(OTHER_MODEL)
  })

  it("keeps an explicit choice equal to today's shipped default when the shipped default changes", async () => {
    expect((await put(app(), "/config/default-model", { model: SHIPPED_DEFAULT_MODEL })).status).toBe(200)
    expect(runtime().default_model).toBe(SHIPPED_DEFAULT_MODEL)
    installShipped({ default_model: OTHER_MODEL })
    expect(await defaultModel()).toBe(SHIPPED_DEFAULT_MODEL)
    expect(runtime().default_model).toBe(SHIPPED_DEFAULT_MODEL)
  })

  it("keeps explicit null choices (assistant uses the default model; no default effort) when new shipped defaults set them", async () => {
    const routes = app()
    expect((await put(routes, "/config/setup-assistant-model", { model: null })).status).toBe(200)
    expect((await put(routes, "/config/default-reasoning-effort", { reasoningEffort: null })).status).toBe(200)
    // Control: both resolve unset today.
    expect((await read<{ model: string | null }>(app(), "/config/setup-assistant-model")).model).toBeNull()
    expect(runtime().default_reasoning_effort).toBeUndefined()
    installShipped({ setup_assistant_model: OTHER_MODEL, default_reasoning_effort: "high" })
    const next = app()
    expect((await read<{ model: string | null }>(next, "/config/setup-assistant-model")).model).toBeNull()
    expect((await read<{ defaultReasoningEffort: string | null }>(next, "/config/task-models")).defaultReasoningEffort).toBeNull()
    expect(runtime().setup_assistant_model).toBeUndefined()
    expect(runtime().default_reasoning_effort).toBeUndefined()
  })

  it("Reset removes the choice: the current and later shipped defaults apply again", async () => {
    expect((await put(app(), "/config/default-model", { model: OTHER_MODEL })).status).toBe(200)
    const { revision } = await read<{ revision: number }>(app(), "/config/model-choices")
    const reset = await app().request("/config/model-choices/reset", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: ["default_model"], expectedRevision: revision }),
    })
    expect(reset.status).toBe(200)
    expect((await reset.json() as { fields: Record<string, { state: string }> }).fields.default_model.state).toBe("absent")
    expect(await defaultModel()).toBe(SHIPPED_DEFAULT_MODEL)
    installShipped({ default_model: "openai:gpt-5.4" })
    expect(await defaultModel()).toBe("openai:gpt-5.4")
    expect(runtime().default_model).toBe("openai:gpt-5.4")
  })

  it("refuses a stale write of a field changed elsewhere with per-path evidence, and accepts another field", async () => {
    const handled = () => new Hono().onError(errorHandler).route("/", app())
    const { revision: loaded } = await read<{ revision: number }>(app(), "/config/model-choices")
    expect((await put(app(), "/config/default-model", { model: OTHER_MODEL })).status).toBe(200)
    const send = (route: string, body: object) => handled().request(route, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, expectedRevision: loaded }),
    })
    const stale = await send("/config/default-model", { model: "openai:gpt-5.4" })
    expect(stale.status).toBe(409)
    const body = await stale.json() as { code: string; details: { fields: string[]; choices: { revision: number; fields: Record<string, { value?: unknown }> } } }
    expect(body.code).toBe("SETTINGS_CONFLICT")
    expect(body.details.fields).toEqual(["default_model"])
    expect(body.details.choices.fields.default_model.value).toBe(OTHER_MODEL)
    expect(await defaultModel()).toBe(OTHER_MODEL)
    expect((await send("/config/setup-assistant-model", { model: "openai:gpt-5.4" })).status).toBe(200)
  })

  it("an unreadable pointer blocks Settings, the runtime and the book list until its message's recovery steps are followed", async () => {
    const handled = () => new Hono().onError(errorHandler).route("/", app())
    expect((await put(app(), "/config/default-model", { model: OTHER_MODEL })).status).toBe(200)
    expect((await put(app(), "/config/default-model", { model: "openai:gpt-5.4" })).status).toBe(200)
    const settingsDir = path.join(booksDir, ".adt-studio", "settings")
    fs.writeFileSync(path.join(settingsDir, "models.json"), "{")

    const blocked = await handled().request("/config/default-model")
    expect(blocked.status).toBe(500)
    const body = await blocked.json() as { code: string; error: string }
    expect(body.code).toBe("SETTINGS_UNREADABLE")
    expect(body.error).toContain(path.resolve(settingsDir))
    expect(body.error).toMatch(/back up/i)
    expect(body.error).not.toMatch(/remove that file/i)
    expect(body.error).toMatch(/checked is a valid saved revision/)
    expect(() => runtime()).toThrow(/SETTINGS_UNREADABLE/)
    expect(() => listBooks(booksDir, configPath)).toThrow(/SETTINGS_UNREADABLE/)

    // Back up the folder, then copy a history copy checked to be a valid saved revision to models.json.
    fs.cpSync(settingsDir, path.join(tmpDir, "settings-backup"), { recursive: true })
    const history = fs.readdirSync(path.join(settingsDir, "history"))
    const valid = history.filter((name) => {
      const doc = JSON.parse(fs.readFileSync(path.join(settingsDir, "history", name), "utf8")) as { format?: unknown; revision?: unknown }
      return ["adt-settings-model-choices-v1", "adt-settings-model-choices-v2", "adt-settings-model-choices-v3"].includes(doc.format as string) && doc.revision === Number.parseInt(name, 10)
    })
    expect(valid).toEqual(["1.json"])
    fs.copyFileSync(path.join(settingsDir, "history", valid[0]), path.join(settingsDir, "models.json"))

    expect(await defaultModel(handled())).toBe(OTHER_MODEL)
    expect(runtime().default_model).toBe(OTHER_MODEL)
    expect(() => listBooks(booksDir, configPath)).not.toThrow()
    // A client that loaded the lost revision conflicts; a fresh read saves the next revision.
    const stale = await handled().request("/config/default-model", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: "openai:gpt-5.4", expectedRevision: 2 }) })
    expect(stale.status).toBe(409)
    expect((await put(handled(), "/config/default-model", { model: "openai:gpt-5.4" })).status).toBe(200)
    expect(runtime().default_model).toBe("openai:gpt-5.4")
    expect(fs.readdirSync(path.join(settingsDir, "history")).sort()).toEqual(history.sort())
  })

  it("every reader resolves the same choices: Settings, runtime, provider defaults and the Add Book assistant", async () => {
    expect((await put(app(), "/config/default-model", { model: OTHER_MODEL })).status).toBe(200)
    installShipped({ setup_assistant_model: "openai:gpt-5.4" })
    expect(setupChatModelId(configPath, booksDir)).toBe("openai:gpt-5.4")
    expect((await put(app(), "/config/setup-assistant-model", { model: null })).status).toBe(200)
    // An explicit null: the assistant follows the default LLM, whatever is shipped.
    expect(setupChatModelId(configPath, booksDir)).toBe(OTHER_MODEL)
    const providers = await createProviderRoutes(configPath, booksDir).request("/providers")
    expect((await providers.json() as { defaults: Record<string, string> }).defaults["structured-text"]).toBe(OTHER_MODEL)
    expect(runtime().default_model).toBe(OTHER_MODEL)
  })

  it("a new process after the shipped file is replaced resolves the saved choices", async () => {
    expect((await put(app(), "/config/default-model", { model: OTHER_MODEL })).status).toBe(200)
    expect((await put(app(), "/config/default-reasoning-effort", { reasoningEffort: "none" })).status).toBe(200)
    installShipped({ default_model: "openai:gpt-5.4", default_reasoning_effort: "high" })
    const pipeline = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../packages/pipeline/dist/index.js")).href
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
      const { loadBookConfig } = await import(process.argv[1])
      const config = loadBookConfig(process.argv[2], process.argv[3], process.argv[4])
      process.stdout.write(JSON.stringify({ model: config.default_model, effort: config.default_reasoning_effort }))
    `, pipeline, BOOK, booksDir, configPath], { encoding: "utf8" })
    expect(child.status, child.stderr).toBe(0)
    expect(JSON.parse(child.stdout)).toEqual({ model: OTHER_MODEL, effort: "none" })
  })
})
