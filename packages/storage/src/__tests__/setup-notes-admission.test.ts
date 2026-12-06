import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it } from "vitest"
import { createBookStorage } from "../book-storage.js"
import { withBookWriter } from "../book-writer.js"
import { extractionHash, inspectExtractionDestination } from "../extraction-manifest.js"
import { SETUP_CHAT_LOG_STEP, SETUP_RECOMMENDATION_FILE, SETUP_RECOMMENDER_LOG_STEP } from "../setup-notes.js"

// A new book from Add Book carries the assistant's notes: its recommendation and its AI calls,
// the recommender's and the Look chat's free questions (#333). Neither blocks the first Extract.
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

function bookWithNotes(steps: string[]) {
  const books = fs.mkdtempSync(path.join(os.tmpdir(), "adt-setup-notes-"))
  dirs.push(books)
  const label = "book1"
  const dir = path.join(books, label)
  fs.mkdirSync(dir)
  const pdf = Buffer.from("%PDF-1.4 test")
  fs.writeFileSync(path.join(dir, `${label}.pdf`), pdf)
  const storage = createBookStorage(label, books)
  for (const [i, taskType] of steps.entries()) {
    storage.appendLlmLog({ requestId: `r${i}`, timestamp: new Date().toISOString(), taskType, promptName: "p", modelId: "m", cacheHit: false, success: true, errorCount: 0, attempt: 0, durationMs: 1, messages: [], validationErrors: [] })
  }
  storage.close()
  fs.writeFileSync(path.join(dir, SETUP_RECOMMENDATION_FILE), JSON.stringify({ recommendation: {}, appliedConfig: null }))
  return () => withBookWriter(dir, () => inspectExtractionDestination(dir, extractionHash(pdf), {}))
}

it("admits a first Extract on a book whose notes hold the recommender's calls", () => {
  expect(bookWithNotes([SETUP_RECOMMENDER_LOG_STEP])()).toBe("initial")
})

it("admits a first Extract when the Look chat's free questions were logged too", () => {
  expect(bookWithNotes([SETUP_RECOMMENDER_LOG_STEP, SETUP_CHAT_LOG_STEP])()).toBe("initial")
})

it("still refuses a log row from any other step", () => {
  expect(bookWithNotes([SETUP_RECOMMENDER_LOG_STEP, "extract"])).toThrow(/EXTRACTION_LEGACY/)
})
