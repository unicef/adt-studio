import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createBookStorage, type Storage } from "@adt/storage"
import { pageEvidenceHashes } from "@adt/pipeline"
import { readSourceAssessment } from "./source-assessment.js"
import { getBook, listBooks } from "./book-service.js"
import { extractedPage, sourcePageId, writeAssessment, putSourcePage } from "./__tests__/source-assessment-fixtures.js"

// Counts the comparisons the read makes. A writer inside `@adt/pipeline` calls the
// function directly, so the fixture's own use of it is not counted.
vi.mock("@adt/pipeline", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@adt/pipeline")>()
  return { ...actual, pageEvidenceHashes: vi.fn(actual.pageEvidenceHashes) }
})

describe("the freshness of a source assessment is compared once per state of the book (SPEC-0021, OQ11)", () => {
  let booksDir: string
  const comparisons = () => vi.mocked(pageEvidenceHashes).mock.calls.length

  beforeEach(() => {
    booksDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-source-assessment-read-"))
    vi.mocked(pageEvidenceHashes).mockClear()
  })
  afterEach(() => fs.rmSync(booksDir, { recursive: true, force: true }))

  const withStorage = <T,>(label: string, run: (storage: Storage) => T): T => {
    const storage = createBookStorage(label, booksDir)
    try { return run(storage) } finally { storage.close() }
  }
  const seed = (label: string) => withStorage(label, (storage) => {
    for (const page of [1, 2, 3]) putSourcePage(storage, extractedPage(page))
    return writeAssessment(storage)
  })
  /** Every read opens the book again, as each request does. */
  const freshness = (label: string) => withStorage(label, (storage) => readSourceAssessment(storage).freshness)

  it("compares the fingerprints on the first read and not again while the book is unchanged", () => {
    seed("book")
    expect(comparisons()).toBe(0)

    expect([freshness("book"), freshness("book"), freshness("book")]).toEqual(["current", "current", "current"])
    expect(comparisons()).toBe(1)
  })

  it("compares again after every write to the book, whatever was written", () => {
    seed("book")
    expect(freshness("book")).toBe("current")
    expect(comparisons()).toBe(1)

    // A write that does not touch what extraction stored: compared again, still current.
    withStorage("book", (storage) => storage.putNodeData("image-filtering", sourcePageId(1), { images: [] }))
    expect([freshness("book"), freshness("book")]).toEqual(["current", "current"])
    expect(comparisons()).toBe(2)

    // A page extracted again with another text: the remembered answer is not served.
    withStorage("book", (storage) => putSourcePage(storage, extractedPage(2, "Another text layer than the one that was assessed.")))
    expect([freshness("book"), freshness("book")]).toEqual(["pages-changed", "pages-changed"])
    expect(comparisons()).toBe(3)

    // A page removed.
    withStorage("book", (storage) => storage.deletePage(sourcePageId(3)))
    expect(freshness("book")).toBe("pages-changed")
    expect(comparisons()).toBe(4)

    // A new version built from the pages now stored.
    withStorage("book", (storage) => writeAssessment(storage))
    expect([freshness("book"), freshness("book")]).toEqual(["current", "current"])
    expect(comparisons()).toBe(5)
  })

  it("remembers each book on its own", () => {
    seed("first")
    seed("second")
    expect([freshness("first"), freshness("second"), freshness("first"), freshness("second")]).toEqual(["current", "current", "current", "current"])
    expect(comparisons()).toBe(2)

    withStorage("second", (storage) => storage.deletePage(sourcePageId(1)))
    expect([freshness("first"), freshness("second")]).toEqual(["current", "pages-changed"])
    expect(comparisons()).toBe(3)
  })

  it("the books list never compares: it carries the grade only once a read of the book has compared", () => {
    const configPath = path.join(booksDir, "global-config.yaml")
    fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\n")
    const { assessment } = seed("book")
    fs.writeFileSync(path.join(booksDir, "book", "book.pdf"), "%PDF-1.7")
    const grade = { readiness: assessment.summary.readiness, coverage: assessment.summary.coverage }
    const listed = () => listBooks(booksDir, configPath).find((book) => book.label === "book")!

    // Straight after a start nothing is remembered: the list answers without the grade.
    expect(listed()).not.toHaveProperty("sourceReadiness")
    expect(listed()).toMatchObject({ pageCount: 3 })
    expect(comparisons()).toBe(0)

    // Any read of the book compares once (here the assessment's own); the list then serves that answer.
    expect(freshness("book")).toBe("current")
    expect(comparisons()).toBe(1)
    expect(listed().sourceReadiness).toEqual(grade)
    // Opening the book serves it too, and the list still does afterwards.
    expect(getBook("book", booksDir, configPath).sourceReadiness).toEqual(grade)
    expect(listed().sourceReadiness).toEqual(grade)
    expect(comparisons()).toBe(1)

    // After a write the remembered answer no longer applies, and the list does not compare.
    withStorage("book", (storage) => storage.deletePage(sourcePageId(3)))
    expect(listed()).not.toHaveProperty("sourceReadiness")
    expect(comparisons()).toBe(1)
    expect(getBook("book", booksDir, configPath)).not.toHaveProperty("sourceReadiness")
    expect(comparisons()).toBe(2)
    expect(listed()).not.toHaveProperty("sourceReadiness")
    expect(comparisons()).toBe(2)
  })

  it("does not serve the answer of a book that was replaced under the same label", () => {
    seed("book")
    expect(freshness("book")).toBe("current")

    fs.rmSync(path.join(booksDir, "book"), { recursive: true, force: true })
    const replaced = seed("book")
    withStorage("book", (storage) => storage.deletePage(sourcePageId(2)))
    expect(withStorage("book", (storage) => readSourceAssessment(storage))).toEqual({
      version: replaced.version, assessment: replaced.assessment, freshness: "pages-changed",
    })
  })
})
