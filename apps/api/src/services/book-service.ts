import { storyboardPackageStatus } from "./storyboard-package-coverage.js"
import { peekStoryboardModel, readStoryboardModel } from "./storyboard-read-model.js"
import { isCorruptBookDatabase } from "@adt/storage"
import fs from "node:fs"
import { setImmediate as yieldToRequests } from "node:timers/promises"
import path from "node:path"
import yaml from "js-yaml"
import {
  parseBookLabel,
  BookLabel,
  BookMetadata,
  BookSummaryOutput,
  BOOK_RECOVERY_PENDING_FILE,
  PartManifest,
  PartsLedger,
  PIPELINE,
  QuizIdentityError,
  type BookSummary,
  type BookDetail,
  type PartRange,
} from "@adt/types"
import type { Storage } from "@adt/storage"
import { assertRecoveryCopyReady, createBookStorage, openBookDb, withBookWriter, BookBusyError, recoverSectioningTransition, publishSectioningTransition, retainInvalidBookConfig, atomicBookFile, SECTIONING_JOURNAL } from "@adt/storage"
import { BookConfigError, SectioningSafetyError, publishedAdtDirectory, readReadingOrderQuizzes, activeSectioningPages, loadBookConfig, loadBookConfigOverrides, loadConfig, deepMerge, effectiveSectioningMode } from "@adt/pipeline"
import { AppConfig } from "@adt/types"
import { ADT_IMPORT_IN_PROGRESS_MARKER } from "./adt-import/marker.js"
import { pickedLanguage } from "./picked-language.js"
import { ensureProjectIdentity, projectIdentityForListing } from "./project-identity.js"
import { isImportedAdtProject } from "./adt-import/source.js"
import { readCurrentSourceAssessment } from "./source-assessment.js"

function workingSource(bookDir: string, fallback: BookSummary["sourceKind"]): BookSummary["workingSource"] {
  return isImportedAdtProject(bookDir) ? "imported-adt" : fallback
}

type BookDb = ReturnType<typeof openBookDb>

/**
 * The grade of the book's source assessment with its coverage (SPEC-0021): absent
 * unless the latest assessment is valid and still describes the book's pages. A
 * failure here only leaves the grade out: it never fails the list or the book.
 * The books list asks for `remembered`: it compares no pages itself, so a book has
 * its grade there once the book was opened (as with the Storyboard status).
 */
function readSourceReadiness(storage: Storage, label: string, mode: "compare" | "remembered"): BookSummary["sourceReadiness"] {
  try {
    const summary = readCurrentSourceAssessment(storage, mode)?.summary
    return summary ? { readiness: summary.readiness, coverage: summary.coverage } : undefined
  } catch (err) {
    console.warn(`[books] ${label}: source assessment could not be read (${err instanceof Error ? err.message : String(err)})`)
    return undefined
  }
}

/** The grade is shown only for a book whose working source is a PDF (decision 21). */
function sourceReadinessField(source: BookSummary["workingSource"], sourceReadiness: BookSummary["sourceReadiness"]): Pick<BookSummary, "sourceReadiness"> {
  return source === "pdf" && sourceReadiness ? { sourceReadiness } : {}
}

export type { BookSummary, BookDetail }

/** If the book directory holds a part manifest, return its source + window. */
export function readPartInfo(
  bookDir: string,
): { sourceLabel: string; range: PartRange } | null {
  const manifestPath = path.join(bookDir, "part.json")
  if (!fs.existsSync(manifestPath)) return null
  try {
    const parsed = PartManifest.safeParse(JSON.parse(fs.readFileSync(manifestPath, "utf-8")))
    return parsed.success
      ? { sourceLabel: parsed.data.sourceLabel, range: parsed.data.range }
      : null
  } catch {
    return null
  }
}

/**
 * If the book has been split (a parts ledger exists with exported ranges),
 * summarize split/merge coverage for the library card. `mergedPages` is the
 * number of pages already present in the book (the COUNT(*) listBooks runs).
 * Inlines a tiny coverage counter to avoid a book-service ↔ part-service cycle.
 */
export function readSplitSummary(
  bookDir: string,
  mergedPages: number,
): BookSummary["split"] {
  const ledgerPath = path.join(bookDir, "parts-ledger.json")
  if (!fs.existsSync(ledgerPath)) return null
  let ledger: PartsLedger
  try {
    const parsed = PartsLedger.safeParse(JSON.parse(fs.readFileSync(ledgerPath, "utf-8")))
    if (!parsed.success) return null
    ledger = parsed.data
  } catch {
    return null
  }
  if (ledger.exported.length === 0) return null

  // Legacy ledgers predate `pageCount`; fall back to the furthest exported page.
  const totalPages =
    ledger.pageCount ?? ledger.exported.reduce((max, e) => Math.max(max, e.endPage), 0)

  const covered = new Set<number>()
  for (const e of ledger.exported) {
    for (let p = Math.max(1, e.startPage); p <= Math.min(totalPages, e.endPage); p++) covered.add(p)
  }

  return {
    totalPages,
    exportedParts: ledger.exported.length,
    splitPages: covered.size,
    mergedPages,
    fullySplit: totalPages > 0 && covered.size === totalPages,
    fullyMerged: totalPages > 0 && mergedPages >= totalPages,
  }
}

function bookPickedLanguage(bookDir: string, configPath?: string): string | null {
  let text: string | null = null
  try {
    text = fs.readFileSync(path.join(bookDir, "config.yaml"), "utf-8")
  } catch {
    text = null
  }
  return pickedLanguage(text, configPath)
}

function computeCompletedStages(db: BookDb, bookDir: string, configPath?: string, cachedPackageOnly = false) {
  const rows = db.all("SELECT step, status FROM step_runs") as Array<{
    step: string
    status: string
  }>
  const statusByStep = new Map(rows.map((r) => [r.step, r.status]))

  const completed: string[] = []
  for (const stage of PIPELINE) {
    if (stage.steps.length === 0) continue
    const allDone = stage.steps.every((step) => {
      const status = statusByStep.get(step.name)
      return status === "done" || status === "skipped"
    })
    if (allDone) completed.push(stage.name)
  }

  const label = path.basename(bookDir)
  const booksDir = path.dirname(bookDir)
  const storage = createBookStorage(label, booksDir)
  try {
    const config = loadBookConfig(label, booksDir, configPath)
    // Read here, where the book is already open, so the list opens no book twice.
    const sourceReadiness = readSourceReadiness(storage, label, cachedPackageOnly ? "remembered" : "compare")
    if (cachedPackageOnly) readReadingOrderQuizzes(storage)
    const pageIds = activeSectioningPages(storage, config, bookDir).map(page => page.pageId)
    const model = cachedPackageOnly ? peekStoryboardModel(storage, bookDir, pageIds) : readStoryboardModel(storage, bookDir, pageIds)
    if (!model) {
      // Telemetry is not proof of current output. Keep Library lightweight on
      // restart; explicit book/Preview/export access still performs full checks.
      const hasPackage = fs.existsSync(publishedAdtDirectory(bookDir))
      return {
        completedStages: completed.filter(stage => stage !== "storyboard" && stage !== "package"),
        storyboardNeedsReview: false,
        storyboardVerificationPending: completed.includes("storyboard") || completed.includes("package") || hasPackage,
        previewStatus: (hasPackage ? "unverified" : "incomplete") as NonNullable<BookSummary["previewStatus"]>,
        sourceReadiness,
      }
    }
    const coverage = model.coverage
    const storyboardNeedsReview = model.warnings.length > 0
    const previewStatus = storyboardPackageStatus(storage, bookDir, pageIds, config, cachedPackageOnly, model)
    if (previewStatus === "complete") completed.push("preview")
    return {
      completedStages: completed.filter(stage => (!storyboardNeedsReview || stage !== "storyboard") && (coverage.complete || (stage !== "storyboard" && stage !== "package"))),
      storyboardNeedsReview,
      previewStatus,
      sourceReadiness,
    }
  } finally { storage.close() }
}

function toIsoDate(ms: number): string {
  return new Date(ms).toISOString()
}

function resolveTimestamps(
  bookDir: string,
  dbPath: string,
  pdfPath: string
): { createdAt: string; modifiedAt: string } {
  const dirStat = fs.statSync(bookDir)

  // Derive timestamps from content files, never the directory's mtime/ctime:
  // node-sqlite3-wasm's `.db.lock` churn on every DB open bumps both to "now" on
  // each launch (POSIX), which would collapse the sort to last-launch time.
  const configPath = path.join(bookDir, "config.yaml")
  const mtimes: number[] = []
  if (fs.existsSync(dbPath)) mtimes.push(fs.statSync(dbPath).mtimeMs)
  if (fs.existsSync(pdfPath)) mtimes.push(fs.statSync(pdfPath).mtimeMs)
  if (fs.existsSync(configPath)) mtimes.push(fs.statSync(configPath).mtimeMs)

  const modifiedMs = mtimes.length > 0 ? Math.max(...mtimes) : dirStat.mtimeMs
  const createdMs =
    dirStat.birthtimeMs || (mtimes.length > 0 ? Math.min(...mtimes) : dirStat.mtimeMs)

  return { createdAt: toIsoDate(createdMs), modifiedAt: toIsoDate(modifiedMs) }
}

function isRecoverableDbError(err: unknown): err is Error {
  if (!(err instanceof Error)) return false
  return err.message.includes("Schema version mismatch") || err.message.includes("database is locked")
}

function* scanBookSummaries(booksDir: string, configPath?: string): Generator<BookSummary> {
  const resolvedDir = path.resolve(booksDir)
  if (!fs.existsSync(resolvedDir)) return

  // A shared configuration error must not label every book as damaged.
  // Validate outside the per-book failure isolation below.
  loadConfig(configPath)

  const entries = fs.readdirSync(resolvedDir, { withFileTypes: true })

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (!BookLabel.safeParse(entry.name).success) continue

    const label = entry.name
    const bookDir = path.join(resolvedDir, label)
    if (fs.existsSync(path.join(bookDir, ADT_IMPORT_IN_PROGRESS_MARKER))) continue
    if (fs.existsSync(path.join(bookDir, BOOK_RECOVERY_PENDING_FILE))) continue
    const dbPath = path.join(bookDir, `${label}.db`)
    const pdfPath = path.join(bookDir, `${label}.pdf`)
    const identity = projectIdentityForListing(bookDir)

    let title: string | null = null
    let authors: string[] = []
    let publisher: string | null = null
    let languageCode: string | null = bookPickedLanguage(bookDir, configPath)
    let pageCount = 0
    let needsRebuild = false
    let rebuildReason: string | null = null
    let completedStages: string[] = []
    let previewStatus: BookSummary["previewStatus"] = "incomplete"
    let storyboardVerificationPending = false
    let storyboardNeedsReview = false
    let readUnavailable = false
    let readUnavailableReason: BookSummary["readUnavailableReason"]
    let sourceReadiness: BookSummary["sourceReadiness"]

    if (fs.existsSync(dbPath)) {
      try {
        if (fs.existsSync(path.join(bookDir, SECTIONING_JOURNAL))) {
          withBookWriter(bookDir, () => recoverSectioningTransition(bookDir))
        }
        const db = openBookDb(dbPath)
        try {
          const pages = db.all("SELECT COUNT(*) as count FROM pages") as Array<{
            count: number
          }>
          pageCount = pages[0]?.count ?? 0

          const metaRows = db.all(
            "SELECT data FROM node_data WHERE node = ? AND item_id = ? ORDER BY version DESC LIMIT 1",
            ["metadata", "book"]
          ) as Array<{ data: string }>

          if (metaRows.length > 0) {
            const parsed = BookMetadata.safeParse(JSON.parse(metaRows[0].data))
            if (parsed.success) {
              title = parsed.data.title
              authors = parsed.data.authors
              publisher = parsed.data.publisher
              languageCode ??= parsed.data.language_code
            }
          }

          ({ completedStages, storyboardNeedsReview, previewStatus, sourceReadiness, storyboardVerificationPending = false } = computeCompletedStages(db, bookDir, configPath, true))
        } finally {
          db.close()
        }
      } catch (err) {
        if (err instanceof BookBusyError || err instanceof SectioningSafetyError || err instanceof BookConfigError || err instanceof SyntaxError || err instanceof QuizIdentityError || isCorruptBookDatabase(err)) {
          // Keep the card and unrelated books accessible without inventing a
          // database snapshot or offering a rebuild for temporary exclusion or
          // malformed persisted data. Retain the payload for explicit recovery.
          readUnavailable = true
          readUnavailableReason = err instanceof BookBusyError ? "book-busy" : err instanceof BookConfigError ? "invalid-config" : "invalid-data"
          previewStatus = "unverified"
          completedStages = []
        } else if (isRecoverableDbError(err)) {
          needsRebuild = true
          rebuildReason = err.message.includes("locked")
            ? "Book database is temporarily locked. Try again shortly."
            : "Book data uses an older storage schema and must be rebuilt."
        } else {
          // One unreadable book must not take the whole library down.
          console.warn(`[books] ${label}: database could not be read (${err instanceof Error ? err.message : String(err)})`)
          needsRebuild = true
          rebuildReason = "Book database could not be read. Check the book folder's permissions and disk."
        }
      }
    }

    const { createdAt, modifiedAt } = resolveTimestamps(bookDir, dbPath, pdfPath)
    const source = workingSource(bookDir, identity.sourceKind)

    yield {
      label,
      title,
      authors,
      publisher,
      languageCode,
      pageCount,
      hasSourcePdf: fs.existsSync(pdfPath),
      projectId: identity.projectId,
      sourceKind: identity.sourceKind,
      workingSource: source,
      sourceFingerprint: identity.sourceFingerprint,
      needsRebuild,
      rebuildReason,
      completedStages,
      previewStatus,
      // Never for a book whose data this pass could not read.
      ...(readUnavailable || needsRebuild ? {} : sourceReadinessField(source, sourceReadiness)),
      ...(storyboardNeedsReview ? { storyboardNeedsReview: true } : {}),
      ...(storyboardVerificationPending ? { storyboardVerificationPending: true } : {}),
      ...(readUnavailable ? { readUnavailable: true, readUnavailableReason } : {}),
      createdAt,
      modifiedAt,
      part: readPartInfo(bookDir),
      split: readSplitSummary(bookDir, pageCount),
    }
  }
}

export function listBooks(booksDir: string, configPath?: string): BookSummary[] {
  return [...scanBookSummaries(booksDir, configPath)].sort((a, b) => a.label.localeCompare(b.label))
}

/** Yield between books so one Library request does not monopolize the API.
 * The synchronous service shares this exact enumeration for non-HTTP callers. */
export async function listBooksAsync(booksDir: string, configPath?: string): Promise<BookSummary[]> {
  const books: BookSummary[] = []
  for (const book of scanBookSummaries(booksDir, configPath)) {
    books.push(book)
    await yieldToRequests()
  }
  return books.sort((a, b) => a.label.localeCompare(b.label))
}

export function getBook(label: string, booksDir: string, configPath?: string): BookDetail {
  const safeLabel = parseBookLabel(label)
  const resolvedDir = path.resolve(booksDir)
  const bookDir = path.join(resolvedDir, safeLabel)

  if (!fs.existsSync(bookDir)) {
    throw new Error(`Book not found: ${safeLabel}`)
  }

  const dbPath = path.join(bookDir, `${safeLabel}.db`)
  const pdfPath = path.join(bookDir, `${safeLabel}.pdf`)
  assertRecoveryCopyReady(bookDir)
  // Same fallback as the library list, so a book it shows can be opened too.
  const identity = projectIdentityForListing(bookDir)

  let title: string | null = null
  let authors: string[] = []
  let publisher: string | null = null
  let languageCode: string | null = bookPickedLanguage(bookDir, configPath)
  let pageCount = 0
  let metadata: BookMetadata | null = null
  let bookSummary: BookSummaryOutput | null = null
  let needsRebuild = false
  let rebuildReason: string | null = null
  let completedStages: string[] = []
  let previewStatus: BookSummary["previewStatus"] = "incomplete"
  let storyboardNeedsReview = false
  let sourceReadiness: BookSummary["sourceReadiness"]

  if (fs.existsSync(dbPath)) {
    try {
      const db = openBookDb(dbPath)
      try {
        const pages = db.all("SELECT COUNT(*) as count FROM pages") as Array<{
          count: number
        }>
        pageCount = pages[0]?.count ?? 0

        const metaRows = db.all(
          "SELECT data FROM node_data WHERE node = ? AND item_id = ? ORDER BY version DESC LIMIT 1",
          ["metadata", "book"]
        ) as Array<{ data: string }>

        if (metaRows.length > 0) {
          const parsed = BookMetadata.safeParse(JSON.parse(metaRows[0].data))
          if (parsed.success) {
            metadata = parsed.data
            title = parsed.data.title
            authors = parsed.data.authors
            publisher = parsed.data.publisher
            languageCode ??= parsed.data.language_code
          }
        }

        const summaryRows = db.all(
          "SELECT data FROM node_data WHERE node = ? AND item_id = ? ORDER BY version DESC LIMIT 1",
          ["book-summary", "book"]
        ) as Array<{ data: string }>

        if (summaryRows.length > 0) {
          const parsed = BookSummaryOutput.safeParse(JSON.parse(summaryRows[0].data))
          if (parsed.success) {
            bookSummary = parsed.data
          }
        }

        ({ completedStages, storyboardNeedsReview, previewStatus, sourceReadiness } = computeCompletedStages(db, bookDir, configPath))
      } finally {
        db.close()
      }
    } catch (err) {
      if (isRecoverableDbError(err)) {
        needsRebuild = true
        rebuildReason = err.message.includes("locked")
          ? "Book database is temporarily locked. Try again shortly."
          : "Book data uses an older storage schema and must be rebuilt."
      } else {
        throw err
      }
    }
  }

  const { createdAt, modifiedAt } = resolveTimestamps(bookDir, dbPath, pdfPath)
  const source = workingSource(bookDir, identity.sourceKind)

  return {
    label: safeLabel,
    title,
    authors,
    publisher,
    languageCode,
    pageCount,
    hasSourcePdf: fs.existsSync(pdfPath),
    projectId: identity.projectId,
    sourceKind: identity.sourceKind,
    workingSource: source,
    sourceFingerprint: identity.sourceFingerprint,
    needsRebuild,
    rebuildReason,
    completedStages,
    previewStatus,
    ...(storyboardNeedsReview ? { storyboardNeedsReview: true } : {}),
    ...(needsRebuild ? {} : sourceReadinessField(source, sourceReadiness)),
    createdAt,
    modifiedAt,
    part: readPartInfo(bookDir),
    split: readSplitSummary(bookDir, pageCount),
    metadata,
    bookSummary,
  }
}

/**
 * New books start with Core TTS text normalization off until it has a spec
 * (#946). It is written into the book's own config rather than flipping the
 * global default, so existing books — which inherit that default unless the
 * switch was used — keep normalizing. Explicit overrides win. Removing this
 * later only affects books created afterwards: the `false` stays in the
 * config of books created before, like any switch setting.
 */
function withNewBookDefaults(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  const coreTts =
    typeof overrides.core_tts === "object" &&
    overrides.core_tts !== null &&
    !Array.isArray(overrides.core_tts)
      ? overrides.core_tts
      : {}
  return {
    ...overrides,
    core_tts: { language_normalization: false, ...coreTts },
  }
}

export function createBook(
  label: string,
  pdfBuffer: Buffer,
  booksDir: string,
  configOverrides?: Record<string, unknown>
): BookSummary {
  const safeLabel = parseBookLabel(label)
  const resolvedDir = path.resolve(booksDir)
  const bookDir = path.join(resolvedDir, safeLabel)

  if (fs.existsSync(bookDir)) {
    throw new Error(`Book already exists: ${safeLabel}`)
  }

  fs.mkdirSync(bookDir, { recursive: true })
  fs.writeFileSync(path.join(bookDir, `${safeLabel}.pdf`), pdfBuffer)
  const identity = ensureProjectIdentity(bookDir, { sourceKind: "pdf" })

  fs.writeFileSync(
    path.join(bookDir, "config.yaml"),
    yaml.dump(withNewBookDefaults(configOverrides))
  )

  const nowIso = new Date().toISOString()

  return {
    label: safeLabel,
    title: null,
    authors: [],
    publisher: null,
    languageCode: null,
    pageCount: 0,
    hasSourcePdf: true,
    projectId: identity.projectId,
    sourceKind: identity.sourceKind,
    workingSource: identity.sourceKind,
    sourceFingerprint: identity.sourceFingerprint,
    needsRebuild: false,
    rebuildReason: null,
    completedStages: [],
    createdAt: nowIso,
    modifiedAt: nowIso,
    part: null,
    split: null,
  }
}

export function getBookConfig(
  label: string,
  booksDir: string
): Record<string, unknown> | null {
  const safeLabel = parseBookLabel(label)
  const resolvedDir = path.resolve(booksDir)
  const bookDir = path.join(resolvedDir, safeLabel)

  if (!fs.existsSync(bookDir)) {
    throw new Error(`Book not found: ${safeLabel}`)
  }

  return loadBookConfigOverrides(label, booksDir)
}

export function updateBookConfig(
  label: string, booksDir: string, overrides: Record<string, unknown>, configPath?: string,
): void {
  const safeLabel = parseBookLabel(label)
  const bookDir = path.join(path.resolve(booksDir), safeLabel)
  if (!fs.existsSync(bookDir)) throw new Error(`Book not found: ${safeLabel}`)
  withBookWriter(bookDir, () => {
    recoverSectioningTransition(bookDir)
    const proposed = AppConfig.parse(deepMerge(loadConfig(configPath), overrides))
    let oldMode: ReturnType<typeof effectiveSectioningMode> | undefined
    try { oldMode = effectiveSectioningMode(loadBookConfig(label, booksDir, configPath)) }
    catch (error) {
      // A valid explicit save can repair an invalid override. An unreadable
      // global configuration or book path still refuses before any mutation.
      if (!(error instanceof BookConfigError)) throw error
    }
    const newMode = effectiveSectioningMode(proposed)
    // Empty overrides are an empty YAML mapping, preserving inheritance without
    // a delete/rename ambiguity in the transition journal.
    const text = yaml.dump(overrides)
    if (oldMode === newMode) {
      atomicBookFile(path.join(bookDir, "config.yaml"), text)
      return
    }
    const db = openBookDb(path.join(bookDir, `${safeLabel}.db`))
    try {
      if (db.all("SELECT step FROM step_runs WHERE status = 'running'").length) throw new BookBusyError()
    } finally { db.close() }
    if (oldMode === undefined) retainInvalidBookConfig(bookDir)
    publishSectioningTransition(bookDir, text, newMode, [])
  })
}

export function deleteBook(label: string, booksDir: string): void {
  const safeLabel = parseBookLabel(label)
  const resolvedDir = path.resolve(booksDir)
  const bookDir = path.join(resolvedDir, safeLabel)

  if (!bookDir.startsWith(resolvedDir + path.sep)) {
    throw new Error("Invalid book path")
  }

  if (!fs.existsSync(bookDir)) {
    throw new Error(`Book not found: ${safeLabel}`)
  }

  fs.rmSync(bookDir, { recursive: true, force: true })
}
