import fs from "node:fs"
import path from "node:path"
import { countPdfPages } from "@adt/pdf"
import { createBookStorage as createStorage, type Storage } from "@adt/storage"
import { BookMetadata, SourceAssessment, type SourcePageSignals, type SourceAssessmentOutdatedStepWarning, type SourceAssessmentStepWarning } from "@adt/types"
import {
  assessSourceFromStorage, assessedWithSettings, effectiveAssessmentSettings, loadBookConfig, pageEvidenceHashes,
  refreshSourceAssessmentSettings, resolveFigureExtractionMode, SOURCE_RULES_VERSION, sourceAssessmentFreshness, sourceAssessmentWarning,
  type SourceAssessmentFreshness, type StorageAssessmentOptions, type WrittenSourceAssessment,
} from "@adt/pipeline"
import { isImportedAdtProject } from "./adt-import/source.js"
import { bookStateKey } from "./book-state-memo.js"

/** The book's latest source assessment (SPEC-0021) as every reader gets it. All
 *  three are null for a book that has none. */
export interface SourceAssessmentRead {
  version: number | null
  assessment: SourceAssessment | null
  /** Whether that version still describes the stored pages. */
  freshness: SourceAssessmentFreshness | null
}

/** The stored node does not match the contract. */
export class InvalidSourceAssessmentError extends Error {
  constructor(detail: string) {
    super(`Stored source assessment is invalid: ${detail}`)
    this.name = "InvalidSourceAssessmentError"
  }
}

/**
 * The answer of the last comparison per book, with the state of the book it was
 * made in. Comparing reads and hashes what extraction stored for every page, which
 * a page list or the books list cannot pay on each request (SPEC-0021, OQ11). The
 * remembered answer is the full comparison's own result, served only while nothing
 * in the book's database has changed since. Eviction and a restart only cause a
 * new comparison.
 */
const comparisons = new Map<string, { state: string; version: number; freshness: SourceAssessmentFreshness }>()
const REMEMBERED_BOOKS = 256

function rememberComparison(bookDir: string, entry: { state: string; version: number; freshness: SourceAssessmentFreshness }): void {
  comparisons.delete(bookDir)
  if (comparisons.size >= REMEMBERED_BOOKS) comparisons.delete(comparisons.keys().next().value!)
  comparisons.set(bookDir, entry)
}

/** `not-compared`: nothing is remembered for the book's present state, and the caller asked not to compare. */
type ReadFreshness = SourceAssessmentFreshness | "not-compared"

/** The latest stored version. Stored text that is not JSON is an invalid node like any other. */
function readStoredNode(storage: Storage): ReturnType<Storage["getLatestNodeData"]> {
  try {
    return storage.getLatestNodeData("source-assessment", "book")
  } catch (error) {
    if (error instanceof SyntaxError) throw new InvalidSourceAssessmentError("the stored text is not JSON")
    throw error
  }
}

function readNode(storage: Storage, compare: boolean): { version: number | null; assessment: SourceAssessment | null; freshness: ReadFreshness | null } {
  // One small query, so a book without an assessment pays nothing more.
  if (storage.getNodeItemIds("source-assessment").length === 0) return { version: null, assessment: null, freshness: null }
  const bookDir = storage.bookDir
  const state = bookDir ? bookStateKey(storage, bookDir) : null
  return storage.readSnapshot(() => {
    const row = readStoredNode(storage)
    if (!row) return { version: null, assessment: null, freshness: null }
    const parsed = SourceAssessment.safeParse(row.data)
    if (!parsed.success) throw new InvalidSourceAssessmentError(parsed.error.message)
    const read = (freshness: ReadFreshness) => ({ version: row.version, assessment: parsed.data, freshness })

    const known = bookDir ? comparisons.get(bookDir) : undefined
    if (known && known.state === state && known.version === row.version) return read(known.freshness)
    if (!compare) return read("not-compared")
    const freshness = sourceAssessmentFreshness(parsed.data.pages, pageEvidenceHashes(storage))
    if (bookDir && state !== null) rememberComparison(bookDir, { state, version: row.version, freshness })
    return read(freshness)
  })
}

/**
 * The one read of the node for the API: the latest version, and whether the pages
 * it assessed are the pages the book holds now. The node and the page fingerprints
 * come from one snapshot, so a write in between cannot make a current version read
 * as out of date. Throws `InvalidSourceAssessmentError` for a node that is not an
 * assessment.
 *
 * Call it outside a transaction: the book's state is read before the snapshot
 * opens, so a write that lands in between is remembered under the older state and
 * the next read compares again.
 */
export function readSourceAssessment(storage: Storage): SourceAssessmentRead {
  return readNode(storage, true) as SourceAssessmentRead
}

/**
 * The assessment for a surface that shows it beside its own data (page badges, the
 * books list): null unless the book has a valid one that still describes its
 * pages. Such a surface answers without the assessment when the node cannot be
 * used; only the assessment's own route reports why.
 *
 * `remembered` is for the books list, which reads every book in one request: it
 * never compares, and so gives the assessment only when a read of the book has
 * already compared it in the book's present state. Until then the list has no
 * grade for the book, as for one that is not assessed.
 */
export function readCurrentSourceAssessment(storage: Storage, mode: "compare" | "remembered" = "compare"): SourceAssessment | null {
  try {
    const read = readNode(storage, mode === "compare")
    return read.freshness === "current" ? read.assessment : null
  } catch (error) {
    // Stored JSON that does not parse, or a node that is not an assessment.
    if (error instanceof InvalidSourceAssessmentError || error instanceof SyntaxError) return null
    throw error
  }
}

/**
 * The `extract` step's warning, derived from the latest assessment on every read
 * and never stored (SPEC-0021, §Step warnings): its counts while it describes the
 * book's pages, and the outdated marker in their place when the pages changed, so
 * no count from that version is shown. Undefined when there is nothing to warn
 * about, for a book without an assessment, and for a node that cannot be used.
 */
export function derivedExtractWarning(storage: Storage): SourceAssessmentStepWarning | SourceAssessmentOutdatedStepWarning | undefined {
  try {
    const read = readSourceAssessment(storage)
    if (!read.assessment) return undefined
    return read.freshness === "current" ? sourceAssessmentWarning(read.assessment) : { kind: "source-assessment-outdated" }
  } catch (error) {
    if (error instanceof InvalidSourceAssessmentError || error instanceof SyntaxError) return undefined
    throw error
  }
}

// ── Writers ──────────────────────────────────────────────────────────────────

/** The book's working source is not a PDF, so it has no source assessment (SPEC-0021, decision 21). */
export class SourceAssessmentNotApplicableError extends Error {
  constructor() {
    super("This book's working source is not a PDF, so it has no source assessment.")
    this.name = "SourceAssessmentNotApplicableError"
  }
}

/**
 * What a writer that assesses a stored book needs from outside the database: the
 * downstream settings in effect, and the fallbacks for a book that has no version
 * yet. The effective configuration is the best record of what such a book was
 * extracted with, and the PDF file can still tell its size and page count.
 */
function writerContext(storage: Storage, label: string, booksDir: string, configPath?: string): Pick<StorageAssessmentOptions, "settings" | "extractionSettings" | "pdf"> {
  const config = loadBookConfig(label, booksDir, configPath)
  const metadata = BookMetadata.safeParse(storage.getLatestNodeData("metadata", "book")?.data)
  return {
    settings: effectiveAssessmentSettings(config, metadata.success ? metadata.data : null),
    extractionSettings: () => ({
      figureExtractionMode: resolveFigureExtractionMode(config),
      removeWatermarks: config.remove_watermarks === true,
      spreadMode: config.spread_mode === true,
      spreadPairs: config.spread_pairs ?? [],
      startPage: config.start_page ?? null,
      endPage: config.end_page ?? null,
    }),
    pdf: () => {
      const pdfPath = path.join(path.resolve(booksDir), label, `${label}.pdf`)
      try {
        const buffer = fs.readFileSync(pdfPath)
        return { totalPagesInPdf: countPdfPages(buffer), bytes: buffer.length }
      } catch {
        // No PDF beside the pages (a book assembled from parts), or one that cannot be read.
        return { totalPagesInPdf: Math.max(0, ...storage.getPages().map((page) => page.pageNumber)), bytes: 0 }
      }
    },
  }
}

/** How a version was written, against what is in effect now (SPEC-0021, §Lifecycle, §Snapshot and current settings). */
export interface SourceAssessmentBasis {
  /** The rules have changed since: a Reassess applies the current ones. */
  olderRules: boolean
  /** The editing language in effect or segmentation is not what the version was assessed with: a save's hook did not reach it. */
  differentSettings: boolean
}

/**
 * What the panel needs to say "Assessed with older rules" or "Assessed with
 * different settings". Studio cannot tell either: the rules version and the
 * settings in effect are known here. Null for a book without an assessment.
 */
export function sourceAssessmentBasis(
  storage: Storage, label: string, booksDir: string, configPath: string | undefined, assessment: SourceAssessment | null,
): SourceAssessmentBasis | null {
  if (!assessment) return null
  let differentSettings = false
  try {
    differentSettings = !assessedWithSettings(assessment, writerContext(storage, label, booksDir, configPath).settings)
  } catch {
    // A configuration that cannot be read: there is nothing to compare with, and the read still answers.
  }
  return { olderRules: assessment.rulesVersion < SOURCE_RULES_VERSION, differentSettings }
}

/**
 * Reassess (SPEC-0021, §Lifecycle): appends a version built from what the book
 * stores. Refused for a book whose working source is not a PDF, and with
 * `EXTRACTION_INCOMPLETE` for a book without pages or without a complete
 * extraction. The caller holds the book's writer lease.
 */
export function reassessSource(storage: Storage, label: string, booksDir: string, configPath?: string): WrittenSourceAssessment {
  const bookDir = path.join(path.resolve(booksDir), label)
  if (isImportedAdtProject(bookDir)) throw new SourceAssessmentNotApplicableError()
  return assessSourceFromStorage(storage, bookDir, { ...writerContext(storage, label, booksDir, configPath), trigger: "reassess" })
}

/** Runs a writer whose failure must not change what its caller answers: it is logged, and the readers show the result. */
function bestEffort(label: string, what: string, write: () => WrittenSourceAssessment | null): void {
  try {
    const written = write()
    if (written) console.log(`[source-assessment] ${label}: ${what} wrote version ${written.version}`)
  } catch (error) {
    console.warn(`[source-assessment] ${label}: ${what} could not update the assessment: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * The hook of a save that can change a downstream setting (`PUT config`, `PUT
 * metadata`; §Snapshot and current settings). It runs after the save has
 * returned and never fails it. It does nothing for a book whose working source
 * is not a PDF or that has no database, and it never writes a first version.
 * Pass the storage the caller already holds; otherwise the book's is opened.
 */
export function refreshSourceAssessmentAfterSave(label: string, booksDir: string, configPath: string | undefined, open?: Storage): void {
  bestEffort(label, "the settings change", () => {
    const bookDir = path.join(path.resolve(booksDir), label)
    if (isImportedAdtProject(bookDir) || !fs.existsSync(path.join(bookDir, `${label}.db`))) return null
    const storage = open ?? createStorage(label, booksDir)
    try {
      return refreshSourceAssessmentSettings(storage, bookDir, { settings: writerContext(storage, label, booksDir, configPath).settings })
    } finally {
      if (!open) storage.close()
    }
  })
}

/**
 * The version a spreads re-apply appends once the pages are spliced (§API):
 * best-effort, and only for a book that already has a version. When it fails the
 * route answers as before, and the readers report the pages as changed.
 */
export function assessSourceAfterSpreads(
  storage: Storage, label: string, booksDir: string, configPath: string | undefined,
  appliedSpreadPairs: number[], freshSignals: ReadonlyMap<string, SourcePageSignals>,
): void {
  bestEffort(label, "the spreads re-apply", () => {
    if (storage.getNodeItemIds("source-assessment").length === 0) return null
    const bookDir = path.join(path.resolve(booksDir), label)
    if (isImportedAdtProject(bookDir)) return null
    return assessSourceFromStorage(storage, bookDir, {
      ...writerContext(storage, label, booksDir, configPath), trigger: "spreads-reapply", appliedSpreadPairs, freshSignals,
    })
  })
}
