import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ADT_IMPORT_CURRENT_FILE, configHash, createBookStorage, ExtractionAdmissionError, readConfigText, SECTIONING_JOURNAL, type Storage } from "@adt/storage"
import { SourceAssessment } from "@adt/types"
import { runAssessSource } from "../assess-source.js"
import { sourceProblemCounts } from "../source-assessment.js"
import { reassessSourceBook, SourceAssessmentNotApplicableError } from "../source-reassess.js"

const TEXT = "A page whose text layer is long enough to count as one."
const page = (pageId: string, pageNumber: number) => ({
  pageId, pageNumber, text: TEXT,
  pageImage: { imageId: `${pageId}_page`, pageId, buffer: Buffer.from(`render-${pageId}`), format: "png" as const, hash: `render-${pageId}`, width: 1200, height: 1600 },
  images: [],
})

let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-assess-source-")) })
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

function seed(label: string, build: (db: Storage) => void = () => {}) {
  const db = createBookStorage(label, root)
  try { build(db) } finally { db.close() }
}
function versions(label: string): SourceAssessment[] {
  const db = createBookStorage(label, root)
  try { return db.getAllNodeVersions("source-assessment", "book").map((row) => SourceAssessment.parse(row.data)) } finally { db.close() }
}
function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const entry of fs.readdirSync(dir, { recursive: true }) as string[]) {
    const file = path.join(dir, entry)
    files[entry] = fs.statSync(file).isFile() ? createHash("sha256").update(fs.readFileSync(file)).digest("hex") : "dir"
  }
  return files
}
const run = (...args: string[]) => {
  let out = ""
  const code = runAssessSource([root, ...args], (text) => { out += text })
  return { code, out }
}

describe("pnpm pipeline assess-source (SPEC-0021 PR 6)", () => {
  it("appends a reassess version built from what the book stores, each time it runs", () => {
    seed("book", (db) => { db.putExtractedPage(page("pg001", 1)); db.putExtractedPage(page("pg002", 2)) })

    const first = run("--label", "book")
    expect(first.code).toBe(0)
    const [v1] = versions("book")
    expect(v1).toMatchObject({ trigger: "reassess", summary: { pageCount: 2 } })
    const problems = sourceProblemCounts(v1.findings)
    expect(first.out).toContain(`book: wrote source assessment version 1 (reassess) · readiness ${v1.summary.readiness} · problems: ${problems.critical} critical, ${problems.warning} warning, ${problems.info} info`)
    // Assessed without signals: the line says so, as extract-report does.
    expect(first.out).toContain(` · Not fully assessed on ${v1.summary.incompletePages} page(s)`)
    expect(first.out).toContain(`Run \`pnpm pipeline extract-report ${root} --label book\` for the findings.`)

    expect(run("--label", "book").code).toBe(0)
    expect(versions("book").map((version) => version.trigger)).toEqual(["reassess", "reassess"])
  })

  it("AC-18: a complex page is reported as information, and the line still says the book was not fully assessed", () => {
    seed("book", (db) => {
      db.putExtractedPage(page("pg001", 1)); db.putExtractedPage(page("pg002", 2))
      db.putNodeData("extraction-debug", "pg001", { pageId: "pg001", totalVectorShapes: 2000, totalImageShapes: 0, groups: [] })
    })

    const { code, out } = run("--label", "book")
    expect(code).toBe(0)
    const [written] = versions("book")
    expect(written.findings.find((item) => item.kind === "shape-flood")).toMatchObject({ severity: "info", pageIds: ["pg001"], params: { shapes: 2000, rasters: 0 } })
    // Complexity alone does not lower readiness, and it does not turn partial coverage into complete.
    expect(written.summary).toMatchObject({ readiness: "ready", coverage: "partial", incompletePages: 2 })
    expect(out).toContain("readiness ready · problems: 0 critical, 0 warning, 1 info · Not fully assessed on 2 page(s)")
  })

  it("AC-35: an imported ADT book is never assessed", () => {
    seed("imported", (db) => db.putExtractedPage(page("pg001", 1)))
    fs.writeFileSync(path.join(root, "imported", ADT_IMPORT_CURRENT_FILE), JSON.stringify({ revisionId: "r1" }))
    // A journal recovery would remove: the book is refused before recovery runs.
    fs.writeFileSync(path.join(root, "imported", SECTIONING_JOURNAL), JSON.stringify({
      version: 1, oldHash: configHash(readConfigText(path.join(root, "imported"))), newHash: "b".repeat(64), newMode: "page", affectedSteps: [], previousStepRuns: [],
    }))
    const before = snapshot(path.join(root, "imported"))

    const { code, out } = run("--label", "imported")
    expect(code).toBe(1)
    expect(out).toBe("imported: not assessed: This book's working source is not a PDF, so it has no source assessment.\n")
    expect(snapshot(path.join(root, "imported"))).toEqual(before)
    fs.rmSync(path.join(root, "imported", SECTIONING_JOURNAL))
    expect(versions("imported")).toEqual([])

    // The Reassess the API route and this command share refuses it on its own as well.
    const db = createBookStorage("imported", root)
    try {
      expect(() => reassessSourceBook(db, "imported", root)).toThrow(SourceAssessmentNotApplicableError)
    } finally { db.close() }
    expect(versions("imported")).toEqual([])
  })

  it("refuses a book without pages or without a database, and creates nothing", () => {
    seed("empty")
    expect(run("--label", "empty")).toEqual({ code: 1, out: `empty: not assessed: ${new ExtractionAdmissionError("EXTRACTION_INCOMPLETE").message}\n` })
    expect(versions("empty")).toEqual([])

    fs.mkdirSync(path.join(root, "fresh"))
    const { code, out } = run("--label", "fresh")
    expect(code).toBe(1)
    // Not the extraction error's own text, which speaks of retained partial data.
    expect(out).toBe("fresh: not assessed: the book has not been extracted yet; run Extract first\n")
    expect(fs.readdirSync(path.join(root, "fresh"))).toEqual([])

    expect(run("--label", "missing")).toEqual({ code: 1, out: `missing: not assessed: no book named missing under ${root}\n` })
    expect(fs.existsSync(path.join(root, "missing"))).toBe(false)
  })

  it("finishes an interrupted Sectioning change before it assesses, as a pipeline run does", () => {
    seed("journal", (db) => db.putExtractedPage(page("pg001", 1)))
    const bookDir = path.join(root, "journal")
    const journal = path.join(bookDir, SECTIONING_JOURNAL)
    // A change whose configuration was never written: recovery removes its journal.
    fs.writeFileSync(journal, JSON.stringify({
      version: 1, oldHash: configHash(readConfigText(bookDir)), newHash: "b".repeat(64), newMode: "page", affectedSteps: [], previousStepRuns: [],
    }))
    expect(run("--label", "journal").code).toBe(0)
    expect(fs.existsSync(journal)).toBe(false)
    expect(versions("journal")).toHaveLength(1)

    // A journal recovery cannot read stops it before anything is written.
    fs.writeFileSync(journal, "{}")
    expect(run("--label", "journal")).toEqual({ code: 1, out: expect.stringMatching(/^journal: not assessed: BOOK_BUSY: The saved Sectioning transition is invalid/) })
    expect(fs.readFileSync(journal, "utf8")).toBe("{}")
    // The book opens again once the journal is dealt with; it holds the first version only.
    fs.rmSync(journal)
    expect(versions("journal")).toHaveLength(1)
  })

  it("checks its arguments", () => {
    expect(() => run()).toThrow("assess-source needs --label <label>")
    expect(() => run("--label")).toThrow("--label needs a value")
    expect(() => run("--label", "../outside")).toThrow()
    expect(() => run("--label", "book", "--json")).toThrow("Unknown assess-source option: --json")
  })
})
