// SPEC-0011 slice S (#1367), cut G1: the Settings model-choice store and its
// writer gate. Child processes import the BUILT modules (dist/): build first.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { pathToFileURL } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GlobalPromptWriterOwner, ModelChoicesDocumentV1, ModelChoicesDocumentV2, ModelChoicesDocumentV3, SettingsWriterOwner, SettingsWriterReservation } from "@adt/types"
import { withBookWriter } from "../book-writer.js"
import { GlobalPromptBusyError, withGlobalPromptWriter } from "../global-prompt-writer.js"
import {
  SettingsBusyError, SettingsConflictError, SettingsNotSavedError, SettingsOutcomeUnknownError, SettingsUnreadableError,
  commitModelChoices, modelChoiceOverrides, readModelChoices, settingsDirFor, speechChoiceOverrides,
} from "../settings-overlay.js"
import { SettingsReleaseError, withSettingsWriter } from "../settings-writer.js"
import * as barrel from "../index.js"

const LOCK = ".settings-writer.json"
const dist = (name: string) => pathToFileURL(path.resolve(import.meta.dirname, `../../dist/${name}.js`)).href

let base: string
let books: string
let dir: string
const children: ChildProcess[] = []
beforeEach(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "adt-settings-overlay-")))
  books = path.join(base, "books")
  dir = settingsDirFor(books)
  fs.mkdirSync(books)
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit"); child.kill("SIGKILL"); await exited
  }
  fs.rmSync(base, { recursive: true, force: true })
})

const set = (field: Parameters<typeof commitModelChoices>[2][number]["field"], value: unknown) => ({ field, action: "set" as const, value })
const reset = (field: Parameters<typeof commitModelChoices>[2][number]["field"]) => ({ field, action: "reset" as const })
const pointer = () => path.join(dir, "models.json")
const listing = () => fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []
const exitedPid = () => spawnSync(process.execPath, ["-e", ""]).pid!
function caught(run: () => unknown): Error {
  try { run() } catch (error) { return error as Error }
  throw new Error("expected a refusal")
}

describe("committed choices", () => {
  it("reads revision 0 with every field absent before anything is saved, and creates nothing", () => {
    const snapshot = readModelChoices(books)
    expect(snapshot.revision).toBe(0)
    expect(Object.values(snapshot.fields).every(field => field.state === "absent" && field.changedAt === 0)).toBe(true)
    expect(fs.existsSync(path.join(books, ".adt-studio"))).toBe(false)
  })

  it("keeps explicit choices equal to a default, explicit null and the distinct \"none\" effort", () => {
    const saved = commitModelChoices(books, 0, [
      set("default_model", "openai:gpt-6.1-sol"), set("setup_assistant_model", null), set("default_reasoning_effort", "none"),
    ])
    expect(saved.revision).toBe(1)
    expect(saved.fields.default_model).toEqual({ state: "user", value: "openai:gpt-6.1-sol", changedAt: 1 })
    expect(saved.fields.setup_assistant_model).toEqual({ state: "user", value: null, changedAt: 1 })
    expect(saved.fields.default_reasoning_effort).toEqual({ state: "user", value: "none", changedAt: 1 })
    expect(modelChoiceOverrides(books)).toEqual({ default_model: "openai:gpt-6.1-sol", setup_assistant_model: null, default_reasoning_effort: "none" })
    expect(readModelChoices(books)).toEqual(saved)
  })

  it("isolates each books root", () => {
    const other = path.join(base, "other-books")
    fs.mkdirSync(other)
    commitModelChoices(books, 0, [set("default_model", "anthropic:claude-sonnet-4-6")])
    expect(readModelChoices(other).revision).toBe(0)
    commitModelChoices(other, 0, [set("default_model", "openai:gpt-5.4")])
    expect(modelChoiceOverrides(books)).toEqual({ default_model: "anthropic:claude-sonnet-4-6" })
    expect(modelChoiceOverrides(other)).toEqual({ default_model: "openai:gpt-5.4" })
  })

  it("does not record a new revision for a change that changes nothing", () => {
    commitModelChoices(books, 0, [set("default_model", "openai:gpt-5.4")])
    expect(commitModelChoices(books, 1, [set("default_model", "openai:gpt-5.4"), reset("setup_assistant_model")]).revision).toBe(1)
    expect(fs.existsSync(path.join(dir, "history"))).toBe(false)
  })
})

describe("per-path revisions", () => {
  it("lets a stale client change another field but refuses a field changed after its revision, with evidence", () => {
    commitModelChoices(books, 0, [set("default_model", "openai:gpt-5.4")])
    const loaded = readModelChoices(books).revision
    commitModelChoices(books, loaded, [set("default_model", "anthropic:claude-sonnet-4-6")])
    expect(commitModelChoices(books, loaded, [set("setup_assistant_model", "openai:gpt-5.4")]).revision).toBe(3)
    const before = fs.readFileSync(pointer())
    const conflict = caught(() => commitModelChoices(books, loaded, [set("default_model", "openai:gpt-6.1-sol"), set("default_image_generation_model", "openai:gpt-image-2")]))
    expect(conflict).toBeInstanceOf(SettingsConflictError)
    expect((conflict as SettingsConflictError).fields).toEqual(["default_model"])
    expect((conflict as SettingsConflictError).choices.fields.default_model).toMatchObject({ value: "anthropic:claude-sonnet-4-6", changedAt: 2 })
    // Nothing of the refused request was written, including its unrelated field.
    expect(fs.readFileSync(pointer())).toEqual(before)
  })

  it("treats a Reset as a change: a stale write of that path conflicts even when the value returns (ABA)", () => {
    commitModelChoices(books, 0, [set("default_model", "openai:gpt-5.4")])
    const loaded = readModelChoices(books).revision
    const afterReset = commitModelChoices(books, loaded, [reset("default_model")])
    expect(afterReset.fields.default_model).toEqual({ state: "absent", changedAt: 2 })
    expect(caught(() => commitModelChoices(books, loaded, [set("default_model", "anthropic:claude-sonnet-4-6")]))).toBeInstanceOf(SettingsConflictError)
    commitModelChoices(books, 2, [set("default_model", "openai:gpt-5.4")])
    expect(caught(() => commitModelChoices(books, loaded, [reset("default_model")]))).toBeInstanceOf(SettingsConflictError)
    expect(modelChoiceOverrides(books)).toEqual({ default_model: "openai:gpt-5.4" })
  })

  it("refuses a revision newer than the committed one", () => {
    expect(caught(() => commitModelChoices(books, 4, [set("default_model", "openai:gpt-5.4")]))).toBeInstanceOf(SettingsConflictError)
    expect(listing()).not.toContain("models.json")
  })
})

describe("history and committed authority", () => {
  it("retains byte copies of committed revisions only, never of the new one", () => {
    const bytes: Buffer[] = []
    for (const [revision, model] of [[0, "openai:gpt-5.4"], [1, "anthropic:claude-sonnet-4-6"], [2, "openai:gpt-6.1-sol"]] as const) {
      commitModelChoices(books, revision, [set("default_model", model)])
      bytes.push(fs.readFileSync(pointer()))
    }
    expect(fs.readdirSync(path.join(dir, "history")).sort()).toEqual(["1.json", "2.json"])
    expect(fs.readFileSync(path.join(dir, "history", "1.json"))).toEqual(bytes[0])
    expect(fs.readFileSync(path.join(dir, "history", "2.json"))).toEqual(bytes[1])
  })

  it("never selects history: a higher-numbered file is ignored, and a lost or corrupt pointer is an error", () => {
    commitModelChoices(books, 0, [set("default_model", "openai:gpt-5.4")])
    commitModelChoices(books, 1, [set("default_model", "anthropic:claude-sonnet-4-6")])
    fs.writeFileSync(path.join(dir, "history", "9.json"), fs.readFileSync(path.join(dir, "history", "1.json")))
    expect(modelChoiceOverrides(books)).toEqual({ default_model: "anthropic:claude-sonnet-4-6" })

    const committed = fs.readFileSync(pointer())
    fs.writeFileSync(pointer(), "{ not json")
    expect(caught(() => readModelChoices(books))).toBeInstanceOf(SettingsUnreadableError)
    expect(caught(() => commitModelChoices(books, 2, [set("default_model", "openai:gpt-5.4")]))).toBeInstanceOf(SettingsUnreadableError)
    expect(fs.readFileSync(pointer(), "utf8")).toBe("{ not json")

    fs.rmSync(pointer())
    expect(caught(() => readModelChoices(books))).toBeInstanceOf(SettingsUnreadableError)
    fs.writeFileSync(pointer(), committed)
    expect(readModelChoices(books).revision).toBe(2)
  })

  it("rejects a pointer whose value does not match its field's schema", () => {
    fs.mkdirSync(dir, { recursive: true })
    const doc = (fields: unknown) => JSON.stringify({ format: "adt-settings-model-choices-v1", revision: 1, fields, changedAt: { default_model: 1 } })
    fs.writeFileSync(pointer(), doc({ default_model: { state: "user", value: null } }))
    expect(caught(() => readModelChoices(books))).toBeInstanceOf(SettingsUnreadableError)
    fs.writeFileSync(pointer(), doc({ default_model: { state: "shipped", value: "openai:gpt-5.4" } }))
    expect(caught(() => readModelChoices(books))).toBeInstanceOf(SettingsUnreadableError)
    fs.writeFileSync(pointer(), doc({ default_model: { state: "legacy-unknown", value: "openai:gpt-5.4" } }))
    expect(readModelChoices(books).fields.default_model).toEqual({ state: "legacy-unknown", value: "openai:gpt-5.4", changedAt: 1 })
  })

  it("the unreadable message's recovery steps lead back to a readable state and keep every history copy", () => {
    commitModelChoices(books, 0, [set("default_model", "openai:gpt-5.4")])
    commitModelChoices(books, 1, [set("default_model", "anthropic:claude-sonnet-4-6")])
    fs.writeFileSync(pointer(), "{")
    const error = caught(() => readModelChoices(books))
    expect(error).toBeInstanceOf(SettingsUnreadableError)
    // The message names the folder, a backup first, and the two ways back; not removing the file.
    expect(error.message).toContain(dir)
    expect(error.message).toMatch(/back up/i)
    expect(error.message).toContain("history")
    expect(error.message).toMatch(/move the whole folder aside/i)
    expect(error.message).not.toMatch(/remove that file/i)
    // The operator picks a copy they have checked; the highest number is not proof of validity.
    expect(error.message).toMatch(/checked is a valid saved revision/)
    expect(error.message).toMatch(/higher number alone does not prove/)
    expect(error.message).not.toMatch(/newest|highest-numbered/i)
    // Removing the pointer alone does not recover once history holds a copy.
    const corrupt = fs.readFileSync(pointer())
    fs.rmSync(pointer())
    expect(caught(() => readModelChoices(books))).toBeInstanceOf(SettingsUnreadableError)
    fs.writeFileSync(pointer(), corrupt)

    // A damaged copy with the highest number: it must not be chosen just for its number.
    fs.writeFileSync(path.join(dir, "history", "9.json"), "{")
    // Follow the message: back up the folder, then copy a checked, valid history copy to models.json.
    const backup = path.join(base, "settings-backup")
    fs.cpSync(dir, backup, { recursive: true })
    const historyDir = path.join(dir, "history")
    const copies = () => Object.fromEntries(fs.readdirSync(historyDir).sort().map(name => [name, fs.readFileSync(path.join(historyDir, name)).toString("utf8")]))
    const retained = copies()
    // The operator's check: a committed-format document whose revision matches its file name.
    const valid = (name: string) => {
      try {
        const doc = JSON.parse(retained[name]) as { format?: unknown; revision?: unknown }
        return (doc.format === "adt-settings-model-choices-v1" || doc.format === "adt-settings-model-choices-v2" || doc.format === "adt-settings-model-choices-v3") && doc.revision === Number.parseInt(name, 10)
      } catch { return false }
    }
    expect(valid("9.json")).toBe(false)
    const chosen = Object.keys(retained).filter(valid).sort((a, b) => Number.parseInt(b, 10) - Number.parseInt(a, 10))[0]
    expect(chosen).toBe("1.json")
    fs.copyFileSync(path.join(historyDir, chosen), pointer())
    const restored = readModelChoices(books)
    expect(restored.revision).toBe(1)
    expect(restored.fields.default_model).toMatchObject({ state: "user", value: "openai:gpt-5.4" })
    expect(copies()).toEqual(retained)
    expect(fs.readFileSync(path.join(backup, "models.json"))).toEqual(corrupt)
    // A client that had loaded the lost revision conflicts; the next save continues the history.
    expect(caught(() => commitModelChoices(books, 2, [set("default_model", "openai:gpt-5.4-mini")]))).toBeInstanceOf(SettingsConflictError)
    expect(commitModelChoices(books, 1, [set("default_model", "openai:gpt-5.4-mini")]).revision).toBe(2)
    expect(copies()).toEqual(retained)

    // The deliberate fresh start: the whole folder moved aside, its history kept there.
    fs.writeFileSync(pointer(), "{")
    const aside = path.join(base, "settings-aside")
    fs.renameSync(dir, aside)
    expect(readModelChoices(books)).toMatchObject({ revision: 0, fields: { default_model: { state: "absent" } } })
    // History copies revisions only at the next save, so revision 1 (and the damaged copy) are what it holds.
    expect(fs.readdirSync(path.join(aside, "history")).sort()).toEqual(["1.json", "9.json"])
  })

  it("restoring an older revision needs the higher-numbered copies moved out first; the collision names itself and the root folder", () => {
    const models = ["openai:gpt-5.4", "anthropic:claude-sonnet-4-6", "openai:gpt-6.1-sol", "openai:gpt-5.4-mini"]
    models.forEach((model, revision) => commitModelChoices(books, revision, [set("default_model", model)]))
    const historyDir = (root: string) => path.join(settingsDirFor(root), "history")
    const bytesOf = (folder: string) => Object.fromEntries(fs.readdirSync(folder, { recursive: true, encoding: "utf8" }).sort()
      .filter(name => fs.statSync(path.join(folder, name)).isFile()).map(name => [name, fs.readFileSync(path.join(folder, name)).toString("base64")]))
    expect(fs.readdirSync(historyDir(books)).sort()).toEqual(["1.json", "2.json", "3.json"])
    fs.writeFileSync(pointer(), "{")
    const unreadable = caught(() => readModelChoices(books))
    expect(unreadable).toBeInstanceOf(SettingsUnreadableError)
    // The pointer diagnostic names the root settings folder for the backup, and the move before the restore.
    expect(unreadable.message).toContain(`back up the whole folder ${dir}.`)
    expect(unreadable.message).toMatch(/move every history file numbered higher than it out of the history folder/)
    expect(unreadable.message).toMatch(/and only then copy the chosen file to models\.json/)

    // Negative, on an identical copy of the books folder: restore 2 but omit the move.
    const omitted = path.join(base, "books-omitted-move")
    fs.cpSync(books, omitted, { recursive: true })
    fs.copyFileSync(path.join(historyDir(omitted), "2.json"), path.join(settingsDirFor(omitted), "models.json"))
    expect(commitModelChoices(omitted, 2, [set("default_model", "openai:gpt-5.4")]).revision).toBe(3)
    const olderThree = fs.readFileSync(path.join(historyDir(omitted), "3.json"))
    const collision = caught(() => commitModelChoices(omitted, 3, [set("default_model", "anthropic:claude-sonnet-4-6")]))
    expect(collision).toBeInstanceOf(SettingsUnreadableError)
    expect((collision as SettingsUnreadableError).code).toBe("SETTINGS_UNREADABLE")
    // Distinct from an unreadable pointer: the copy is readable but conflicts, and the choices still read.
    expect(collision.message).not.toMatch(/cannot be read/)
    expect(collision.message).toMatch(/is readable but holds a different revision 3/)
    expect(collision.message).toContain(path.join(historyDir(omitted), "3.json"))
    expect(collision.message).toContain(`back up the whole folder ${settingsDirFor(omitted)}.`)
    expect(collision.message).not.toContain(`back up the whole folder ${historyDir(omitted)}`)
    expect(collision.message).toMatch(/move every history file numbered 3 or higher out of the history folder/)
    expect(readModelChoices(omitted).revision).toBe(3)
    expect(fs.readFileSync(path.join(historyDir(omitted), "3.json"))).toEqual(olderThree)
    // The collision's own steps clear it: back up, move 3 and higher out, save twice.
    const omittedBackup = path.join(base, "omitted-backup")
    fs.cpSync(settingsDirFor(omitted), omittedBackup, { recursive: true })
    fs.renameSync(path.join(historyDir(omitted), "3.json"), path.join(omittedBackup, "moved-3.json"))
    expect(commitModelChoices(omitted, 3, [set("default_model", "anthropic:claude-sonnet-4-6")]).revision).toBe(4)
    expect(commitModelChoices(omitted, 4, [set("default_model", "openai:gpt-6.1-sol")]).revision).toBe(5)
    expect(fs.readFileSync(path.join(omittedBackup, "moved-3.json"))).toEqual(olderThree)
    expect(fs.readFileSync(path.join(omittedBackup, "history", "3.json"))).toEqual(olderThree)

    // Follow the complete instructions: back up the whole folder, move the higher copies out, then restore 2.
    const backup = path.join(base, "settings-backup")
    fs.cpSync(dir, backup, { recursive: true })
    const backedUp = bytesOf(backup)
    const lower = { "1.json": fs.readFileSync(path.join(historyDir(books), "1.json")), "2.json": fs.readFileSync(path.join(historyDir(books), "2.json")) }
    const movedOut = path.join(backup, "moved-out-of-history")
    fs.mkdirSync(movedOut)
    fs.renameSync(path.join(historyDir(books), "3.json"), path.join(movedOut, "3.json"))
    fs.copyFileSync(path.join(historyDir(books), "2.json"), pointer())
    expect(readModelChoices(books).fields.default_model).toMatchObject({ value: "anthropic:claude-sonnet-4-6" })
    // At least two successive writes succeed, and a third continues the history.
    expect(commitModelChoices(books, 2, [set("default_model", "openai:gpt-5.4")]).revision).toBe(3)
    expect(commitModelChoices(books, 3, [set("default_model", "anthropic:claude-sonnet-4-6")]).revision).toBe(4)
    expect(commitModelChoices(books, 4, [reset("default_model")]).revision).toBe(5)
    // Every backed-up byte is unchanged, the moved copy is kept byte for byte, lower history is immutable.
    expect(Object.fromEntries(Object.entries(bytesOf(backup)).filter(([name]) => !name.startsWith("moved-out-of-history")))).toEqual(backedUp)
    expect(fs.readFileSync(path.join(movedOut, "3.json")).toString("base64")).toBe(backedUp[path.join("history", "3.json")])
    expect(fs.readFileSync(path.join(historyDir(books), "1.json"))).toEqual(lower["1.json"])
    expect(fs.readFileSync(path.join(historyDir(books), "2.json"))).toEqual(lower["2.json"])
    expect(fs.readdirSync(historyDir(books)).sort()).toEqual(["1.json", "2.json", "3.json", "4.json"])
  })
})

describe("task choices (cut G2)", () => {
  const model = (task: string) => `tasks.${task}.model`
  const effort = (task: string) => `tasks.${task}.reasoning_effort`

  it("reads a v1 pointer as having no task choices, then writes v3 and keeps the v1 bytes in history", () => {
    fs.mkdirSync(dir, { recursive: true })
    const v1 = Buffer.from(`${JSON.stringify({ format: "adt-settings-model-choices-v1", revision: 1, fields: { default_model: { state: "user", value: "openai:gpt-5.4" } }, changedAt: { default_model: 1 } }, null, 2)}\n`)
    fs.writeFileSync(pointer(), v1)
    const before = readModelChoices(books)
    expect(before.revision).toBe(1)
    expect(before.tasks?.page_sectioning).toEqual({ model: { state: "absent", changedAt: 0 }, reasoning_effort: { state: "absent", changedAt: 0 } })

    const saved = commitModelChoices(books, 1, [set(model("page_sectioning"), "openai:gpt-6.1-sol")])
    expect(saved.revision).toBe(2)
    expect(saved.tasks?.page_sectioning.model).toEqual({ state: "user", value: "openai:gpt-6.1-sol", changedAt: 2 })
    expect(saved.fields.default_model).toMatchObject({ state: "user", value: "openai:gpt-5.4", changedAt: 1 })
    const written = JSON.parse(fs.readFileSync(pointer(), "utf8"))
    expect(written.format).toBe("adt-settings-model-choices-v3")
    expect(fs.readFileSync(path.join(dir, "history", "1.json"))).toEqual(v1)
    expect(modelChoiceOverrides(books)).toEqual({ default_model: "openai:gpt-5.4" })
    // A build that reads only v1 or v2 refuses the v3 document (unreadable), never drops its choices.
    expect(ModelChoicesDocumentV1.safeParse(written).success).toBe(false)
    expect(ModelChoicesDocumentV2.safeParse(written).success).toBe(false)
    expect(ModelChoicesDocumentV3.safeParse(written).success).toBe(true)
  })

  it("checks each task path on its own: a stale write of one path conflicts, other paths and G1 fields commit", () => {
    const loaded = commitModelChoices(books, 0, [set(model("page_sectioning"), "openai:gpt-6-luna")]).revision
    commitModelChoices(books, loaded, [set(model("page_sectioning"), "openai:gpt-6.1-sol")])
    const before = fs.readFileSync(pointer())
    const conflict = caught(() => commitModelChoices(books, loaded, [set(model("page_sectioning"), "openai:gpt-5.4"), set(effort("book_outline"), "high")]))
    expect(conflict).toBeInstanceOf(SettingsConflictError)
    expect((conflict as SettingsConflictError).fields).toEqual([model("page_sectioning")])
    expect((conflict as SettingsConflictError).choices.tasks?.page_sectioning.model).toMatchObject({ value: "openai:gpt-6.1-sol", changedAt: 2 })
    expect(fs.readFileSync(pointer())).toEqual(before)
    // The same stale revision may change the task's other path, another task and a G1 field.
    const other = commitModelChoices(books, loaded, [set(effort("page_sectioning"), null), set(effort("book_outline"), "high"), set("default_model", "openai:gpt-5.4")])
    expect(other.revision).toBe(3)
    expect(other.tasks?.page_sectioning).toEqual({ model: { state: "user", value: "openai:gpt-6.1-sol", changedAt: 2 }, reasoning_effort: { state: "user", value: null, changedAt: 3 } })
  })

  it("keeps null as a choice, and a Reset of one path is a change: a stale write of it conflicts (ABA)", () => {
    commitModelChoices(books, 0, [set(model("translation"), null), set(effort("translation"), "low")])
    expect(readModelChoices(books).tasks?.translation.model).toEqual({ state: "user", value: null, changedAt: 1 })
    const loaded = readModelChoices(books).revision
    const afterReset = commitModelChoices(books, loaded, [reset(model("translation"))])
    expect(afterReset.tasks?.translation).toEqual({ model: { state: "absent", changedAt: 2 }, reasoning_effort: { state: "user", value: "low", changedAt: 1 } })
    expect(caught(() => commitModelChoices(books, loaded, [set(model("translation"), null)]))).toBeInstanceOf(SettingsConflictError)
    // A Reset of a path without a choice changes nothing.
    expect(commitModelChoices(books, 2, [reset(model("translation"))]).revision).toBe(2)
    expect(fs.readdirSync(path.join(dir, "history")).sort()).toEqual(["1.json"])
  })

  it("refuses a path outside the built-in step tasks before writing", () => {
    expect(() => commitModelChoices(books, 0, [set("tasks.render_strategies.model", "openai:gpt-5.4")])).toThrow(/Unknown model choice path/)
    expect(() => commitModelChoices(books, 0, [set("tasks.page_sectioning.prompt", "x")])).toThrow(/Unknown model choice path/)
    expect(listing()).not.toContain("models.json")
  })
})

describe("speech choices (cut G3)", () => {
  const voice = (provider: string, language: string) => ({ speech: { map: "voices" as const, provider, language } })
  it("round-trips a provider outside the shipped map as its own entry, then resets it away", () => {
    const first = commitModelChoices(books, 0, [
      { ...voice("custom-tts", "fr"), action: "set", value: "nova" },
      { ...voice("custom-tts", "pt-BR"), action: "set", value: null },
      { ...voice("openai", "fr"), action: "set", value: "onyx" },
    ])
    expect(first.revision).toBe(1)
    expect(first.speech?.voices["custom-tts"]).toEqual({
      fr: { state: "user", value: "nova", changedAt: 1 },
      "pt-BR": { state: "user", value: null, changedAt: 1 },
    })
    const overrides = speechChoiceOverrides(books)
    expect(Object.keys(overrides.voices).sort()).toEqual(["custom-tts", "openai"])
    expect(overrides.voices["custom-tts"]).toEqual({ fr: "nova", "pt-BR": null })
    const onDisk = JSON.parse(fs.readFileSync(path.join(dir, "models.json"), "utf8"))
    expect(ModelChoicesDocumentV3.parse(onDisk).speech.voices["custom-tts"]).toEqual({ fr: { state: "user", value: "nova" }, "pt-BR": { state: "user", value: null } })

    // A client that loaded revision 0 is stale for that provider's entry only.
    expect(() => commitModelChoices(books, 0, [{ ...voice("custom-tts", "fr"), action: "set", value: "echo" }])).toThrow(SettingsConflictError)
    expect(commitModelChoices(books, 0, [{ ...voice("custom-tts", "es"), action: "set", value: "echo" }]).revision).toBe(2)

    const reset = commitModelChoices(books, 2, [
      { ...voice("custom-tts", "fr"), action: "reset" },
      { ...voice("custom-tts", "pt-BR"), action: "reset" },
      { ...voice("custom-tts", "es"), action: "reset" },
    ])
    expect(reset.speech?.voices["custom-tts"]).toEqual({
      fr: { state: "absent", changedAt: 3 }, "pt-BR": { state: "absent", changedAt: 3 }, es: { state: "absent", changedAt: 3 },
    })
    expect(Object.keys(speechChoiceOverrides(books).voices)).toEqual(["openai"])
  })
})

describe("render-strategy choices", () => {
  const strategy = (name: string, field: "model" | "reasoning_effort") => ({ strategy: { strategy: name, field } })
  it("keeps names as written, null as a choice, and writes the section only once a strategy changes", () => {
    commitModelChoices(books, 0, [{ field: "default_model", action: "set", value: "openai:gpt-6-luna" }])
    expect(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, "models.json"), "utf8")))).not.toContain("strategies")
    expect(readModelChoices(books).strategies).toEqual({})

    const saved = commitModelChoices(books, 1, [
      { ...strategy("v2.layout", "model"), action: "set", value: "openai:gpt-6-luna" },
      { ...strategy("v2.layout", "reasoning_effort"), action: "set", value: null },
    ])
    expect(saved.strategies).toEqual({ "v2.layout": {
      model: { state: "user", value: "openai:gpt-6-luna", changedAt: 2 },
      reasoning_effort: { state: "user", value: null, changedAt: 2 },
    } })
    expect(() => commitModelChoices(books, 1, [{ ...strategy("v2.layout", "model"), action: "reset" }])).toThrow(SettingsConflictError)

    const reset = commitModelChoices(books, 2, [{ ...strategy("v2.layout", "model"), action: "reset" }, { ...strategy("v2.layout", "reasoning_effort"), action: "reset" }])
    expect(reset.strategies).toEqual({ "v2.layout": { model: { state: "absent", changedAt: 3 }, reasoning_effort: { state: "absent", changedAt: 3 } } })
    const doc = ModelChoicesDocumentV3.parse(JSON.parse(fs.readFileSync(path.join(dir, "models.json"), "utf8")))
    expect(doc.strategies).toEqual({})
    expect(doc.strategyChangedAt).toEqual({ "v2.layout": { model: 3, reasoning_effort: 3 } })
  })
})

describe("failed publication", () => {
  it("before the rename: not saved, the committed pointer and a retry are intact", () => {
    commitModelChoices(books, 0, [set("default_model", "openai:gpt-5.4")])
    const committed = fs.readFileSync(pointer())
    const rename = fs.renameSync
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to) === pointer()) throw Object.assign(new Error("disk full"), { code: "ENOSPC" })
      return rename.call(fs, from, to)
    })
    expect(caught(() => commitModelChoices(books, 1, [set("default_model", "anthropic:claude-sonnet-4-6")]))).toBeInstanceOf(SettingsNotSavedError)
    expect(fs.readFileSync(pointer())).toEqual(committed)
    expect(listing()).toEqual(["history", "models.json"])
    vi.restoreAllMocks()
    // The retained copy of revision 1 from the failed attempt is identical and accepted.
    expect(commitModelChoices(books, 1, [set("default_model", "anthropic:claude-sonnet-4-6")]).revision).toBe(2)
  })

  it("after the rename: the outcome is reported unknown, not unchanged", () => {
    commitModelChoices(books, 0, [set("default_model", "openai:gpt-5.4")])
    let renamed = false
    const rename = fs.renameSync
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      const result = rename.call(fs, from, to)
      if (String(to) === pointer()) renamed = true
      return result
    })
    const fsync = fs.fsyncSync
    vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      if (renamed) throw Object.assign(new Error("I/O error"), { code: "EIO" })
      return fsync.call(fs, fd)
    })
    expect(caught(() => commitModelChoices(books, 1, [set("default_model", "anthropic:claude-sonnet-4-6")]))).toBeInstanceOf(SettingsOutcomeUnknownError)
    vi.restoreAllMocks()
    expect(readModelChoices(books).revision).toBe(2)
  })

  it("a history copy that differs from the committed revision stops the write", () => {
    commitModelChoices(books, 0, [set("default_model", "openai:gpt-5.4")])
    fs.mkdirSync(path.join(dir, "history"))
    fs.writeFileSync(path.join(dir, "history", "1.json"), "something else")
    const committed = fs.readFileSync(pointer())
    expect(caught(() => commitModelChoices(books, 1, [set("default_model", "anthropic:claude-sonnet-4-6")]))).toBeInstanceOf(SettingsUnreadableError)
    expect(fs.readFileSync(pointer())).toEqual(committed)
  })

  it("a release failure carries the operation's outcome as unknown and keeps the lock evidence", () => {
    fs.mkdirSync(dir, { recursive: true })
    const unlink = fs.unlinkSync
    vi.spyOn(fs, "unlinkSync").mockImplementation(file => {
      if (String(file).endsWith(LOCK)) throw Object.assign(new Error("denied"), { code: "EIO" })
      return unlink.call(fs, file)
    })
    const failure = caught(() => withSettingsWriter(dir, () => "done"))
    expect(failure).toBeInstanceOf(SettingsReleaseError)
    expect((failure as SettingsReleaseError).operation).toEqual({ result: "done" })
    expect(listing()).toContain(LOCK)
    vi.restoreAllMocks()
    // This process's own unwound token is recoverable for this directory.
    expect(withSettingsWriter(dir, () => "again")).toBe("again")
    expect(listing()).not.toContain(LOCK)
  })
})

type Report = { revision?: number }
function child(script: string, ...args: string[]) {
  const proc = spawn(process.execPath, ["--input-type=module", "-e", script, ...args], { stdio: ["ignore", "ignore", "inherit", "ipc"] })
  children.push(proc)
  const report = new Promise<Report>((resolve, reject) => {
    proc.once("message", message => resolve(message as Report))
    proc.once("exit", code => reject(new Error(`child exited ${code} without reporting`)))
  })
  // Children that signal with a file never report; only an awaited report may reject.
  report.catch(() => undefined)
  return { proc, report }
}
/** A child blocked synchronously cannot flush IPC, so it signals with a file. */
async function reached(marker: string) {
  const deadline = Date.now() + 10_000
  while (!fs.existsSync(marker)) {
    if (Date.now() > deadline) throw new Error("child did not reach its boundary")
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

describe("across processes", () => {
  it("a writer in another process refuses this one without waiting; the committed choices stay", async () => {
    commitModelChoices(books, 0, [set("default_model", "openai:gpt-5.4")])
    const committed = fs.readFileSync(pointer())
    const marker = path.join(base, "holding")
    const { proc } = child(`
      import fs from "node:fs"
      const { withSettingsWriter } = await import(process.argv[1])
      withSettingsWriter(process.argv[2], () => {
        fs.writeFileSync(process.argv[3], "held")
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500)
      })
      process.disconnect()
    `, dist("settings-writer"), dir, marker)
    await reached(marker)
    const started = Date.now()
    expect(caught(() => commitModelChoices(books, 1, [set("default_model", "anthropic:claude-sonnet-4-6")]))).toBeInstanceOf(SettingsBusyError)
    expect(Date.now() - started).toBeLessThan(500)
    expect(fs.readFileSync(pointer())).toEqual(committed)
    await once(proc, "exit")
    expect(commitModelChoices(books, 1, [set("default_model", "anthropic:claude-sonnet-4-6")]).revision).toBe(2)
  }, 20_000)

  it("a commit by another process makes this client's loaded revision stale for that field", async () => {
    commitModelChoices(books, 0, [set("default_model", "openai:gpt-5.4")])
    const loaded = readModelChoices(books).revision
    const { report } = child(`
      const { commitModelChoices } = await import(process.argv[1])
      const saved = commitModelChoices(process.argv[2], 1, [{ field: "default_model", action: "set", value: "anthropic:claude-sonnet-4-6" }])
      process.send({ revision: saved.revision }, () => process.disconnect())
    `, dist("settings-overlay"), books)
    expect(await report).toEqual({ revision: 2 })
    expect(caught(() => commitModelChoices(books, loaded, [set("default_model", "openai:gpt-6.1-sol")]))).toBeInstanceOf(SettingsConflictError)
    expect(commitModelChoices(books, loaded, [set("default_speech_generation_model", "tts-1-hd")]).revision).toBe(3)
    expect(modelChoiceOverrides(books)).toEqual({ default_model: "anthropic:claude-sonnet-4-6", default_speech_generation_model: "tts-1-hd" })
  }, 20_000)

  it("a writer killed before its rename leaves the committed revision; the next writer recovers with proof", async () => {
    commitModelChoices(books, 0, [set("default_model", "openai:gpt-5.4")])
    const committed = fs.readFileSync(pointer())
    const marker = path.join(base, "before-rename")
    const { proc } = child(`
      import fs from "node:fs"
      const { commitModelChoices } = await import(process.argv[1])
      const rename = fs.renameSync
      fs.renameSync = function (from, to) {
        if (String(to).endsWith("models.json")) {
          fs.writeFileSync(process.argv[3], "paused")
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000)
        }
        return rename.call(fs, from, to)
      }
      commitModelChoices(process.argv[2], 1, [{ field: "default_model", action: "set", value: "anthropic:claude-sonnet-4-6" }])
    `, dist("settings-overlay"), books, marker)
    await reached(marker)
    const exited = once(proc, "exit"); proc.kill("SIGKILL"); await exited
    expect(fs.readFileSync(pointer())).toEqual(committed)
    expect(listing().some(name => name.startsWith("models.json.tmp-"))).toBe(true)
    expect(listing()).toContain(LOCK)
    expect(readModelChoices(books).revision).toBe(1)
    // The dead owner is proven dead; its prepared pointer is removed, never published.
    expect(commitModelChoices(books, 1, [set("default_model", "openai:gpt-6.1-sol")]).revision).toBe(2)
    expect(listing()).toEqual(["history", "models.json"])
    expect(modelChoiceOverrides(books)).toEqual({ default_model: "openai:gpt-6.1-sol" })
  }, 20_000)

  it("never recovers a live owner, however old its record", async () => {
    fs.mkdirSync(dir, { recursive: true })
    const live = spawn(process.execPath, ["-e", "setInterval(() => undefined, 1000)"], { stdio: "ignore" })
    children.push(live)
    await once(live, "spawn")
    const owner: SettingsWriterOwner = { format: "adt-settings-owner-v1", token: randomUUID(), pid: live.pid!, host: os.hostname() }
    fs.writeFileSync(path.join(dir, LOCK), JSON.stringify(owner))
    fs.utimesSync(path.join(dir, LOCK), new Date(0), new Date(0))
    expect(caught(() => commitModelChoices(books, 0, [set("default_model", "openai:gpt-5.4")]))).toBeInstanceOf(SettingsBusyError)
    expect(JSON.parse(fs.readFileSync(path.join(dir, LOCK), "utf8"))).toEqual(owner)
    const exited = once(live, "exit"); live.kill("SIGKILL"); await exited
    expect(commitModelChoices(books, 0, [set("default_model", "openai:gpt-5.4")]).revision).toBe(1)
  }, 20_000)
})

describe("domain isolation", () => {
  it("a global prompt owner record authorizes nothing in the Settings domain, and is kept", () => {
    fs.mkdirSync(dir, { recursive: true })
    const foreign: GlobalPromptWriterOwner = { format: "adt-global-prompt-owner-v1", token: randomUUID(), pid: exitedPid(), host: os.hostname() }
    fs.writeFileSync(path.join(dir, LOCK), JSON.stringify(foreign))
    expect(caught(() => withSettingsWriter(dir, () => "unsafe"))).toBeInstanceOf(SettingsBusyError)
    expect(JSON.parse(fs.readFileSync(path.join(dir, LOCK), "utf8"))).toEqual(foreign)
  })

  it("a dead Settings owner authorizes nothing in the global prompt domain, and is kept", () => {
    const root = path.join(base, "prompts")
    fs.mkdirSync(root)
    const settingsOwner: SettingsWriterOwner = { format: "adt-settings-owner-v1", token: randomUUID(), pid: exitedPid(), host: os.hostname() }
    fs.writeFileSync(path.join(root, ".global-prompt-writer.json"), JSON.stringify(settingsOwner))
    expect(caught(() => withGlobalPromptWriter(root, () => "unsafe"))).toBeInstanceOf(GlobalPromptBusyError)
    expect(JSON.parse(fs.readFileSync(path.join(root, ".global-prompt-writer.json"), "utf8"))).toEqual(settingsOwner)
  })

  it("the book, global prompt and Settings gates hold the same directory independently, each leaving the others' evidence", () => {
    fs.mkdirSync(dir, { recursive: true })
    const nested = withSettingsWriter(dir, () => withGlobalPromptWriter(dir, () => withBookWriter(dir, () =>
      [".book-writer.json", ".global-prompt-writer.json", LOCK].filter(name => fs.existsSync(path.join(dir, name))))))
    expect(nested).toEqual([".book-writer.json", ".global-prompt-writer.json", LOCK])
    expect(listing().filter(name => name.startsWith("."))).toEqual([])
  })

  it("the strict schemas reject the other domains' records", () => {
    const token = randomUUID()
    expect(SettingsWriterOwner.safeParse({ format: "adt-global-prompt-owner-v1", token, pid: 1, host: "h" }).success).toBe(false)
    expect(SettingsWriterOwner.safeParse({ token, pid: 1, host: "h" }).success).toBe(false)
    expect(GlobalPromptWriterOwner.safeParse({ format: "adt-settings-owner-v1", token, pid: 1, host: "h" }).success).toBe(false)
    expect(SettingsWriterReservation.safeParse({ format: "adt-global-prompt-admission-v1", rootToken: token,
      owner: { format: "adt-settings-owner-v1", token, pid: 1, host: "h" } }).success).toBe(false)
  })

  it("a settings writer operation must be synchronous and never nests", () => {
    fs.mkdirSync(dir, { recursive: true })
    expect(caught(() => withSettingsWriter(dir, () => withSettingsWriter(dir, () => "nested")))).toBeInstanceOf(SettingsBusyError)
    expect(caught(() => withSettingsWriter(dir, () => Promise.resolve("later")))).toBeInstanceOf(TypeError)
    expect(listing()).toEqual([])
  })
})

describe("module boundary", () => {
  const src = path.resolve(import.meta.dirname, "..")
  it("keeps the gate and the protocol instance private; the barrel exports only the store", () => {
    for (const name of ["withSettingsWriter", "settingsAdmission"]) expect(barrel).not.toHaveProperty(name)
    for (const name of ["readModelChoices", "commitModelChoices", "modelChoiceOverrides", "SettingsConflictError"]) expect(barrel).toHaveProperty(name)
    const importers = fs.readdirSync(src).filter(name => name.endsWith(".ts") &&
      /settings-writer\.js|settingsAdmission/.test(fs.readFileSync(path.join(src, name), "utf8")))
    expect(importers.sort()).toEqual(["book-admission-protocol.ts", "settings-overlay.ts", "settings-writer.ts"])
    expect(fs.readFileSync(path.join(src, "settings-writer.ts"), "utf8")).not.toMatch(/process\.env|process\.kill\(|\/proc\//)
  })
})
