/**
 * `pnpm pipeline assess-source [books-dir] --label <label> [--config <path>]`:
 * the CLI's Reassess (SPEC-0021, §Lifecycle). It appends a source assessment
 * version built from what the book stores, as Studio's Reassess button does, and
 * re-extracts nothing and calls no provider. `extract-report` stays read-only;
 * this is the command it names when an assessment is missing or out of date.
 */
import fs from "node:fs"
import path from "node:path"
import {
  BookBusyError, createBookStorage, ExtractionAdmissionError, isImportedAdtProject, recoverSectioningTransition, resolveBookPaths, withBookWriter,
} from "@adt/storage"
import { shellWord } from "./extract-report.js"
import { sourceProblemCounts } from "./source-assessment.js"
import { reassessSourceBook, SourceAssessmentNotApplicableError, type WrittenSourceAssessment } from "./source-reassess.js"

/**
 * Runs the command. Writes one line through `write` and returns the exit code:
 * 0 = a version was written, 1 = the book was not assessed (not a PDF book, no
 * pages or an incomplete extraction, the book is busy, or there is no such book).
 * Throws on a bad argument.
 */
export function runAssessSource(args: string[], write: (text: string) => void): number {
  let booksDir = "books"
  let label: string | undefined
  let configPath: string | undefined
  const value = (index: number, option: string): string => {
    const next = args[index]
    if (next === undefined || next.startsWith("--")) throw new Error(`${option} needs a value`)
    return next
  }
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === "--label") label = value(++index, arg)
    else if (arg === "--config") configPath = value(++index, arg)
    else if (arg.startsWith("--")) throw new Error(`Unknown assess-source option: ${arg}`)
    else booksDir = arg
  }
  if (!label) throw new Error("assess-source needs --label <label>")
  // Validates the label and keeps the book inside the books directory.
  const { bookDir, dbPath } = resolveBookPaths(label, booksDir)
  const root = path.resolve(booksDir)

  const refuse = (reason: string) => {
    write(`${label}: not assessed: ${reason}\n`)
    return 1
  }
  if (!fs.existsSync(bookDir)) return refuse(`no book named ${label} under ${root}`)
  // Checked before anything is opened, so such a book is left exactly as it is.
  if (isImportedAdtProject(bookDir)) return refuse(new SourceAssessmentNotApplicableError().message)
  // Not extracted yet: nothing to assess, and no database is created for it. The
  // API answers EXTRACTION_INCOMPLETE here; its text speaks of retained partial data.
  if (!fs.existsSync(dbPath)) return refuse("the book has not been extracted yet; run Extract first")

  let written: WrittenSourceAssessment
  try {
    written = withBookWriter(bookDir, () => {
      recoverSectioningTransition(bookDir)
      const storage = createBookStorage(label, booksDir)
      try {
        return reassessSourceBook(storage, label, booksDir, configPath)
      } finally {
        storage.close()
      }
    })
  } catch (error) {
    if (error instanceof SourceAssessmentNotApplicableError || error instanceof ExtractionAdmissionError || error instanceof BookBusyError) {
      return refuse(error.message)
    }
    throw error
  }

  const { summary, trigger } = written.assessment
  const problems = sourceProblemCounts(written.assessment.findings)
  const partial = summary.coverage === "partial" ? ` · Not fully assessed on ${summary.incompletePages} page(s)` : ""
  write(
    `${label}: wrote source assessment version ${written.version} (${trigger}) · readiness ${summary.readiness} · problems: ${problems.critical} critical, ${problems.warning} warning, ${problems.info} info${partial}\n`
    + `Run \`pnpm pipeline extract-report ${shellWord(root)} --label ${label}\` for the findings.\n`,
  )
  return 0
}
