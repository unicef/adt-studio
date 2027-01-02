import { afterEach, describe, expect, it, vi } from "vitest"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { PromptVersionMetadata, promptLegacyEvidenceKey, type MaterializeSelection, type PromptLegacyCopy } from "@adt/types"
import { captureBookFamilyRequests } from "@adt/llm"
import {
  BookPromptFamilyConflictError,
  BookPromptFamilyUnavailableError,
  bookPromptFamilyObserver,
  captureBookPrompts,
  materializeBookPromptFamily,
  mutateBookPromptFamily,
  observeLegacyEvidence,
  readBookPromptFamily,
  type BookPromptFamilyContext,
} from "../book-prompt-family.js"
import { listBookPromptVersions, readBookPromptNamespace } from "../book-prompt-writer.js"

// SPEC-0011 slice D (#1368): legacy evidence and the atomic first publication of one
// book family, on real directories. Old-build writes copy the v0.12.0 source of
// `apps/api/src/routes/prompts.ts`:
// - Save: a version file named like `createPromptVersionName` (`YYYYMMDDTHHmmssSSSZ-NNN.liquid`), then
//   `.current` rewritten in place with `${version}\n`;
// - select-version: `.current` rewritten;
// - Use default: `rmSync` of the variant's versions directory and its flat and model-folder files.
// These are source shapes, not a released binary.

// Every first publication fsyncs each retained file, so several materializations per test exceed Vitest's
// default 5 s: a 60 s budget per test here, 120 s for the 301-file count case. No result at 5 s is claimed.
vi.setConfig({ testTimeout: 60_000 })

const FAMILY = "page_sectioning"
const SOL = "custom_sol"
const sha = (data: string | Buffer) => crypto.createHash("sha256").update(data).digest("hex")
const posix = process.platform !== "win32"

const dirs: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) {
    if (posix) fs.chmodSync(dir, 0o755)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

/**
 * A legacy book:
 * - a Sol variant with a pointer and three history files;
 * - a pointerless base versions directory with two files;
 * - a flat base file;
 * - a zero-byte flat Sol file;
 * - a registered and an unregistered model folder;
 * - an unrelated family.
 */
function legacyBook(options: { solHistory?: number } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "adt-book-family-")))
  dirs.push(root)
  const bookDir = path.join(root, "book")
  const prompts = path.join(bookDir, "prompts")
  const write = (relative: string, content: string | Buffer) => {
    fs.mkdirSync(path.dirname(path.join(prompts, relative)), { recursive: true })
    fs.writeFileSync(path.join(prompts, relative), content)
  }
  const solHistory = options.solHistory ?? 3
  for (let index = 1; index <= solHistory; index++) {
    write(`.versions/${FAMILY}__${SOL}/20260101T000000000Z-${String(index).padStart(3, "0")}.liquid`, `SOL v${index}`)
  }
  write(`.versions/${FAMILY}__${SOL}/.current`, `20260101T000000000Z-${String(solHistory).padStart(3, "0")}.liquid\n`)
  write(`.versions/${FAMILY}/20260101T000000000Z-001.liquid`, "BASE v1")
  write(`.versions/${FAMILY}/20260102T000000000Z-001.liquid`, "BASE v2")
  write(`${FAMILY}.liquid`, "FLAT BASE")
  write(`${FAMILY}__${SOL}.liquid`, "")
  write(`${SOL}/${FAMILY}.liquid`, "SOL FOLDER")
  write(`unregistered_model/${FAMILY}.liquid`, "UNREGISTERED FOLDER")
  write(`${FAMILY}_refinement.liquid`, "OTHER FAMILY")
  write(`.versions/${FAMILY}_refinement/20260101T000000000Z-001.liquid`, "OTHER FAMILY HISTORY")
  // The shared prompts root: a generic Use default and a Luna-specific one.
  const shipped = path.join(root, "shipped")
  fs.mkdirSync(path.join(shipped, "custom_luna"), { recursive: true })
  fs.writeFileSync(path.join(shipped, `${FAMILY}.liquid`), "SHIPPED GENERIC")
  fs.writeFileSync(path.join(shipped, "custom_luna", `${FAMILY}.liquid`), "SHIPPED LUNA")
  fs.writeFileSync(path.join(shipped, `${FAMILY}_refinement.liquid`), "SHIPPED REFINEMENT")
  return { root, bookDir, prompts, shipped, write, book: { bookDir, rootId: "book-1" } }
}

const BASE_MODEL = "openai:gpt-5.4"
/** The revision context of one effective model; the shared prompts root sits next to the book in every fixture. */
const contextFor = (book: { bookDir: string }, modelId: string): BookPromptFamilyContext =>
  ({ promptsRoot: path.join(path.dirname(book.bookDir), "shipped"), modelId, basePromptModelId: BASE_MODEL })
const sol = (book: { bookDir: string }) => contextFor(book, "custom:sol")
const luna = (book: { bookDir: string }) => contextFor(book, "custom:luna")

/** v0.12.0 Save: a new timestamped version file, then `.current` rewritten in place. */
function oldSave(prompts: string, dirName: string, content: string, stamp = "20260601T000000000Z-001") {
  const dir = path.join(prompts, ".versions", dirName)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${stamp}.liquid`), content)
  fs.writeFileSync(path.join(dir, ".current"), `${stamp}.liquid\n`)
}
/** v0.12.0 Use default of the Sol variant. */
function oldReset(prompts: string) {
  fs.rmSync(path.join(prompts, ".versions", `${FAMILY}__${SOL}`), { recursive: true, force: true })
  fs.rmSync(path.join(prompts, `${FAMILY}__${SOL}.liquid`), { force: true })
  fs.rmSync(path.join(prompts, SOL, `${FAMILY}.liquid`), { force: true })
}

function tree(dir: string, skip = ".prompt-store"): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const full = path.join(entry.parentPath, entry.name)
    const relative = path.relative(dir, full)
    if (relative.split(path.sep)[0] === skip) continue
    out[relative] = entry.isFile() ? sha(fs.readFileSync(full)) : "dir"
  }
  return out
}

const storeDir = (prompts: string) => path.join(prompts, ".prompt-store", FAMILY)
function storedVersions(prompts: string) {
  const dir = path.join(storeDir(prompts), "versions")
  return fs.readdirSync(dir).filter((name) => name.endsWith(".json"))
    .map((name) => PromptVersionMetadata.parse(JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"))))
    .map((metadata) => ({ metadata, content: fs.readFileSync(path.join(dir, `${metadata.versionId}.liquid`), "utf8") }))
}
/** Which managed-change conflict a call refused with (`BookPromptFamilyConflictError.conflict`). */
const conflictOf = (action: () => unknown): string => {
  try { action() } catch (error) { return error instanceof BookPromptFamilyConflictError ? error.conflict : `not a conflict: ${String(error)}` }
  return "no error"
}
const codeOf = (action: () => unknown): string => {
  try { action() } catch (error) {
    const typed = error as { code?: unknown; reason?: unknown }
    return typed.reason ? `${String(typed.code)}:${String(typed.reason)}` : String(typed.code ?? error)
  }
  return "no error"
}
const sourceIs = (source: PromptLegacyCopy["source"]) => (copy: PromptLegacyCopy) => JSON.stringify(copy.source) === JSON.stringify(source)
/** The projection's winner in these fixtures: the file the Sol variant's recorded `.current` names. */
const solWinner = ({ evidence, copies }: Parameters<Parameters<typeof materializeBookPromptFamily>[4]>[0]): MaterializeSelection => {
  const entry = evidence.entries.find((item) => item.location === "versions" && item.variant === SOL)
  const name = entry?.location === "versions" ? entry.selection.file?.name : undefined
  return { kind: "migration-version", copy: copies.findIndex(sourceIs({ location: "versions", variant: SOL, name: name! })) }
}

function materialize(book: { bookDir: string; rootId: string }, select: Parameters<typeof materializeBookPromptFamily>[4]) {
  return materializeBookPromptFamily(book, FAMILY, sol(book), readBookPromptFamily(book, FAMILY, sol(book)).state.revision, select)
}

describe("legacy evidence observation (R1)", () => {
  it("a book with no prompts directory: zero locations, read-only reads and capture; only the first materialization creates it, under the gate", () => {
    const { bookDir, prompts, book } = legacyBook()
    fs.rmSync(prompts, { recursive: true })
    const listing = () => fs.readdirSync(bookDir).sort()
    const before = listing()
    expect(observeLegacyEvidence(prompts, FAMILY).entries).toEqual([])
    const read = readBookPromptFamily(book, FAMILY, sol(book))
    expect(read).toMatchObject({ state: { state: "legacy" }, diverged: false, outsideChanges: [] })
    expect(listBookPromptVersions(book, FAMILY)).toEqual([])
    const captured = captureBookPrompts(book, path.join(path.dirname(bookDir), "shipped"), [{ name: FAMILY, modelId: "custom:sol" }], BASE_MODEL)
    expect(captured.fact).toMatchObject({ state: "legacy", served: { kind: "legacy" } })
    expect(listing()).toEqual(before)
    expect(fs.existsSync(prompts)).toBe(false)
    // A read-only or otherwise unreadable root is never treated as absence.
    if (posix && process.getuid?.() !== 0) {
      fs.chmodSync(bookDir, 0o555)
      try { expect(() => materializeBookPromptFamily(book, FAMILY, sol(book), read.state.revision, () => ({ kind: "reset" }))).toThrow() }
      finally { fs.chmodSync(bookDir, 0o755) }
      expect(fs.existsSync(prompts)).toBe(false)
    }
    // The first materialization (the user's Use default) creates the directory and its namespace.
    const done = materializeBookPromptFamily(book, FAMILY, sol(book), read.state.revision, () => ({ kind: "reset" }))
    expect(done.result.outcome).toBe("published")
    expect(fs.statSync(prompts).isDirectory()).toBe(true)
    expect(readBookPromptFamily(book, FAMILY, sol(book)).state.state).toBe("materialized")
  })

  it("records each reachable location class, unregistered folders and the reader's listing fallback", () => {
    const { prompts } = legacyBook()
    const evidence = observeLegacyEvidence(prompts, FAMILY)
    expect(evidence.entries.map(promptLegacyEvidenceKey)).toEqual([
      "flat:", `flat:${SOL}`, `model-folder:${SOL}`, "model-folder:unregistered_model", "versions:", `versions:${SOL}`,
    ])
    const base = evidence.entries.find((entry) => promptLegacyEvidenceKey(entry) === "versions:")
    // Code-unit last name of the pointerless directory: the reader's compatibility rule, not chronology.
    expect(base).toMatchObject({ selection: { via: "listing", currentSha256: null, file: { name: "20260102T000000000Z-001.liquid", sha256: sha("BASE v2") } } })
    const zero = evidence.entries.find((entry) => promptLegacyEvidenceKey(entry) === `flat:${SOL}`)
    expect(zero).toMatchObject({ byteLength: 0, sha256: sha("") })
    expect(evidence.digest).toBe(observeLegacyEvidence(prompts, FAMILY).digest)
  })

  it("fails closed with a scoped reason instead of recording absence", () => {
    const cases: Array<[string, (book: ReturnType<typeof legacyBook>) => void, string]> = [
      // A name not already present: on a case-insensitive filesystem a case variant of an existing one is that one.
      ["case variant of a versions directory", ({ write }) => write(`.versions/Page_Sectioning__custom_other/a.liquid`, "x"), "unrecordable-name"],
      ["case variant of a model folder", ({ write }) => write(`Custom_Other/${FAMILY}.liquid`, "x"), "unrecordable-name"],
      ["pointer the schema cannot record", ({ write }) => { write(`.versions/${FAMILY}/.liquid`, "x"); write(`.versions/${FAMILY}/.current`, ".liquid") }, "unrecordable-name"],
      ["versions entry that is a file", ({ write }) => write(`.versions/${FAMILY}__other`, "x"), "unsafe-location"],
    ]
    if (posix) {
      cases.push(["symlinked flat file", ({ prompts }) => {
        fs.rmSync(path.join(prompts, `${FAMILY}.liquid`)); fs.symlinkSync(path.join(prompts, `${SOL}/${FAMILY}.liquid`), path.join(prompts, `${FAMILY}.liquid`))
      }, "unsafe-location"])
      cases.push(["unreadable pointer", ({ prompts }) => fs.chmodSync(path.join(prompts, `.versions/${FAMILY}__${SOL}/.current`), 0o000), "unreadable"])
    }
    for (const [label, damage, reason] of cases) {
      const book = legacyBook()
      damage(book)
      expect(codeOf(() => observeLegacyEvidence(book.prompts, FAMILY)), label).toBe(`BOOK_PROMPT_FAMILY_UNAVAILABLE:${reason}`)
      if (posix) fs.chmodSync(book.prompts, 0o755)
    }
  })
})

describe("atomic first materialization (R3/R4)", () => {
  it("retains every legacy copy, zero-byte and unregistered included, with one generation-1 migration selection", () => {
    const { prompts, book } = legacyBook()
    const legacyBefore = tree(prompts)
    const { result, state, diverged } = materialize(book, solWinner)
    expect(result.outcome).toBe("published")
    expect(diverged).toBe(false)
    expect(state).toMatchObject({ state: "materialized", generation: 1, selection: { kind: "version", cause: "migration" }, selected: { content: "SOL v3" } })
    const versions = storedVersions(prompts)
    // 3 Sol history + 2 base history + flat base + zero-byte flat Sol + 2 model folders; nothing of the other family.
    expect(versions.map((version) => version.content).sort()).toEqual(
      ["", "BASE v1", "BASE v2", "FLAT BASE", "SOL FOLDER", "SOL v1", "SOL v2", "SOL v3", "UNREGISTERED FOLDER"],
    )
    for (const { metadata } of versions) {
      expect(metadata).toMatchObject({ origin: "legacy-snapshot", shippedBase: { status: "unknown" } })
      expect(metadata.legacySource).toBeDefined()
    }
    expect(versions.find((version) => version.content === "")?.metadata).toMatchObject({ byteLength: 0, legacySource: { location: "flat", variant: SOL } })
    const marker = JSON.parse(fs.readFileSync(path.join(storeDir(prompts), "namespace.json"), "utf8"))
    expect(marker.legacyEvidence).toEqual(observeLegacyEvidence(prompts, FAMILY))
    expect(state.state !== "legacy" && state.legacyEvidence?.digest).toBe(marker.legacyEvidence.digest)
    // No legacy file is written, moved or deleted, and nothing outside the book's prompts directory is written.
    expect(tree(prompts)).toEqual(legacyBefore)
  })

  it("records the first managed action's own cause, even for a Save identical to the legacy winner", () => {
    const saved = legacyBook()
    const identical = materialize(saved.book, () => ({ kind: "save", content: "SOL v3", savedModel: "custom:sol", shippedBase: { status: "unknown" } }))
    expect(identical.result.outcome).toBe("published")
    expect(identical.state).toMatchObject({ generation: 1, selection: { kind: "version", cause: "save" }, selected: { content: "SOL v3", metadata: { origin: "save" } } })
    expect(storedVersions(saved.prompts)).toHaveLength(10)

    const reset = legacyBook()
    expect(materialize(reset.book, () => ({ kind: "reset" })).state).toMatchObject({ generation: 1, selection: { kind: "inherit", cause: "reset" } })
    const restore = legacyBook()
    const restored = materialize(restore.book, ({ copies }) => ({ kind: "restore", copy: copies.findIndex((copy) => copy.content === "SOL v1") }))
    expect(restored.state).toMatchObject({ generation: 1, selection: { kind: "version", cause: "restore" }, selected: { content: "SOL v1" } })
    const inherit = legacyBook()
    expect(materialize(inherit.book, () => ({ kind: "migration-inherit" })).state).toMatchObject({ selection: { kind: "inherit", cause: "migration" } })
    const unresolved = legacyBook()
    const snapshot = materialize(unresolved.book, ({ copies }) => ({
      kind: "migration-unresolved",
      snapshot: [
        { candidate: { kind: "model", modelId: "custom:sol" }, copy: copies.findIndex(sourceIs({ location: "flat", variant: SOL })) },
        { candidate: { kind: "generic" }, copy: copies.findIndex(sourceIs({ location: "flat", variant: null })) },
      ],
    }))
    expect(snapshot.state).toMatchObject({ state: "unresolved", generation: 1, selection: { cause: "migration-unresolved" } })
    // The empty legacy copy is selectable and read back as present, empty content.
    expect(snapshot.state.state === "unresolved" && snapshot.state.snapshot.map((entry) => entry.content)).toEqual(["", "FLAT BASE"])
  })

  it("refuses a committed namespace, a stale or missing revision, and unretainable bytes without writing", () => {
    const { prompts, book, write } = legacyBook()
    const legacyRevision = readBookPromptFamily(book, FAMILY, sol(book)).state.revision
    materialize(book, solWinner)
    const committed = tree(path.join(prompts, ".prompt-store"), "")
    // Idempotence after an unknown outcome: the re-read revision conflicts; the committed one is refused.
    expect(codeOf(() => materializeBookPromptFamily(book, FAMILY, sol(book), legacyRevision, solWinner))).toBe("PROMPT_CONFLICT")
    const current = readBookPromptFamily(book, FAMILY, sol(book)).state.revision
    expect(codeOf(() => materializeBookPromptFamily(book, FAMILY, sol(book), current, solWinner))).toBe("PROMPT_INVALID_INPUT")
    expect(tree(path.join(prompts, ".prompt-store"), "")).toEqual(committed)

    const stale = legacyBook()
    const loaded = readBookPromptFamily(stale.book, FAMILY, sol(stale.book)).state.revision
    oldSave(stale.prompts, `${FAMILY}__${SOL}`, "OLD BUILD")
    expect(codeOf(() => materializeBookPromptFamily(stale.book, FAMILY, sol(stale.book), loaded, solWinner))).toBe("PROMPT_CONFLICT")
    expect(codeOf(() => materializeBookPromptFamily(stale.book, FAMILY, sol(stale.book), undefined as never, solWinner))).toBe("PROMPT_REVISION_REQUIRED")
    expect(fs.existsSync(storeDir(stale.prompts))).toBe(false)

    const invalid = legacyBook()
    invalid.write(`.versions/${FAMILY}/20260101T000000000Z-000.liquid`, Buffer.from([0xff, 0xfe]))
    expect(codeOf(() => materialize(invalid.book, solWinner))).toBe("BOOK_PROMPT_FAMILY_UNAVAILABLE:invalid-utf8")
    expect(fs.existsSync(storeDir(invalid.prompts))).toBe(false)
    void write
  })
})

describe("steady legacy-divergence detection (R1/R2)", () => {
  it("detects an old-build Save, select-version and Use default after materialization and changes the revision", () => {
    const scenarios: Array<[string, (prompts: string) => void]> = [
      ["old Save", (prompts) => oldSave(prompts, `${FAMILY}__${SOL}`, "OLD BUILD SOL")],
      ["old select-version", (prompts) => fs.writeFileSync(path.join(prompts, `.versions/${FAMILY}__${SOL}/.current`), "20260101T000000000Z-001.liquid\n")],
      ["old Use default", oldReset],
      ["old Save on a pointerless directory", (prompts) => oldSave(prompts, FAMILY, "OLD BUILD BASE")],
      ["old Save creating a new variant", (prompts) => oldSave(prompts, `${FAMILY}__custom_luna`, "OLD BUILD LUNA")],
    ]
    for (const [label, write] of scenarios) {
      const { prompts, book } = legacyBook()
      materialize(book, solWinner)
      const settled = readBookPromptFamily(book, FAMILY, sol(book))
      expect(settled.diverged, label).toBe(false)
      write(prompts)
      const after = readBookPromptFamily(book, FAMILY, sol(book))
      expect(after.diverged, label).toBe(true)
      expect(after.state.revision, label).not.toBe(settled.state.revision)
    }
  })

  it("states its limits: an unpointered file appended to a pointerless directory, an edit to an unrecorded history file, an external A→B→A", () => {
    const { prompts, book, write } = legacyBook()
    materialize(book, solWinner)
    const settled = readBookPromptFamily(book, FAMILY, sol(book))
    write(`.versions/${FAMILY}/20270101T000000000Z-001.liquid`, "HAND ADDED")
    write(`.versions/${FAMILY}__${SOL}/20260101T000000000Z-001.liquid`, "HAND EDITED HISTORY")
    // External historical A→B→A: an old-build Save, then an old-build select back to the recorded file.
    // The recorded pointer bytes and target are equal again, and the new file is not reconstructed.
    oldSave(prompts, `${FAMILY}__${SOL}`, "OLD BUILD THEN SELECTED AWAY")
    fs.writeFileSync(path.join(prompts, `.versions/${FAMILY}__${SOL}/.current`), "20260101T000000000Z-003.liquid\n")
    const after = readBookPromptFamily(book, FAMILY, sol(book))
    // Not claimed as detected (SPEC-0011 §111 for A→B→A). Released builds always rewrite `.current` on Save, so
    // the first two shapes are hand edits, and the third is detected while the other selection is current.
    expect(after.diverged).toBe(false)
    expect(after.state.revision).toBe(settled.state.revision)
  })

  it("costs the same filesystem operations at 0 and 300 extra history files once materialized", () => {
    const counted = ["readdirSync", "readFileSync", "lstatSync", "statSync", "realpathSync", "existsSync", "openSync"] as const
    const measure = (solHistory: number) => {
      const { book } = legacyBook({ solHistory })
      const first = count(() => materialize(book, solWinner))
      const steady = count(() => readBookPromptFamily(book, FAMILY, sol(book)))
      return { first, steady }
    }
    const count = (action: () => unknown) => {
      const totals: Record<string, number> = {}
      const spies = counted.map((name) => {
        const original = fs[name] as (...args: unknown[]) => unknown
        return vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => { totals[name] = (totals[name] ?? 0) + 1; return original.apply(fs, args) }) as never)
      })
      try { action() } finally { for (const spy of spies) spy.mockRestore() }
      return totals
    }
    const small = measure(1)
    const large = measure(301)
    expect(large.steady).toEqual(small.steady)
    // First materialization is a separate, history-proportional cost (it retains every file).
    expect(large.first.readFileSync!).toBeGreaterThan(small.first.readFileSync!)
    console.info(`[AC-19 counts] steady=${JSON.stringify(small.steady)} first(1)=${JSON.stringify(small.first)} first(301)=${JSON.stringify(large.first)}`)
  }, 120_000) // the first publication of 301 files fsyncs each one
})

describe("old-build writes during the materialization window", () => {
  it("refuses with nothing committed when the write lands before the pre-rename guard", () => {
    const { prompts, book } = legacyBook()
    const mkdir = fs.mkdirSync.bind(fs)
    let injected = false
    vi.spyOn(fs, "mkdirSync").mockImplementation(((dir: fs.PathLike, options?: fs.MakeDirectoryOptions) => {
      const made = mkdir(dir, options as never)
      if (!injected && path.basename(String(dir)).startsWith(".staging-")) { injected = true; oldSave(prompts, `${FAMILY}__${SOL}`, "OLD DURING STAGING") }
      return made
    }) as never)
    expect(codeOf(() => materialize(book, solWinner))).toBe("PROMPT_CONFLICT")
    expect(injected).toBe(true)
    expect(fs.existsSync(storeDir(prompts))).toBe(false)
    expect(fs.readdirSync(path.join(prompts, ".prompt-store"))).toEqual([])
  })

  it("commits but reports divergence in the same call when the write lands between the guard and the rename (UNSOLVED window)", () => {
    const { prompts, book } = legacyBook()
    const rename = fs.renameSync.bind(fs)
    let injected = false
    vi.spyOn(fs, "renameSync").mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (!injected && path.basename(String(from)).startsWith(".staging-")) { injected = true; oldSave(prompts, `${FAMILY}__${SOL}`, "OLD AFTER GUARD") }
      return rename(from, to)
    }) as never)
    const { result, diverged, postCommit } = materialize(book, solWinner)
    expect(injected).toBe(true)
    expect(result.outcome).toBe("published")
    // The committed evidence predates the old write: the guard could not exclude it. Detection, not exclusion.
    expect(postCommit.status).toBe("diverged")
    expect(diverged).toBe(true)
    expect(readBookPromptFamily(book, FAMILY, sol(book)).diverged).toBe(true)
  })
})

describe("old-build writes during a later managed change (pointer rename window)", () => {
  type Change = Parameters<typeof mutateBookPromptFamily>[4]
  /** A materialized family and one change per managed kind; Restore selects a retained copy other than the winner. */
  function managed() {
    const fixture = legacyBook()
    materialize(fixture.book, solWinner)
    const listed = listBookPromptVersions(fixture.book, FAMILY)
    const current = readBookPromptNamespace(fixture.book, FAMILY, "0".repeat(64))
    const selectedId = current.state === "materialized" ? current.selected?.metadata.versionId : undefined
    const changes: Record<"save" | "restore" | "reset", Change> = {
      save: { kind: "save", content: "MANAGED SAVE", savedModel: "custom:sol", shippedBase: { status: "unknown" } },
      restore: { kind: "restore", versionId: listed.find((metadata) => metadata.versionId !== selectedId)!.versionId },
      reset: { kind: "reset" },
    }
    const pointer = path.join(storeDir(fixture.prompts), "current.json")
    return { ...fixture, listed, changes, pointer }
  }
  const pendingPointer = (file: string) => path.basename(file).startsWith("current.json.") && file.endsWith(".tmp")
  const kinds = ["save", "restore", "reset"] as const

  it.each(kinds)("%s: a write before the pointer guard is a known refusal; the pointer and history are unchanged", (kind) => {
    const fixture = managed()
    const revision = readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book)).state.revision
    const pointerBefore = fs.readFileSync(fixture.pointer, "utf8")
    const open = fs.openSync.bind(fs)
    let injected = false
    vi.spyOn(fs, "openSync").mockImplementation(((file: fs.PathLike, ...rest: unknown[]) => {
      // The pending pointer is the publication's last write before the guard: the old build lands here.
      if (!injected && pendingPointer(String(file))) { injected = true; oldSave(fixture.prompts, `${FAMILY}__${SOL}`, "OLD BEFORE GUARD") }
      return (open as (...args: unknown[]) => number)(file, ...rest)
    }) as never)
    expect(codeOf(() => mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), revision, fixture.changes[kind]))).toBe("PROMPT_CONFLICT")
    vi.restoreAllMocks()
    expect(injected).toBe(true)
    expect(fs.readFileSync(fixture.pointer, "utf8")).toBe(pointerBefore)
    expect(fs.readdirSync(storeDir(fixture.prompts)).filter((name) => name.endsWith(".tmp"))).toEqual([])
    // Files the refused call wrote are unreferenced: never history, never restorable.
    expect(listBookPromptVersions(fixture.book, FAMILY)).toEqual(fixture.listed)
    if (kind === "save") {
      const orphan = storedVersions(fixture.prompts).find((version) => version.content === "MANAGED SAVE")!
      expect(orphan).toBeDefined()
      const again = readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book))
      expect(codeOf(() => mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), again.state.revision, { kind: "restore", versionId: orphan.metadata.versionId }))).toBe("PROMPT_CONFLICT")
    }
    // The old edit is now a detected divergence: reads say so, and a retry is refused before publication.
    const reread = readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book))
    expect(reread.diverged).toBe(true)
    expect(reread.state).toMatchObject({ state: "materialized", generation: 1 })
    expect(codeOf(() => mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), reread.state.revision, fixture.changes[kind]))).toBe("PROMPT_CONFLICT")
    expect(fs.readFileSync(fixture.pointer, "utf8")).toBe(pointerBefore)
  })

  it.each(kinds)("%s: a write after the guard, inside the pointer rename, is committed and reported diverged in the same call", (kind) => {
    const fixture = managed()
    const revision = readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book)).state.revision
    const legacyBefore = tree(fixture.prompts)
    const rename = fs.renameSync.bind(fs)
    let injected = false
    vi.spyOn(fs, "renameSync").mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (!injected && pendingPointer(String(from))) { injected = true; oldSave(fixture.prompts, `${FAMILY}__${SOL}`, "OLD AFTER GUARD") }
      return rename(from, to)
    }) as never)
    const outcome = mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), revision, fixture.changes[kind])
    vi.restoreAllMocks()
    expect(injected).toBe(true)
    // Known and committed: never reported as "nothing was saved". Detection, not exclusion.
    expect(outcome.result.outcome).toBe("published")
    expect(outcome.postCommit.status).toBe("diverged")
    expect(outcome.diverged).toBe(true)
    expect(outcome.state).toMatchObject({ state: "materialized", generation: 2 })
    const history = listBookPromptVersions(fixture.book, FAMILY)
    expect(history.slice(0, fixture.listed.length)).toEqual(fixture.listed)
    expect(history.map((metadata) => metadata.origin)).toEqual(kind === "save" ? [...fixture.listed.map((m) => m.origin), "save"] : fixture.listed.map((m) => m.origin))
    const reread = readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book))
    expect(reread.diverged).toBe(true)
    expect(reread.state.state !== "legacy" && outcome.state.state !== "legacy" && reread.state.selection.selectionId).toBe(outcome.state.state !== "legacy" && outcome.state.selection.selectionId)
    // A retry with the loaded revision is refused as stale; nothing further is written.
    expect(codeOf(() => mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), revision, fixture.changes[kind]))).toBe("PROMPT_CONFLICT")
    expect(readBookPromptNamespace(fixture.book, FAMILY, "0".repeat(64))).toMatchObject({ generation: 2 })
    // D wrote no legacy file; only the old build's own Save changed them.
    const legacyAfter = tree(fixture.prompts)
    for (const [file, digest] of Object.entries(legacyBefore)) {
      if (!file.startsWith(path.join(".versions", `${FAMILY}__${SOL}`))) expect(legacyAfter[file]).toBe(digest)
    }
  })

  it("after the pointer rename: an unobservable location is a committed publication whose observation failed", () => {
    const fixture = managed()
    const revision = readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book)).state.revision
    const rename = fs.renameSync.bind(fs)
    vi.spyOn(fs, "renameSync").mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      const renamed = rename(from, to)
      if (pendingPointer(String(from))) fs.mkdirSync(path.join(fixture.prompts, ".versions", "Page_Sectioning__custom_zed"))
      return renamed
    }) as never)
    const outcome = mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), revision, fixture.changes.save)
    vi.restoreAllMocks()
    expect(outcome.result.outcome).toBe("published")
    expect(outcome.postCommit).toMatchObject({ status: "failed", error: { code: "BOOK_PROMPT_FAMILY_UNAVAILABLE", reason: "unrecordable-name" } })
    expect(outcome.diverged).toBe(true)
    expect(readBookPromptNamespace(fixture.book, FAMILY, "0".repeat(64))).toMatchObject({ state: "materialized", generation: 2 })
  })

  it("a matched change reports matched; a no-op runs no guard and never reports a publication, even when an old write interleaves", () => {
    const fixture = managed()
    const first = mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book)).state.revision, fixture.changes.save)
    expect(first.result.outcome).toBe("published")
    expect(first.postCommit.status).toBe("matched")
    expect(first.diverged).toBe(false)
    // Retry of the same Save after an unknown outcome: re-read, resend, no-op. Not a failure.
    const retry = mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book)).state.revision, fixture.changes.save)
    expect(retry.result.outcome).toBe("noop")
    expect(retry.postCommit.status).toBe("matched")

    const pointerBefore = fs.readFileSync(fixture.pointer, "utf8")
    const store = tree(path.join(fixture.prompts, ".prompt-store"), "")
    const clone = globalThis.structuredClone
    let injected = false
    // Right after `prepare` returns (the writer copies its result): the old build writes, the store then finds a no-op.
    vi.spyOn(globalThis, "structuredClone").mockImplementation(((value: unknown, options?: Parameters<typeof structuredClone>[1]) => {
      if (!injected && (value as { kind?: unknown } | null)?.kind === "save") { injected = true; oldSave(fixture.prompts, `${FAMILY}__${SOL}`, "OLD DURING NOOP") }
      return clone(value, options)
    }) as never)
    const noop = mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book)).state.revision, fixture.changes.save)
    vi.restoreAllMocks()
    expect(injected).toBe(true)
    expect(noop.result.outcome).toBe("noop")
    expect(noop.postCommit.status).toBe("diverged")
    expect(noop.diverged).toBe(true)
    expect(fs.readFileSync(fixture.pointer, "utf8")).toBe(pointerBefore)
    expect(tree(path.join(fixture.prompts, ".prompt-store"), "")).toEqual(store)
  })

  it("provider admission refuses the diverged family after a committed-then-diverged change", () => {
    const fixture = managed()
    const revision = readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book)).state.revision
    const rename = fs.renameSync.bind(fs)
    vi.spyOn(fs, "renameSync").mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (pendingPointer(String(from))) oldSave(fixture.prompts, `${FAMILY}__${SOL}`, "OLD AFTER GUARD")
      return rename(from, to)
    }) as never)
    expect(mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), revision, fixture.changes.reset).diverged).toBe(true)
    vi.restoreAllMocks()
    expect(() => captureBookFamilyRequests({
      roots: { book: fixture.prompts, prompts: fixture.shipped },
      basePromptModelId: BASE_MODEL,
      requests: [{ name: FAMILY, modelId: "custom:sol", task: "page_sectioning" }],
      activated: [FAMILY],
      bookRootId: fixture.book.rootId,
      observeLegacyEvidence: bookPromptFamilyObserver(fixture.book),
    })).toThrow(expect.objectContaining({ reason: "legacy-diverged" }))
  })
})

describe("post-commit observation never misreports a committed publication (F1)", () => {
  it("before publication: an unobservable location refuses with nothing written", () => {
    const { prompts, book, write } = legacyBook()
    const revision = readBookPromptFamily(book, FAMILY, sol(book)).state.revision
    write(`.versions/Page_Sectioning__custom_zed/a.liquid`, "CASE VARIANT")
    expect(codeOf(() => materializeBookPromptFamily(book, FAMILY, sol(book), revision, solWinner))).toBe("BOOK_PROMPT_FAMILY_UNAVAILABLE:unrecordable-name")
    expect(fs.existsSync(storeDir(prompts))).toBe(false)
  })

  it("after publication: the same condition is reported as a committed publication whose observation failed", () => {
    const { prompts, book } = legacyBook()
    const rename = fs.renameSync.bind(fs)
    vi.spyOn(fs, "renameSync").mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      const renamed = rename(from, to)
      if (path.basename(String(from)).startsWith(".staging-")) {
        fs.mkdirSync(path.join(prompts, ".versions", "Page_Sectioning__custom_zed"))
      }
      return renamed
    }) as never)
    const outcome = materialize(book, solWinner)
    expect(outcome.result.outcome).toBe("published")
    expect(outcome.postCommit).toMatchObject({ status: "failed", error: { code: "BOOK_PROMPT_FAMILY_UNAVAILABLE", reason: "unrecordable-name" } })
    expect(outcome.diverged).toBe(true)
    // Known and committed: the namespace reads back as generation 1 with its retained history.
    expect(readBookPromptNamespace(book, FAMILY, "0".repeat(64))).toMatchObject({ state: "materialized", generation: 1 })
    expect(listBookPromptVersions(book, FAMILY)).toHaveLength(9)
  })
})

describe("retained history membership (AC-9)", () => {
  it("lists every retained copy oldest first, once, and restores each of them, empty and every model included", () => {
    const { prompts, book } = legacyBook()
    const legacyBefore = tree(prompts)
    const { state } = materialize(book, solWinner)
    const listed = listBookPromptVersions(book, FAMILY)
    expect(listed).toHaveLength(9)
    expect(new Set(listed.map((metadata) => metadata.versionId)).size).toBe(9)
    expect(listed.every((metadata) => metadata.origin === "legacy-snapshot")).toBe(true)
    const record = JSON.parse(fs.readFileSync(path.join(storeDir(prompts), "selections", `${state.state !== "legacy" && state.selection.selectionId}.json`), "utf8"))
    expect(record.retainedVersionIds).toEqual(listed.map((metadata) => metadata.versionId))
    for (const metadata of listed) {
      const revision = readBookPromptFamily(book, FAMILY, sol(book)).state.revision
      const restored = mutateBookPromptFamily(book, FAMILY, sol(book), revision, { kind: "restore", versionId: metadata.versionId })
      expect(restored.state.state === "materialized" && restored.state.selected?.metadata.versionId).toBe(metadata.versionId)
    }
    const reset = mutateBookPromptFamily(book, FAMILY, sol(book), readBookPromptFamily(book, FAMILY, sol(book)).state.revision, { kind: "reset" })
    expect(reset.state).toMatchObject({ state: "materialized", generation: 11, selection: { kind: "inherit", cause: "reset" } })
    // Reset and Restore retain the whole history; no legacy file was written or deleted.
    expect(listBookPromptVersions(book, FAMILY).map((metadata) => metadata.versionId)).toEqual(listed.map((metadata) => metadata.versionId))
    expect(tree(prompts)).toEqual(legacyBefore)
  })

  it("puts retained copies before a first Save, which is not a member", () => {
    const { prompts, book } = legacyBook()
    const { state } = materialize(book, () => ({ kind: "save", content: "FIRST SAVE", savedModel: "custom:sol", shippedBase: { status: "unknown" } }))
    const listed = listBookPromptVersions(book, FAMILY)
    expect(listed.map((metadata) => metadata.origin)).toEqual([...Array(9).fill("legacy-snapshot"), "save"])
    const record = JSON.parse(fs.readFileSync(path.join(storeDir(prompts), "selections", `${state.state !== "legacy" && state.selection.selectionId}.json`), "utf8"))
    expect(record.retainedVersionIds).toHaveLength(9)
    expect(record.retainedVersionIds).not.toContain(listed[9]!.versionId)
  })

  it("keeps stray and staging files out of history, and refuses membership without its marker evidence or the reverse", () => {
    const { prompts, book } = legacyBook()
    const { state } = materialize(book, solWinner)
    const versions = path.join(storeDir(prompts), "versions")
    const stray = crypto.randomUUID()
    fs.writeFileSync(path.join(versions, `${stray}.liquid`), "STRAY")
    fs.writeFileSync(path.join(versions, `${stray}.json`), JSON.stringify({ ...listBookPromptVersions(book, FAMILY)[0], versionId: stray, contentSha256: sha("STRAY"), byteLength: 5 }))
    fs.mkdirSync(path.join(prompts, ".prompt-store", ".staging-interrupted"))
    expect(listBookPromptVersions(book, FAMILY)).toHaveLength(9)
    const revision = readBookPromptFamily(book, FAMILY, sol(book)).state.revision
    expect(codeOf(() => mutateBookPromptFamily(book, FAMILY, sol(book), revision, { kind: "restore", versionId: stray }))).toBe("PROMPT_VERSION_NOT_FOUND")

    const recordFile = path.join(storeDir(prompts), "selections", `${state.state !== "legacy" && state.selection.selectionId}.json`)
    const markerFile = path.join(storeDir(prompts), "namespace.json")
    const record = fs.readFileSync(recordFile, "utf8")
    const marker = fs.readFileSync(markerFile, "utf8")
    const { retainedVersionIds: _members, ...withoutMembers } = JSON.parse(record)
    fs.writeFileSync(recordFile, JSON.stringify(withoutMembers))
    expect(codeOf(() => readBookPromptNamespace(book, FAMILY, "0".repeat(64)))).toBe("PROMPT_STORE_CORRUPT")
    expect(codeOf(() => listBookPromptVersions(book, FAMILY))).toBe("PROMPT_STORE_CORRUPT")
    fs.writeFileSync(recordFile, record)
    const { legacyEvidence: _evidence, ...withoutEvidence } = JSON.parse(marker)
    fs.writeFileSync(markerFile, JSON.stringify(withoutEvidence))
    expect(codeOf(() => readBookPromptNamespace(book, FAMILY, "0".repeat(64)))).toBe("PROMPT_STORE_CORRUPT")
    expect(codeOf(() => listBookPromptVersions(book, FAMILY))).toBe("PROMPT_STORE_CORRUPT")
  })
})

describe("R5 capture over the materialized family (combined C4 target)", () => {
  const capture = (book: ReturnType<typeof legacyBook>, modelId: string) => captureBookFamilyRequests({
    roots: { book: book.prompts, prompts: book.shipped },
    basePromptModelId: BASE_MODEL,
    requests: [{ name: FAMILY, modelId, task: "page_sectioning" }, { name: `${FAMILY}_refinement`, modelId }],
    activated: [FAMILY],
    bookRootId: book.book.rootId,
    observeLegacyEvidence: bookPromptFamilyObserver(book.book),
  })

  it("serves the retained winner with the read's revision and the legacy consent tuple; siblings stay legacy", async () => {
    const fixture = legacyBook()
    materialize(fixture.book, solWinner)
    const { facts, engine } = capture(fixture, "custom:sol")
    expect(facts[0]).toMatchObject({
      state: "materialized", generation: 1, cause: "migration", evidence: { marker: "matched" },
      served: { kind: "version", legacySource: { location: "versions", variant: SOL, name: "20260101T000000000Z-003.liquid" }, contentSha256: sha("SOL v3") },
    })
    expect(facts[0]!.revision).toBe(readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book)).state.revision)
    expect(facts[0]!.consent[0]).toBe("legacy")
    expect(await engine.renderText(FAMILY, {}, { modelId: "custom:sol" })).toBe("SOL v3")
    expect(await engine.renderText(`${FAMILY}_refinement`, {}, { modelId: "custom:sol" })).toBe("OTHER FAMILY HISTORY")
  })

  it("serves a restored empty copy as present and gives a managed selection its own consent", async () => {
    const fixture = legacyBook()
    materialize(fixture.book, solWinner)
    const empty = listBookPromptVersions(fixture.book, FAMILY).find((metadata) => metadata.byteLength === 0)!
    mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book)).state.revision, { kind: "restore", versionId: empty.versionId })
    const { facts, engine } = capture(fixture, "custom:sol")
    expect(facts[0]).toMatchObject({ cause: "restore", served: { kind: "version", versionId: empty.versionId, contentSha256: sha("") } })
    expect(facts[0]!.consent[0]).toBe("book-namespace")
    expect(await engine.renderText(FAMILY, {}, { modelId: "custom:sol" })).toBe("")
  })

  it("binds the revision to the same effective model and to the inherited template", () => {
    const fixture = legacyBook()
    materialize(fixture.book, solWinner)
    const solRead = readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book))
    const lunaRead = readBookPromptFamily(fixture.book, FAMILY, luna(fixture.book))
    expect(lunaRead.state.revision).not.toBe(solRead.state.revision)
    // A Sol revision presented with Luna's context conflicts; the Luna read's revision publishes.
    expect(codeOf(() => mutateBookPromptFamily(fixture.book, FAMILY, luna(fixture.book), solRead.state.revision, { kind: "reset" }))).toBe("PROMPT_CONFLICT")
    const reset = mutateBookPromptFamily(fixture.book, FAMILY, luna(fixture.book), lunaRead.state.revision, { kind: "reset" })
    expect(reset.result.outcome).toBe("published")
    expect(capture(fixture, "custom:luna").facts[0]).toMatchObject({ served: { kind: "inherit" }, revision: readBookPromptFamily(fixture.book, FAMILY, luna(fixture.book)).state.revision })
    // A changed inherited template changes the revision, so an editor loaded before it conflicts.
    const loaded = readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book)).state.revision
    fs.writeFileSync(path.join(fixture.shipped, `${FAMILY}.liquid`), "SHIPPED GENERIC CHANGED")
    expect(readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book)).state.revision).not.toBe(loaded)
    expect(codeOf(() => mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), loaded, { kind: "save", content: "EDIT", savedModel: "custom:sol", shippedBase: { status: "unknown" } }))).toBe("PROMPT_CONFLICT")
  })

  it("refuses a managed change of a diverged family before publication", () => {
    const fixture = legacyBook()
    materialize(fixture.book, solWinner)
    oldSave(fixture.prompts, `${FAMILY}__${SOL}`, "OLD BUILD SOL")
    const read = readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book))
    expect(read.diverged).toBe(true)
    const before = tree(path.join(fixture.prompts, ".prompt-store"), "")
    expect(codeOf(() => mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), read.state.revision, { kind: "reset" }))).toBe("PROMPT_CONFLICT")
    expect(tree(path.join(fixture.prompts, ".prompt-store"), "")).toEqual(before)
    expect(() => capture(fixture, "custom:sol")).toThrow(expect.objectContaining({ reason: "legacy-diverged" }))
  })
})

describe("resolution of a detected divergence (F2)", () => {
  const SOL_KEY = `versions:${SOL}`
  /** A materialized family whose Sol variant an old build then saved: 9 retained members, diverged. */
  function diverged() {
    const fixture = legacyBook()
    materialize(fixture.book, solWinner)
    const members = listBookPromptVersions(fixture.book, FAMILY)
    oldSave(fixture.prompts, `${FAMILY}__${SOL}`, "OUTSIDE EDIT")
    return { ...fixture, members }
  }
  const read = (fixture: ReturnType<typeof legacyBook>) => readBookPromptFamily(fixture.book, FAMILY, sol(fixture.book))
  const captureOf = (fixture: ReturnType<typeof legacyBook>) => captureBookFamilyRequests({
    roots: { book: fixture.prompts, prompts: fixture.shipped },
    basePromptModelId: BASE_MODEL,
    requests: [{ name: FAMILY, modelId: "custom:sol", task: "page_sectioning" }],
    activated: [FAMILY],
    bookRootId: fixture.book.rootId,
    observeLegacyEvidence: bookPromptFamilyObserver(fixture.book),
  })
  const selectionFile = (fixture: ReturnType<typeof legacyBook>, id: string) => path.join(storeDir(fixture.prompts), "selections", `${id}.json`)
  const selectionIdOf = (state: ReturnType<typeof read>["state"]) => (state.state === "legacy" ? null : state.selection.selectionId)

  it("refuses runs and plain changes with the differing keys; only an explicit action resolves", () => {
    const fixture = diverged()
    const loaded = read(fixture)
    expect(loaded).toMatchObject({ diverged: true, differingKeys: [SOL_KEY] })
    const store = tree(path.join(fixture.prompts, ".prompt-store"), "")
    let refusal: unknown
    try { mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), loaded.state.revision, { kind: "reset" }) } catch (error) { refusal = error }
    expect(refusal).toBeInstanceOf(BookPromptFamilyConflictError)
    expect((refusal as BookPromptFamilyConflictError).differingKeys).toEqual([SOL_KEY])
    expect((refusal as BookPromptFamilyConflictError).conflict).toBe("diverged")
    expect(() => captureOf(fixture)).toThrow(expect.objectContaining({ reason: "legacy-diverged" }))
    expect(tree(path.join(fixture.prompts, ".prompt-store"), "")).toEqual(store)
  })

  it.each(["save", "reset", "restore-outside-edit", "restore-committed"] as const)("%s resolves in one action: every changed file retained, evidence in effect, later records reference it", (action) => {
    const fixture = diverged()
    const legacyBefore = tree(fixture.prompts)
    const loaded = read(fixture)
    const change = {
      save: { kind: "save", content: "RESOLVING SAVE", savedModel: "custom:sol", shippedBase: { status: "unknown" }, acceptLegacyChanges: true },
      reset: { kind: "reset", acceptLegacyChanges: true },
      "restore-outside-edit": { kind: "restore", legacySource: { location: "versions", variant: SOL, name: "20260601T000000000Z-001.liquid" }, acceptLegacyChanges: true },
      "restore-committed": { kind: "restore", versionId: fixture.members[0]!.versionId, acceptLegacyChanges: true },
    }[action] as Parameters<typeof mutateBookPromptFamily>[4]
    const outcome = mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), loaded.state.revision, change)
    expect(outcome.result.outcome).toBe("published")
    expect(outcome.postCommit.status).toBe("matched")
    expect(outcome.diverged).toBe(false)
    const state = outcome.state
    if (state.state === "legacy") throw new Error("not materialized")
    expect(state.generation).toBe(2)
    expect(state.legacyEvidence?.digest).toBe(loaded.evidence.digest)
    expect(state.legacyEvidenceSelectionId).toBe(state.selection.selectionId)
    // Every .liquid of the changed Sol directory, old members included (no dedup): 3 earlier + the outside edit.
    const record = JSON.parse(fs.readFileSync(selectionFile(fixture, state.selection.selectionId), "utf8"))
    expect(record.legacyEvidence.digest).toBe(loaded.evidence.digest)
    expect(record.retainedVersionIds).toHaveLength(4)
    const history = listBookPromptVersions(fixture.book, FAMILY)
    expect(history.slice(0, 9)).toEqual(fixture.members)
    expect(history.slice(9, 13).map((metadata) => metadata.versionId)).toEqual(record.retainedVersionIds)
    expect(history.slice(9, 13).every((metadata) => metadata.origin === "legacy-snapshot" && metadata.legacySource?.location === "versions")).toBe(true)
    expect(history).toHaveLength(action === "save" ? 14 : 13)
    const served = state.selected?.content ?? null
    expect(served).toBe({ save: "RESOLVING SAVE", reset: null, "restore-outside-edit": "OUTSIDE EDIT", "restore-committed": fixture.members[0] && storedVersions(fixture.prompts).find((v) => v.metadata.versionId === fixture.members[0]!.versionId)!.content }[action])
    // No longer diverged: reads and capture settle; consent is the managed selection's own (§113).
    const after = read(fixture)
    expect(after.diverged).toBe(false)
    const fact = captureOf(fixture).facts[0]!
    expect(fact.consent[0]).toBe("book-namespace")
    expect(fact.consent[1]).toBe(`${FAMILY}@${state.selection.selectionId}`)
    expect(fact.revision).toBe(after.state.revision)
    // A later plain change carries the reference from the current record; A→B→A gets fresh selections.
    const next = mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), after.state.revision, { kind: "save", content: "LATER", savedModel: "custom:sol", shippedBase: { status: "unknown" } })
    expect(next.result.outcome).toBe("published")
    const nextState = next.state.state !== "legacy" ? next.state : undefined
    expect(nextState?.selection.legacyEvidenceRef).toEqual({ selectionId: state.selection.selectionId, digest: loaded.evidence.digest })
    expect(nextState?.legacyEvidenceSelectionId).toBe(state.selection.selectionId)
    const back = mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), read(fixture).state.revision, { kind: "reset" })
    const backState = back.state.state !== "legacy" ? back.state : undefined
    expect(backState?.selection.legacyEvidenceRef).toEqual(nextState?.selection.legacyEvidenceRef)
    expect(new Set([state.selection.selectionId, nextState?.selection.selectionId, backState?.selection.selectionId]).size).toBe(3)
    // D wrote no legacy file.
    expect(tree(fixture.prompts)).toEqual(legacyBefore)
  })

  it("a resolution is never a no-op and refuses when nothing diverged any more, or a named file is absent", () => {
    const fixture = diverged()
    const loaded = read(fixture)
    const missing = { location: "versions", variant: SOL, name: "20990101T000000000Z-001.liquid" } as const
    expect(codeOf(() => mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), loaded.state.revision, { kind: "restore", legacySource: missing, acceptLegacyChanges: true }))).toBe("PROMPT_CONFLICT")
    expect(conflictOf(() => mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), loaded.state.revision, { kind: "restore", legacySource: missing, acceptLegacyChanges: true }))).toBe("target-gone")
    // The old build goes back: A→B→A of `.current`; an acceptance loaded before it now has nothing to accept.
    fs.writeFileSync(path.join(fixture.prompts, ".versions", `${FAMILY}__${SOL}`, ".current"), "20260101T000000000Z-003.liquid\n")
    fs.rmSync(path.join(fixture.prompts, ".versions", `${FAMILY}__${SOL}`, "20260601T000000000Z-001.liquid"))
    const settled = read(fixture)
    expect(settled.diverged).toBe(false)
    expect(codeOf(() => mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), settled.state.revision, { kind: "reset", acceptLegacyChanges: true }))).toBe("PROMPT_CONFLICT")
    expect(conflictOf(() => mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), settled.state.revision, { kind: "reset", acceptLegacyChanges: true }))).toBe("settled")
    // An identical Save that resolves still publishes (a plain identical Save would be a no-op).
    oldSave(fixture.prompts, `${FAMILY}__${SOL}`, "OUTSIDE EDIT")
    const current = read(fixture)
    const selectedContent = current.state.state === "materialized" ? current.state.selected?.content : undefined
    const resolved = mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), current.state.revision, { kind: "save", content: selectedContent!, savedModel: "custom:sol", shippedBase: { status: "unknown" }, acceptLegacyChanges: true })
    expect(resolved.result.outcome).toBe("published")
  })

  it("a later old write diverges from the resolution's evidence and is refused again", () => {
    const fixture = diverged()
    mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), read(fixture).state.revision, { kind: "reset", acceptLegacyChanges: true })
    oldSave(fixture.prompts, FAMILY, "SECOND OUTSIDE EDIT", "20260701T000000000Z-001")
    const again = read(fixture)
    expect(again).toMatchObject({ diverged: true, differingKeys: ["versions:"] })
    expect(() => captureOf(fixture)).toThrow(expect.objectContaining({ reason: "legacy-diverged" }))
  })

  it("never trusts a swapped carrier, a forged digest or a stray resolution record", () => {
    const fixture = diverged()
    const resolution = mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), read(fixture).state.revision, { kind: "reset", acceptLegacyChanges: true })
    const carrierId = selectionIdOf(resolution.state)!
    const later = mutateBookPromptFamily(fixture.book, FAMILY, sol(fixture.book), read(fixture).state.revision, { kind: "save", content: "LATER", savedModel: "custom:sol", shippedBase: { status: "unknown" } })
    const laterId = selectionIdOf(later.state)!
    const carrierFile = selectionFile(fixture, carrierId)
    const carrier = fs.readFileSync(carrierFile, "utf8")
    const bound = "0".repeat(64)

    // A stray resolution record nobody references is never authority, never history.
    const strayId = crypto.randomUUID()
    fs.writeFileSync(selectionFile(fixture, strayId), JSON.stringify({ ...JSON.parse(carrier), selectionId: strayId }))
    expect(readBookPromptNamespace(fixture.book, FAMILY, bound)).toMatchObject({ legacyEvidenceSelectionId: carrierId })
    expect(listBookPromptVersions(fixture.book, FAMILY)).toHaveLength(14)

    // Forged: entries changed with a self-consistent digest in both the carrier and the reference.
    const forged = JSON.parse(carrier)
    forged.legacyEvidence.entries = forged.legacyEvidence.entries.filter((entry: { location: string }) => entry.location !== "flat")
    fs.writeFileSync(carrierFile, JSON.stringify(forged))
    expect(codeOf(() => readBookPromptNamespace(fixture.book, FAMILY, bound))).toBe("PROMPT_STORE_CORRUPT")
    const laterFile = selectionFile(fixture, laterId)
    const laterRecord = fs.readFileSync(laterFile, "utf8")
    forged.legacyEvidence.digest = sha(forged.legacyEvidence.digest)
    fs.writeFileSync(carrierFile, JSON.stringify(forged))
    fs.writeFileSync(laterFile, JSON.stringify({ ...JSON.parse(laterRecord), legacyEvidenceRef: { selectionId: carrierId, digest: forged.legacyEvidence.digest } }))
    expect(codeOf(() => readBookPromptNamespace(fixture.book, FAMILY, bound))).toBe("PROMPT_STORE_CORRUPT")
    fs.writeFileSync(carrierFile, carrier)
    fs.writeFileSync(laterFile, laterRecord)

    // Swapped: the reference names the stray copy (same evidence, not on the chain).
    fs.writeFileSync(laterFile, JSON.stringify({ ...JSON.parse(laterRecord), legacyEvidenceRef: { selectionId: strayId, digest: JSON.parse(carrier).legacyEvidence.digest } }))
    expect(codeOf(() => listBookPromptVersions(fixture.book, FAMILY))).toBe("PROMPT_STORE_CORRUPT")
    fs.writeFileSync(laterFile, laterRecord)
    // A forgotten reference loses nothing silently: the state then falls back to the marker and diverges, never settles.
    const { legacyEvidenceRef: _ref, ...withoutRef } = JSON.parse(laterRecord)
    fs.writeFileSync(laterFile, JSON.stringify(withoutRef))
    expect(read(fixture).diverged).toBe(true)
    fs.writeFileSync(laterFile, laterRecord)
    expect(read(fixture).diverged).toBe(false)
  })

  it("applies the pointer guard and the same-call observation to a resolution", () => {
    const before = diverged()
    const pointer = path.join(storeDir(before.prompts), "current.json")
    const pointerBytes = fs.readFileSync(pointer, "utf8")
    const open = fs.openSync.bind(fs)
    let injected = false
    vi.spyOn(fs, "openSync").mockImplementation(((file: fs.PathLike, ...rest: unknown[]) => {
      if (!injected && path.basename(String(file)).startsWith("current.json.")) { injected = true; oldSave(before.prompts, FAMILY, "RACING EDIT", "20260801T000000000Z-001") }
      return (open as (...args: unknown[]) => number)(file, ...rest)
    }) as never)
    expect(codeOf(() => mutateBookPromptFamily(before.book, FAMILY, sol(before.book), read(before).state.revision, { kind: "reset", acceptLegacyChanges: true }))).toBe("PROMPT_CONFLICT")
    vi.restoreAllMocks()
    expect(injected).toBe(true)
    expect(fs.readFileSync(pointer, "utf8")).toBe(pointerBytes)
    expect(listBookPromptVersions(before.book, FAMILY)).toEqual(before.members)
    // Retry after the refusal: re-read (both edits differ now) and accept again; known published.
    const retried = mutateBookPromptFamily(before.book, FAMILY, sol(before.book), read(before).state.revision, { kind: "reset", acceptLegacyChanges: true })
    expect(retried.result.outcome).toBe("published")
    expect(read(before).diverged).toBe(false)

    const after = diverged()
    const rename = fs.renameSync.bind(fs)
    vi.spyOn(fs, "renameSync").mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (path.basename(String(from)).startsWith("current.json.")) oldSave(after.prompts, FAMILY, "AFTER GUARD", "20260901T000000000Z-001")
      return rename(from, to)
    }) as never)
    const loaded = read(after).state.revision
    const committed = mutateBookPromptFamily(after.book, FAMILY, sol(after.book), loaded, { kind: "reset", acceptLegacyChanges: true })
    vi.restoreAllMocks()
    // Known and committed, never reported as no-write; the racing edit is a new divergence.
    expect(committed.result.outcome).toBe("published")
    expect(committed.postCommit.status).toBe("diverged")
    expect(read(after)).toMatchObject({ diverged: true, differingKeys: ["versions:"] })
    expect(codeOf(() => mutateBookPromptFamily(after.book, FAMILY, sol(after.book), loaded, { kind: "reset", acceptLegacyChanges: true }))).toBe("PROMPT_CONFLICT")
  })
})

describe("scoped failure type", () => {
  it("carries the family, reason and a relative location only", () => {
    const error = new BookPromptFamilyUnavailableError(FAMILY, "unsafe-location", "x.liquid")
    expect(error.message).not.toContain(os.tmpdir())
  })
})
