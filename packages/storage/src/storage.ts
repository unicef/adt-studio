import type { IdentityHistoryRecord } from "@adt/types"
import type { ExtractedPage } from "@adt/pdf"
import type { LlmLogEntry } from "@adt/llm"
import type { CapturedPromptInput, ExtractRerunDiscards, OutputInputEvidence, RenderMethodValue, StepWarning, StepWarningSource, StepWarningView } from "@adt/types"
import type { ExtractOnlyInspection } from "./extract-only.js"

export interface PageData {
  pageId: string
  pageNumber: number
  text: string
}

export interface ImageData {
  /** Storage identity is requested by admission checks, not exposed in ordinary page reads. */
  storedAsset?: { relativePath: string; hash: string; source: string }
  imageId: string
  width: number
  height: number
  /** Content hash of the stored bytes; identical values mean identical pixels. */
  hash?: string
  /** How this image was produced: vector SVG render, page crop, or direct raster extraction */
  renderMethod?: RenderMethodValue
  /** Placement on the page in PDF points (top-left origin), when known. */
  bounds?: { x: number; y: number; width: number; height: number }
}

export interface NodeDataRow {
  version: number
  data: unknown
}

export interface CroppedImageInput {
  imageId: string
  pageId: string
  version: number
  buffer: Buffer
  width: number
  height: number
}

export interface SegmentedImageInput {
  sourceImageId: string
  segmentIndex: number
  pageId: string
  version: number
  buffer: Buffer
  width: number
  height: number
  /**
   * Placement of this segment on the page in PDF points (top-left origin),
   * derived from the source image's placement. Persisted so recrop-from-page
   * can overlay the crop box where the segment was extracted.
   */
  bounds?: { x: number; y: number; width: number; height: number }
}

export interface TranslatedImageInput {
  input?: OutputInputEvidence
  /** Server-owned (SPEC-0011 AC-12): the prompt input the guarded generated
   * publication admitted. Stored only together with `input`; evidence only. */
  promptInput?: CapturedPromptInput
  sourceImageId: string
  pageId: string
  languageCode: string
  buffer: Buffer
  /** MIME type of the buffer; selects the on-disk extension. Defaults to PNG. */
  mimeType?: string
  width: number
  height: number
}

export interface SignLanguageVideoData {
  videoId: string
  sectionId: string | null
  originalName: string
  mimeType: string
  sizeBytes: number
  createdAt: string
}

export interface StepRunRow {
  step: string
  status: string
  error: string | null
  message: string | null
  /** A done step's warnings (SPEC-0021, §Step warnings); null when it has none or is not done. */
  warnings: StepWarningView[] | null
  /** `recorded` by this app, a `legacy` completion by an older one, or `mixed` (an assembled book with legacy parts); null when the step is not done. */
  warningSource: StepWarningSource | null
  /** For a `mixed` step of an assembled book, the number of parts an older app completed; null otherwise. */
  legacyParts: number | null
}

export interface Storage {
  /** Canonical book-owned asset root, available on real filesystem storage. */
  readonly bookDir?: string
  /** Existing durable book identity; reads never create a new identity. */
  getBookIdentity?(): string | null
  /** SPEC-0003 RAC-20: read-only, fail-closed check that the book holds only
   * Extract output and pre-Extract configuration. Never throws for a finding. */
  inspectExtractOnly?(): ExtractOnlyInspection
  /** SPEC-0003 RAC-24: a digest of the content a retry or replace discards.
   * It changes with any version of an Extract node, any image row and the
   * extraction record, and with nothing a reset keeps. Read-only. */
  readExtractContentToken?(): string
  /** SPEC-0003 RAC-22/23, reset step 4: delete what Extract produced. One
   * transaction removes the Extract-owned node versions, every page and image
   * row and the Extract steps' run records; the files in `images/` and
   * `.debug-images/` (except the Add Book assistant's page images named by its
   * kept LLM log rows) are deleted after it commits. Fonts, typography, the LLM
   * log and every file outside those two folders are kept. The caller holds the
   * writer lease and has already marked the extraction record as failed. */
  resetExtractData?(): void
  /** Reset step 5: the first thing a completed reset should not have left
   * behind (a table, node or file name, never book content), or null. */
  findExtractResetLeftover?(): string | null
  /** RAC-24: how much a replace would discard, by cheap counts. */
  countExtractDiscards?(): ExtractRerunDiscards
  /** Run all storage operations in one SQLite transaction. Nested calls join
   *  the outer transaction. Any thrown error rolls the whole operation back. */
  transaction<T>(operation: () => T): T
  /** Synchronous consistent read in a deferred transaction. Joins an existing
   * transaction; never retain the snapshot across provider calls or awaits. */
  readSnapshot<T>(operation: () => T): T
  clearExtractedData(): void
  clearNodesByType(nodes: string[], itemId?: string): void
  putExtractedPage(page: ExtractedPage): void
  deletePage(pageId: string): void

  getPages(): PageData[]
  getPageImageBase64(pageId: string): string
  getImageBase64(imageId: string): string
  getImageDimensions(imageId: string): { width: number; height: number } | null
  /** Look up basic metadata for an image: its page id and book-relative path on disk. */
  getImageMeta(imageId: string): { pageId: string; relativePath: string; hash?: string; width?: number; height?: number } | null
  getPageImages(pageId: string, includeStoredAsset?: boolean): ImageData[]

  /** Write a cropped image to disk as {imageId}_crop_v{version}.png and register it in the DB with source="crop". */
  putCroppedImage(input: CroppedImageInput): void

  /** Write a segmented image to disk as {sourceImageId}_seg{NNN}_v{version}.png and register it in the DB with source="segment". */
  putSegmentedImage(input: SegmentedImageInput): void

  /** Write a localized image variant to disk as {sourceImageId}_tr_{langCode}.{ext} (extension from input.mimeType, default png) and register it in the DB with source="translate". Returns the new image id. */
  putTranslatedImage(input: TranslatedImageInput): string

  /** Retire translated image rows, retaining physical files and version history. Optionally restrict to a set of source image ids and/or languages. */
  clearTranslatedImages(filter?: { sourceImageIds?: string[]; languageCodes?: string[] }): void

  putNodeData(node: string, itemId: string, data: unknown): number
  /** Newest node_data write across every node but the excluded ones. */
  latestNodeWriteExcluding(...excluded: string[]): number | null
  /** Current output, or null when absent or explicitly invalidated. */
  getLatestNodeData(node: string, itemId: string): NodeDataRow | null
  /**
   * Every stored version for (node, itemId), oldest first — including versions
   * the current pointer has moved past and null invalidation versions.
   * Used to allocate ids that were never
   * used by *any* version, so a rollback can't make a fresh id collide with a
   * retired one.
   */
  getAllNodeVersions(node: string, itemId: string): NodeDataRow[]
  /** Exact history bytes on this connection; restore isolates malformed rows
   * without weakening strict identity-history reads. */
  getAllNodeVersionsRaw(node: string, itemId: string): Array<{ version: number; data: string | null }>
  /** Extant history plus verified retired evidence, for existing ID allocators. */
  readIdentityHistory?(nodes: readonly string[], itemId?: string): IdentityHistoryRecord[]
  /** Validate the tracking schema before work that must append witnessed output.
   * This does not scan historical payloads or require unrelated rows to decode. */
  assertHistoryEvidence?(): void
  /** Stream verified evidence into a pure, compact identity projection. */
  readIdentityHistoryIds?(nodes: readonly string[], project: (record: IdentityHistoryRecord) => readonly string[], itemId?: string): string[]
  /**
   * Every item id this node holds data for, in id order.
   *
   * For the book-scoped nodes whose item id is a language code (`tts`,
   * `tts-timestamps`), where a caller reconciling the whole book has to reach
   * every language row — including the legacy `pt_BR` spelling alongside the
   * canonical `pt-BR`. Reading and writing back the id this returns keeps that
   * alias handling out of the caller entirely.
   */
  getNodeItemIds(node: string): string[]
  /** Point (node, itemId) at an existing version without creating a new one
   *  (rollback). Returns false if that version doesn't exist. */
  setCurrentNodeVersion(node: string, itemId: string, version: number): boolean
  /** The active version pointer, or null when unset (current == MAX). */
  getSelectedNodeVersion(node: string, itemId: string): number | null

  getCurrentNodeVersion(node: string, itemId: string): number | null

  /** SPEC-0011 AC-12: register an image the Storyboard image generator wrote to
   *  `record.asset.relativePath` (row `source="crop"`, as before) together with
   *  its generation record, in one transaction. The id must be new: neither an
   *  image row nor any generation or edit record version may exist for it. The
   *  file's bytes must match the record's sha256. The file itself is not part of
   *  the transaction. */
  putGeneratedImage(record: import("@adt/types").GeneratedImageProvenance): void
  /** The same for an image the Storyboard image editor wrote, with its edit record. */
  putEditedImage(record: import("@adt/types").EditedImageProvenance): void

  /** Mark a pipeline step as started (running). */
  markStepStarted(step: string): void
  /** Mark a pipeline step as completed. `message` is its English note (NULL
   *  when omitted); `warnings` are persisted typed in an envelope stamped with
   *  this completion, empty when clean (SPEC-0021, §Step warnings). */
  markStepCompleted(step: string, message?: string, warnings?: StepWarning[]): void
  /** Mark a pipeline step as skipped. */
  markStepSkipped(step: string, message?: string): void
  /** Record a step error. Can be called multiple times (last error wins). */
  recordStepError(step: string, error: string): void
  /** Update the progress message for a running step (e.g., "5/120"). */
  updateStepMessage(step: string, message: string): void
  /** Get all step run records. */
  getStepRuns(): StepRunRow[]
  /** Clear step run records for specific steps (used when clearing downstream data). */
  clearStepRuns(steps: string[]): void
  /** Delete step run records still marked 'running'. Used when a run is
   *  cancelled: in-flight steps return to idle rather than showing as errored. */
  clearRunningStepRuns(): void

  /** Get a compact fingerprint of all entity versions for cache invalidation. */
  getNodeVersionFingerprint(excludeNodes?: string[]): Array<{ node: string; itemId: string; version: number }>

  appendLlmLog(entry: LlmLogEntry): void

  /** Store a debug image (e.g. screenshot) by hash as a file under the book directory. */
  putDebugImage(hash: string, data: Buffer): void
  /** Clear all debug images (used when regenerating storyboard outputs). */
  clearDebugImages(): void

  /** Add a sign language video to the book. */
  putSignLanguageVideo(videoId: string, buffer: Buffer, originalName: string, mimeType: string): void
  /** List all sign language videos. */
  getSignLanguageVideos(): SignLanguageVideoData[]
  /** Assign a sign language video to a section (or null to unassign). */
  assignSignLanguageVideo(videoId: string, sectionId: string | null): void
  /** Delete a sign language video. */
  deleteSignLanguageVideo(videoId: string): void
  /** Get the file path for a sign language video (for serving). */
  getSignLanguageVideoPath(videoId: string): string | null

  close(): void
}
