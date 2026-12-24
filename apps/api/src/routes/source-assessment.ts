import fs from "node:fs"
import path from "node:path"
import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"
import { parseBookLabel } from "@adt/types"
import { createBookStorage, ExtractionAdmissionError, type Storage } from "@adt/storage"
import {
  InvalidSourceAssessmentError, readSourceAssessment, reassessSource, sourceAssessmentBasis, SourceAssessmentNotApplicableError,
} from "../services/source-assessment.js"

export function createSourceAssessmentRoutes(booksDir: string, configPath?: string): Hono {
  const app = new Hono()
  /** What both routes answer: the latest version, its freshness, and what it was assessed with. */
  const answer = (storage: Storage, label: string) => {
    const read = readSourceAssessment(storage)
    return { ...read, assessedWith: sourceAssessmentBasis(storage, label, booksDir, configPath, read.assessment) }
  }

  // GET /books/:label/source-assessment — the latest source assessment (SPEC-0021)
  // and whether it still describes the stored pages. A book that has none answers
  // with nulls: one extracted before the assessment existed, or not extracted yet.
  app.get("/books/:label/source-assessment", (c) => {
    const safeLabel = parseBookLabel(c.req.param("label"))
    const bookDir = path.join(path.resolve(booksDir), safeLabel)
    if (!fs.existsSync(bookDir)) {
      throw new HTTPException(404, { message: `Book not found: ${safeLabel}` })
    }
    // The wizard creates the PDF before Extract creates the database.
    if (!fs.existsSync(path.join(bookDir, `${safeLabel}.db`))) {
      return c.json({ version: null, assessment: null, freshness: null, assessedWith: null })
    }

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      return c.json(answer(storage, safeLabel))
    } catch (error) {
      if (error instanceof InvalidSourceAssessmentError) throw new HTTPException(500, { message: error.message })
      throw error
    } finally {
      storage.close()
    }
  })

  // POST /books/:label/source-assessment/reassess — append a version built from
  // what the book stores, and answer like the GET. It extracts nothing and calls
  // no provider. The writer lease comes from `bookWriterMiddleware`.
  app.post("/books/:label/source-assessment/reassess", (c) => {
    const safeLabel = parseBookLabel(c.req.param("label"))
    const bookDir = path.join(path.resolve(booksDir), safeLabel)
    if (!fs.existsSync(bookDir)) {
      throw new HTTPException(404, { message: `Book not found: ${safeLabel}` })
    }
    // Not extracted yet: nothing to assess, and no database is created for it.
    if (!fs.existsSync(path.join(bookDir, `${safeLabel}.db`))) throw new ExtractionAdmissionError("EXTRACTION_INCOMPLETE")

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      reassessSource(storage, safeLabel, booksDir, configPath)
      return c.json(answer(storage, safeLabel))
    } catch (error) {
      if (error instanceof SourceAssessmentNotApplicableError) throw new HTTPException(409, { message: error.message })
      throw error
    } finally {
      storage.close()
    }
  })

  return app
}
