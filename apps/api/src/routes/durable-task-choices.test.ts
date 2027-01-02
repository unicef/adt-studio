import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import yaml from "js-yaml"
import { loadBookConfig, loadConfig } from "@adt/pipeline"
import { settingsDirFor } from "@adt/storage"
import { ModelChoicesDocumentV1, resolveTaskModel, type TaskModelEntry } from "@adt/types"
import { Hono } from "hono"
import { errorHandler } from "../middleware/error-handler.js"
import { createPresetRoutes } from "./presets.js"

// SPEC-0011 S (transition contract, S-1/S-2), cut G2: per-task model and
// reasoning-effort choices made in Settings → Models, through the existing
// `PUT /config/task-models`, must survive a replacement of the shipped
// `config.yaml` (an app update or container recreation) and a new app, and
// the runtime must resolve the same values. Built-in step tasks only.

const REPO_CONFIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../config.yaml")
const SOL = "openai:gpt-6.1-sol"
const LUNA = "openai:gpt-6-luna"
const BOOK = "task-choice-book"

let tmpDir: string
let booksDir: string
let configPath: string

const sha256 = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex")

/** Install shipped defaults, as the installer or image does: a whole-file replacement. */
function installShipped(overrides: Record<string, unknown> = {}) {
  const shipped = { ...(yaml.load(fs.readFileSync(REPO_CONFIG, "utf-8")) as Record<string, unknown>), ...overrides }
  fs.writeFileSync(configPath, yaml.dump(shipped, { lineWidth: -1 }), "utf-8")
}

/** A new API instance over the same directories (a restart), with the app's error mapping. */
const app = () => new Hono().onError(errorHandler).route("/", createPresetRoutes(configPath, booksDir))
/** A Settings Save: sent with the revision the screen loaded. */
async function saveTask(routes: ReturnType<typeof app>, body: { id: string; model?: string | null; reasoningEffort?: string | null }, expectedRevision?: number) {
  const revision = expectedRevision ?? ((await (await routes.request("/config/task-models")).json()) as { choices: { revision: number } }).choices.revision
  return routes.request("/config/task-models", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, expectedRevision: revision }) })
}
async function tasks(routes = app()): Promise<Map<string, TaskModelEntry>> {
  const body = await (await routes.request("/config/task-models")).json() as { tasks: TaskModelEntry[] }
  return new Map(body.tasks.map((task) => [task.id, task]))
}
const runtime = () => loadBookConfig(BOOK, booksDir, configPath)
const ANTHROPIC = "anthropic:claude-sonnet-4-5"
const json = { "Content-Type": "application/json" }
async function revisionOf(routes = app()): Promise<number> {
  return ((await (await routes.request("/config/model-choices")).json()) as { revision: number }).revision
}
const resetPaths = async (routes: ReturnType<typeof app>, fields: string[], expectedRevision?: number) =>
  routes.request("/config/model-choices/reset", { method: "POST", headers: json, body: JSON.stringify({ fields, expectedRevision: expectedRevision ?? await revisionOf(routes) }) })
const setDefaultModel = async (routes: ReturnType<typeof app>, model: string) =>
  routes.request("/config/default-model", { method: "PUT", headers: json, body: JSON.stringify({ model, expectedRevision: await revisionOf(routes) }) })

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-durable-task-choices-"))
  booksDir = path.join(tmpDir, "books")
  configPath = path.join(tmpDir, "resources", "config.yaml")
  fs.mkdirSync(path.join(booksDir, BOOK), { recursive: true })
  fs.mkdirSync(path.dirname(configPath), { recursive: true })
  installShipped()
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe("durable per-task model choices (SPEC-0011 S, G2)", () => {
  it("fixture: the shipped pins are the repository's, and the default LLM is an OpenAI model", async () => {
    const shipped = await tasks()
    expect(shipped.get("page_sectioning")).toMatchObject({ model: SOL, reasoningEffort: "medium" })
    expect(shipped.get("translation")).toMatchObject({ model: null, reasoningEffort: null })
    expect(runtime().default_model).toBe(SOL)
  })

  it("control: a saved task choice reads back at once in Settings and the runtime", async () => {
    const routes = app()
    expect((await saveTask(routes, { id: "page_sectioning", model: LUNA, reasoningEffort: "high" })).status).toBe(200)
    expect((await tasks(routes)).get("page_sectioning")).toMatchObject({ model: LUNA, reasoningEffort: "high" })
    expect(runtime().page_sectioning).toMatchObject({ model: LUNA, reasoning_effort: "high" })
  })

  it("a task save leaves the shipped defaults file unchanged", async () => {
    const shipped = sha256(configPath)
    const routes = app()
    expect((await saveTask(routes, { id: "page_sectioning", model: SOL, reasoningEffort: null })).status).toBe(200)
    expect((await saveTask(routes, { id: "translation", model: null })).status).toBe(200)
    expect(sha256(configPath)).toBe(shipped)
  })

  it("keeps a default-equal pin, a null model and a null effort when the shipped file is replaced and a new app starts", async () => {
    const routes = app()
    // Explicitly equal to today's shipped pin, with no effort of its own.
    expect((await saveTask(routes, { id: "page_sectioning", model: SOL, reasoningEffort: null })).status).toBe(200)
    // Explicitly no model of its own: it inherits the default LLM.
    expect((await saveTask(routes, { id: "translation", model: null })).status).toBe(200)

    // A new release changes the pins those choices were made against.
    installShipped({
      page_sectioning: { model: LUNA, reasoning_effort: "high" },
      translation: { model: SOL, reasoning_effort: "low" },
    })
    const settings = await tasks(app())
    expect(settings.get("page_sectioning")).toMatchObject({ model: SOL, reasoningEffort: null })
    expect(settings.get("translation")).toMatchObject({ model: null })

    const config = runtime()
    expect(config.page_sectioning?.model).toBe(SOL)
    expect(config.page_sectioning?.reasoning_effort).toBeUndefined()
    expect(config.translation?.model).toBeUndefined()
    // Inheritance follows the kept choice: Easy Read inherits Translation, which inherits the default.
    expect(resolveTaskModel(config, "easy_read", config.default_model ?? SOL)).toEqual({ model: SOL, source: { kind: "default" } })
  })

  it("checks each task path on its own, and resets the model and the effort separately", async () => {
    const routes = app()
    expect((await saveTask(routes, { id: "page_sectioning", model: SOL, reasoningEffort: null })).status).toBe(200)
    const loaded = await revisionOf(routes)
    expect((await saveTask(routes, { id: "page_sectioning", model: LUNA }, loaded)).status).toBe(200)

    // A stale write of the same path conflicts with per-path evidence; nothing changes.
    const stale = await saveTask(routes, { id: "page_sectioning", model: SOL }, loaded)
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ code: "SETTINGS_CONFLICT", details: { fields: ["tasks.page_sectioning.model"] } })
    // The same revision may change an unrelated path.
    expect((await saveTask(routes, { id: "book_outline", reasoningEffort: "high" }, loaded)).status).toBe(200)

    // Reset of the model only: the shipped pin applies again, the effort choice stays.
    installShipped({ page_sectioning: { model: LUNA, reasoning_effort: "high" } })
    const beforeReset = await revisionOf(routes)
    const reset = await resetPaths(routes, ["tasks.page_sectioning.model"])
    expect(reset.status).toBe(200)
    expect(await reset.json()).toMatchObject({ tasks: { page_sectioning: { model: { state: "absent" }, reasoning_effort: { state: "user", value: null } } } })
    expect((await tasks(app())).get("page_sectioning")).toMatchObject({ model: LUNA, reasoningEffort: null })
    expect(runtime().page_sectioning).toMatchObject({ model: LUNA })
    expect(runtime().page_sectioning?.reasoning_effort).toBeUndefined()
    // A Reset is a change: a write of that path at the earlier revision conflicts (ABA).
    expect((await saveTask(routes, { id: "page_sectioning", model: LUNA }, beforeReset)).status).toBe(409)

    // Reset of the effort only: the shipped effort applies again.
    expect((await resetPaths(routes, ["tasks.page_sectioning.reasoning_effort"])).status).toBe(200)
    expect((await tasks(app())).get("page_sectioning")).toMatchObject({ model: LUNA, reasoningEffort: "high" })
    expect(runtime().page_sectioning).toMatchObject({ model: LUNA, reasoning_effort: "high" })
    expect((await tasks(app())).get("book_outline")).toMatchObject({ reasoningEffort: "high" })
  })

  it("keeps a task model the user chose under a non-OpenAI default; shipped and book pins keep the value rule", async () => {
    const routes = app()
    // Control first: under the OpenAI default every shipped pin applies.
    expect(runtime().book_outline?.model).toBe(SOL)
    // Explicitly equal to the shipped pin.
    expect((await saveTask(routes, { id: "page_sectioning", model: SOL })).status).toBe(200)
    expect((await setDefaultModel(routes, ANTHROPIC)).status).toBe(200)

    const settings = await tasks(app())
    expect(settings.get("page_sectioning")).toMatchObject({ model: SOL, reasoningEffort: "medium" })
    // A shipped Sol pin that is no choice still follows the default.
    expect(settings.get("book_outline")).toMatchObject({ model: null, reasoningEffort: null })
    for (const config of [runtime(), loadConfig(configPath, booksDir)]) {
      expect(config.page_sectioning).toMatchObject({ model: SOL, reasoning_effort: "medium" })
      expect(config.book_outline?.model).toBeUndefined()
      expect(resolveTaskModel(config, "page_sectioning", ANTHROPIC)).toEqual({ model: SOL, source: { kind: "own" } })
      expect(resolveTaskModel(config, "book_outline", ANTHROPIC)).toEqual({ model: ANTHROPIC, source: { kind: "default" } })
    }

    // A book's own pin of the same path is the book's: it keeps the value rule.
    fs.writeFileSync(path.join(booksDir, BOOK, "config.yaml"), yaml.dump({ page_sectioning: { model: SOL } }))
    expect(runtime().page_sectioning?.model).toBeUndefined()
    // A book that only sets its own default still runs the user's pin.
    fs.writeFileSync(path.join(booksDir, BOOK, "config.yaml"), yaml.dump({ default_model: ANTHROPIC }))
    expect(runtime().page_sectioning?.model).toBe(SOL)

    // Negative control: Reset the choice and the shipped pin follows the default again.
    expect((await resetPaths(routes, ["tasks.page_sectioning.model"])).status).toBe(200)
    expect(runtime().page_sectioning?.model).toBeUndefined()
    expect((await tasks(app())).get("page_sectioning")).toMatchObject({ model: null })
  })

  it("reads a pointer an earlier release wrote (v1), keeps its choices and its bytes in history, and writes v2", async () => {
    const dir = settingsDirFor(booksDir)
    fs.mkdirSync(dir, { recursive: true })
    const v1 = `${JSON.stringify({ format: "adt-settings-model-choices-v1", revision: 1, fields: { default_model: { state: "user", value: LUNA } }, changedAt: { default_model: 1 } }, null, 2)}\n`
    fs.writeFileSync(path.join(dir, "models.json"), v1)
    const routes = app()
    expect(runtime().default_model).toBe(LUNA)
    expect((await saveTask(routes, { id: "translation", model: null })).status).toBe(200)

    const written = JSON.parse(fs.readFileSync(path.join(dir, "models.json"), "utf8"))
    expect(written).toMatchObject({ format: "adt-settings-model-choices-v2", revision: 2, tasks: { translation: { model: { state: "user", value: null } } } })
    expect(fs.readFileSync(path.join(dir, "history", "1.json"), "utf8")).toBe(v1)
    expect(runtime().default_model).toBe(LUNA)
    // An earlier release that reads only v1 refuses this file as unreadable: it does not drop choices.
    expect(ModelChoicesDocumentV1.safeParse(written).success).toBe(false)
  })
})
