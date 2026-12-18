import type { Storage } from "@adt/storage"
import { SourceAssessment, type SourceAssessmentOutdatedStepWarning, type SourceAssessmentStepWarning } from "@adt/types"
import { pageEvidenceHashes, sourceAssessmentFreshness, sourceAssessmentWarning, type SourceAssessmentFreshness } from "@adt/pipeline"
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
