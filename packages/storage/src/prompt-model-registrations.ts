/**
 * SPEC-0011 slice S (#1367): the custom prompt models, kept in the Settings
 * overlay instead of `.models.json` in the shipped prompts folder, which an
 * update replaces and an installed app cannot write.
 *
 * Under `<booksRoot>/.adt-studio/settings/`, beside `models.json`:
 * - `roots/<key>.json` identifies one configured books folder. The key is the
 *   hash of its canonical path and only finds the record; the random `rootId`
 *   is the identity. A copy opened at another path has no record there, so
 *   saves prepared against the original conflict.
 * - `legacy/prompt-models/<sha256>.raw` keeps the exact bytes of every
 *   `.models.json` seen. That file is read, never written, moved or removed.
 *
 * A client sends back one opaque revision naming the root, the committed list
 * (or the legacy file in its place) and any changed legacy file it was shown.
 * Reading takes no admission and writes nothing.
 */
import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  isPromptModelRegistrationId, normalizePromptModelRegistrationId, sanitizeModelIdForPath, SettingsRootRecord,
  type PromptModelRegistrations, type PromptModelsInitializationReason, type PromptModelsLegacyChange, type PromptModelsResponse,
} from "@adt/types"
import {
  publishCommitted, readCommitted, settingsDirFor, syncDirectory, withSettingsAdmission, writeExclusive,
  SettingsNotSavedError, SettingsOutcomeUnknownError, SettingsRootUnavailableError, SettingsUnreadableError, type Committed,
} from "./settings-overlay.js"

const LEGACY_FILE = ".models.json"
/** A safety budget for a file read at every start: more than 3,900 IDs of the
 * longest usual length (257 characters) in the format the route wrote. */
const LEGACY_LIMIT = 1024 * 1024

export interface PromptModelsSource {
  booksRoot: string
  /** The configured shipped prompts folder, never a prompt override root. */
  promptsDir: string
  /** Built-in model folders and the one model ID that owns each. */
  builtInOwners: ReadonlyMap<string, string>
}

export interface PromptModelsReading {
  response: PromptModelsResponse
  /** Saved IDs left out of `models` because another model owns their folder.
   * That folder's owner is ambiguous. */
  hidden: string[]
  /** Whether the list names every owner. False means other owners are unknown,
   * not that there are none. */
  ownersComplete: boolean
}

export class PromptModelsConflictError extends Error {
  readonly code = "SETTINGS_CONFLICT"
  constructor(readonly registrations: PromptModelsResponse) {
    super("SETTINGS_CONFLICT: The custom models were changed elsewhere since you loaded them. Your changes are kept; review the current list and save again.")
    this.name = "PromptModelsConflictError"
  }
}

const sha256 = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex")
const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT"
/** The lookup key of a configured folder, or null when it does not exist. */
function folderKey(dir: string): string | null {
  try { return sha256(fs.realpathSync.native(dir)) } catch { return null }
}

// --- The legacy file ---

type Legacy =
  | { kind: "missing" | "unreadable" | "too-large" }
  | { kind: "malformed"; sha256: string; bytes: Buffer }
  | { kind: "list"; sha256: string; bytes: Buffer; ids: string[] }

function readBounded(file: string): Buffer | "missing" | "unreadable" | "too-large" {
  const refuse = (stat: fs.Stats) => !stat.isFile() ? "unreadable" as const : stat.size > LEGACY_LIMIT ? "too-large" as const : undefined
  try {
    // Checked before opening: opening a pipe would wait for its writer.
    const refused = refuse(fs.statSync(file))
    if (refused) return refused
    const fd = fs.openSync(file, "r")
    try {
      const changed = refuse(fs.fstatSync(fd))
      if (changed) return changed
      const buffer = Buffer.alloc(LEGACY_LIMIT + 1)
      let length = 0
      for (let read = -1; read !== 0 && length < buffer.length; length += read) read = fs.readSync(fd, buffer, length, buffer.length - length, null)
      return length > LEGACY_LIMIT ? "too-large" : Buffer.from(buffer.subarray(0, length))
    } finally { fs.closeSync(fd) }
  } catch (error) {
    if (!isMissing(error)) return "unreadable"
    // A link whose target is gone is present and unreadable, not missing.
    try { fs.lstatSync(file); return "unreadable" }
    catch (missing) { return isMissing(missing) ? "missing" : "unreadable" }
  }
}

function readLegacy(promptsDir: string): Legacy {
  const bytes = readBounded(path.join(promptsDir, LEGACY_FILE))
  if (typeof bytes === "string") return { kind: bytes }
  const digest = sha256(bytes)
  try {
    const { models } = JSON.parse(bytes.toString("utf8")) as { models?: unknown }
    if (!Array.isArray(models)) return { kind: "malformed", sha256: digest, bytes }
    // Every usable ID, colliding ones included: the reader hides those.
    const ids = models.flatMap(value => typeof value === "string" ? [normalizePromptModelRegistrationId(value)] : []).filter(isPromptModelRegistrationId)
    return { kind: "list", sha256: digest, bytes, ids: [...new Set(ids)] }
  } catch { return { kind: "malformed", sha256: digest, bytes } }
}

// --- Files written once ---

/** Create `dir/name` whole, under admission. The parents are made durable too. */
function publishOnce(settingsDir: string, segments: string[], name: string, bytes: Buffer): void {
  let dir = settingsDir
  for (const segment of segments) {
    const parent = dir
    dir = path.join(dir, segment)
    if (fs.existsSync(dir)) continue
    fs.mkdirSync(dir, { mode: 0o700 })
    syncDirectory(parent)
  }
  const prepared = path.join(dir, `${name}.tmp-${randomUUID()}`)
  try {
    writeExclusive(prepared, bytes)
    fs.renameSync(prepared, path.join(dir, name))
  } catch (error) {
    fs.rmSync(prepared, { force: true })
    throw error
  }
  syncDirectory(dir)
}

const RAW = ["legacy", "prompt-models"]
const rawFile = (settingsDir: string, digest: string): string => path.join(settingsDir, ...RAW, `${digest}.raw`)
function retainRaw(settingsDir: string, legacy: { sha256: string; bytes: Buffer }): void {
  const file = rawFile(settingsDir, legacy.sha256)
  try {
    if (!fs.existsSync(file)) publishOnce(settingsDir, RAW, `${legacy.sha256}.raw`, legacy.bytes)
    else if (!fs.readFileSync(file).equals(legacy.bytes)) throw new Error(`the kept copy ${file} differs from its name`)
  } catch (error) {
    throw new SettingsNotSavedError(error, `A copy of ${LEGACY_FILE} could not be kept, so the custom models were not saved. The current list is unchanged.`)
  }
}

// --- The root record ---

type Root = { state: "ok"; rootId: string } | { state: "missing" } | { state: "damaged"; file: string; cause: unknown }
const rootFile = (source: PromptModelsSource, key: string): string => path.join(settingsDirFor(source.booksRoot), "roots", `${key}.json`)
function readRoot(source: PromptModelsSource): Root {
  const key = folderKey(source.booksRoot)
  if (!key) return { state: "missing" }
  const file = rootFile(source, key)
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error("not a regular file")
    return { state: "ok", rootId: SettingsRootRecord.parse(JSON.parse(fs.readFileSync(file, "utf8"))).rootId }
  } catch (error) { return isMissing(error) ? { state: "missing" } : { state: "damaged", file, cause: error } }
}

function usableRoot(root: Root): string {
  if (root.state === "ok") return root.rootId
  throw root.state === "missing"
    ? new SettingsRootUnavailableError("Custom models are not set up for this books folder yet. Nothing was saved. Retry in Settings → Prompts.")
    : new SettingsRootUnavailableError(`The record ${root.file} cannot be read, so custom models cannot be saved. Nothing was changed. Move that one file aside, then retry in Settings → Prompts.`, root.cause)
}

// --- Reading ---

type State = { root: Root; committed: Committed; legacy: Legacy; promptsKey: string | null }
function readState(source: PromptModelsSource, committed = readCommitted(settingsDirFor(source.booksRoot))): State {
  return { root: readRoot(source), committed, legacy: readLegacy(source.promptsDir), promptsKey: folderKey(source.promptsDir) }
}

/** The digest of a legacy file this prompts folder has not settled. */
function unsettled({ committed, legacy, promptsKey }: State): string | null {
  if (!("sha256" in legacy)) return null
  const settled = promptsKey ? committed.registrations?.settledLegacy?.[promptsKey]?.sha256 : undefined
  return settled === legacy.sha256 ? null : legacy.sha256
}

/** In order, the first model of a folder is shown; a built-in owns its own. */
function split(ids: readonly string[], builtInOwners: ReadonlyMap<string, string>): { models: string[]; hidden: string[] } {
  const owners = new Map(builtInOwners)
  const models: string[] = [], hidden: string[] = []
  for (const id of ids) {
    const folder = sanitizeModelIdForPath(id)
    if ((owners.get(folder) ?? id) !== id) { hidden.push(id); continue }
    owners.set(folder, id)
    models.push(id)
  }
  return { models, hidden }
}

function revisionOf(state: State): string | null {
  if (state.root.state !== "ok") return null
  const { legacy, committed } = state
  const source = committed.registrations?.publicationId
    ?? ("sha256" in legacy ? `legacy.${legacy.sha256}` : legacy.kind === "missing" ? "none" : "unreadable")
  return `pmr2.${state.root.rootId}.${source}.${unsettled(state) ?? "-"}`
}

function describe(source: PromptModelsSource, state: State): PromptModelsReading {
  const { root, committed: { registrations }, legacy } = state
  const { models, hidden } = split(registrations?.value ?? (legacy.kind === "list" ? legacy.ids : []), source.builtInOwners)
  const pending = unsettled(state)
  const unusable = legacy.kind === "unreadable" || legacy.kind === "too-large"
  let legacyChange: PromptModelsLegacyChange | null = null
  if (legacy.kind === "unreadable" || legacy.kind === "too-large") legacyChange = { status: legacy.kind }
  else if (pending && legacy.kind === "malformed") legacyChange = { status: "malformed", sha256: pending }
  else if (pending && legacy.kind === "list" && registrations) legacyChange = { status: "changed", sha256: pending, models: split(legacy.ids, source.builtInOwners).models }

  let reason: PromptModelsInitializationReason | null = null
  if (root.state !== "ok") reason = `root-${root.state}`
  else if (!registrations && legacy.kind !== "missing") reason = legacy.kind === "list" ? "not-imported" : `legacy-${legacy.kind}`
  return {
    response: {
      models,
      registrationRevision: revisionOf(state),
      registrationState: registrations?.state ?? (legacy.kind === "list" ? "legacy-unknown" : "absent"),
      complete: !!registrations || legacy.kind === "missing" || legacy.kind === "list",
      legacyChange,
      initialization: reason && { reason, ...(root.state === "damaged" ? { file: root.file } : {}) },
    },
    hidden,
    ownersComplete: registrations ? !pending && !unusable : legacy.kind === "missing" || legacy.kind === "list",
  }
}

/** The custom prompt models every reader uses. Writes nothing. */
export function readPromptModelRegistrations(source: PromptModelsSource): PromptModelsReading {
  return describe(source, readState(source))
}

// --- Writing ---

/** Commit `value` as the next revision. The root record is read again last. */
function publish(source: PromptModelsSource, dir: string, state: State, rootId: string,
  next: Pick<PromptModelRegistrations, "state" | "value">, settle: boolean): State {
  const { committed, legacy, promptsKey } = state
  const revision = committed.revision + 1
  const settledLegacy = {
    ...committed.registrations?.settledLegacy,
    ...(settle && promptsKey && "sha256" in legacy
      ? { [promptsKey]: { sha256: legacy.sha256, byteLength: legacy.bytes.length, parsed: legacy.kind } } : {}),
  }
  const registrations: PromptModelRegistrations = {
    ...next, changedAt: revision, publicationId: randomUUID(),
    ...(Object.keys(settledLegacy).length ? { settledLegacy } : {}),
  }
  return {
    ...state,
    committed: publishCommitted(dir, committed, { ...committed, revision, registrations }, () => {
      const root = readRoot(source)
      if (usableRoot(root) !== rootId) throw new SettingsRootUnavailableError("The record of this books folder was replaced during the save. The custom models were not saved; reload them and try again.")
    }),
  }
}

/** Keep the raw bytes of an unsettled file, then prove it did not change meanwhile. */
function retainUnsettled(source: PromptModelsSource, dir: string, state: State): void {
  if (!("sha256" in state.legacy) || !unsettled(state)) return
  retainRaw(dir, state.legacy)
  const again = readLegacy(source.promptsDir)
  if (!("sha256" in again) || again.sha256 !== state.legacy.sha256) throw new PromptModelsConflictError(describe(source, readState(source, state.committed)).response)
}

/** Import a valid legacy list as what it is: kept, of unknown origin. */
const importLegacy = (source: PromptModelsSource, dir: string, state: State, rootId: string): State =>
  !state.committed.registrations && state.legacy.kind === "list"
    ? publish(source, dir, state, rootId, { state: "legacy-unknown", value: state.legacy.ids }, true)
    : state

export interface PromptModelsSave {
  /** Validated and normalized, in the order to keep. */
  models: string[]
  expectedRevision: string
  settle?: { sha256: string; action: "keep-current" | "use-other" }
}

/**
 * Save the whole list as the user's choice. With nothing committed yet, a valid
 * legacy list is committed first, as its own revision: two real commits, so a
 * failure of the second reports the first. An ID the client could not see is
 * kept after the submitted ones.
 */
export function savePromptModelRegistrations(source: PromptModelsSource, { models, expectedRevision, settle }: PromptModelsSave): PromptModelsResponse {
  usableRoot(readRoot(source))
  return withSettingsAdmission(source.booksRoot, (dir) => {
    const initial = readState(source)
    const rootId = usableRoot(initial.root)
    const shown = describe(source, initial).response
    if (revisionOf(initial) !== expectedRevision || (settle && settle.sha256 !== unsettled(initial))
      // A malformed file holds no list to use.
      || (settle?.action === "use-other" && initial.legacy.kind !== "list")) throw new PromptModelsConflictError(shown)
    const { legacy } = initial
    if (!initial.committed.registrations && (legacy.kind === "unreadable" || legacy.kind === "too-large")) {
      throw new SettingsNotSavedError(new Error(`${LEGACY_FILE} is ${legacy.kind}`),
        `${LEGACY_FILE} in the prompts folder ${legacy.kind === "too-large" ? "is too large" : "cannot be read"}, so the models it lists are unknown. Nothing was saved. Repair that file or move it aside, then retry.`)
    }
    retainUnsettled(source, dir, initial)
    const state = importLegacy(source, dir, initial, rootId)
    const imported = state !== initial
    try {
      const current = state.committed.registrations
      const kept = split(current?.value ?? [], source.builtInOwners).hidden
      const chosen = settle?.action === "use-other" && legacy.kind === "list" ? legacy.ids : models
      const value = [...new Set([...chosen, ...kept])]
      if (!settle && current?.state === "user" && JSON.stringify(current.value) === JSON.stringify(value)) return shown
      return describe(source, publish(source, dir, state, rootId, { state: "user", value }, !!settle)).response
    } catch (error) {
      if (!imported || error instanceof SettingsOutcomeUnknownError) throw error
      // The record may be what changed, so its current state is reported.
      const { response } = describe(source, { ...state, root: readRoot(source) })
      if (error instanceof SettingsRootUnavailableError) throw new SettingsRootUnavailableError("The record of this books folder changed during the save. Your new list was not saved; the existing list was recorded.", error, response)
      throw new SettingsNotSavedError(error, "Your new list was not saved. The existing list is still used and was recorded."
        + (error instanceof SettingsUnreadableError ? ` ${error.recovery}` : ""), response)
    }
  })
}

/**
 * Give this books folder its root record, and keep and import `.models.json`
 * once. Run by the API host before it listens, and by an explicit Retry. When
 * nothing is due it takes no admission and writes nothing.
 */
export function initializePromptModelRegistrations(source: PromptModelsSource): PromptModelsResponse {
  const due = (state: State): boolean => state.root.state === "missing"
    || ("sha256" in state.legacy && !fs.existsSync(rawFile(settingsDirFor(source.booksRoot), state.legacy.sha256)))
    || (!state.committed.registrations && state.legacy.kind === "list")
  const before = readState(source)
  if (before.root.state === "damaged") usableRoot(before.root)
  if (!due(before)) return describe(source, before).response
  return withSettingsAdmission(source.booksRoot, (dir) => {
    if (readRoot(source).state === "missing") {
      const key = folderKey(source.booksRoot)
      if (!key) throw new SettingsRootUnavailableError("The books folder cannot be found.")
      const record: SettingsRootRecord = { format: "adt-settings-root-v1", rootId: randomUUID() }
      publishOnce(dir, ["roots"], `${key}.json`, Buffer.from(`${JSON.stringify(record, null, 2)}\n`))
    }
    const state = readState(source)
    const rootId = usableRoot(state.root)
    // Also covers a settled file whose kept copy is gone.
    if ("sha256" in state.legacy) retainRaw(dir, state.legacy)
    retainUnsettled(source, dir, state)
    return describe(source, importLegacy(source, dir, state, rootId)).response
  })
}
