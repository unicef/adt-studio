// SPEC-0011 slice S (#1367): a render strategy's own model and reasoning effort
// are Settings choices in the books volume, laid only over an existing
// same-name llm/activity strategy. Real preset routes, runtime loaders and the
// app's error mapping over temp directories; no provider call.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { loadConfig, withBookOverrides } from "@adt/pipeline"
import { commitModelChoices, settingsDirFor } from "@adt/storage"
import { ModelChoicesDocumentV3 } from "@adt/types"
import { errorHandler } from "../middleware/error-handler.js"
import { createPresetRoutes } from "./presets.js"

const SOL = "openai:gpt-6.1-sol"
const LUNA = "openai:gpt-6-luna"
const ANTHROPIC = "anthropic:claude-sonnet-4-5"

let tmpDir: string
let booksDir: string
let configPath: string

const strategyBlock = (name: string, renderType: string, config: string[] = []) => [
  `  ${name}:`,
  `    render_type: ${renderType}`,
  ...(config.length ? ["    config:", ...config.map((line) => `      ${line}`)] : []),
]
const ACTIVITY_A = strategyBlock("activity_a", "activity", ["prompt: activity_multiple_choice", `model: "${SOL}"`, "reasoning_effort: medium"])
const LLM = strategyBlock("llm", "llm", ["prompt: web_generation_html"])
function ship(strategies: string[][], extra: string[] = []) {
  const text = ["structure_types: {}", "role_types: {}", ...extra, "render_strategies:", ...strategies.flat(), ""].join("\n")
  fs.writeFileSync(configPath, text, "utf-8")
  return text
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-render-strategy-choices-"))
  booksDir = path.join(tmpDir, "books")
  configPath = path.join(tmpDir, "resources", "config.yaml")
  fs.mkdirSync(booksDir, { recursive: true })
  fs.mkdirSync(path.dirname(configPath), { recursive: true })
})
afterEach(() => {
  fs.chmodSync(tmpDir, 0o700)
  const history = path.join(settingsDirFor(booksDir), "history")
  if (fs.existsSync(history)) fs.chmodSync(history, 0o700)
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

function app() {
  const routes = createPresetRoutes(configPath, booksDir)
  routes.onError(errorHandler)
  return routes
}
type Task = { id: string; model: string | null; reasoningEffort: string | null }
type FieldState = { state: string; value?: unknown; changedAt: number }
type TaskModels = {
  tasks: Task[]
  configuredTasks: Task[]
  choices: { revision: number; strategies?: Record<string, { model: FieldState; reasoning_effort: FieldState }> }
  unavailableStrategies: Array<{ name: string; model: FieldState; reasoning_effort: FieldState }>
}
const read = async (): Promise<TaskModels> => (await app().request("/config/task-models")).json() as Promise<TaskModels>
const row = (body: TaskModels, name: string) => body.tasks.find((task) => task.id === `render_strategies.${name}`)
async function put(body: object, expectedRevision?: number) {
  const revision = expectedRevision ?? (await read()).choices.revision
  return app().request("/config/task-models", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, expectedRevision: revision }),
  })
}
async function reset(fields: object[], expectedRevision?: number) {
  const revision = expectedRevision ?? (await read()).choices.revision
  return app().request("/config/model-choices/reset", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields, expectedRevision: revision }),
  })
}
const runtime = (name: string) => loadConfig(configPath, booksDir).render_strategies?.[name]
const pointer = () => path.join(settingsDirFor(booksDir), "models.json")

describe("an available strategy", () => {
  it("keeps model and effort choices, explicit-equal and explicit null, across a replaced shipped file", async () => {
    const shipped = ship([ACTIVITY_A, LLM])
    const saved = await put({ id: "render_strategies.activity_a", model: LUNA, reasoningEffort: "high" })
    expect(saved.status).toBe(200)
    const body = await saved.json() as TaskModels
    expect(row(body, "activity_a")).toMatchObject({ model: LUNA, reasoningEffort: "high" })
    expect(body.choices.strategies?.activity_a).toMatchObject({ model: { state: "user", value: LUNA }, reasoning_effort: { state: "user", value: "high" } })
    expect(fs.readFileSync(configPath, "utf-8")).toBe(shipped)
    expect(runtime("activity_a")?.config).toMatchObject({ model: LUNA, reasoning_effort: "high" })

    // llm ships no pin: an explicit choice equal to a later shipped pin stays the user's.
    expect((await put({ id: "render_strategies.llm", model: SOL })).status).toBe(200)
    // Explicit "no own model" on activity_a's shipped Sol pin survives a replaced file.
    expect((await put({ id: "render_strategies.activity_a", model: null })).status).toBe(200)

    ship([strategyBlock("activity_a", "activity", ["prompt: activity_multiple_choice", `model: "${LUNA}"`, "reasoning_effort: low"]),
      strategyBlock("llm", "llm", ["prompt: web_generation_html", `model: "${LUNA}"`])])
    const after = await read()
    expect(row(after, "activity_a")).toMatchObject({ model: null, reasoningEffort: "high" })
    expect(row(after, "llm")).toMatchObject({ model: SOL })
    expect(runtime("activity_a")?.config?.model).toBeUndefined()
    expect(runtime("llm")?.config?.model).toBe(SOL)
    expect(after.unavailableStrategies).toEqual([])

    // Reset of one field leaves the other: the shipped effort applies, the null model stays.
    expect((await reset([{ strategy: "activity_a", field: "reasoning_effort" }])).status).toBe(200)
    const partly = await read()
    expect(row(partly, "activity_a")).toMatchObject({ model: null, reasoningEffort: "low" })
    expect(partly.choices.strategies?.activity_a.reasoning_effort).toMatchObject({ state: "absent" })
  })

  it("applies a chosen strategy model under a non-OpenAI default, as step choices do; a book's own pin keeps the value rule", async () => {
    ship([ACTIVITY_A], [`default_model: "${ANTHROPIC}"`])
    // The shipped Sol pin does not apply under another provider's default.
    expect(row(await read(), "activity_a")).toMatchObject({ model: null, reasoningEffort: null })
    expect(runtime("activity_a")?.config?.model).toBeUndefined()

    expect((await put({ id: "render_strategies.activity_a", model: SOL })).status).toBe(200)
    expect(row(await read(), "activity_a")).toMatchObject({ model: SOL, reasoningEffort: "medium" })
    expect(runtime("activity_a")?.config).toMatchObject({ model: SOL, reasoning_effort: "medium" })

    const bookSol = withBookOverrides(configPath, booksDir, { render_strategies: { activity_a: { render_type: "activity", config: { model: SOL } } } })
    expect(bookSol.render_strategies?.activity_a?.config?.model).toBeUndefined()
    const bookLuna = withBookOverrides(configPath, booksDir, { render_strategies: { activity_a: { render_type: "activity", config: { model: LUNA } } } })
    expect(bookLuna.render_strategies?.activity_a?.config?.model).toBe(LUNA)
  })
})

describe("an unavailable strategy (approved option A)", () => {
  it("keeps choices unapplied and listed while deleted, renamed or retyped; Reset works while absent; the same ID returning applies them again", async () => {
    ship([ACTIVITY_A, LLM])
    expect((await put({ id: "render_strategies.activity_a", model: LUNA, reasoningEffort: null })).status).toBe(200)
    expect((await put({ id: "render_strategies.llm", model: LUNA })).status).toBe(200)
    const before = (await read()).choices.revision

    // activity_a renamed to activity_b; llm retyped to a template.
    ship([strategyBlock("activity_b", "activity", ["prompt: activity_multiple_choice", `model: "${SOL}"`]),
      strategyBlock("llm", "template", ["template: two_column"])])
    const absent = await read()
    expect(absent.choices.revision).toBe(before)
    expect(row(absent, "activity_b")).toMatchObject({ model: SOL })
    expect(row(absent, "activity_a")).toBeUndefined()
    expect(row(absent, "llm")).toBeUndefined()
    expect(absent.unavailableStrategies).toEqual([
      { name: "activity_a", model: expect.objectContaining({ state: "user", value: LUNA }), reasoning_effort: expect.objectContaining({ state: "user", value: null }) },
      { name: "llm", model: expect.objectContaining({ state: "user", value: LUNA }), reasoning_effort: { state: "absent", changedAt: 0 } },
    ])
    // Nothing is created or remapped: the config stays valid and unchanged by the choices.
    const config = loadConfig(configPath, booksDir)
    expect(Object.keys(config.render_strategies ?? {})).toEqual(["activity_b", "llm"])
    expect(config.render_strategies?.activity_b?.config?.model).toBe(SOL)
    expect(config.render_strategies?.llm).toEqual({ render_type: "template", config: { template: "two_column" } })

    // A Reset while absent removes only that field; a fully reset strategy leaves the list.
    expect((await reset([{ strategy: "activity_a", field: "reasoning_effort" }])).status).toBe(200)
    expect((await reset([{ strategy: "llm", field: "model" }])).status).toBe(200)
    const afterReset = await read()
    expect(afterReset.unavailableStrategies).toEqual([
      { name: "activity_a", model: expect.objectContaining({ state: "user", value: LUNA }), reasoning_effort: expect.objectContaining({ state: "absent" }) },
    ])

    // The same IDs return as llm/activity: the kept choice applies again, the reset one does not.
    ship([ACTIVITY_A, strategyBlock("llm", "llm", ["prompt: web_generation_html", `model: "${SOL}"`])])
    const returned = await read()
    expect(row(returned, "activity_a")).toMatchObject({ model: LUNA, reasoningEffort: "medium" })
    expect(row(returned, "llm")).toMatchObject({ model: SOL })
    expect(returned.unavailableStrategies).toEqual([])
    expect(runtime("activity_a")?.config).toMatchObject({ model: LUNA, reasoning_effort: "medium" })
  })

  it("accepts a new choice only for a listed strategy", async () => {
    ship([LLM, strategyBlock("two_column", "template", ["template: two_column"])])
    expect((await put({ id: "render_strategies.two_column", model: LUNA })).status).toBe(404)
    expect((await put({ id: "render_strategies.gone", model: LUNA })).status).toBe(404)
    expect((await reset([{ strategy: "__proto__", field: "model" }])).status).toBe(400)
    expect(fs.existsSync(pointer())).toBe(false)
  })
})

describe("revisions, history and failure", () => {
  it("checks each strategy path on its own: an older client conflicts on a changed path, commits a disjoint one, and a Reset conflicts too (ABA)", async () => {
    ship([ACTIVITY_A, LLM])
    const loaded = (await read()).choices.revision
    expect((await put({ id: "render_strategies.activity_a", model: LUNA }, loaded)).status).toBe(200)

    const stale = await put({ id: "render_strategies.activity_a", model: SOL }, loaded)
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ code: "SETTINGS_CONFLICT", details: { fields: [{ strategy: "activity_a", field: "model" }], expectedRevision: loaded } })
    expect((await put({ id: "render_strategies.activity_a", reasoningEffort: "low" }, loaded)).status).toBe(200)
    expect((await put({ id: "render_strategies.llm", model: LUNA }, loaded)).status).toBe(200)

    const beforeReset = (await read()).choices.revision
    expect((await reset([{ strategy: "activity_a", field: "model" }], beforeReset)).status).toBe(200)
    expect((await put({ id: "render_strategies.activity_a", model: LUNA }, beforeReset)).status).toBe(409)
    expect((await reset([{ strategy: "activity_a", field: "model" }], loaded)).status).toBe(409)
  })

  it("extends the v3 file: an earlier v3 pointer reads, its history is kept byte for byte, and no strategy section is written until one changes", async () => {
    ship([ACTIVITY_A])
    commitModelChoices(booksDir, 0, [{ field: "default_model", action: "set", value: LUNA }])
    const earlier = fs.readFileSync(pointer())
    expect(Object.keys(JSON.parse(earlier.toString("utf8")))).not.toContain("strategies")
    expect((await read()).choices).toMatchObject({ revision: 1, strategies: {} })

    expect((await put({ id: "render_strategies.activity_a", model: LUNA })).status).toBe(200)
    expect(fs.readFileSync(path.join(settingsDirFor(booksDir), "history", "1.json")).equals(earlier)).toBe(true)
    const doc = ModelChoicesDocumentV3.parse(JSON.parse(fs.readFileSync(pointer(), "utf8")))
    expect(doc).toMatchObject({ revision: 2, fields: { default_model: { state: "user", value: LUNA } }, strategies: { activity_a: { model: { state: "user", value: LUNA } } }, strategyChangedAt: { activity_a: { model: 2 } } })
  })

  it("a failed publication leaves the committed file and the shipped file unchanged", async () => {
    const shipped = ship([ACTIVITY_A])
    expect((await put({ id: "render_strategies.activity_a", model: LUNA })).status).toBe(200)
    expect((await put({ id: "render_strategies.activity_a", reasoningEffort: "high" })).status).toBe(200)
    const committed = fs.readFileSync(pointer())
    fs.chmodSync(path.join(settingsDirFor(booksDir), "history"), 0o500)
    const failed = await put({ id: "render_strategies.activity_a", model: SOL })
    expect(failed.status).toBe(500)
    expect(await failed.json()).toMatchObject({ code: "SETTINGS_NOT_SAVED" })
    expect(fs.readFileSync(pointer()).equals(committed)).toBe(true)
    expect(fs.readFileSync(configPath, "utf-8")).toBe(shipped)
    expect(row(await read(), "activity_a")).toMatchObject({ model: LUNA, reasoningEffort: "high" })
  })
})
