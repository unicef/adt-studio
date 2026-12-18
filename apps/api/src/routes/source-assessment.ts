import fs from "node:fs"
import path from "node:path"
import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"
import { parseBookLabel } from "@adt/types"
import { createBookStorage } from "@adt/storage"
import { InvalidSourceAssessmentError, readSourceAssessment } from "../services/source-assessment.js"

export function createSourceAssessmentRoutes(booksDir: string): Hono {
  const app = new Hono()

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
      return c.json({ version: null, assessment: null, freshness: null })
    }

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      return c.json(readSourceAssessment(storage))
    } catch (error) {
      if (error instanceof InvalidSourceAssessmentError) throw new HTTPException(500, { message: error.message })
      throw error
    } finally {
      storage.close()
    }
  })

  return app
}
