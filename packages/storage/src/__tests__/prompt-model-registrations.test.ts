// SPEC-0011 slice S (#1367): the durable custom prompt models. Child processes
// import the BUILT modules (dist/): build first.
import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { pathToFileURL } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PromptModelsResponse } from "@adt/types"
import {
  PromptModelsConflictError, SettingsNotSavedError, SettingsOutcomeUnknownError, SettingsReleaseError, SettingsRootUnavailableError, SettingsUnreadableError,
  commitModelChoices, initializePromptModelRegistrations as initialize, readModelChoices, readPromptModelRegistrations, savePromptModelRegistrations,
  settingsDirFor, type PromptModelsSource,
} from "../index.js"

const A = "ollama:alpha", B = "ollama:beta", C = "ollama:gamma"
const LIMIT = 1024 * 1024
let base: string, books: string, prompts: string, source: PromptModelsSource
beforeEach(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "adt-registrations-")))
  books = path.join(base, "books"); prompts = path.join(base, "prompts")
  fs.mkdirSync(books); fs.mkdirSync(prompts)
  source = { booksRoot: books, promptsDir: prompts, builtInOwners: new Map([["openai_gpt_6", "openai:gpt-6"]]) }
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(base, { recursive: true, force: true })
})

const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex")
const legacyFile = () => path.join(prompts, ".models.json")
const legacy = (models: unknown[]) => { const text = `${JSON.stringify({ models }, null, 2)}\n`; fs.writeFileSync(legacyFile(), text); return text }
const dir = (root = books) => settingsDirFor(root)
const pointer = (root = books) => path.join(dir(root), "models.json")
const stored = (root = books) => JSON.parse(fs.readFileSync(pointer(root), "utf8"))
const rootFile = (root = books) => path.join(dir(root), "roots", `${sha(fs.realpathSync.native(root))}.json`)
const rawFile = (text: string) => path.join(dir(), "legacy", "prompt-models", `${sha(text)}.raw`)
const read = (from = source): PromptModelsResponse => readPromptModelRegistrations(from).response
const token = (from = source) => read(from).registrationRevision!
const save = (models: string[], expectedRevision = token(), settle?: { sha256: string; action: "keep-current" | "use-other" }, from = source) =>
  savePromptModelRegistrations(from, { models, expectedRevision, ...(settle ? { settle } : {}) })
function caught<T extends Error = Error>(run: () => unknown): T {
  try { run() } catch (error) { return error as T }
  throw new Error("expected a refusal")
}
const tree = (root: string): string[] => fs.existsSync(root)
  ? fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => { const file = path.join(entry.parentPath, entry.name); return `${path.relative(root, file)}:${sha(fs.readFileSync(file))}` }).sort() : []
/** Fail the nth rename onto `target` (1-based), or run something before it. */
function beforeRenameOf(target: string, nth: number, act: () => void) {
  const rename = fs.renameSync
  let seen = 0
  vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if (String(to) === target && ++seen === nth) act()
    return rename.call(fs, from, to)
  })
}
/** Fail every fsync after the nth rename onto models.json. */
function failSyncAfterCommit(nth: number) {
  const rename = fs.renameSync, fsync = fs.fsyncSync
  let seen = 0
  vi.spyOn(fs, "renameSync").mockImplementation((from, to) => { rename.call(fs, from, to); if (String(to) === pointer()) seen++ })
  vi.spyOn(fs, "fsyncSync").mockImplementation(fd => { if (seen >= nth) throw Object.assign(new Error("I/O error"), { code: "EIO" }); return fsync.call(fs, fd) })
}
const diskFull = () => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }) }

describe("root identity", () => {
  it("is created once, kept by later starts, and reading never writes", () => {
    expect(read()).toMatchObject({ models: [], registrationRevision: null, registrationState: "absent", complete: true, initialization: { reason: "root-missing" } })
    expect(fs.existsSync(dir())).toBe(false)
    expect(initialize(source)).toMatchObject({ registrationRevision: expect.stringMatching(/^pmr2\.[0-9a-f-]{36}\.none\.-$/), initialization: null })
    expect(fs.existsSync(pointer())).toBe(false) // A root record alone leaves the Settings format as it was.
    const before = tree(books)
    initialize(source); read()
    expect(tree(books)).toEqual(before)
  })

  it("two processes starting together agree on one record", async () => {
    legacy([A])
    const script = `import {initializePromptModelRegistrations as i} from ${JSON.stringify(pathToFileURL(path.resolve(import.meta.dirname, "../../dist/index.js")).href)};
      try { i({booksRoot:process.argv[1],promptsDir:process.argv[2],builtInOwners:new Map()}) } catch (e) { if (e.code !== "SETTINGS_BUSY") { console.error(e); process.exit(3) } }`
    const children = [1, 2, 3].map(() => spawn(process.execPath, ["--input-type=module", "-e", script, books, prompts], { stdio: ["ignore", "ignore", "inherit"] }))
    const exits = await Promise.all(children.map(child => once(child, "exit")))
    expect(exits.map(([code]) => code)).toEqual([0, 0, 0])
    expect(fs.readdirSync(path.join(dir(), "roots"))).toHaveLength(1)
    expect(initialize(source)).toMatchObject({ models: [A], initialization: null })
    expect(stored().revision).toBe(1)
  })

  it("a damaged record is reported by name, never replaced, and blocks only registrations", () => {
    initialize(source); save([A])
    fs.writeFileSync(rootFile(), "{")
    expect(read()).toMatchObject({ models: [A], registrationRevision: null, complete: true, initialization: { reason: "root-damaged", file: rootFile() } })
    for (const run of [() => initialize(source), () => save([B], "pmr2.x.none.-")]) expect(caught(run)).toBeInstanceOf(SettingsRootUnavailableError)
    expect(fs.readFileSync(rootFile(), "utf8")).toBe("{")
    expect(commitModelChoices(books, 1, [{ field: "default_model", action: "set", value: "openai:gpt-5.4" }]).revision).toBe(2)
    fs.renameSync(rootFile(), path.join(base, "aside.json"))
    expect(initialize(source)).toMatchObject({ models: [A], initialization: null })
  })

  it("an unwritable books folder fails the set-up and leaves nothing behind", () => {
    const open = fs.openSync
    vi.spyOn(fs, "openSync").mockImplementation((file, ...rest) => {
      if (String(file).includes(`${path.sep}roots${path.sep}`)) throw Object.assign(new Error("read-only"), { code: "EROFS" })
      return open.call(fs, file, ...rest)
    })
    expect(() => initialize(source)).toThrow(/read-only/)
    vi.restoreAllMocks()
    expect(read().initialization).toEqual({ reason: "root-missing" })
    expect(tree(books)).toEqual([])
  })

  it("a copy opened at a new path conflicts before and after its first save, and never uses the other record", () => {
    legacy([A]); initialize(source)
    const copy = path.join(base, "copy"), copied = { ...source, booksRoot: copy }
    fs.cpSync(books, copy, { recursive: true })
    const original = token()
    expect(read(copied)).toMatchObject({ models: [A], registrationRevision: null, initialization: { reason: "root-missing" } })
    initialize(copied)
    expect(stored(copy)).toEqual(stored()) // Equal content and equal counters.
    expect(caught(() => save([B], original, undefined, copied))).toBeInstanceOf(PromptModelsConflictError)
    save([B], token(copied), undefined, copied); save([C])
    expect(stored(copy).revision).toBe(stored().revision)
    expect(caught(() => save([], token(), undefined, copied))).toBeInstanceOf(PromptModelsConflictError)
    // Switching back: the first path's record and token are still the ones in use.
    expect(save([A, C], token())).toMatchObject({ models: [A, C] })
    expect(read(copied).models).toEqual([B])
  })

  it("a link to the folder is the same root", () => {
    initialize(source)
    const link = path.join(base, "link"); fs.symlinkSync(books, link, "dir")
    expect(token({ ...source, booksRoot: link })).toBe(token())
  })

  it("a restored older list never matches a token of the list that replaced it", () => {
    initialize(source)
    save([A]); const first = token(), old = fs.readFileSync(pointer())
    save([A, B]); const second = token()
    fs.writeFileSync(pointer(), old)
    for (const file of fs.readdirSync(path.join(dir(), "history"))) fs.rmSync(path.join(dir(), "history", file))
    expect(token()).toBe(first)
    expect(caught(() => save([C], second))).toBeInstanceOf(PromptModelsConflictError)
    save([C], first)
    expect(stored().revision).toBe(2) // The same number as the lost revision, a different identity.
    expect(caught(() => save([], second))).toBeInstanceOf(PromptModelsConflictError)
  })

  it("a record replaced before a rename stops that commit", () => {
    initialize(source); save([A]); const before = fs.readFileSync(pointer()), expected = token()
    const replace = () => fs.writeFileSync(rootFile(), JSON.stringify({ format: "adt-settings-root-v1", rootId: randomUUID() }))
    const open = fs.openSync
    let done = false
    // After the prepared file is written, before the commit.
    vi.spyOn(fs, "openSync").mockImplementation((file, ...rest) => { if (!done && /models\.json\.tmp-/.test(String(file))) { done = true; replace() } return open.call(fs, file, ...rest) })
    expect(caught(() => save([B], expected))).toBeInstanceOf(SettingsRootUnavailableError)
    expect(done).toBe(true)
    expect(fs.readFileSync(pointer())).toEqual(before)
  })
})

describe("the list", () => {
  it("absent, explicitly empty and legacy are distinct", () => {
    initialize(source)
    expect(read()).toMatchObject({ models: [], registrationState: "absent" })
    expect(save([])).toMatchObject({ models: [], registrationState: "user" })
    fs.rmSync(dir(), { recursive: true }); legacy([])
    expect(initialize(source)).toMatchObject({ models: [], registrationState: "legacy-unknown", complete: true })
  })

  it("the same list is one revision; accepting a legacy list as the user's is another", () => {
    legacy([A]); initialize(source)
    const imported = token()
    expect(save([A])).toMatchObject({ registrationState: "user" })
    expect(token()).not.toBe(imported)
    const saved = token(), bytes = fs.readFileSync(pointer())
    expect(save([A]).registrationRevision).toBe(saved)
    expect(fs.readFileSync(pointer())).toEqual(bytes)
  })

  it("other Settings saves carry the section and do not conflict with it; older formats still read", () => {
    fs.mkdirSync(dir(), { recursive: true })
    fs.writeFileSync(pointer(), JSON.stringify({ format: "adt-settings-model-choices-v1", revision: 1, fields: { default_model: { state: "user", value: "openai:gpt-5.4" } }, changedAt: { default_model: 1 } }))
    initialize(source)
    save([A, B])
    const registrations = stored().promptModelRegistrations, before = token()
    commitModelChoices(books, 2, [{ field: "default_model", action: "set", value: "anthropic:claude-sonnet-4-6" }])
    expect(stored().promptModelRegistrations).toEqual(registrations)
    expect(save([B], before).models).toEqual([B])
    expect(readModelChoices(books).fields.default_model).toMatchObject({ value: "anthropic:claude-sonnet-4-6" })
  })

  it("keeps IDs a built-in now hides through import, registration and unrelated saves", () => {
    legacy([A, "openai:gpt_6", "not a model", 7, B, A]); initialize(source)
    expect(stored().promptModelRegistrations.value).toEqual([A, "openai:gpt_6", B])
    expect(readPromptModelRegistrations(source)).toMatchObject({ hidden: ["openai:gpt_6"], ownersComplete: true, response: { models: [A, B] } })
    commitModelChoices(books, 1, [{ field: "default_model", action: "set", value: "openai:gpt-5.4" }])
    expect(save([B, C]).models).toEqual([B, C])
    expect(stored().promptModelRegistrations.value).toEqual([B, C, "openai:gpt_6"])
    expect(save([B, C]).registrationRevision).toBe(token()) // The hidden ID is not a difference.
    expect(read({ ...source, builtInOwners: new Map() }).models).toEqual([B, C, "openai:gpt_6"])
  })
})

describe("the older .models.json", () => {
  it("is imported with its exact bytes kept, and survives a replaced prompts folder without any edit", () => {
    const text = legacy([B, A])
    expect(readPromptModelRegistrations(source)).toMatchObject({ ownersComplete: true, response: { models: [B, A], complete: true } })
    initialize(source)
    expect(fs.readFileSync(rawFile(text), "utf8")).toBe(text)
    expect(fs.readFileSync(legacyFile(), "utf8")).toBe(text)
    fs.rmSync(prompts, { recursive: true }); fs.mkdirSync(prompts)
    expect(read()).toMatchObject({ models: [B, A], registrationState: "legacy-unknown", legacyChange: null, initialization: null })
    save([A])
    legacy([B, A]) // The same file again was settled at import: a removed model stays removed.
    expect(initialize(source)).toMatchObject({ models: [A], legacyChange: null })
  })

  it.each([
    ["malformed", () => fs.writeFileSync(legacyFile(), "{ nope"), "legacy-malformed"],
    ["a list without models", () => fs.writeFileSync(legacyFile(), "[]"), "legacy-malformed"],
    ["too large", () => fs.writeFileSync(legacyFile(), Buffer.alloc(LIMIT + 1, 32)), "legacy-too-large"],
    ["a folder", () => fs.mkdirSync(legacyFile()), "legacy-unreadable"],
    ["a dangling link", () => fs.symlinkSync("gone.json", legacyFile()), "legacy-unreadable"],
  ])("with no list saved, %s is an unknown list, not an empty one", (_name, write, reason) => {
    write()
    expect(initialize(source)).toMatchObject({ models: [], complete: false, registrationState: "absent", initialization: { reason } })
    expect(readPromptModelRegistrations(source).ownersComplete).toBe(false)
    expect(fs.existsSync(pointer())).toBe(false)
    if (reason === "legacy-malformed") {
      const bytes = fs.readFileSync(legacyFile(), "utf8")
      expect(save([A])).toMatchObject({ models: [A], complete: true, legacyChange: { status: "malformed" } })
      expect(fs.readFileSync(rawFile(bytes), "utf8")).toBe(bytes)
    } else {
      expect(caught(() => save([A]))).toBeInstanceOf(SettingsNotSavedError)
      expect(fs.existsSync(pointer())).toBe(false)
    }
  })

  it("a file of exactly the limit is read", () => {
    const text = JSON.stringify({ models: [A] })
    fs.writeFileSync(legacyFile(), text + " ".repeat(LIMIT - text.length))
    expect(initialize(source)).toMatchObject({ models: [A], initialization: null })
  })

  it("with a list saved, an unusable file is reported, owners are incomplete, and saving still works", () => {
    initialize(source); save([A])
    fs.writeFileSync(legacyFile(), Buffer.alloc(LIMIT + 1, 32))
    expect(readPromptModelRegistrations(source)).toMatchObject({ ownersComplete: false, response: { models: [A], complete: true, legacyChange: { status: "too-large" }, initialization: null } })
    expect(save([B])).toMatchObject({ models: [B], legacyChange: { status: "too-large" } })
  })

  it("a changed file stays until the user decides; ordinary saves keep its bytes and do not settle it", () => {
    legacy([A]); initialize(source)
    const other = legacy([B, "openai:gpt_6"]), change = { status: "changed", sha256: sha(other), models: [B] }
    expect(readPromptModelRegistrations(source)).toMatchObject({ ownersComplete: false, response: { models: [A], legacyChange: change } })
    expect(save([A, C])).toMatchObject({ models: [A, C], legacyChange: change })
    expect(fs.readFileSync(rawFile(other), "utf8")).toBe(other)
    const before = token()
    expect(save([A, C], before, { sha256: sha(other), action: "keep-current" })).toMatchObject({ models: [A, C], legacyChange: null })
    expect(caught(() => save([A], before))).toBeInstanceOf(PromptModelsConflictError)
    const next = legacy([C, "openai:gpt_6", B])
    // Use the other list keeps that file's hidden ID too, whatever the client sent.
    expect(save([], token(), { sha256: sha(next), action: "use-other" })).toMatchObject({ models: [C, B], registrationState: "user", legacyChange: null })
    expect(stored().promptModelRegistrations.value).toEqual([C, "openai:gpt_6", B])
    expect(fs.readFileSync(legacyFile(), "utf8")).toBe(next)
  })

  it("only the exact file the user was shown is settled", () => {
    legacy([A]); initialize(source)
    const shown = legacy([B]), before = token()
    const again = legacy([C])
    const failure = caught<PromptModelsConflictError>(() => save([B], before, { sha256: sha(shown), action: "use-other" }))
    expect(failure).toBeInstanceOf(PromptModelsConflictError)
    expect(failure.registrations).toMatchObject({ models: [A], legacyChange: { sha256: sha(again), models: [C] } })
    fs.writeFileSync(legacyFile(), "{")
    expect(caught(() => save([], token(), { sha256: sha("{"), action: "use-other" }))).toBeInstanceOf(PromptModelsConflictError)
    expect(read().models).toEqual([A])
  })

  it("two prompts folders sharing one books folder settle independently", () => {
    legacy([A]); initialize(source)
    const betaPrompts = path.join(base, "beta"); fs.mkdirSync(betaPrompts)
    const text = JSON.stringify({ models: [B] }); fs.writeFileSync(path.join(betaPrompts, ".models.json"), text)
    const beta = { ...source, promptsDir: betaPrompts }
    expect(initialize(beta)).toMatchObject({ models: [A], legacyChange: { status: "changed", models: [B] } })
    save([A], token(beta), { sha256: sha(text), action: "keep-current" }, beta)
    for (const from of [source, beta]) expect(read(from)).toMatchObject({ models: [A], legacyChange: null })
    expect(Object.keys(stored().promptModelRegistrations.settledLegacy)).toHaveLength(2)
  })
})

describe("a save that stops part way", () => {
  // The legacy list appears after the set-up, so the save commits it first.
  beforeEach(() => { initialize(source) })

  it("before the import: nothing committed", () => {
    legacy([A]); beforeRenameOf(pointer(), 1, diskFull)
    expect(caught<SettingsNotSavedError>(() => save([A, B]))).toMatchObject({ code: "SETTINGS_NOT_SAVED", registrations: undefined })
    expect(fs.existsSync(pointer())).toBe(false)
  })

  it("the raw copy cannot be kept: nothing committed", () => {
    const text = legacy([A]); beforeRenameOf(rawFile(text), 1, diskFull)
    expect(caught(() => save([A, B]))).toBeInstanceOf(SettingsNotSavedError)
    expect(fs.existsSync(pointer())).toBe(false)
    vi.restoreAllMocks()
    fs.mkdirSync(path.dirname(rawFile(text)), { recursive: true }); fs.writeFileSync(rawFile(text), "something else")
    expect(caught(() => save([A, B]))).toBeInstanceOf(SettingsNotSavedError)
    expect(fs.existsSync(pointer())).toBe(false)
  })

  it("the file changes while it is kept: a conflict, nothing committed", () => {
    const text = legacy([A]); beforeRenameOf(rawFile(text), 1, () => { legacy([C]) })
    expect(caught<PromptModelsConflictError>(() => save([A, B])).registrations.models).toEqual([C])
    expect(fs.existsSync(pointer())).toBe(false)
  })

  it("the import's outcome is unknown: the user's list is not attempted", () => {
    legacy([A]); failSyncAfterCommit(1)
    expect(caught(() => save([A, B]))).toBeInstanceOf(SettingsOutcomeUnknownError)
    vi.restoreAllMocks()
    expect(read()).toMatchObject({ models: [A], registrationState: "legacy-unknown" })
  })

  it("after the import: not saved, with the recorded list and its new revision", () => {
    legacy([A]); beforeRenameOf(pointer(), 2, diskFull)
    const failure = caught<SettingsNotSavedError>(() => save([A, B]))
    expect(failure).toBeInstanceOf(SettingsNotSavedError)
    expect(failure.message).not.toMatch(/nothing was changed/)
    vi.restoreAllMocks()
    expect(failure.registrations).toEqual(read())
    expect(failure.registrations).toMatchObject({ models: [A], registrationState: "legacy-unknown" })
    expect(save([A, B], failure.registrations!.registrationRevision!).models).toEqual([A, B])
  })

  it("after the import, a differing history copy is also reported with the recorded list", () => {
    legacy([A])
    // The copy has to appear between the commits: with no pointer, an earlier one stops the save at once.
    beforeRenameOf(pointer(), 1, () => { fs.mkdirSync(path.join(dir(), "history")); fs.writeFileSync(path.join(dir(), "history", "1.json"), "something else") })
    const failure = caught<SettingsNotSavedError>(() => save([A, B]))
    expect(failure).toBeInstanceOf(SettingsNotSavedError)
    expect(failure.cause).toBeInstanceOf(SettingsUnreadableError)
    expect(failure.message).not.toMatch(/nothing was changed/i)
    expect(failure.message).toMatch(/back up the whole folder .* move every history file numbered 1 or higher out of the history folder/)
    expect(failure.registrations).toMatchObject({ models: [A] })
  })

  it("the record is replaced between the commits: the recorded list is reported", () => {
    legacy([A])
    const rename = fs.renameSync
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      rename.call(fs, from, to)
      if (String(to) === pointer()) fs.writeFileSync(rootFile(), JSON.stringify({ format: "adt-settings-root-v1", rootId: randomUUID() }))
    })
    const failure = caught<SettingsRootUnavailableError>(() => save([A, B]))
    expect(failure).toBeInstanceOf(SettingsRootUnavailableError)
    vi.restoreAllMocks()
    expect(failure.registrations).toEqual(read())
    expect(failure.registrations).toMatchObject({ models: [A], registrationState: "legacy-unknown" })
  })

  it("the last sync fails: the outcome is unknown", () => {
    save([A]); failSyncAfterCommit(1)
    expect(caught(() => save([A, B]))).toBeInstanceOf(SettingsOutcomeUnknownError)
    vi.restoreAllMocks()
    expect(read().models).toEqual([A, B])
  })

  it("the lock cannot be released: the outcome is unknown, in place of any other answer", () => {
    const unlink = fs.unlinkSync
    vi.spyOn(fs, "unlinkSync").mockImplementation(file => {
      if (String(file).endsWith(".settings-writer.json")) throw Object.assign(new Error("denied"), { code: "EIO" })
      return unlink.call(fs, file)
    })
    expect(caught(() => save([A]))).toBeInstanceOf(SettingsReleaseError)
    vi.restoreAllMocks()
    expect(read().models).toEqual([A])
  })
})
