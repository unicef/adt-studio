import fs from "node:fs"
import path from "node:path"
import { countPdfPages, computeGroups, PdfPasswordRequiredError } from "@adt/pdf"
import { EXTRACTION_CONTRACT_VERSION, ExtractionInputs, PartManifest, PROJECT_IDENTITY_FILE, ProjectIdentity, type AppConfig, type ExtractionManifest } from "@adt/types"
import { z } from "zod"
import { canonicalJson, computeFingerprint, hashPdfBytes } from "@adt/types/fingerprint"
import { extractionHash, readExtractionManifest, inspectExtractionDestination, ExtractionAdmissionError, BookBusyError, assertBookWriter, resolveBookPaths } from "@adt/storage"
import type { AssessmentSettings, ExtractOptions } from "./pdf-extraction.js"
import { figureExtractionFlags } from "./figure-extraction-config.js"
import { isFixedLayoutBook } from "./fixed-layout-rendering.js"
import { loadBookConfig } from "./config.js"

/** The same production resolver feeds API, CLI and the extraction fingerprint. */
export function extractionOptionsFromConfig(pdfPath: string, config: AppConfig): ExtractOptions {
  return {
    pdfPath,
    startPage: config.start_page,
    endPage: config.end_page,
    spreadMode: config.spread_mode,
    spreadPairs: config.spread_pairs,
    ...figureExtractionFlags(config),
    removeWatermarks: config.remove_watermarks === true,
    fixedLayout: isFixedLayoutBook(config),
  }
}

/** The settings the source assessment records beside the extraction inputs
 * (SPEC-0021): the ones later steps read, which an extraction never does. The
 * API and the CLI both resolve them here. The editing language is the one the
 * configuration names; the book language is not known before the metadata step. */
export function assessmentSettingsFromConfig(config: AppConfig): AssessmentSettings {
  return {
    editingLanguage: config.editing_language ?? null,
    segmentationEnabled: config.image_filters?.segmentation === true,
  }
}

export function prepareExtractionAdmission(bookDir: string, options: ExtractOptions) {
  return resolveExtraction(bookDir, options)
}

/** SPEC-0003 RAC-22/23, reset step 2: what a retry or replace will extract,
 * resolved as initial admission resolves it, before anything is discarded.
 * `previous` is the book's extraction record when it has a readable one. The
 * PDF must still be the one that record and the project identity name. On a
 * part book, `config` (the settings `options` were resolved from) must still
 * give the identity its coordinator merges against. Reads only: any refusal
 * leaves the book untouched. */
export function prepareExtractionReset(bookDir: string, options: ExtractOptions, previous: ExtractionManifest | null, config: AppConfig) {
  return resolveExtraction(bookDir, options, { previous, config })
}

/** The identity tier of the fingerprint `part.json` keeps beside its hash. */
const RecordedPartIdentity = z.object({
  identity: z.object({ pdfSha256: z.string(), schemaVersion: z.number(), extraction: z.record(z.unknown()) }).strict(),
})

/** A part is merged back only while its pipeline identity (the PDF, the schema
 * and the extraction-affecting settings) equals its coordinator's, which
 * `part.json` recorded when the part was made. Extracting it again with a
 * changed spread, figure-extraction or watermark setting would complete a part
 * that can no longer be merged, retried or replaced.
 *
 * 1. The recorded hash equals the current one: the part still merges.
 * 2. Otherwise the hash may differ only because the app was updated since the
 *    part was exported: it also covers the database schema version, which the
 *    merge gate recomputes on both sides. The part is then accepted when the
 *    identity recorded beside the hash is the one that hash names, and its PDF
 *    and extraction settings are the current ones. Anything else is refused. */
function assertPartStillMerges(bookDir: string, config: AppConfig, pdfBuffer: Buffer): void {
  const partFile = path.join(bookDir, "part.json")
  if (!fs.existsSync(partFile)) return
  const part = PartManifest.parse(JSON.parse(fs.readFileSync(partFile, "utf8")))
  const current = computeFingerprint({ config, pdfSha256: hashPdfBytes(pdfBuffer) })
  if (current.identityHash === part.identityHash) return
  const recorded = RecordedPartIdentity.safeParse(part.fingerprint).data?.identity
  const sameContent = recorded !== undefined
    && extractionHash(canonicalJson(recorded)) === part.identityHash
    && recorded.pdfSha256 === current.identity.pdfSha256
    && canonicalJson(recorded.extraction) === canonicalJson(current.identity.extraction)
  if (!sameContent) throw new ExtractionAdmissionError("EXTRACTION_PART_SETTINGS_CHANGED")
}

/** The source of a reset is the PDF the project was created from. */
function assertResetSource(bookDir: string, sourceHash: string): "reset" {
  const file = path.join(bookDir, PROJECT_IDENTITY_FILE)
  if (fs.existsSync(file)) {
    const identity = ProjectIdentity.safeParse(JSON.parse(fs.readFileSync(file, "utf8")))
    if (identity.data?.sourceKind !== "pdf" || identity.data.sourceFingerprint !== sourceHash) throw new ExtractionAdmissionError("EXTRACTION_SOURCE_CHANGED")
  }
  return "reset"
}

/** The inputs an extraction of `options` records, for a PDF of `count` pages.
 * Throws on a window or spreads the extraction would refuse. */
function resolveExtractionInputs(bookDir: string, options: ExtractOptions, count: number): { inputs: ExtractionInputs; groups: number[][] } {
  let startPage = options.startPage ?? 1
  let endPage = options.endPage ?? count
  const partFile = path.join(bookDir, "part.json")
  if (fs.existsSync(partFile)) {
    const { range } = PartManifest.parse(JSON.parse(fs.readFileSync(partFile, "utf8")))
    // A mandatory part window cannot be shortened like an optional CLI end.
    if (range.endPage > count) throw new Error("Part window exceeds source PDF")
    if ((options.startPage !== undefined && options.startPage !== range.startPage) ||
      (options.endPage !== undefined && options.endPage !== range.endPage)) throw new Error("Part window is fixed")
    startPage = range.startPage
    endPage = range.endPage
  }
  if (!Number.isInteger(startPage) || !Number.isInteger(endPage) || startPage < 1 || endPage < startPage || startPage > count) throw new Error("Invalid window")
  endPage = Math.min(endPage, count)
  if (options.spreadPairs?.some((n) => !Number.isInteger(n) || n < 1)) throw new Error("Invalid spreads")
  const spreadMode = options.spreadMode ?? false
  const groups = computeGroups(startPage - 1, endPage, { spreadMode, spreadPairs: options.spreadPairs })
  const inputs = ExtractionInputs.parse({
    contractVersion: EXTRACTION_CONTRACT_VERSION,
    startPage, endPage, spreadMode,
    // Keep only effective manual pairs, in extraction order (ignore duplicates,
    // out-of-window pairs and pairs shadowed by the extractor's greedy rule).
    spreadPairs: spreadMode ? [] : groups.filter((g) => g.length === 2).map((g) => g[0] + 1),
    vectorTextGrouping: options.vectorTextGrouping ?? true,
    keepCoveredRasters: options.keepCoveredRasters ?? false,
    removeWatermarks: options.removeWatermarks ?? false,
    fixedLayout: options.fixedLayout ?? false,
  })
  return { inputs, groups }
}

/** Page counts of source PDFs, by path, size and modification time. Counting
 * reads the whole file, and step-status asks on every poll. */
const pageCounts = new Map<string, { size: number; mtimeMs: number; count: number }>()
function pdfPageCount(pdfPath: string): number {
  const { size, mtimeMs } = fs.statSync(pdfPath)
  const known = pageCounts.get(pdfPath)
  if (known && known.size === size && known.mtimeMs === mtimeMs) return known.count
  const count = countPdfPages(fs.readFileSync(pdfPath))
  pageCounts.set(pdfPath, { size, mtimeMs, count })
  return count
}

/** What the settings saved now resolve to: the inputs an extraction would
 * record, `"invalid"` when an extraction would refuse them (a page window
 * outside the PDF), or null when there is nothing to resolve them against
 * (the PDF cannot be read; the API refuses a book whose configuration cannot
 * be read before it asks). */
export type CurrentExtractionInputs = ExtractionInputs | "invalid" | null

/** The inputs an extraction of the book would record with its settings as
 * they are saved now. The two failures are kept apart: without the PDF or the
 * configuration the caller cannot say that the settings changed (null), while
 * settings an extraction would refuse cannot be the ones a complete
 * extraction used (`"invalid"`). Reads only, and takes no writer lease. */
export function currentExtractionInputs(label: string, booksRoot: string, configPath?: string): CurrentExtractionInputs {
  let bookDir: string
  let options: ExtractOptions
  let count: number
  try {
    ;({ bookDir } = resolveBookPaths(label, booksRoot))
    const pdfPath = path.join(bookDir, `${path.basename(bookDir)}.pdf`)
    options = extractionOptionsFromConfig(pdfPath, loadBookConfig(label, booksRoot, configPath))
    count = pdfPageCount(pdfPath)
  } catch {
    return null
  }
  try {
    return resolveExtractionInputs(bookDir, options, count).inputs
  } catch {
    return "invalid"
  }
}

interface ResetInputs { previous: ExtractionManifest | null; config: AppConfig }
interface ResolvedExtraction<Outcome> {
  pdfBuffer: Buffer; sourceHash: string; inputs: ExtractionInputs; outcome: Outcome
  /** Pages the extraction will store: one per single page or spread in the window. */
  expectedPages: number
  /** Pages of the PDF itself. */
  sourcePages: number
}
function resolveExtraction(bookDir: string, options: ExtractOptions): ResolvedExtraction<"initial" | "reused">
function resolveExtraction(bookDir: string, options: ExtractOptions, reset: ResetInputs): ResolvedExtraction<"reset">
function resolveExtraction(bookDir: string, options: ExtractOptions, reset?: ResetInputs): ResolvedExtraction<"initial" | "reused" | "reset"> {
  assertBookWriter(bookDir)
  try {
    const previous = reset ? reset.previous : readExtractionManifest(bookDir)
    if (!reset && previous && previous.status !== "complete") throw new ExtractionAdmissionError("EXTRACTION_INCOMPLETE")
    const pdfBuffer = fs.readFileSync(options.pdfPath)
    const sourceHash = extractionHash(pdfBuffer)
    if (previous && sourceHash !== previous.sourceHash) throw new ExtractionAdmissionError("EXTRACTION_SOURCE_CHANGED")
    const sourcePages = countPdfPages(pdfBuffer)
    const { inputs, groups } = resolveExtractionInputs(bookDir, options, sourcePages)
    const outcome = reset ? assertResetSource(bookDir, sourceHash) : inspectExtractionDestination(bookDir, sourceHash, inputs)
    if (reset) assertPartStillMerges(bookDir, reset.config, pdfBuffer)
    return { pdfBuffer, sourceHash, inputs, outcome, expectedPages: groups.length, sourcePages }
  } catch (error) {
    if (error instanceof ExtractionAdmissionError || error instanceof BookBusyError) throw error
    throw unreadableSourceError(error)
  }
}

/** What admission answers for a PDF or inputs it cannot use. A PDF that needs a
 * password has its own code (SPEC-0021, decision 29): the user can act on it. */
export function unreadableSourceError(error: unknown): ExtractionAdmissionError {
  return new ExtractionAdmissionError(error instanceof PdfPasswordRequiredError ? "EXTRACTION_PASSWORD_REQUIRED" : "EXTRACTION_INPUT_INVALID")
}

/** Refuse a source PDF that needs a password, with `EXTRACTION_PASSWORD_REQUIRED`,
 * before a run is created for it (SPEC-0021, decision 29). It reports nothing
 * else: a missing, empty or damaged file stays with admission, which is the
 * authority and runs in the worker. Reads only, and takes no writer lease. */
export function assertSourcePdfNotLocked(pdfPath: string): void {
  try {
    countPdfPages(fs.readFileSync(pdfPath))
  } catch (error) {
    if (error instanceof PdfPasswordRequiredError) throw new ExtractionAdmissionError("EXTRACTION_PASSWORD_REQUIRED")
  }
}

