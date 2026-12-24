import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createBookStorage, openBookDb, type Storage } from "@adt/storage"
import { SourceAssessment, type BookSummary, type SourceFinding } from "@adt/types"
import { errorHandler } from "../middleware/error-handler.js"
import { getBook, listBooks } from "../services/book-service.js"
import { ADT_IMPORT_CURRENT_FILE } from "../services/adt-import/source.js"
import { extractedPage, sourcePageId, writeAssessment, putSourcePage } from "../services/__tests__/source-assessment-fixtures.js"
import { createPageRoutes } from "./pages.js"
import { createSourceAssessmentRoutes } from "./source-assessment.js"

interface PageFields {
  pageId: string
  sourceFindings?: unknown
}

describe("source assessment reads (SPEC-0021)", () => {
  let booksDir: string
  let configPath: string
  let app: Hono
  const label = "assessed-book"
  /** Written with the current rules and the downstream settings in effect (PR 4b). */
  const UP_TO_DATE = { olderRules: false, differentSettings: false }

  beforeEach(() => {
    booksDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-source-assessment-route-"))
    // An isolated global config: the reads must not fall back to the repo's own.
    configPath = path.join(booksDir, "global-config.yaml")
    fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\n")
    app = new Hono()
    app.onError(errorHandler)
    app.route("/api", createSourceAssessmentRoutes(booksDir))
    app.route("/api", createPageRoutes(booksDir, booksDir, booksDir, configPath))
  })

  afterEach(() => {
    fs.rmSync(booksDir, { recursive: true, force: true })
  })

  const withStorage = <T,>(run: (storage: Storage) => T, book = label): T => {
    const storage = createBookStorage(book, booksDir)
    try { return run(storage) } finally { storage.close() }
  }

  /** A PDF book with three stored pages; page 2 has no text layer unless `clean`. */
  function seedBook(options: { clean?: boolean; book?: string } = {}): void {
    const book = options.book ?? label
    withStorage((storage) => {
      putSourcePage(storage, extractedPage(1))
      putSourcePage(storage, options.clean ? extractedPage(2) : extractedPage(2, ""))
      putSourcePage(storage, extractedPage(3))
    }, book)
    fs.writeFileSync(path.join(booksDir, book, `${book}.pdf`), "%PDF-1.7")
  }

  const getAssessment = async (book = label) => {
    const response = await app.request(`/api/books/${book}/source-assessment`)
    return { status: response.status, body: await response.json() }
  }
  const pageList = async (): Promise<PageFields[]> => (await app.request(`/api/books/${label}/pages`)).json()
  const pageDetail = async (pageNumber: number): Promise<PageFields> =>
    (await app.request(`/api/books/${label}/pages/${sourcePageId(pageNumber)}`)).json()
  const listed = (book = label): BookSummary => listBooks(booksDir, configPath).find((item) => item.label === book)!
  /** The grade as the book's own read gives it, and the books list after it. They must agree. */
  const readiness = (book = label) => {
    const fromBook = getBook(book, booksDir, configPath).sourceReadiness
    expect(listed(book).sourceReadiness).toEqual(fromBook)
    return fromBook
  }
  const onPage = (findings: SourceFinding[], pageNumber: number) =>
    findings.filter((finding) => finding.pageIds.includes(sourcePageId(pageNumber)))

  it("AC-12: returns the latest assessment, nulls when absent, and page rollups", async () => {
    seedBook()
    expect(await getAssessment()).toEqual({ status: 200, body: { version: null, assessment: null, freshness: null, assessedWith: null } })
    for (const page of await pageList()) expect(page).not.toHaveProperty("sourceFindings")
    expect(await pageDetail(2)).not.toHaveProperty("sourceFindings")
    expect(readiness()).toBeUndefined()

    const first = withStorage((storage) => writeAssessment(storage))
    expect(await getAssessment()).toEqual({ status: 200, body: { version: first.version, assessment: first.assessment, freshness: "current", assessedWith: UP_TO_DATE } })

    // The fixture is only worth something if it has a page with a finding and one without.
    const rollups = first.assessment.pages
    expect(rollups.map((page) => page.kinds.length > 0)).toEqual([false, true, false])
    expect(await pageList()).toMatchObject(rollups.map((page) => ({
      pageId: page.pageId, sourceFindings: { kinds: page.kinds, severity: page.severity },
    })))
    expect((await pageList())[0].sourceFindings).toEqual({ kinds: [], severity: null })

    // A page's detail carries the findings that name the page, whole, and no other.
    expect((await pageDetail(2)).sourceFindings).toEqual(onPage(first.assessment.findings, 2))
    expect(onPage(first.assessment.findings, 2).length).toBeGreaterThan(0)
    expect((await pageDetail(1)).sourceFindings).toEqual([])

    expect(readiness()).toEqual({ readiness: first.assessment.summary.readiness, coverage: "complete" })

    // A later version replaces the first on every surface; the first stays in the history.
    const second = withStorage((storage) => writeAssessment(storage, { generatedAt: "2026-12-10T08:00:00.000Z", signals: null }))
    expect(second.version).toBe(first.version + 1)
    const read = await getAssessment()
    expect(read.body).toEqual({ version: second.version, assessment: second.assessment, freshness: "current", assessedWith: UP_TO_DATE })
    expect(read.body.assessment.generatedAt).toBe("2026-12-10T08:00:00.000Z")
    expect(readiness()).toEqual({ readiness: second.assessment.summary.readiness, coverage: "partial" })
    expect(withStorage((storage) => storage.getAllNodeVersions("source-assessment", "book")).map((row) => row.data))
      .toEqual([first.assessment, second.assessment])
  })

  it("answers 404 for a book that does not exist, and nulls for one that is not extracted yet", async () => {
    expect((await getAssessment("no-such-book")).status).toBe(404)

    // The wizard creates the folder and the PDF before Extract creates the database.
    fs.mkdirSync(path.join(booksDir, "new-book"))
    fs.writeFileSync(path.join(booksDir, "new-book", "new-book.pdf"), "%PDF-1.7")
    expect(await getAssessment("new-book")).toEqual({ status: 200, body: { version: null, assessment: null, freshness: null, assessedWith: null } })
    expect(fs.readdirSync(path.join(booksDir, "new-book"))).toEqual(["new-book.pdf"])
  })

  it("AC-43: an assessment of pages the book no longer has is never shown as current", async () => {
    seedBook()
    const first = withStorage((storage) => writeAssessment(storage))
    const outdated = { version: first.version, assessment: first.assessment, freshness: "pages-changed", assessedWith: UP_TO_DATE }
    const expectWithheld = async () => {
      // The version stays readable, so the history can be inspected.
      expect((await getAssessment()).body).toEqual(outdated)
      for (const page of await pageList()) expect(page).not.toHaveProperty("sourceFindings")
      for (const page of [1, 2, 3]) {
        const detail = await app.request(`/api/books/${label}/pages/${sourcePageId(page)}`)
        if (detail.status === 200) expect(await detail.json()).not.toHaveProperty("sourceFindings")
      }
      expect(readiness()).toBeUndefined()
    }

    // The same page id with other evidence: the page was extracted again with another text.
    withStorage((storage) => putSourcePage(storage, extractedPage(2, "The text layer this page did not have when it was assessed.")))
    await expectWithheld()

    // A page the version assessed is gone.
    withStorage((storage) => storage.deletePage(sourcePageId(3)))
    await expectWithheld()

    // A version built from the pages now in storage is current again, and v1 is unchanged.
    const second = withStorage((storage) => writeAssessment(storage))
    expect((await getAssessment()).body).toEqual({ version: second.version, assessment: second.assessment, freshness: "current", assessedWith: UP_TO_DATE })
    expect((await pageList()).map((page) => page.sourceFindings)).toEqual(
      second.assessment.pages.map((page) => ({ kinds: page.kinds, severity: page.severity })))
    expect(readiness()).toEqual({ readiness: "ready", coverage: "complete" })
    expect(withStorage((storage) => storage.getAllNodeVersions("source-assessment", "book"))[0].data).toEqual(first.assessment)
  })

  it("AC-43: what is added to a page after extraction leaves the assessment current", async () => {
    seedBook()
    const first = withStorage((storage) => writeAssessment(storage))
    withStorage((storage) => {
      storage.putNodeData("image-filtering", sourcePageId(1), { images: [] })
      storage.putNodeData("page-sectioning", sourcePageId(1), { reasoning: "later", sections: [] })
    })

    expect((await getAssessment()).body.freshness).toBe("current")
    expect((await pageList())[1].sourceFindings).toEqual({ kinds: first.assessment.pages[1].kinds, severity: first.assessment.pages[1].severity })
    expect(readiness()).toEqual({ readiness: first.assessment.summary.readiness, coverage: "complete" })
  })

  it("AC-32: partial coverage with zero findings is amber everywhere and exits 0 (the books list)", async () => {
    seedBook({ clean: true })
    const partial = withStorage((storage) => writeAssessment(storage, { signals: null }))
    expect(partial.assessment.summary).toMatchObject({
      readiness: "ready", coverage: "partial", incompletePages: 3, counts: { warning: 0, critical: 0 },
    })
    // The grade never travels without its coverage.
    expect(readiness()).toEqual({ readiness: "ready", coverage: "partial" })
    expect((await getAssessment()).body.assessment.summary.coverage).toBe("partial")

    const complete = withStorage((storage) => writeAssessment(storage))
    expect(complete.assessment.summary).toMatchObject({ readiness: "ready", coverage: "complete", incompletePages: 0 })
    expect(readiness()).toEqual({ readiness: "ready", coverage: "complete" })
  })

  it("leaves the grade out of the books list for a book whose working source is not a PDF or whose data cannot be read", () => {
    seedBook()
    seedBook({ book: "imported" })
    seedBook({ book: "unreadable" })
    for (const book of [label, "imported", "unreadable"]) withStorage((storage) => writeAssessment(storage), book)
    const graded = readiness()
    expect(graded).toBeDefined()
    expect(readiness("imported")).toEqual(graded)
    expect(readiness("unreadable")).toEqual(graded)

    // An imported ADT revision drives the book now (decision 21).
    fs.writeFileSync(path.join(booksDir, "imported", ADT_IMPORT_CURRENT_FILE), "{}")
    // The book's own settings cannot be read, so the list read no data for it.
    fs.writeFileSync(path.join(booksDir, "unreadable", "config.yaml"), "page_sectioning: [")

    const books = listBooks(booksDir, configPath)
    expect(books.find((book) => book.label === "imported")).toMatchObject({ workingSource: "imported-adt" })
    expect(books.find((book) => book.label === "imported")).not.toHaveProperty("sourceReadiness")
    expect(books.find((book) => book.label === "unreadable")).toMatchObject({ readUnavailable: true })
    expect(books.find((book) => book.label === "unreadable")).not.toHaveProperty("sourceReadiness")
    expect(books.find((book) => book.label === label)?.sourceReadiness).toEqual(graded)
  })

  it.each([
    ["a node of another shape", JSON.stringify({ schemaVersion: 1, summary: { readiness: "ready" } })],
    ["stored text that is not JSON", "{broken"],
  ])("answers 500 for a stored node that is not an assessment (%s), and the other reads go on without it", async (_case, stored) => {
    seedBook()
    // A valid version first: the latest one is what counts.
    withStorage((storage) => writeAssessment(storage))
    const db = openBookDb(path.join(booksDir, label, `${label}.db`))
    try {
      db.run("INSERT INTO node_data (node, item_id, version, data) VALUES ('source-assessment', 'book', 2, ?)", [stored])
      db.run("UPDATE node_current SET version = 2 WHERE node = 'source-assessment' AND item_id = 'book'")
    } finally { db.close() }

    const read = await getAssessment()
    expect(read.status).toBe(500)
    expect(JSON.stringify(read.body)).toContain("Stored source assessment is invalid")

    const pages = await pageList()
    expect(pages).toHaveLength(3)
    for (const page of pages) expect(page).not.toHaveProperty("sourceFindings")
    expect(await pageDetail(1)).toMatchObject({ pageId: sourcePageId(1) })
    expect(await pageDetail(1)).not.toHaveProperty("sourceFindings")
    expect(listed()).toMatchObject({ pageCount: 3, needsRebuild: false })
    expect(readiness()).toBeUndefined()
  })

  it("serves the node as it is stored: the response validates against the contract", async () => {
    seedBook()
    withStorage((storage) => writeAssessment(storage))
    const { body } = await getAssessment()
    expect(SourceAssessment.parse(body.assessment)).toEqual(body.assessment)
    expect(Object.keys(body).sort()).toEqual(["assessedWith", "assessment", "freshness", "version"])
  })
})
