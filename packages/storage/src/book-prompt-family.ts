/**
 * SPEC-0011 slice D (#1368): legacy evidence and first materialization of one
 * book prompt family.
 *
 * Production reaches it only through the `@adt/storage/internal/book-prompt-family`
 * subpath, from the API's family service and the pipeline's read-only capture,
 * for the one activated family (`page_sectioning`). Every other prompt name
 * stays on legacy precedence.
 *
 * Observation. The evidence covers exactly the locations the legacy
 * reader (`@adt/llm` `prompt.ts`) can reach for one family under
 * `<book>/prompts`. They are found with two listings: `<book>/prompts` for the
 * flat files and the model folders, and `<book>/prompts/.versions` for the
 * versions directories. Each model folder costs one `lstat`.
 *
 * A versions directory with a usable `.current` costs a pointer read and the
 * target file. One without a usable pointer is listed once to find the
 * reader's code-unit last `.liquid` name. That order is the reader's
 * compatibility rule inside one directory; it is never used to order history
 * or to compare models.
 *
 * Given the recorded evidence, a re-observation lists no versions directory
 * whose recorded entry still holds. Its cost therefore does not depend on how
 * many history files the book has.
 *
 * Fail-closed. A link or special file, a read error other than absence, a
 * name the reader could reach but the evidence cannot record (case variants
 * included), and more locations than the schema bounds all throw
 * `BookPromptFamilyUnavailableError`. The family then stays legacy on the
 * read-only projection. Absence is only ever `ENOENT`.
 *
 * Materialization reads every history file of every recorded versions
 * directory and refuses invalid UTF-8 or oversized content. It commits one
 * generation-1 publication through the book writer, guarded immediately
 * before the namespace rename.
 *
 * Not detected, by design of the evidence:
 * - a file added to a listing (pointerless) directory that leaves the
 *   recorded last name in place;
 * - an edit to a history file no entry records;
 * - any edit that leaves every recorded location unchanged.
 *
 * A released pre-D build does not honour the book writer gate. A write it
 * makes between the guard's last read and the rename is not excluded; the
 * call's own post-commit re-observation reports it (`diverged`). That is
 * detection, not exclusion.
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  PROMPT_LEGACY_EVIDENCE_FORMAT,
  PROMPT_LEGACY_INVENTORY_MAX_ENTRIES,
  PROMPT_MATERIALIZE_MAX_COPIES,
  PROMPT_TEMPLATE_MAX_LENGTH,
  PromptLegacyEvidence,
  PromptLegacyModelSegment,
  PromptLegacyVersionFileName,
  promptLegacyEvidenceCanonical,
  promptLegacyEvidenceKey,
  type BookPromptRoot,
  type MaterializeSelection,
  type PromptLegacyCopy,
  type PromptLegacyEvidenceEntry,
  type LegacyFamilyProjection,
  type PromptMutationResult,
  type PromptNamespaceState,
  type PromptVersionMetadata,
  type SavePromptInput,
} from "@adt/types"
import {
  bookFamilyRevisionInputs,
  captureBookFamilyRequests,
  capturePromptSources,
  createPromptEngine,
  type BookFamilySelectionFact,
  type CapturedPromptSources,
  type PromptEngine,
} from "@adt/llm"
import { PromptStoreError, listBookPromptVersions, mutateBookPrompt, readBookPromptNamespace, readBookPromptVersion } from "./book-prompt-writer.js"

/** The writer types a consumer of this service needs; the writer itself is never imported outside this module. */
export { BookPromptOutcomeUnknownError, PromptStoreError, listBookPromptVersions, readBookPromptVersion } from "./book-prompt-writer.js"

const VERSIONS_DIR = ".versions"
const CURRENT_FILE = ".current"
const LIQUID = ".liquid"
const NO_BOUND_INPUTS = "0".repeat(64)

export type BookPromptFamilyUnavailableReason =
  | "unsafe-location"
  | "unreadable"
  | "unrecordable-name"
  | "invalid-utf8"
  | "too-large"
  | "too-many-locations"
  | "too-many-copies"
  | "changed-during-read"

/**
 * The family cannot be observed or retained safely. Raised before any
 * publication: the family stays legacy and nothing was written. After a
 * committed materialization it is never thrown; the same condition is
 * reported in `BookPromptFamilyMaterialized.postCommit` instead.
 */
export class BookPromptFamilyUnavailableError extends Error {
  readonly code = "BOOK_PROMPT_FAMILY_UNAVAILABLE" as const
  constructor(
    readonly family: string,
    readonly reason: BookPromptFamilyUnavailableReason,
    /** Location relative to `<book>/prompts`; never an absolute path. */
    readonly location: string,
  ) {
    super(`BOOK_PROMPT_FAMILY_UNAVAILABLE: ${family}: ${reason} at ${location}`)
    this.name = "BookPromptFamilyUnavailableError"
  }
}

const sha256 = (data: Buffer | string): string => crypto.createHash("sha256").update(data).digest("hex")
const isSegment = (value: string): boolean => PromptLegacyModelSegment.safeParse(value).success
const isRecordableName = (value: string): boolean => PromptLegacyVersionFileName.safeParse(value).success
/** The legacy reader's `.current` rule (`prompt.ts` `isValidCurrentVersion`). */
const readerAcceptsPointer = (name: string): boolean =>
  name.endsWith(LIQUID) && !name.includes("/") && !name.includes("\\") && !name.includes("..")

type Kind = "missing" | "file" | "dir"

function kindOf(family: string, promptsDir: string, relative: string): Kind {
  let stat: fs.Stats
  try {
    stat = fs.lstatSync(path.join(promptsDir, relative))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === "ENOENT") return "missing"
    // ENOTDIR: a path component is a file, so the reader cannot reach it either way; still refused, never absent.
    throw new BookPromptFamilyUnavailableError(family, "unreadable", relative)
  }
  if (stat.isFile()) return "file"
  if (stat.isDirectory()) return "dir"
  throw new BookPromptFamilyUnavailableError(family, "unsafe-location", relative)
}

function readBytes(family: string, promptsDir: string, relative: string): Buffer {
  const kind = kindOf(family, promptsDir, relative)
  // Gone since it was listed (for example an old-build Use default meanwhile): unreadable now, not unsafe.
  if (kind === "missing") throw new BookPromptFamilyUnavailableError(family, "unreadable", relative)
  if (kind !== "file") throw new BookPromptFamilyUnavailableError(family, "unsafe-location", relative)
  try {
    return fs.readFileSync(path.join(promptsDir, relative))
  } catch {
    throw new BookPromptFamilyUnavailableError(family, "unreadable", relative)
  }
}

function list(family: string, promptsDir: string, relative: string): fs.Dirent[] {
  try {
    return fs.readdirSync(path.join(promptsDir, relative), { withFileTypes: true })
  } catch (error) {
    // A book with no prompts directory at all has no legacy locations (absence is only ever ENOENT,
    // and only at the root: a listed directory that vanished is unreadable, as is every other error).
    if (relative === "" && (error as NodeJS.ErrnoException).code === "ENOENT" && isAbsent(promptsDir)) return []
    throw new BookPromptFamilyUnavailableError(family, "unreadable", relative || ".")
  }
}

/** Nothing at all exists at `file` (`lstat` ENOENT): not a dangling link, not unreadable. */
function isAbsent(file: string): boolean {
  try {
    fs.lstatSync(file)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
  }
}

const fact = (bytes: Buffer) => ({ sha256: sha256(bytes), byteLength: bytes.length })

/**
 * The variant of a name the reader can reach for `family`: `null` for the base,
 * a segment for a variant, `undefined` for a name of another family. A name
 * that matches only when case is ignored is refused, since a case-insensitive
 * filesystem would serve it to the reader.
 */
function variantOf(family: string, name: string, suffix: string, relative: string): string | null | undefined {
  const lower = name.toLowerCase()
  const base = `${family}${suffix}`.toLowerCase()
  const prefix = `${family}__`.toLowerCase()
  if (lower !== base && !(lower.startsWith(prefix) && lower.endsWith(suffix.toLowerCase()))) return undefined
  if (name === `${family}${suffix}`) return null
  const variant = name.slice(family.length + 2, name.length - suffix.length)
  if (name.startsWith(`${family}__`) && name.endsWith(suffix) && isSegment(variant)) return variant
  throw new BookPromptFamilyUnavailableError(family, "unrecordable-name", relative)
}

const versionsDir = (family: string, variant: string | null) => path.join(VERSIONS_DIR, variant === null ? family : `${family}__${variant}`)

type VersionsSelection = Extract<PromptLegacyEvidenceEntry, { location: "versions" }>["selection"]

function namedFile(family: string, promptsDir: string, dir: string, name: string) {
  if (!isRecordableName(name)) throw new BookPromptFamilyUnavailableError(family, "unrecordable-name", path.join(dir, name))
  return { name, ...fact(readBytes(family, promptsDir, path.join(dir, name))) }
}

function observeVersions(family: string, promptsDir: string, dir: string, recorded: VersionsSelection | undefined): VersionsSelection {
  const currentPath = path.join(dir, CURRENT_FILE)
  let currentSha256: string | null = null
  if (kindOf(family, promptsDir, currentPath) !== "missing") {
    const raw = readBytes(family, promptsDir, currentPath)
    currentSha256 = sha256(raw)
    const pointed = raw.toString("utf8").trim()
    if (readerAcceptsPointer(pointed)) {
      const target = path.join(dir, pointed)
      const kind = kindOf(family, promptsDir, target)
      if (kind === "dir") throw new BookPromptFamilyUnavailableError(family, "unsafe-location", target)
      if (kind === "file") return { via: "pointer", currentSha256, file: namedFile(family, promptsDir, dir, pointed) }
    }
  }
  // No usable pointer. A recorded listing entry whose file is still there is re-read by name, not re-listed:
  // a later name appended to this directory is the stated limit, not claimed as detected.
  if (recorded?.via === "listing" && recorded.file && kindOf(family, promptsDir, path.join(dir, recorded.file.name)) === "file") {
    return { via: "listing", currentSha256, file: namedFile(family, promptsDir, dir, recorded.file.name) }
  }
  if (recorded?.via === "listing" && recorded.file === null) return { via: "listing", currentSha256, file: null }
  const last = list(family, promptsDir, dir).map((entry) => entry.name).filter((name) => name.endsWith(LIQUID)).sort().at(-1)
  return { via: "listing", currentSha256, file: last === undefined ? null : namedFile(family, promptsDir, dir, last) }
}

/**
 * Observes the family's legacy locations and returns canonical evidence with
 * its server-computed digest. With `recorded` (a materialized family's marker
 * evidence) it is the bounded steady re-observation.
 */
export function observeLegacyEvidence(promptsDir: string, family: string, recorded?: PromptLegacyEvidence): PromptLegacyEvidence {
  const entries: PromptLegacyEvidenceEntry[] = []
  const add = (entry: PromptLegacyEvidenceEntry, relative: string) => {
    if (entries.length >= PROMPT_LEGACY_INVENTORY_MAX_ENTRIES) throw new BookPromptFamilyUnavailableError(family, "too-many-locations", relative)
    entries.push(entry)
  }
  const recordedByKey = new Map((recorded?.entries ?? []).map((entry) => [promptLegacyEvidenceKey(entry), entry]))

  for (const entry of list(family, promptsDir, "")) {
    const name = entry.name
    const flat = variantOf(family, name, LIQUID, name)
    if (flat !== undefined) {
      add({ location: "flat", variant: flat, ...fact(readBytes(family, promptsDir, name)) }, name)
      continue
    }
    const lower = name.toLowerCase()
    if (!isSegment(lower)) continue // not a folder the model-id sanitizer can produce
    const file = path.join(name, `${family}${LIQUID}`)
    if (entry.isSymbolicLink()) {
      if (fs.existsSync(path.join(promptsDir, file))) throw new BookPromptFamilyUnavailableError(family, "unsafe-location", name)
      continue
    }
    if (!entry.isDirectory()) continue
    if (kindOf(family, promptsDir, file) === "missing") continue
    if (name !== lower) throw new BookPromptFamilyUnavailableError(family, "unrecordable-name", name)
    add({ location: "model-folder", folder: name, ...fact(readBytes(family, promptsDir, file)) }, file)
  }

  const versionsKind = kindOf(family, promptsDir, VERSIONS_DIR)
  if (versionsKind === "file") throw new BookPromptFamilyUnavailableError(family, "unsafe-location", VERSIONS_DIR)
  if (versionsKind === "dir") {
    for (const entry of list(family, promptsDir, VERSIONS_DIR)) {
      const relative = path.join(VERSIONS_DIR, entry.name)
      const variant = variantOf(family, entry.name, "", relative)
      if (variant === undefined) continue
      if (!entry.isDirectory()) throw new BookPromptFamilyUnavailableError(family, "unsafe-location", relative)
      const previous = recordedByKey.get(promptLegacyEvidenceKey({ location: "versions", variant }))
      const selection = observeVersions(family, promptsDir, relative, previous?.location === "versions" ? previous.selection : undefined)
      add({ location: "versions", variant, selection }, relative)
    }
  }

  entries.sort((a, b) => {
    const left = promptLegacyEvidenceKey(a)
    const right = promptLegacyEvidenceKey(b)
    return left < right ? -1 : left > right ? 1 : 0
  })
  return PromptLegacyEvidence.parse({
    format: PROMPT_LEGACY_EVIDENCE_FORMAT,
    family,
    entries,
    digest: sha256(promptLegacyEvidenceCanonical(family, entries)),
  })
}

/** Names of every `.liquid` file in each recorded versions directory, by evidence key: the full history. */
type HistoryNames = Map<string, string[]>

function historyNames(family: string, promptsDir: string, evidence: PromptLegacyEvidence): HistoryNames {
  const names: HistoryNames = new Map()
  for (const entry of evidence.entries) {
    if (entry.location !== "versions") continue
    const dir = versionsDir(family, entry.variant)
    names.set(promptLegacyEvidenceKey(entry), list(family, promptsDir, dir).map((item) => item.name).filter((name) => name.endsWith(LIQUID)).sort())
  }
  return names
}

function legacyContent(family: string, promptsDir: string, relative: string): string {
  const bytes = readBytes(family, promptsDir, relative)
  const content = bytes.toString("utf8")
  if (!Buffer.from(content, "utf8").equals(bytes)) throw new BookPromptFamilyUnavailableError(family, "invalid-utf8", relative)
  if (content.length > PROMPT_TEMPLATE_MAX_LENGTH) throw new BookPromptFamilyUnavailableError(family, "too-large", relative)
  return content
}

/**
 * Every legacy copy of the family, all history included: each flat and
 * model-folder file, and every `.liquid` file of each recorded versions
 * directory (one listing each, a first-time cost). Order is by evidence key,
 * then name: identity order, not chronology.
 */
function collectLegacyCopies(family: string, promptsDir: string, evidence: PromptLegacyEvidence, history: HistoryNames): PromptLegacyCopy[] {
  const copies: PromptLegacyCopy[] = []
  const add = (copy: PromptLegacyCopy, relative: string) => {
    if (copies.length >= PROMPT_MATERIALIZE_MAX_COPIES) throw new BookPromptFamilyUnavailableError(family, "too-many-copies", relative)
    copies.push(copy)
  }
  for (const entry of evidence.entries) {
    if (entry.location === "flat") {
      const relative = entry.variant === null ? `${family}${LIQUID}` : `${family}__${entry.variant}${LIQUID}`
      add({ source: { location: "flat", variant: entry.variant }, content: legacyContent(family, promptsDir, relative), savedModel: entry.variant }, relative)
    } else if (entry.location === "model-folder") {
      const relative = path.join(entry.folder, `${family}${LIQUID}`)
      add({ source: { location: "model-folder", folder: entry.folder }, content: legacyContent(family, promptsDir, relative), savedModel: entry.folder }, relative)
    } else {
      const dir = versionsDir(family, entry.variant)
      for (const name of history.get(promptLegacyEvidenceKey(entry)) ?? []) {
        const relative = path.join(dir, name)
        if (!isRecordableName(name)) throw new BookPromptFamilyUnavailableError(family, "unrecordable-name", relative)
        add({ source: { location: "versions", variant: entry.variant, name }, content: legacyContent(family, promptsDir, relative), savedModel: entry.variant }, relative)
      }
    }
  }
  return copies
}

function bookPromptsDir(bookDir: string): string {
  try {
    return path.join(fs.realpathSync(bookDir), "prompts")
  } catch {
    throw new PromptStoreError("PROMPT_INVALID_INPUT", "Book directory does not exist")
  }
}

const selectionIdOf = (state: PromptNamespaceState) => (state.state === "legacy" ? null : state.selection.selectionId)

/** What every read and write of one family's revision is computed with: the shared prompts root and the effective model. */
export interface BookPromptFamilyContext {
  /** The shared prompts root (`PROMPTS_DIR`): the family's Use default comes from it. */
  promptsRoot: string
  /** The effective model the family is read, edited or rendered with. A read and the write presenting its revision pass the same model. */
  modelId: string
  basePromptModelId: string
}

/**
 * The single composition of the revision inputs (`@adt/llm`
 * `bookFamilyRevisionInputs`), with this module's server-side observer. It
 * binds both the fresh evidence and the model's inherited content.
 */
function revisionInputs(promptsDir: string, family: string, context: BookPromptFamilyContext, recorded: PromptLegacyEvidence | undefined) {
  try {
    return bookFamilyRevisionInputs({
      roots: { book: promptsDir, prompts: context.promptsRoot },
      family,
      modelId: context.modelId,
      basePromptModelId: context.basePromptModelId,
      observeLegacyEvidence: (name) => observeLegacyEvidence(promptsDir, name, recorded),
    })
  } catch (error) {
    // `@adt/llm` wraps any observer failure as `namespace-unavailable`; this module's own scoped reason is the precise one.
    const cause = (error as { cause?: unknown }).cause
    if (cause instanceof BookPromptFamilyUnavailableError) throw cause
    throw error
  }
}

/**
 * The server-side observer for `captureBookFamilyRequests`. For a committed
 * family it is the bounded steady re-observation against the marker's
 * evidence; otherwise it is the full observation.
 */
export function bookPromptFamilyObserver(root: BookPromptRoot): (family: string) => PromptLegacyEvidence {
  const promptsDir = bookPromptsDir(root.bookDir)
  return (family) => {
    const committed = readBookPromptNamespace(root, family, NO_BOUND_INPUTS)
    return observeLegacyEvidence(promptsDir, family, committed.state === "legacy" ? undefined : committed.legacyEvidence)
  }
}

export interface BookPromptFamilyRead {
  /** Revision bound to the `@adt/llm` composition of the fresh evidence and the model's inherited content (never from a client). */
  state: PromptNamespaceState
  /** This read's fresh observation. */
  evidence: PromptLegacyEvidence
  /** A committed family whose legacy files no longer match the evidence in effect: a scoped conflict. */
  diverged: boolean
  /** The differing location keys when diverged, else empty. */
  differingKeys: readonly string[]
  /**
   * When diverged: one restorable file per changed location of this read's
   * fresh observation (the flat or model-folder file; for `versions`, the file
   * its pointer or listing selects), with its fresh digest and length and no
   * bytes. A location that disappeared, or a versions directory that selects no
   * file, has a differing key but no entry. Empty otherwise.
   */
  outsideChanges: readonly BookPromptOutsideChange[]
}

export interface BookPromptOutsideChange {
  readonly source: PromptLegacyCopy["source"]
  readonly sha256: string
  readonly byteLength: number
}

/**
 * Gate-free read of one book family for one effective model. Throws
 * `BookPromptFamilyUnavailableError` (fail-closed) when the locations cannot
 * be observed safely, and `PromptInputUnavailableError` when the `@adt/llm`
 * capture refuses the observation.
 */
export function readBookPromptFamily(root: BookPromptRoot, family: string, context: BookPromptFamilyContext): BookPromptFamilyRead {
  const promptsDir = bookPromptsDir(root.bookDir)
  const before = readBookPromptNamespace(root, family, NO_BOUND_INPUTS)
  const recorded = before.state === "legacy" ? undefined : before.legacyEvidence
  const inputs = revisionInputs(promptsDir, family, context, recorded)
  const state = readBookPromptNamespace(root, family, inputs.boundInputsDigest)
  if (state.state !== before.state || selectionIdOf(state) !== selectionIdOf(before)) {
    throw new BookPromptFamilyUnavailableError(family, "changed-during-read", ".prompt-store")
  }
  const diverged = recorded !== undefined && recorded.digest !== inputs.evidence.digest
  const differingKeys = diverged ? differingLegacyKeys(recorded!, inputs.evidence) : []
  return { state, evidence: inputs.evidence, diverged, differingKeys, outsideChanges: outsideChangesOf(inputs.evidence, differingKeys) }
}

/** The file each differing location of `evidence` selects, from that same evidence (no second read, no bytes). */
function outsideChangesOf(evidence: PromptLegacyEvidence, differingKeys: readonly string[]): BookPromptOutsideChange[] {
  const changed = new Set(differingKeys)
  const changes: BookPromptOutsideChange[] = []
  for (const entry of evidence.entries) {
    if (!changed.has(promptLegacyEvidenceKey(entry))) continue
    if (entry.location === "flat") changes.push({ source: { location: "flat", variant: entry.variant }, sha256: entry.sha256, byteLength: entry.byteLength })
    else if (entry.location === "model-folder") changes.push({ source: { location: "model-folder", folder: entry.folder }, sha256: entry.sha256, byteLength: entry.byteLength })
    else if (entry.selection.file) {
      const file = entry.selection.file
      changes.push({ source: { location: "versions", variant: entry.variant, name: file.name }, sha256: file.sha256, byteLength: file.byteLength })
    }
  }
  return changes
}

/** A legacy file a Restore can name in this read, with its fresh digest and length. */
export interface BookPromptLegacyCandidate {
  readonly source: PromptLegacyCopy["source"]
  readonly sha256: string
  readonly byteLength: number
}

/**
 * Every Restore candidate of one coherent family read: the committed versions
 * (the whole retained history; none while legacy) and the legacy files a
 * Restore can map inside the writer gate (every history file of every location
 * while legacy; every file of each changed location while diverged; none
 * otherwise). Throws `BookPromptFamilyUnavailableError` (`changed-during-read`)
 * when a second read of the family, or of any history listing, differs: the
 * inventory is never assembled from two observations.
 */
export interface BookPromptRestoreCandidates {
  readonly read: BookPromptFamilyRead
  readonly versions: readonly PromptVersionMetadata[]
  readonly legacy: readonly BookPromptLegacyCandidate[]
}

function restorableCopies(family: string, promptsDir: string, read: BookPromptFamilyRead): { copies: PromptLegacyCopy[]; history: HistoryNames } {
  if (read.state.state !== "legacy" && !read.diverged) return { copies: [], history: new Map() }
  const history = historyNames(family, promptsDir, read.evidence)
  const copies = collectLegacyCopies(family, promptsDir, read.evidence, history)
  if (read.state.state === "legacy") return { copies, history }
  const changed = new Set(read.differingKeys)
  return { copies: copies.filter((copy) => changed.has(promptLegacyEvidenceKey(copy.source))), history }
}

const sameHistory = (a: HistoryNames, b: HistoryNames) =>
  a.size === b.size && [...a].every(([key, names]) => JSON.stringify(names) === JSON.stringify(b.get(key)))

function coherently<T>(root: BookPromptRoot, family: string, context: BookPromptFamilyContext, body: (read: BookPromptFamilyRead, promptsDir: string) => { value: T; history: HistoryNames }): { read: BookPromptFamilyRead; value: T } {
  const promptsDir = bookPromptsDir(root.bookDir)
  const read = readBookPromptFamily(root, family, context)
  const { value, history } = body(read, promptsDir)
  const again = readBookPromptFamily(root, family, context)
  const relisted = history.size === 0 ? history : historyNames(family, promptsDir, again.evidence)
  if (again.state.revision !== read.state.revision || !sameHistory(history, relisted)) {
    throw new BookPromptFamilyUnavailableError(family, "changed-during-read", ".")
  }
  return { read, value }
}

const legacyFact = (copy: PromptLegacyCopy): BookPromptLegacyCandidate => {
  const bytes = Buffer.from(copy.content, "utf8")
  return { source: copy.source, sha256: sha256(bytes), byteLength: bytes.length }
}

export function readBookPromptRestoreCandidates(root: BookPromptRoot, family: string, context: BookPromptFamilyContext): BookPromptRestoreCandidates {
  const { read, value } = coherently(root, family, context, (first, promptsDir) => {
    const versions = first.state.state === "legacy" ? [] : listBookPromptVersions(root, family)
    const { copies, history } = restorableCopies(family, promptsDir, first)
    return { value: { versions, legacy: copies.map(legacyFact) }, history }
  })
  return { read, ...value }
}

/** A Restore target by its server-issued identity: a committed version, or a legacy file by its source. */
export type BookPromptRestoreTarget = { kind: "version"; versionId: string } | { kind: "legacy"; source: PromptLegacyCopy["source"] }

/** The preview target is not a candidate of this read (gone, or never offered): nothing to preview. */
export class BookPromptRestoreTargetNotFoundError extends Error {
  readonly code = "PROMPT_RESTORE_TARGET_NOT_FOUND" as const
  constructor() {
    super("PROMPT_RESTORE_TARGET_NOT_FOUND: That version or file is no longer available to restore")
    this.name = "BookPromptRestoreTargetNotFoundError"
  }
}

/**
 * The bytes one Restore target would select, with the coherent read they were
 * observed in (the same candidates `readBookPromptRestoreCandidates` lists;
 * exact identity, no same-name or current-model fallback).
 */
export function readBookPromptRestorePreview(root: BookPromptRoot, family: string, context: BookPromptFamilyContext, target: BookPromptRestoreTarget): { read: BookPromptFamilyRead; content: string } {
  const { read, value } = coherently(root, family, context, (first, promptsDir) => {
    if (target.kind === "version") {
      const version = first.state.state === "legacy" ? null : readBookPromptVersion(root, family, target.versionId)
      if (!version) throw new BookPromptRestoreTargetNotFoundError()
      return { value: version.content, history: new Map() }
    }
    const { copies, history } = restorableCopies(family, promptsDir, first)
    const copy = copies.find((item) => sourceIdOf(item.source) === sourceIdOf(target.source))
    if (!copy) throw new BookPromptRestoreTargetNotFoundError()
    return { value: copy.content, history }
  })
  return { read, content: value }
}

/**
 * The same call's re-observation after a publication committed (first or managed).
 * - `matched`: the legacy files still equal the recorded evidence.
 * - `diverged`: they changed after the guard's last read.
 * - `failed`: they could not be observed. The publication is committed in
 *   every case and is reported, never as "nothing was written".
 */
export type BookPromptPostCommitObservation =
  | { status: "matched" | "diverged"; evidence: PromptLegacyEvidence }
  | { status: "failed"; error: unknown }

export interface BookPromptFamilyMaterialized {
  /** Always the committed publication: this function returns only after the rename. */
  result: PromptMutationResult
  state: PromptNamespaceState
  /** The evidence the publication recorded in its marker. */
  recordedEvidence: PromptLegacyEvidence
  postCommit: BookPromptPostCommitObservation
  /** True unless the post-commit observation matched: a scoped conflict, never a settled family. */
  diverged: boolean
}

/**
 * First publication of a legacy family inside the book writer gate. `select`
 * runs inside the gate over the retained copies and returns the one selection:
 * the migration result, or the user's first managed action.
 *
 * The guard re-computes the revision inputs (evidence and inherited content)
 * and every history listing immediately before the namespace rename. On any
 * difference it refuses with `PROMPT_CONFLICT`, and nothing is committed.
 *
 * A throw from this function keeps the B1/B2 meanings: a refusal before
 * publication, or an unknown outcome to re-read. Once the rename has
 * committed, it never throws for the post-commit observation; that result is
 * reported in `postCommit`.
 */
export function materializeBookPromptFamily(
  root: BookPromptRoot,
  family: string,
  context: BookPromptFamilyContext,
  expectedRevision: string,
  select: (legacy: { evidence: PromptLegacyEvidence; copies: readonly PromptLegacyCopy[] }) => MaterializeSelection,
): BookPromptFamilyMaterialized {
  let prepared: { evidence: PromptLegacyEvidence; boundInputsDigest: string; history: HistoryNames } | undefined
  const result = mutateBookPrompt(
    root,
    family,
    true,
    (gate) => {
      const inputs = revisionInputs(gate.promptsDir, family, context, undefined)
      const evidence = inputs.evidence
      const history = historyNames(family, gate.promptsDir, evidence)
      const copies = collectLegacyCopies(family, gate.promptsDir, evidence, history)
      prepared = { evidence, boundInputsDigest: inputs.boundInputsDigest, history }
      const selection = select({ evidence, copies })
      return { kind: "materialize", input: { expectedRevision, boundInputsDigest: inputs.boundInputsDigest, legacyEvidence: evidence, copies, selection } }
    },
    (gate) => {
      if (!prepared) throw new PromptStoreError("PROMPT_INVALID_INPUT", "The materialization was not prepared")
      const again = revisionInputs(gate.promptsDir, family, context, prepared.evidence)
      const listed = historyNames(family, gate.promptsDir, again.evidence)
      const same = again.boundInputsDigest === prepared.boundInputsDigest
        && listed.size === prepared.history.size
        && [...listed].every(([key, names]) => JSON.stringify(names) === JSON.stringify(prepared!.history.get(key)))
      if (!same) throw new PromptStoreError("PROMPT_CONFLICT", CHANGED_BEFORE_COMMIT)
    },
  )
  const recordedEvidence = prepared!.evidence
  const postCommit = observeAfter(root, family, recordedEvidence)
  return { result, state: result.state, recordedEvidence, postCommit, diverged: postCommit.status !== "matched" }
}

/** The guard's refusal; the compared digest binds the legacy files and this model's inherited template (§97). */
const CHANGED_BEFORE_COMMIT = "The legacy prompt files or the inherited template changed before this change was saved; nothing was saved"

/** Same-call re-observation against the recorded evidence. Never throws: the call's outcome is already known. */
function observeAfter(root: BookPromptRoot, family: string, recorded: PromptLegacyEvidence): BookPromptPostCommitObservation {
  try {
    const after = observeLegacyEvidence(bookPromptsDir(root.bookDir), family, recorded)
    return { status: after.digest === recorded.digest ? "matched" : "diverged", evidence: after }
  } catch (error) {
    return { status: "failed", error }
  }
}

/** The identity of one legacy file, as a client names it: never an index, bytes or digest. */
export type BookPromptLegacySource = PromptLegacyCopy["source"]

/**
 * A managed change of an already materialized family; a legacy family's first
 * managed action goes through `materializeBookPromptFamily`.
 *
 * `acceptLegacyChanges: true` is the user's explicit acceptance of a detected
 * divergence: the same action also retains every new or changed legacy
 * file and makes the fresh observation the evidence in effect. Only an explicit
 * Save, Restore or Use default resolves; nothing resolves automatically.
 * Restore may then name a legacy file that changed (`legacySource`, "use the
 * edit made outside") instead of a committed `versionId`.
 */
export type BookPromptFamilyChange =
  | { kind: "save"; content: string; savedModel: string | null; shippedBase: SavePromptInput["shippedBase"]; acceptLegacyChanges?: true }
  | { kind: "restore"; versionId: string; acceptLegacyChanges?: true }
  | { kind: "restore"; legacySource: BookPromptLegacySource; acceptLegacyChanges: true }
  | { kind: "reset"; acceptLegacyChanges?: true }

/**
 * Which managed change of a materialized family was refused against the legacy files. Nothing was saved.
 * - `diverged`: a plain change while the files differ from the evidence in effect (the divergence refusal).
 * - `settled`: an acceptance, but the files no longer differ (the outside edit was reverted): reload.
 * - `target-gone`: a legacy Restore target that is not among the fresh changes (gone or changed): reload.
 */
export type BookPromptFamilyConflict = "diverged" | "settled" | "target-gone"

/** A managed change refused over the legacy files; `conflict` says which refusal. Nothing was saved. */
export class BookPromptFamilyConflictError extends PromptStoreError {
  constructor(
    message: string,
    /** The fresh differing location keys (`promptLegacyEvidenceKey`) of the write's own observation. */
    readonly differingKeys: readonly string[],
    /** Which refusal (not `reason`: that name is the unavailable errors' location reason). */
    readonly conflict: BookPromptFamilyConflict,
  ) {
    super("PROMPT_CONFLICT", message)
    this.name = "BookPromptFamilyConflictError"
  }
}

/** Location keys whose recorded fact differs between two evidences, including added and removed locations. */
export function differingLegacyKeys(recorded: PromptLegacyEvidence, fresh: PromptLegacyEvidence): string[] {
  const canonical = (evidence: PromptLegacyEvidence) =>
    new Map(evidence.entries.map((entry) => [promptLegacyEvidenceKey(entry), promptLegacyEvidenceCanonical(evidence.family, [entry])]))
  const before = canonical(recorded)
  const after = canonical(fresh)
  return [...new Set([...before.keys(), ...after.keys()])].filter((key) => before.get(key) !== after.get(key)).sort()
}

const sourceIdOf = (source: BookPromptLegacySource) => JSON.stringify([promptLegacyEvidenceKey(source), source.location === "versions" ? source.name : null])

/** Exact identity of two legacy sources: location class, variant or folder, and (for `versions`) file name. Never a same-name match across locations. */
export const sameBookPromptLegacySource = (a: BookPromptLegacySource, b: BookPromptLegacySource): boolean => sourceIdOf(a) === sourceIdOf(b)

/**
 * Managed Save, Restore or Use default of a committed family, inside the book
 * writer gate. The revision inputs are the `@adt/llm` composition for `context`'s model,
 * recomputed inside `prepare` with the server observer, against the EFFECTIVE
 * evidence (the latest resolution's, else the marker's). So the caller's
 * `expectedRevision` must come from a read for the same model, and a change of
 * the legacy files or the inherited template since that read conflicts.
 *
 * A diverged family is refused with `BookPromptFamilyConflictError` (naming
 * the differing keys) before publication, unless the change explicitly
 * accepts the legacy changes. Then `prepare` observes fresh, collects every
 * file of each new or changed location (all history, empty files included, no
 * dedup), maps a named `legacySource` to its copy, and the store publishes one
 * resolution record. A named source absent from the fresh observation, or an
 * acceptance when nothing diverged any more, is a conflict with the fresh keys.
 *
 * The guard recomputes the same revision inputs (and, for a resolution, every
 * history listing) immediately before the pointer rename and refuses with
 * `PROMPT_CONFLICT` on any difference: the pointer is untouched and the files
 * already written stay unreferenced, never history. After the call returns,
 * `result.outcome` is the known outcome (`published` or `noop`; a resolution is
 * never a no-op); `postCommit` is the same call's re-observation against the
 * evidence now in effect and never changes or throws over it. A write that
 * lands after the guard's last read is committed and reported `diverged` (or
 * `failed`): detection, not exclusion.
 */
export function mutateBookPromptFamily(
  root: BookPromptRoot,
  family: string,
  context: BookPromptFamilyContext,
  expectedRevision: string,
  change: BookPromptFamilyChange,
): BookPromptFamilyManaged {
  let prepared: { recorded: PromptLegacyEvidence; boundInputsDigest: string; inEffect: PromptLegacyEvidence; history?: HistoryNames } | undefined
  const result = mutateBookPrompt(root, family, true, (gate) => {
    const committed = readBookPromptNamespace(root, family, NO_BOUND_INPUTS)
    if (committed.state === "legacy") throw new PromptStoreError("PROMPT_INVALID_INPUT", "A legacy family is first materialized")
    const recorded = committed.legacyEvidence
    if (!recorded) throw new PromptStoreError("PROMPT_INVALID_INPUT", "This family was not materialized from legacy evidence")
    const inputs = revisionInputs(gate.promptsDir, family, context, recorded)
    const differing = differingLegacyKeys(recorded, inputs.evidence)
    const diverged = inputs.evidence.digest !== recorded.digest
    const revision = { expectedRevision, boundInputsDigest: inputs.boundInputsDigest }
    if (!change.acceptLegacyChanges) {
      if (diverged) throw new BookPromptFamilyConflictError("The legacy prompt files changed since this family was materialized; nothing was saved", differing, "diverged")
      prepared = { recorded, boundInputsDigest: inputs.boundInputsDigest, inEffect: recorded }
      if (change.kind === "restore") return { kind: "restore", input: { ...revision, versionId: (change as { versionId: string }).versionId } }
      if (change.kind === "reset") return { kind: "reset", input: revision }
      return { kind: "save", input: saveInput(change, revision, inputs.inheritedContentSha256) }
    }
    if (!diverged) throw new BookPromptFamilyConflictError("The legacy prompt files no longer differ; reload before accepting them", differing, "settled")
    const evidence = inputs.evidence
    const history = historyNames(family, gate.promptsDir, evidence)
    const changedKeys = new Set(differing)
    const copies = collectLegacyCopies(family, gate.promptsDir, evidence, history).filter((copy) => changedKeys.has(promptLegacyEvidenceKey(copy.source)))
    prepared = { recorded, boundInputsDigest: inputs.boundInputsDigest, inEffect: evidence, history }
    const legacyResolution = { legacyEvidence: evidence, copies }
    if (change.kind === "reset") return { kind: "reset", input: { ...revision, legacyResolution } }
    if (change.kind === "save") return { kind: "save", input: { ...saveInput(change, revision, inputs.inheritedContentSha256), legacyResolution } }
    if ("legacySource" in change) {
      const copy = copies.findIndex((item) => sourceIdOf(item.source) === sourceIdOf(change.legacySource))
      if (copy < 0) throw new BookPromptFamilyConflictError("That legacy file is not among the fresh changes; reload before restoring it", differing, "target-gone")
      return { kind: "restore", input: { ...revision, copy, legacyResolution } }
    }
    return { kind: "restore", input: { ...revision, versionId: change.versionId, legacyResolution } }
  }, (gate) => {
    if (!prepared) throw new PromptStoreError("PROMPT_INVALID_INPUT", "The managed change was not prepared")
    const again = revisionInputs(gate.promptsDir, family, context, prepared.recorded)
    let same = again.boundInputsDigest === prepared.boundInputsDigest
    if (same && prepared.history) {
      const listed = historyNames(family, gate.promptsDir, again.evidence)
      same = listed.size === prepared.history.size
        && [...listed].every(([key, names]) => JSON.stringify(names) === JSON.stringify(prepared!.history!.get(key)))
    }
    if (!same) throw new PromptStoreError("PROMPT_CONFLICT", CHANGED_BEFORE_COMMIT)
  })
  const postCommit = observeAfter(root, family, prepared!.inEffect)
  return { result, state: result.state, recordedEvidence: prepared!.inEffect, postCommit, diverged: postCommit.status !== "matched" }
}

function saveInput(
  change: { content: string; savedModel: string | null; shippedBase: SavePromptInput["shippedBase"] },
  revision: { expectedRevision: string; boundInputsDigest: string },
  inheritedContentSha256: string | null,
): SavePromptInput {
  return {
    ...revision,
    content: change.content,
    intent: "save",
    savedModel: change.savedModel,
    shippedBase: change.shippedBase,
    // With inherit selected, the bytes in effect are this model's Use default (B1 contract 3).
    currentEffectiveContentSha256: inheritedContentSha256,
  }
}

export interface BookPromptFamilyManaged {
  /** The known outcome: `published` (committed) or `noop` (nothing committed; the guard never ran). */
  result: PromptMutationResult
  state: PromptNamespaceState
  /** The evidence in effect after the call: the fresh evidence of a resolution, else the evidence the change was compared against. */
  recordedEvidence: PromptLegacyEvidence
  /** The same call's re-observation; after a `noop` it is observation only, never a publication. */
  postCommit: BookPromptPostCommitObservation
  /** True unless the re-observation matched: a scoped conflict, never a settled family. */
  diverged: boolean
}


// ── SPEC-0011 slice D consumer seam: page_sectioning only ───────────────────

/** The one book family slice D activates. Every other name, a custom prompt name included, stays legacy. */
export const ACTIVATED_BOOK_PROMPT_FAMILY = "page_sectioning"

export interface BookPromptCapture {
  readonly capture: CapturedPromptSources
  readonly engine: PromptEngine
  /** The activated family's selection fact, when the requests include it; else null (legacy capture only). */
  readonly fact: BookFamilySelectionFact | null
}

/**
 * The one capture every consumer of these requests uses (stage admission, CLI,
 * receipt, task read): the `@adt/llm` book-family capture when `page_sectioning` is
 * requested, the unchanged legacy capture otherwise. Read-only: it never
 * materializes and never writes (a book with no `prompts/` reads as legacy
 * with no book locations). A diverged family throws `PromptInputUnavailableError`
 * (`legacy-diverged`) before any engine exists.
 */
export function captureBookPrompts(
  root: BookPromptRoot,
  promptsDir: string,
  requests: ReadonlyArray<{ name: string; modelId: string }>,
  basePromptModelId: string,
  task = ACTIVATED_BOOK_PROMPT_FAMILY,
): BookPromptCapture {
  const bookPrompts = path.join(root.bookDir, "prompts")
  if (!requests.some((request) => request.name === ACTIVATED_BOOK_PROMPT_FAMILY)) {
    const capture = capturePromptSources([bookPrompts, promptsDir], { requests: [...requests], basePromptModelId })
    return { capture, engine: createPromptEngine(capture), fact: null }
  }
  const captured = captureBookFamilyRequests({
    roots: { book: bookPrompts, prompts: promptsDir },
    basePromptModelId,
    requests: requests.map((request) => (request.name === ACTIVATED_BOOK_PROMPT_FAMILY ? { ...request, task } : request)),
    activated: [ACTIVATED_BOOK_PROMPT_FAMILY],
    bookRootId: root.rootId,
    observeLegacyEvidence: bookPromptFamilyObserver(root),
  })
  return { capture: captured.capture, engine: captured.engine, fact: captured.facts[0] ?? null }
}

/** The `@adt/llm` legacy source id for the file a copy was taken from (`0:` is the book root; a versions copy is named by its directory). */
function legacySourceIdOf(family: string, source: PromptLegacyCopy["source"]): string {
  if (source.location === "model-folder") return `0:${source.folder}/${family}.liquid`
  const name = source.variant === null ? family : `${family}__${source.variant}`
  return source.location === "flat" ? `0:${name}.liquid` : `0:.versions/${name}`
}

/** The copy the legacy reader served for `sourceId`: the file itself, or the selected file of a versions directory. */
function copyForSource(family: string, evidence: PromptLegacyEvidence, copies: readonly PromptLegacyCopy[], sourceId: string): number {
  const index = copies.findIndex((copy) => {
    if (legacySourceIdOf(family, copy.source) !== sourceId) return false
    if (copy.source.location !== "versions") return true
    const entry = evidence.entries.find((item) => item.location === "versions" && item.variant === (copy.source as { variant: string | null }).variant)
    return entry?.location === "versions" && entry.selection.file?.name === copy.source.name
  })
  if (index < 0) throw new PromptStoreError("PROMPT_CONFLICT", "The legacy prompt files changed before migration; nothing was saved")
  return index
}

/** The migration selection the `@adt/llm` legacy projection describes, over the copies observed inside the gate. */
export function migrationSelection(
  family: string,
  projection: LegacyFamilyProjection,
  legacy: { evidence: PromptLegacyEvidence; copies: readonly PromptLegacyCopy[] },
): MaterializeSelection {
  if (projection.outcome === "selected") {
    if (projection.selection.kind === "inherit") return { kind: "migration-inherit" }
    return { kind: "migration-version", copy: copyForSource(family, legacy.evidence, legacy.copies, projection.selection.sourceId) }
  }
  if (projection.outcome === "unresolved") {
    return {
      kind: "migration-unresolved",
      snapshot: projection.snapshot.map((entry) => ({ candidate: entry.candidate, copy: copyForSource(family, legacy.evidence, legacy.copies, entry.sourceId) })),
    }
  }
  throw new PromptStoreError("PROMPT_CONFLICT", "The legacy prompt family cannot be migrated from this observation")
}

export type BookPromptAdmission =
  /** Nothing to migrate: the family is committed (or not requested). */
  | { kind: "committed" }
  /** The single attempt published and matched: the caller captures again over the committed namespace. */
  | { kind: "migrated"; materialized: BookPromptFamilyMaterialized }
  /** The attempt published but the legacy files changed after its guard: a scoped conflict; no provider call. */
  | { kind: "migrated-diverged"; materialized: BookPromptFamilyMaterialized }
  /** Refused before publication (or not migratable): the run uses the read-only legacy projection it captured. */
  | { kind: "legacy"; refusal: unknown }

/**
 * SPEC-0011 §164: the first stage admission of a legacy family attempts its
 * migration exactly ONCE, with the capture's own legacy revision and
 * projection. A refusal before publication is not retried in this admission:
 * the caller keeps the read-only legacy capture it already has. Must run
 * inside the book writer scope the caller holds (the writer joins it).
 */
export function admitBookPromptFamilyOnce(root: BookPromptRoot, context: BookPromptFamilyContext, fact: BookFamilySelectionFact | null): BookPromptAdmission {
  if (!fact || fact.state !== "legacy") return { kind: "committed" }
  const projection = fact.projection
  if (!projection || (projection.outcome !== "selected" && projection.outcome !== "unresolved")) return { kind: "legacy", refusal: projection }
  let materialized: BookPromptFamilyMaterialized
  try {
    materialized = materializeBookPromptFamily(root, fact.family, context, fact.revision, (legacy) => migrationSelection(fact.family, projection, legacy))
  } catch (refusal) {
    // B1/B2: a throw is a refusal before publication, or an unknown outcome; either way the
    // run keeps its read-only legacy capture and the next read decides.
    return { kind: "legacy", refusal }
  }
  return materialized.diverged ? { kind: "migrated-diverged", materialized } : { kind: "migrated", materialized }
}
