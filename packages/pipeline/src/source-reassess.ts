import fs from "node:fs"
import path from "node:path"
import { countPdfPages } from "@adt/pdf"
import { assertExtractionReadable, ExtractionAdmissionError, isImportedAdtProject, readExtractionManifest, type Storage } from "@adt/storage"
import { BookMetadata, SourceAssessment, type AppConfig, type SourcePageSignals } from "@adt/types"
import { loadBookConfig } from "./config.js"
import { figureExtractionModeFromFlags, resolveFigureExtractionMode } from "./figure-extraction-config.js"
import type { AssessmentSettings } from "./pdf-extraction.js"
import {
  assessSource,
  pageEvidenceHashes,
  pageInputsFromStorage,
  reusableSignals,
  sourceAssessmentFreshness,
  withEvidenceHashes,
} from "./source-assessment.js"
import type { SpreadSuggestion } from "./spread-detection.js"

/**
 * The source assessment of a book that is already extracted (SPEC-0021,
 * §Lifecycle): a Reassess, the version a spreads re-apply appends, and the one a
 * change of a downstream setting appends. Each builds the whole input from what
 * the book stores and appends a version; none extracts, calls a provider or
 * touches an earlier version.
 */

/** The settings of a version that describe the extraction itself. */
export type ExtractionAssessmentSettings = Omit<SourceAssessment["settings"], keyof AssessmentSettings>

export interface StorageAssessmentOptions {
  trigger: Exclude<SourceAssessment["trigger"], "extract">
  /** The downstream settings in effect now (`effectiveAssessmentSettings`). */
  settings: AssessmentSettings
  /**
   * What the book was extracted with, for a book that has neither a version nor
   * an extraction record to say it: one extracted before both existed, or one
   * assembled from parts.
   */
  extractionSettings: () => ExtractionAssessmentSettings
  /** What can still be read from the PDF file, for a book that has no version to say what its PDF is. */
  pdf: () => Pick<SourceAssessment["source"], "totalPagesInPdf" | "bytes">
  /** The pairs the spreads route has just merged: the one extraction setting that changes in place. */
  appliedSpreadPairs?: readonly number[]
  /** The signals of the pages extracted in this request, by page id. They come before any from the latest version. */
  freshSignals?: ReadonlyMap<string, SourcePageSignals>
  /** The version's `generatedAt`; the present time when not given. */
  generatedAt?: string
}

export interface WrittenSourceAssessment {
  version: number
  assessment: SourceAssessment
}

/**
 * The settings the rules read that a book changes in place, as they are in effect
 * now. The editing language is the configuration's; when it names none it is the
 * book's own language, which the metadata step or the user sets.
 */
export function effectiveAssessmentSettings(config: AppConfig, metadata: Pick<BookMetadata, "language_code"> | null): AssessmentSettings {
  return {
    editingLanguage: config.editing_language || metadata?.language_code || null,
    segmentationEnabled: config.image_filters?.segmentation === true,
  }
}

/** The latest stored version, or null for a book without one and for a node that is not an assessment. */
function latestVersion(storage: Storage): SourceAssessment | null {
  try {
    const parsed = SourceAssessment.safeParse(storage.getLatestNodeData("source-assessment", "book")?.data)
    return parsed.success ? parsed.data : null
  } catch (error) {
    // Stored text that is not JSON.
    if (error instanceof SyntaxError) return null
    throw error
  }
}

/** The stored spread suggestions that still name two separate pages of the book. */
function openSpreadSuggestions(storage: Storage): SpreadSuggestion[] {
  const stored = (storage.getLatestNodeData("spread-suggestions", "book")?.data as { suggestions?: unknown } | undefined)?.suggestions
  if (!Array.isArray(stored)) return []
  const single = new Set(storage.getPages().map((page) => page.pageNumber))
  return stored.filter((suggestion): suggestion is SpreadSuggestion => (
    typeof suggestion?.lead === "number" && typeof suggestion.confidence === "number"
    // A merged pair is stored as one page under the lead's number.
    && single.has(suggestion.lead) && single.has(suggestion.lead + 1)
  ))
}

/**
 * Appends a version that assesses the pages the book stores now. A page keeps the
 * signals the latest version recorded for it only while its fingerprint is the
 * same (`reusableSignals`); every other page is assessed without them.
 *
 * What the PDF is and what it was extracted with are not stored with the pages.
 * They come from the latest version, which carried them forward from the
 * extraction; without one, the extraction settings come from the extraction
 * record and the caller's fallbacks fill the rest.
 *
 * Refused with `EXTRACTION_INCOMPLETE` for a book without pages and for one whose
 * extraction is not complete, so a version always describes stored pages.
 * The caller holds the book's writer lease.
 */
export function assessSourceFromStorage(storage: Storage, bookDir: string, options: StorageAssessmentOptions): WrittenSourceAssessment {
  assertExtractionReadable(bookDir)
  if (storage.getPages().length === 0) throw new ExtractionAdmissionError("EXTRACTION_INCOMPLETE")

  const latest = latestVersion(storage)
  const manifest = readExtractionManifest(bookDir)
  const recorded: ExtractionAssessmentSettings = latest
    ? {
        figureExtractionMode: latest.settings.figureExtractionMode,
        removeWatermarks: latest.settings.removeWatermarks,
        spreadMode: latest.settings.spreadMode,
        spreadPairs: latest.settings.spreadPairs,
        startPage: latest.settings.startPage,
        endPage: latest.settings.endPage,
      }
    : manifest
      ? {
          figureExtractionMode: figureExtractionModeFromFlags(manifest.inputs),
          removeWatermarks: manifest.inputs.removeWatermarks,
          spreadMode: manifest.inputs.spreadMode,
          spreadPairs: manifest.inputs.spreadPairs,
          startPage: manifest.inputs.startPage,
          endPage: manifest.inputs.endPage,
        }
      : options.extractionSettings()
  // The spreads route reconciles the book to exactly these pairs, whatever it was extracted with.
  const extraction: ExtractionAssessmentSettings = options.appliedSpreadPairs
    ? { ...recorded, spreadMode: false, spreadPairs: [...options.appliedSpreadPairs] }
    : recorded

  const signals = new Map([...reusableSignals(latest, storage), ...(options.freshSignals ?? [])])
  const assessment = SourceAssessment.parse(assessSource({
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    trigger: options.trigger,
    assessedExtraction: manifest?.attemptId ?? null,
    pdf: latest?.source ?? {
      producer: null, creator: null, format: null, encryption: null,
      ...options.pdf(),
      producerFamily: "other", permissions: null, structure: null,
    },
    settings: { ...extraction, ...options.settings },
    spreadSuggestions: openSpreadSuggestions(storage),
    pages: withEvidenceHashes(storage, pageInputsFromStorage(storage, signals, { removeWatermarks: extraction.removeWatermarks })),
  }))
  return { version: storage.putNodeData("source-assessment", "book", assessment), assessment }
}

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
export function storedBookAssessmentContext(
  storage: Storage, label: string, booksDir: string, configPath?: string,
): Pick<StorageAssessmentOptions, "settings" | "extractionSettings" | "pdf"> {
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

/**
 * Reassess (SPEC-0021, §Lifecycle), for the API route and `pnpm pipeline
 * assess-source`: appends a version built from what the book stores. Refused
 * with `SourceAssessmentNotApplicableError` for a book whose working source is
 * not a PDF, and with `EXTRACTION_INCOMPLETE` for a book without pages or
 * without a complete extraction. The caller holds the book's writer lease.
 */
export function reassessSourceBook(storage: Storage, label: string, booksDir: string, configPath?: string): WrittenSourceAssessment {
  const bookDir = path.join(path.resolve(booksDir), label)
  if (isImportedAdtProject(bookDir)) throw new SourceAssessmentNotApplicableError()
  return assessSourceFromStorage(storage, bookDir, { ...storedBookAssessmentContext(storage, label, booksDir, configPath), trigger: "reassess" })
}

/** Whether a version was assessed with the downstream settings given: the two the rules read. */
export function assessedWithSettings(assessment: Pick<SourceAssessment, "settings">, settings: AssessmentSettings): boolean {
  return assessment.settings.editingLanguage === settings.editingLanguage
    && assessment.settings.segmentationEnabled === settings.segmentationEnabled
}

/**
 * The hook of a downstream-setting change (§Snapshot and current settings):
 * appends a `settings-change` version (`metadata` when the metadata step calls it) when the latest one was assessed with
 * other downstream settings than those in effect, or describes pages the book no
 * longer has. Comparing with the stored version, and not with the value before
 * the save, also repairs a change an earlier call missed.
 *
 * Returns null, and writes nothing, for a book without a version, without pages
 * or without a complete extraction, and for a stored node that is not an
 * assessment: a save never creates the first version. The caller holds the
 * book's writer lease and decides what a failure means for the save.
 */
export function refreshSourceAssessmentSettings(
  storage: Storage, bookDir: string, options: Pick<StorageAssessmentOptions, "settings" | "generatedAt">,
  trigger: "settings-change" | "metadata" = "settings-change",
): WrittenSourceAssessment | null {
  if (storage.getNodeItemIds("source-assessment").length === 0) return null
  const latest = latestVersion(storage)
  if (!latest || storage.getPages().length === 0) return null
  const manifest = readExtractionManifest(bookDir)
  if (manifest && manifest.status !== "complete") return null

  if (assessedWithSettings(latest, options.settings) && sourceAssessmentFreshness(latest.pages, pageEvidenceHashes(storage)) === "current") return null
  // The latest version says what the PDF is and what it was extracted with, so no fallback is read.
  const carried = (): never => { throw new Error("Source assessment: the latest version carries the extraction settings and the PDF facts") }
  return assessSourceFromStorage(storage, bookDir, { ...options, trigger, extractionSettings: carried, pdf: carried })
}

/**
 * The hook of the `metadata` step, for both runners (decision 31): the step sets
 * the book's language, which is the effective editing language while the
 * configuration names none. Best-effort: a failure is logged and never fails the
 * step.
 */
export function refreshSourceAssessmentAfterMetadata(
  storage: Storage, bookDir: string, config: AppConfig, metadata: Pick<BookMetadata, "language_code"> | null,
): void {
  try {
    // Its own trigger: the step set the book's language, the user changed no setting.
    const written = refreshSourceAssessmentSettings(storage, bookDir, { settings: effectiveAssessmentSettings(config, metadata) }, "metadata")
    if (written) console.log(`[metadata] source assessment: version ${written.version} records the book's language`)
  } catch (error) {
    console.warn(`[metadata] source assessment: it could not be updated for the book's language: ${error instanceof Error ? error.message : String(error)}`)
  }
}
