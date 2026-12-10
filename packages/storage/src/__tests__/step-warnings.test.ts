import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import sqlite from "node-sqlite3-wasm"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { SCHEMA_VERSION, type StepWarning } from "@adt/types"
import { createBookStorage } from "../book-storage.js"
import { readBookContentIdentity } from "../book-content-identity.js"
import { mergeStepCompletion, type StoredCompletion } from "../step-warnings.js"

let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-step-warnings-")) })
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const unchanged: StepWarning = { kind: "pages-unchanged", pages: [{ pageId: "pg002", error: "HTTP 500" }] }
const skipped: StepWarning = { kind: "pages-skipped", count: 2 }
type Storage = ReturnType<typeof createBookStorage>
const runOf = (storage: Storage, step: string) => storage.getStepRuns().find((row) => row.step === step)
const dbPath = () => path.join(root, "book", "book.db")

/**
 * An app that predates `step_runs.warnings`: the statements are copied verbatim
 * from develop's `markStepStarted`, `markStepCompleted`, `markStepSkipped` and
 * `recordStepError` as v0.11.0 ships them (before SPEC-0021's column). The completion time is passed in so it
 * never collides with this app's stamp.
 */
function olderApp() {
  const db = new sqlite.Database(dbPath())
  const at = "2026-11-20T00:00:00.000Z"
  return {
    markStepStarted(step: string) {
      db.run(
        `INSERT INTO step_runs (step, status, started_at) VALUES (?, 'running', ?)
         ON CONFLICT (step) DO UPDATE SET status='running', started_at=excluded.started_at, completed_at=NULL, error=NULL, message=NULL`,
        [step, at]
      )
    },
    markStepCompleted(step: string, message?: string) {
      if (message !== undefined) {
        db.run(
          `INSERT INTO step_runs (step, status, completed_at, message) VALUES (?, 'done', ?, ?)
           ON CONFLICT (step) DO UPDATE SET status='done', completed_at=excluded.completed_at, message=excluded.message`,
          [step, at, message]
        )
        return
      }
      db.run(
        `INSERT INTO step_runs (step, status, completed_at) VALUES (?, 'done', ?)
         ON CONFLICT (step) DO UPDATE SET status='done', completed_at=excluded.completed_at`,
        [step, at]
      )
    },
    markStepSkipped(step: string, message?: string) {
      db.run(
        `INSERT INTO step_runs (step, status, completed_at, message) VALUES (?, 'skipped', ?, ?)
         ON CONFLICT (step) DO UPDATE SET status='skipped', completed_at=excluded.completed_at, message=excluded.message`,
        [step, at, message ?? null]
      )
    },
    recordStepError(step: string, error: string) {
      db.run(
        `INSERT INTO step_runs (step, status, error) VALUES (?, 'error', ?)
         ON CONFLICT (step) DO UPDATE SET status='error', error=excluded.error`,
        [step, error]
      )
    },
    close: () => db.close(),
  }
}
type OlderApp = ReturnType<typeof olderApp>

/** Write with this app, then with the older app, then reopen with this app. */
function roundTrip(thisApp: (storage: Storage) => void, older: (app: OlderApp) => void): Storage {
  const storage = createBookStorage("book", root)
  thisApp(storage)
  storage.close()
  return afterOlderApp(older)
}

/** The older app writes to the book as it stands, then this app reopens it. */
function afterOlderApp(older: (app: OlderApp) => void): Storage {
  const app = olderApp()
  older(app)
  app.close()
  return createBookStorage("book", root)
}

describe("step warnings in step_runs (SPEC-0021 §Step warnings)", () => {
  it("AC-25: step warnings are persisted typed, returned for done steps and cleared on restart", () => {
    const storage = createBookStorage("book", root)
    try {
      storage.markStepStarted("image-segmentation")
      storage.markStepCompleted("image-segmentation", "Completed with 1 page(s) kept…", [unchanged])
      expect(runOf(storage, "image-segmentation")).toMatchObject({
        status: "done", warnings: [unchanged], warningSource: "recorded",
      })

      // Starting, skipping or failing the step again clears them; a running, skipped or failed step returns none.
      storage.markStepStarted("image-segmentation")
      expect(runOf(storage, "image-segmentation")).toMatchObject({ warnings: null, warningSource: null })
      for (const end of [
        () => storage.markStepSkipped("image-segmentation"),
        () => storage.recordStepError("image-segmentation", "boom"),
      ]) {
        storage.markStepCompleted("image-segmentation", "note", [unchanged])
        end()
        expect(runOf(storage, "image-segmentation")).toMatchObject({ warnings: null, warningSource: null })
      }
    } finally {
      storage.close()
    }
  })

  it("AC-25: a clean completion is recorded with an empty envelope, no warnings and no message", () => {
    const storage = createBookStorage("book", root)
    try {
      storage.markStepStarted("glossary")
      storage.updateStepMessage("glossary", "12/12")
      storage.markStepCompleted("glossary", "old note", [skipped])
      storage.markStepCompleted("glossary")
      expect(runOf(storage, "glossary")).toMatchObject({ status: "done", message: null, warnings: null, warningSource: "recorded" })
    } finally {
      storage.close()
    }
    const raw = new sqlite.Database(dbPath())
    try {
      const [row] = raw.all("SELECT completed_at, warnings FROM step_runs WHERE step = 'glossary'") as Array<{ completed_at: string; warnings: string }>
      expect(JSON.parse(row.warnings)).toEqual({ completedAt: row.completed_at, items: [] })
    } finally {
      raw.close()
    }
  })

  it("AC-25: the derived source-assessment warning is never persisted", () => {
    const storage = createBookStorage("book", root)
    try {
      storage.markStepCompleted("extract", "note", [{ kind: "source-assessment", warning: 2, critical: 0, incompletePages: 0 }, skipped])
      expect(runOf(storage, "extract")?.warnings).toEqual([skipped])
    } finally {
      storage.close()
    }
  })

  it("AC-27(a): a book without the column opens and gains it with SCHEMA_VERSION unchanged; its done rows read as legacy", () => {
    createBookStorage("book", root).close()
    const raw = new sqlite.Database(dbPath())
    raw.exec("ALTER TABLE step_runs DROP COLUMN warnings")
    raw.run("INSERT INTO step_runs (step, status, completed_at, message) VALUES ('glossary', 'done', '2026-10-29', '13 terms')")
    raw.run("INSERT INTO step_runs (step, status, completed_at, message) VALUES ('image-filtering', 'done', '2026-10-29', 'Completed — 3 page(s) skipped')")
    raw.close()

    const storage = createBookStorage("book", root)
    try {
      expect(runOf(storage, "glossary")).toMatchObject({ status: "done", message: "13 terms", warnings: null, warningSource: "legacy" })
      expect(runOf(storage, "image-filtering")).toMatchObject({
        warnings: [{ kind: "pages-skipped", count: 3 }], warningSource: "legacy",
      })
    } finally {
      storage.close()
    }
    const check = new sqlite.Database(dbPath())
    try {
      expect(check.all("SELECT version FROM schema_version WHERE id = 1")).toEqual([{ version: SCHEMA_VERSION }])
      expect((check.all("PRAGMA table_info(step_runs)") as Array<{ name: string }>).map((c) => c.name)).toContain("warnings")
    } finally {
      check.close()
    }
  })

  it("AC-27(b): an older start then a clean older complete never revive this app's warnings", () => {
    const storage = roundTrip(
      (s) => s.markStepCompleted("image-cropping", "note", [unchanged]),
      (older) => { older.markStepStarted("image-cropping"); older.markStepCompleted("image-cropping") },
    )
    try {
      expect(runOf(storage, "image-cropping")).toMatchObject({ status: "done", warnings: null, warningSource: "legacy" })
    } finally {
      storage.close()
    }
  })

  it("AC-27(b): a new skip recorded by an older app adapts to pages-skipped, and the stale envelope stays dead", () => {
    const storage = roundTrip(
      (s) => s.markStepCompleted("image-cropping", "note", [unchanged]),
      (older) => { older.markStepStarted("image-cropping"); older.markStepCompleted("image-cropping", "Completed — 3 page(s) skipped") },
    )
    try {
      expect(runOf(storage, "image-cropping")).toMatchObject({
        warnings: [{ kind: "pages-skipped", count: 3 }], warningSource: "legacy",
      })
    } finally {
      storage.close()
    }
  })

  it("AC-27(b): only the exact legacy skip literal adapts", () => {
    const tooLarge = `Completed — 1${"0".repeat(400)} page(s) skipped`
    createBookStorage("book", root).close()
    for (const message of ["Completed — 0 page(s) skipped", "Note: Completed — 3 page(s) skipped", "13 headings", tooLarge]) {
      const storage = afterOlderApp((older) => older.markStepCompleted("glossary", message))
      try {
        expect(runOf(storage, "glossary")).toMatchObject({ warnings: null, warningSource: "legacy" })
      } finally {
        storage.close()
      }
    }
  })

  it("AC-27(b): after this app records a skip, an older complete without a message revives nothing", () => {
    const storage = roundTrip(
      (s) => s.markStepCompleted("image-filtering", "Completed with 2 page(s) skipped.", [skipped]),
      (older) => older.markStepCompleted("image-filtering"),
    )
    try {
      expect(runOf(storage, "image-filtering")).toMatchObject({ warnings: null, warningSource: "legacy" })
    } finally {
      storage.close()
    }
  })

  it("AC-27(c): an older error or skip leaves the step failed or skipped with no warnings", () => {
    for (const older of [
      (app: OlderApp) => app.recordStepError("image-cropping", "boom"),
      (app: OlderApp) => app.markStepSkipped("image-cropping"),
    ]) {
      fs.rmSync(path.join(root, "book"), { recursive: true, force: true })
      const storage = roundTrip((s) => s.markStepCompleted("image-cropping", "note", [unchanged]), older)
      try {
        const run = runOf(storage, "image-cropping")
        expect(run?.status).not.toBe("done")
        expect(run).toMatchObject({ warnings: null, warningSource: null })
      } finally {
        storage.close()
      }
    }
  })

  it("AC-27(d): unknown and malformed elements stay visible as unrecognized next to the known ones", () => {
    const storage = createBookStorage("book", root)
    storage.markStepCompleted("glossary")
    storage.markStepCompleted("toc-generation")
    storage.close()
    const raw = new sqlite.Database(dbPath())
    const [{ completed_at }] = raw.all("SELECT completed_at FROM step_runs WHERE step = 'glossary'") as Array<{ completed_at: string }>
    raw.run("UPDATE step_runs SET warnings = ? WHERE step = 'glossary'", [
      JSON.stringify({ completedAt: completed_at, items: [skipped, { kind: "from-a-newer-app" }, { kind: "pages-skipped", count: -1 }] }),
    ])
    raw.run("UPDATE step_runs SET warnings = 'not json' WHERE step = 'toc-generation'")
    raw.close()

    const reopened = createBookStorage("book", root)
    try {
      expect(runOf(reopened, "glossary")).toMatchObject({
        warnings: [skipped, { kind: "unrecognized", count: 2 }], warningSource: "recorded",
      })
      expect(runOf(reopened, "toc-generation")?.warnings).toEqual([{ kind: "unrecognized", count: 1 }])
    } finally {
      reopened.close()
    }
  })

  it("AC-27(d): an envelope that is JSON but not an envelope reads as unrecognized, unless its stamp is another completion's", () => {
    const steps = ["glossary", "toc-generation", "text-catalog", "book-summary", "image-captioning"]
    const storage = createBookStorage("book", root)
    for (const step of steps) storage.markStepCompleted(step, "Completed — 3 page(s) skipped")
    storage.close()
    const raw = new sqlite.Database(dbPath())
    const stampOf = (step: string) =>
      (raw.all("SELECT completed_at FROM step_runs WHERE step = ?", [step]) as Array<{ completed_at: string }>)[0].completed_at
    const store = (step: string, value: unknown) => raw.run("UPDATE step_runs SET warnings = ? WHERE step = ?", [JSON.stringify(value), step])
    // This completion's stamp, but `items` is not an array.
    store("glossary", { completedAt: stampOf("glossary"), items: { kind: "pages-skipped", count: 2 } })
    // No stamp to read at all.
    store("toc-generation", [skipped])
    store("text-catalog", null)
    store("book-summary", { items: [skipped] })
    // Another completion's stamp: stale, whatever its shape. Only the message is adapted.
    store("image-captioning", { completedAt: "2026-11-20T00:00:00.000Z", items: { kind: "pages-skipped", count: 2 } })
    raw.close()

    const reopened = createBookStorage("book", root)
    try {
      for (const step of ["glossary", "toc-generation", "text-catalog", "book-summary"]) {
        expect(runOf(reopened, step), step).toMatchObject({ warnings: [{ kind: "unrecognized", count: 1 }], warningSource: "recorded" })
      }
      expect(runOf(reopened, "image-captioning")).toMatchObject({ warnings: [{ kind: "pages-skipped", count: 3 }], warningSource: "legacy" })
    } finally {
      reopened.close()
    }
  })

  it("AC-25: starting a step empties the stored warnings, not only the ones returned", () => {
    const storage = createBookStorage("book", root)
    storage.markStepCompleted("image-segmentation", "note", [unchanged])
    storage.markStepStarted("image-segmentation")
    storage.close()
    const raw = new sqlite.Database(dbPath())
    try {
      expect(raw.all("SELECT status, warnings FROM step_runs WHERE step = 'image-segmentation'")).toEqual([{ status: "running", warnings: null }])
    } finally {
      raw.close()
    }
  })

  const RELEASED_UNREADABLE = "SECTIONING_INPUT_UNREADABLE: pg004, pg007; total=2"
  const OWN_UNREADABLE = `Completed with unreadable sectioning input. ${RELEASED_UNREADABLE}`
  const unreadable: StepWarning = { kind: "sectioning-unreadable", pageIds: ["pg004", "pg007"], total: 2 }

  it("AC-27(a): the released unreadable-input text on a done page-sectioning row reads as sectioning-unreadable", () => {
    const twenty = Array.from({ length: 20 }, (_, i) => `pg${String(i + 1).padStart(3, "0")}`)
    const storage = roundTrip(() => {}, (older) => older.markStepCompleted("page-sectioning", RELEASED_UNREADABLE))
    try {
      expect(runOf(storage, "page-sectioning")).toMatchObject({ status: "done", message: RELEASED_UNREADABLE, warnings: [unreadable], warningSource: "legacy" })
    } finally {
      storage.close()
    }
    fs.rmSync(path.join(root, "book"), { recursive: true, force: true })
    const capped = roundTrip(() => {}, (older) => older.markStepCompleted("page-sectioning", `SECTIONING_INPUT_UNREADABLE: ${twenty.join(", ")}; total=23`))
    try {
      expect(runOf(capped, "page-sectioning")).toMatchObject({
        warnings: [{ kind: "sectioning-unreadable", pageIds: twenty, total: 23 }], warningSource: "legacy",
      })
    } finally {
      capped.close()
    }
  })

  it("AC-27(a): the unreadable-input text adapts to nothing outside its bounds", () => {
    const ids = (count: number) => Array.from({ length: count }, (_, i) => `pg${String(i + 1).padStart(3, "0")}`).join(", ")
    const refused: Array<[step: string, message: string]> = [
      ["image-filtering", RELEASED_UNREADABLE],
      ["page-sectioning", `SECTIONING_INPUT_UNREADABLE: ${ids(21)}; total=21`],
      ["page-sectioning", "SECTIONING_INPUT_UNREADABLE: pg004, , pg007; total=3"],
      ["page-sectioning", "SECTIONING_INPUT_UNREADABLE: pg004,pg007; total=2"],
      ["page-sectioning", "SECTIONING_INPUT_UNREADABLE: pg004 pg007; total=2"],
      ["page-sectioning", "SECTIONING_INPUT_UNREADABLE: pg004; pg007; total=2"],
      ["page-sectioning", "SECTIONING_INPUT_UNREADABLE: pg004, pg007; total=0"],
      ["page-sectioning", "SECTIONING_INPUT_UNREADABLE: pg004, pg007; total=1"],
      ["page-sectioning", `Note: ${RELEASED_UNREADABLE}`],
      ["page-sectioning", `${RELEASED_UNREADABLE}.`],
      ["page-sectioning", `${RELEASED_UNREADABLE}\nmore`],
    ]
    // One book for every case: each older completion replaces the row before it.
    // A new book per case made this the slowest test here, and it timed out under load.
    createBookStorage("book", root).close()
    for (const [step, message] of refused) {
      const storage = afterOlderApp((older) => older.markStepCompleted(step, message))
      try {
        expect(runOf(storage, step), message).toMatchObject({ status: "done", message, warnings: null, warningSource: "legacy" })
      } finally {
        storage.close()
      }
    }
  })

  it("AC-27(b): after this app records sectioning-unreadable, an older complete without a message revives nothing", () => {
    const storage = roundTrip(
      (s) => s.markStepCompleted("page-sectioning", OWN_UNREADABLE, [unreadable]),
      (older) => older.markStepCompleted("page-sectioning"),
    )
    try {
      expect(runOf(storage, "page-sectioning")).toMatchObject({ status: "done", message: OWN_UNREADABLE, warnings: null, warningSource: "legacy" })
    } finally {
      storage.close()
    }
  })

  it("AC-39: this app persists sectioning-unreadable typed, next to a skip", () => {
    const storage = createBookStorage("book", root)
    try {
      storage.markStepCompleted("page-sectioning", OWN_UNREADABLE, [skipped, unreadable])
      expect(runOf(storage, "page-sectioning")).toMatchObject({ warnings: [skipped, unreadable], warningSource: "recorded" })
    } finally {
      storage.close()
    }
  })

  it("AC-39: a page-sectioning step skipped for unreadable input has no warnings and keeps its message", () => {
    const own = createBookStorage("book", root)
    try {
      own.markStepSkipped("page-sectioning", RELEASED_UNREADABLE)
      expect(runOf(own, "page-sectioning")).toMatchObject({ status: "skipped", message: RELEASED_UNREADABLE, warnings: null, warningSource: null })
    } finally {
      own.close()
    }
    fs.rmSync(path.join(root, "book"), { recursive: true, force: true })
    const upgraded = roundTrip(() => {}, (older) => older.markStepSkipped("page-sectioning", RELEASED_UNREADABLE))
    try {
      expect(runOf(upgraded, "page-sectioning")).toMatchObject({ status: "skipped", message: RELEASED_UNREADABLE, warnings: null, warningSource: null })
    } finally {
      upgraded.close()
    }
  })

  it("AC-25: the derived source-assessment-outdated warning is never persisted", () => {
    const storage = createBookStorage("book", root)
    try {
      storage.markStepCompleted("extract", undefined, [{ kind: "source-assessment-outdated" }])
      expect(runOf(storage, "extract")).toMatchObject({ warnings: null, warningSource: "recorded" })
    } finally {
      storage.close()
    }
    const raw = new sqlite.Database(dbPath())
    try {
      const [row] = raw.all("SELECT warnings FROM step_runs WHERE step = 'extract'") as Array<{ warnings: string }>
      expect(JSON.parse(row.warnings).items).toEqual([])
    } finally {
      raw.close()
    }
  })

  it("AC-25: every step_runs write of this app leaves the book's content identity alone", () => {
    const storage = createBookStorage("book", root)
    try {
      const before = readBookContentIdentity(dbPath())
      storage.markStepStarted("image-cropping")
      storage.markStepCompleted("image-cropping", "note", [unchanged])
      storage.markStepSkipped("image-cropping", "why")
      storage.recordStepError("image-cropping", "boom")
      expect(readBookContentIdentity(dbPath())).toBe(before)
      // A content write still changes it, so the equality above is not vacuous.
      storage.putNodeData("metadata", "book", { title: "Changed" })
      expect(readBookContentIdentity(dbPath())).not.toBe(before)
    } finally {
      storage.close()
    }
  })
})

describe("legacyParts on a read step (SPEC-0021 §Step warnings, AC-36)", () => {
  it("AC-36: a mixed step reads with the number of legacy parts; a recorded or legacy step has none", () => {
    const storage = createBookStorage("book", root)
    storage.markStepCompleted("image-filtering", undefined, [])
    storage.close()
    const at = "2026-12-07T00:00:00.000Z"
    const raw = new sqlite.Database(dbPath())
    raw.run("INSERT INTO step_runs (step, status, completed_at, warnings) VALUES ('image-cropping', 'done', ?, ?)", [at, JSON.stringify({ completedAt: at, items: [unchanged], legacyParts: 2 })])
    raw.run("INSERT INTO step_runs (step, status, completed_at, message) VALUES ('glossary', 'done', ?, '13 terms')", [at])
    raw.close()
    const reopened = createBookStorage("book", root)
    try {
      expect(runOf(reopened, "image-cropping")).toMatchObject({ warnings: [unchanged], warningSource: "mixed", legacyParts: 2 })
      expect(runOf(reopened, "image-filtering")).toMatchObject({ warningSource: "recorded", legacyParts: null })
      expect(runOf(reopened, "glossary")).toMatchObject({ warningSource: "legacy", legacyParts: null })
    } finally {
      reopened.close()
    }
  })
})

describe("mergeStepCompletion (SPEC-0021 §Step warnings, AC-36)", () => {
  const NOW = "2026-12-07T12:00:00.000Z"
  const render = (warnings: StepWarning[]) => (warnings.length ? `rendered ${warnings.map((w) => w.kind).join("+")}` : undefined)
  const recorded = (completedAt: string, items: unknown[], legacyParts?: number): StoredCompletion => ({
    completed_at: completedAt,
    message: null,
    warnings: JSON.stringify({ completedAt, items, ...(legacyParts ? { legacyParts } : {}) }),
  })
  const older = (message: string | null): StoredCompletion => ({ completed_at: "2026-11-20T00:00:00.000Z", message, warnings: null })
  const unchangedA: StepWarning = { kind: "pages-unchanged", pages: [{ pageId: "pg002", error: "HTTP 500" }] }
  const partA = recorded("2026-12-01T00:00:00.000Z", [unchangedA])
  const envelope = (row: StoredCompletion) => JSON.parse(row.warnings ?? "null")

  it("AC-36 (i): a legacy part's skip is combined with a recorded part's warnings", () => {
    for (const [target, part] of [[partA, older("Completed — 2 page(s) skipped")], [older("Completed — 2 page(s) skipped"), partA]]) {
      const merged = mergeStepCompletion("image-cropping", target, part, NOW, render)
      expect(merged.completed_at).toBe(NOW)
      expect(envelope(merged)).toMatchObject({ completedAt: NOW, legacyParts: 1 })
      expect(envelope(merged).items).toEqual(expect.arrayContaining([unchangedA, { kind: "pages-skipped", count: 2 }]))
      expect(envelope(merged).items).toHaveLength(2)
      expect(merged.message).toMatch(/^rendered /)
    }
  })

  it("AC-36 (ii): a legacy part with any other message adds no warning and is still counted", () => {
    const merged = mergeStepCompletion("image-cropping", partA, older("13 images"), NOW, render)
    expect(envelope(merged)).toEqual({ completedAt: NOW, items: [unchangedA], legacyParts: 1 })
    expect(merged.message).toBe("rendered pages-unchanged")
  })

  it("AC-36 (iii): on page-sectioning a legacy part's unreadable-input text is combined typed", () => {
    const merged = mergeStepCompletion("page-sectioning", partA, older("SECTIONING_INPUT_UNREADABLE: pg004, pg007; total=2"), NOW, render)
    expect(envelope(merged)).toEqual({
      completedAt: NOW,
      items: [unchangedA, { kind: "sectioning-unreadable", pageIds: ["pg004", "pg007"], total: 2 }],
      legacyParts: 1,
    })
    // The same text on another step is not adapted.
    expect(envelope(mergeStepCompletion("image-cropping", partA, older("SECTIONING_INPUT_UNREADABLE: pg004, pg007; total=2"), NOW, render)).items).toEqual([unchangedA])
  })

  it("AC-36: clean legacy parts and clean recorded parts give an empty envelope that still counts the legacy parts", () => {
    const first = mergeStepCompletion("image-cropping", recorded("2026-12-01T00:00:00.000Z", []), older(null), NOW, render)
    expect(envelope(first)).toEqual({ completedAt: NOW, items: [], legacyParts: 1 })
    expect(first.message).toBeNull()
    // A third part, legacy too: the count accumulates, and a recorded part after it keeps it.
    const second = mergeStepCompletion("image-cropping", first, older("13 images"), "2026-12-07T12:00:01.000Z", render)
    expect(envelope(second)).toEqual({ completedAt: "2026-12-07T12:00:01.000Z", items: [], legacyParts: 2 })
    const third = mergeStepCompletion("image-cropping", second, recorded("2026-12-02T00:00:00.000Z", []), "2026-12-07T12:00:02.000Z", render)
    expect(envelope(third)).toEqual({ completedAt: "2026-12-07T12:00:02.000Z", items: [], legacyParts: 2 })
  })

  it("AC-36: recorded parts alone stay recorded, with no legacyParts", () => {
    expect(mergeStepCompletion("image-cropping", undefined, partA, NOW, render)).toBe(partA)
    const merged = mergeStepCompletion("image-cropping", recorded("2026-12-02T00:00:00.000Z", [{ kind: "pages-skipped", count: 1 }]), partA, NOW, render)
    expect(envelope(merged)).toEqual({ completedAt: NOW, items: [{ kind: "pages-skipped", count: 1 }, unchangedA] })
  })
})
