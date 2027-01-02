/**
 * SPEC-0011 slice S (#1367), cut G1: the sparse model-choice overlay.
 *
 * Layout, under `<booksRoot>/.adt-studio/settings/`:
 * - `models.json` is the committed pointer and the ONLY authority for choices.
 *   It is replaced by rename, so a reader sees one whole revision or the last.
 * - `history/<N>.json` is a byte copy of committed revision N, written under
 *   admission before N+1 replaces it. It is never read to select choices.
 *
 * Readers take no admission. A missing directory or pointer means "nothing was
 * ever chosen" (revision 0). A pointer that exists but cannot be read or
 * validated is `SettingsUnreadableError`: there is no fallback to shipped
 * values or to history.
 *
 * Writers run inside `withSettingsWriter`, which serializes them across
 * processes. Each change names its field; a change of a field that changed
 * after the client's `expectedRevision` is refused with per-path evidence,
 * while changes of other fields proceed. Task choices (cut G2) are paths
 * `tasks.<configKey>.model|reasoning_effort` in the same document and revision:
 * a v1 pointer is read as having none. Speech map entries (cut G3) are
 * structured paths `{ map, provider?, language }` in the same document and
 * revision: a v1 or v2 pointer is read as having none, and every commit
 * writes v3. The custom prompt models are one optional section of the same
 * document; prompt-model-registrations.ts owns their reader and writer, and
 * every other commit here carries that section through unchanged.
 */
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  G1_FIELDS,
  ModelChoicesDocument,
  TASK_CHOICE_IDS,
  TASK_CHOICE_KEYS,
  type ModelChoiceChangedAt,
  type ModelChoiceField,
  type ModelChoiceFieldState,
  type ModelChoicePath,
  type ModelChoiceValues,
  type ModelChoicesSnapshot,
  type PromptModelRegistrations,
  type PromptModelsResponse,
  type SpeechChoicePath,
  type SpeechChoicesChangedAt,
  type SpeechChoicesValues,
  type StrategyChoicePath,
  type StrategyChoicesChangedAt,
  type StrategyChoicesValues,
  type TaskChoiceFieldStates,
  type TaskChoiceKey,
  type TaskChoicesChangedAt,
  type TaskChoicesValues,
} from "@adt/types"
import { withSettingsWriter } from "./settings-writer.js"

export { SettingsBusyError, SettingsReleaseError } from "./settings-writer.js"

const POINTER = "models.json"
const HISTORY = "history"

/** The Settings directory for one books root. Every caller passes its own root. */
export function settingsDirFor(booksRoot: string): string {
  return path.join(path.resolve(booksRoot), ".adt-studio", "settings")
}

/** The `.adt-studio/settings` folder holding `file` (the pointer, `history/` or a copy in it). */
function settingsFolderOf(file: string): string {
  for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (path.basename(dir) === "settings" && path.basename(path.dirname(dir)) === ".adt-studio") return dir
  }
  return path.dirname(file)
}

export class SettingsUnreadableError extends Error {
  readonly code = "SETTINGS_UNREADABLE"
  /** What is wrong and how to recover, without the claim that nothing was
   * changed: an earlier commit of the same request may have succeeded. */
  readonly recovery: string
  readonly folder: string
  /** `conflictingRevision` marks a readable history copy that differs from the
   * committed revision of that number, rather than an unreadable pointer. */
  constructor(readonly file: string, cause: unknown, readonly conflictingRevision?: number) {
    // Removing the pointer does not recover once history holds a copy: a lost
    // pointer with history is itself unreadable. A restored older revision reuses
    // the numbers above it, so copies above it must leave history before the
    // restore. Nothing here is repaired, moved or deleted automatically.
    const folder = settingsFolderOf(file)
    const backUp = `stop every ADT Studio app or server using this books folder and back up the whole folder ${folder}. `
    const [problem, unchanged, steps] = conflictingRevision === undefined
      ? [`Saved Settings choices in ${file} cannot be read. `,
        `Nothing was changed. `,
        `To recover, ${backUp}`
        + `Then either choose a file in its history folder that you have checked is a valid saved revision, `
        + `move every history file numbered higher than it out of the history folder and keep those files with the backup, `
        + `and only then copy the chosen file to models.json `
        + `(a higher number alone does not prove a file is valid; choices saved after the one you restore are lost; `
        + `a higher-numbered copy left in history stops later saves), `
        + `or, to start again from the shipped defaults, move the whole folder aside. `
        + `Keep the backup, then reload Settings.`]
      : [`Settings choices cannot be saved. The history copy ${file} is readable but holds a different revision ${conflictingRevision} `
        + `than the one being kept, usually because an older revision was restored while higher-numbered copies stayed in history. `,
        `Nothing was changed, and the current choices are still used. `,
        `To save again, ${backUp}`
        + `Then move every history file numbered ${conflictingRevision} or higher out of the history folder and keep those files with the backup. `
        + `Keep the backup, then reload Settings.`]
    super(`SETTINGS_UNREADABLE: ${problem}${unchanged}${steps}`, { cause })
    this.recovery = problem + steps
    this.folder = folder
    this.name = "SettingsUnreadableError"
  }
}

export class SettingsConflictError extends Error {
  readonly code = "SETTINGS_CONFLICT"
  constructor(readonly fields: Array<ModelChoicePath | StrategyChoicePath | SpeechChoicePath>, readonly expectedRevision: number, readonly choices: ModelChoicesSnapshot) {
    super("SETTINGS_CONFLICT: These settings were changed elsewhere since you loaded them. Your changes are kept; review the current values and save again.")
    this.name = "SettingsConflictError"
  }
}

/** Publication failed before the commit. The committed choices are unchanged. */
export class SettingsNotSavedError extends Error {
  readonly code = "SETTINGS_NOT_SAVED"
  /** `registrations` is set when an earlier commit of the same request did
   * succeed: "nothing was changed" would then be false. */
  constructor(cause: unknown, message = "The settings could not be saved. Your changes are kept; nothing was changed.", readonly registrations?: PromptModelsResponse) {
    super(`SETTINGS_NOT_SAVED: ${message}`, { cause })
    this.name = "SettingsNotSavedError"
  }
}

/** The new pointer was renamed into place but its directory could not be made
 * durable. It may or may not survive a crash: the outcome is unknown. */
export class SettingsOutcomeUnknownError extends Error {
  readonly code = "SETTINGS_OUTCOME_UNKNOWN"
  constructor(cause: unknown) {
    super("SETTINGS_OUTCOME_UNKNOWN: It is not certain the settings were saved. Reload Settings before retrying.", { cause })
    this.name = "SettingsOutcomeUnknownError"
  }
}

/** This books folder's root record is missing, damaged or was replaced. */
export class SettingsRootUnavailableError extends Error {
  readonly code = "SETTINGS_ROOT_UNAVAILABLE"
  constructor(message: string, cause?: unknown, readonly registrations?: PromptModelsResponse) {
    super(`SETTINGS_ROOT_UNAVAILABLE: ${message}`, { cause })
    this.name = "SettingsRootUnavailableError"
  }
}

function retainsHistory(dir: string): boolean {
  try { return fs.readdirSync(path.join(dir, HISTORY)).some(name => /^\d+\.json$/.test(name)) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false
    throw new SettingsUnreadableError(path.join(dir, HISTORY), error)
  }
}

export type Committed = {
  revision: number
  fields: ModelChoiceValues
  changedAt: ModelChoiceChangedAt
  tasks: TaskChoicesValues
  taskChangedAt: TaskChoicesChangedAt
  speech: SpeechChoicesValues
  speechChangedAt: SpeechChoicesChangedAt
  strategies: StrategyChoicesValues
  strategyChangedAt: StrategyChoicesChangedAt
  registrations?: PromptModelRegistrations
  bytes: Buffer | null
}

const noSpeech = (): { speech: SpeechChoicesValues; speechChangedAt: SpeechChoicesChangedAt } => ({
  speech: { voices: {}, instructions: {}, core_tts_profiles: {} },
  speechChangedAt: { voices: {}, instructions: {}, core_tts_profiles: {} },
})

export function readCommitted(dir: string): Committed {
  const file = path.join(dir, POINTER)
  let bytes: Buffer
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile()) throw new Error("not a regular file")
    bytes = fs.readFileSync(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new SettingsUnreadableError(file, error)
    // Retained history proves a pointer was committed: its loss is not "nothing chosen".
    if (retainsHistory(dir)) throw new SettingsUnreadableError(file, new Error("the committed pointer is missing"))
    return { revision: 0, fields: {}, changedAt: {}, tasks: {}, taskChangedAt: {}, ...noSpeech(), strategies: {}, strategyChangedAt: {}, bytes: null }
  }
  try {
    const doc = ModelChoicesDocument.parse(JSON.parse(bytes.toString("utf8")))
    const tasks = "tasks" in doc ? { tasks: doc.tasks, taskChangedAt: doc.taskChangedAt } : { tasks: {}, taskChangedAt: {} }
    const speech = "speech" in doc ? { speech: doc.speech, speechChangedAt: doc.speechChangedAt } : noSpeech()
    const strategies = "speech" in doc
      ? { strategies: doc.strategies ?? {}, strategyChangedAt: doc.strategyChangedAt ?? {} }
      : { strategies: {}, strategyChangedAt: {} }
    return { revision: doc.revision, fields: doc.fields, changedAt: doc.changedAt, ...tasks, ...speech, ...strategies,
      ...("speech" in doc && doc.promptModelRegistrations ? { registrations: doc.promptModelRegistrations } : {}), bytes }
  } catch (error) { throw new SettingsUnreadableError(file, error) }
}

/** A dictionary's own entry for `key`, never an inherited member: provider,
 * language and task keys are user data, so a key such as `constructor` must
 * read as absent until the document holds it. */
const own = <T>(entries: Record<string, T>, key: string): T | undefined =>
  Object.prototype.hasOwnProperty.call(entries, key) ? entries[key] : undefined
/** The own entry for `key`, created as an own property when missing. */
const ownOrCreate = <T>(entries: Record<string, T>, key: string, make: () => T): T => {
  const found = own(entries, key)
  if (found !== undefined) return found
  return (entries[key] = make())
}

type Entry = { state: ModelChoiceFieldState["state"]; value: unknown } | undefined
const stateOf = (entry: Entry, changedAt: number | undefined): ModelChoiceFieldState =>
  entry && entry.state !== "absent" ? { state: entry.state, value: entry.value, changedAt: changedAt ?? 0 } : { state: "absent", changedAt: changedAt ?? 0 }

function snapshotOf(committed: Committed): ModelChoicesSnapshot {
  const fields = {} as Record<ModelChoiceField, ModelChoiceFieldState>
  for (const field of G1_FIELDS) fields[field] = stateOf(committed.fields[field], committed.changedAt[field])
  const tasks: Record<string, TaskChoiceFieldStates> = {}
  for (const id of TASK_CHOICE_IDS) {
    tasks[id] = {
      model: stateOf(own(committed.tasks, id)?.model, own(committed.taskChangedAt, id)?.model),
      reasoning_effort: stateOf(own(committed.tasks, id)?.reasoning_effort, own(committed.taskChangedAt, id)?.reasoning_effort),
    }
  }
  const { speech, speechChangedAt } = committed
  const listed = (entries: Record<string, Entry>, changed: Record<string, number>): Record<string, ModelChoiceFieldState> =>
    Object.fromEntries([...new Set([...Object.keys(entries), ...Object.keys(changed)])].map(key => [key, stateOf(own(entries, key), own(changed, key))]))
  const voices = Object.fromEntries([...new Set([...Object.keys(speech.voices), ...Object.keys(speechChangedAt.voices)])]
    .map(provider => [provider, listed(own(speech.voices, provider) ?? {}, own(speechChangedAt.voices, provider) ?? {})]))
  const strategyNames = [...new Set([...Object.keys(committed.strategies), ...Object.keys(committed.strategyChangedAt)])]
  const strategies: Record<string, TaskChoiceFieldStates> = Object.fromEntries(strategyNames.map((name) => {
    const values = own(committed.strategies, name), changed = own(committed.strategyChangedAt, name)
    return [name, { model: stateOf(values?.model, changed?.model), reasoning_effort: stateOf(values?.reasoning_effort, changed?.reasoning_effort) }]
  }))
  return {
    revision: committed.revision, fields, tasks, strategies,
    speech: { voices, instructions: listed(speech.instructions, speechChangedAt.instructions), core_tts_profiles: listed(speech.core_tts_profiles, speechChangedAt.core_tts_profiles) },
  }
}

/** A path's place in the document: a G1 field, or a task's model or effort. */
function parsePath(path: ModelChoicePath): { field: ModelChoiceField } | { task: string; key: TaskChoiceKey } {
  if ((G1_FIELDS as readonly string[]).includes(path)) return { field: path as ModelChoiceField }
  const match = /^tasks\.([^.]+)\.(model|reasoning_effort)$/.exec(path)
  if (!match || !TASK_CHOICE_IDS.includes(match[1]) || !(TASK_CHOICE_KEYS as readonly string[]).includes(match[2])) {
    throw new Error(`Unknown model choice path: ${path}`)
  }
  return { task: match[1], key: match[2] as TaskChoiceKey }
}

/** The committed choices for one books root; takes no admission. */
export function readModelChoices(booksRoot: string): ModelChoicesSnapshot {
  return snapshotOf(readCommitted(settingsDirFor(booksRoot)))
}

/** The committed values to lay over the shipped config, by config key. A
 * `null` value is a choice of "not set": the key is removed. */
export function modelChoiceOverrides(booksRoot: string): Partial<Record<ModelChoiceField, unknown>> {
  const { fields } = readCommitted(settingsDirFor(booksRoot))
  return Object.fromEntries(G1_FIELDS.flatMap(field => fields[field] ? [[field, fields[field]!.value]] : []))
}

/** The committed Speech entries to lay over the shipped maps. A `null` value
 * is the user's removal of that entry: the key is deleted from the map. */
export interface SpeechChoiceOverrides {
  voices: Record<string, Record<string, unknown>>
  instructions: Record<string, string | null>
  core_tts_profiles: Record<string, string | null>
}
export function speechChoiceOverrides(booksRoot: string): SpeechChoiceOverrides {
  const { speech } = readCommitted(settingsDirFor(booksRoot))
  const values = <T>(entries: Record<string, { value: T } | undefined>): Record<string, T> =>
    Object.fromEntries(Object.entries(entries).flatMap(([key, entry]) => entry ? [[key, entry.value]] : []))
  return {
    voices: Object.fromEntries(Object.entries(speech.voices).map(([provider, languages]) => [provider, values(languages)])),
    instructions: values(speech.instructions),
    core_tts_profiles: values(speech.core_tts_profiles),
  }
}

/** `field` is a G1 field or a task path (`tasks.<configKey>.model|reasoning_effort`). */
export type ModelChoiceChange =
  | { field: ModelChoicePath; action: "set"; value: unknown }
  | { field: ModelChoicePath; action: "reset" }
/** One Speech entry. The caller validates the value against the entry's schema;
 * `null` records the user's removal of a shipped entry. */
export type SpeechChoiceChange =
  | { speech: SpeechChoicePath; action: "set"; value: unknown }
  | { speech: SpeechChoicePath; action: "reset" }
/** One render-strategy field, by strategy name. The caller validates the value;
 * `null` is an explicit "no own model" or "no own effort". */
export type StrategyChoiceChange =
  | { strategy: StrategyChoicePath; action: "set"; value: unknown }
  | { strategy: StrategyChoicePath; action: "reset" }
type AnyChoiceChange = ModelChoiceChange | StrategyChoiceChange | SpeechChoiceChange

/** Where a change lives in the document: its values and revisions objects and key. */
type Slot = { values: Record<string, unknown>; revisions: Record<string, number>; key: string }

export function syncDirectory(dir: string): void {
  if (process.platform === "win32") return
  const fd = fs.openSync(dir, "r")
  try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}

export function writeExclusive(file: string, bytes: Buffer): void {
  const fd = fs.openSync(file, "wx", 0o600)
  try {
    let offset = 0
    while (offset < bytes.length) offset += fs.writeSync(fd, bytes, offset, bytes.length - offset, offset)
    fs.fsyncSync(fd)
  } finally { fs.closeSync(fd) }
}

/** History holds only copies of committed revisions. A copy left by an earlier
 * attempt is accepted only if it is byte-identical to the committed revision. */
function retainCommitted(dir: string, committed: Committed): void {
  if (!committed.bytes) return
  const historyDir = path.join(dir, HISTORY)
  fs.mkdirSync(historyDir, { recursive: true, mode: 0o700 })
  const file = path.join(historyDir, `${committed.revision}.json`)
  try { writeExclusive(file, committed.bytes) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
    if (!fs.readFileSync(file).equals(committed.bytes)) throw new SettingsUnreadableError(file, new Error("a retained revision differs from the committed one"), committed.revision)
    return
  }
  syncDirectory(historyDir)
}

/** Run `operation` as the one Settings writer of this books root. */
export function withSettingsAdmission<T>(booksRoot: string, operation: (dir: string) => T): T {
  const dir = settingsDirFor(booksRoot)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  return withSettingsWriter(dir, () => operation(dir))
}

/**
 * Publish `next` over `previous`, inside an admission. `beforeRename` runs last
 * before the commit; what it throws leaves `previous` committed.
 */
export function publishCommitted(dir: string, previous: Committed, next: Omit<Committed, "bytes">, beforeRename?: () => void): Committed {
  const { revision, fields, changedAt, tasks, taskChangedAt, speech, speechChangedAt, strategies, strategyChangedAt, registrations } = next
  // Each optional section is written only once it was ever used, so a file
  // without one keeps the exact shape earlier v3 writers produced.
  const strategySection = Object.keys(strategies).length || Object.keys(strategyChangedAt).length ? { strategies, strategyChangedAt } : {}
  const registrationSection = registrations ? { promptModelRegistrations: registrations } : {}
  // Validation failure here is a caller bug; it happens before any write.
  const doc = ModelChoicesDocument.parse({ format: "adt-settings-model-choices-v3", revision, fields, changedAt, tasks, taskChangedAt, speech, speechChangedAt, ...strategySection, ...registrationSection })
  const bytes = Buffer.from(`${JSON.stringify(doc, null, 2)}\n`)
  const pointer = path.join(dir, POINTER)
  const prepared = path.join(dir, `${POINTER}.tmp-${randomUUID()}`)
  try {
    for (const name of fs.readdirSync(dir)) {
      // Only an admitted writer creates these, so any present were left by a
      // writer that died or failed before its rename.
      if (/^models\.json\.tmp-[0-9a-f-]{36}$/.test(name)) fs.rmSync(path.join(dir, name), { force: true })
    }
    retainCommitted(dir, previous)
    writeExclusive(prepared, bytes)
    beforeRename?.()
    fs.renameSync(prepared, pointer)
  } catch (error) {
    fs.rmSync(prepared, { force: true })
    if (error instanceof SettingsUnreadableError || error instanceof SettingsRootUnavailableError) throw error
    throw new SettingsNotSavedError(error)
  }
  try { syncDirectory(dir) } catch (error) { throw new SettingsOutcomeUnknownError(error) }
  return { ...next, fields: doc.fields, changedAt: doc.changedAt, bytes }
}

/**
 * Apply `changes` over the committed choices as revision N+1. Returns the new
 * committed snapshot, or the current one when nothing changes. The caller
 * validates each value against its field before calling.
 */
export function commitModelChoices(booksRoot: string, expectedRevision: number, changes: AnyChoiceChange[]): ModelChoicesSnapshot {
  return withSettingsAdmission(booksRoot, (dir) => {
    const committed = readCommitted(dir)
    const fields: Record<string, unknown> = { ...committed.fields }
    const changedAt: Record<string, number> = { ...committed.changedAt }
    const tasks: Record<string, Record<string, unknown>> = Object.fromEntries(Object.entries(committed.tasks).map(([id, entry]) => [id, { ...entry }]))
    const taskChangedAt: Record<string, Record<string, number>> = Object.fromEntries(Object.entries(committed.taskChangedAt).map(([id, entry]) => [id, { ...entry }]))
    const speech = {
      voices: Object.fromEntries(Object.entries(committed.speech.voices).map(([provider, entries]) => [provider, { ...entries }])) as Record<string, Record<string, unknown>>,
      instructions: { ...committed.speech.instructions } as Record<string, unknown>,
      core_tts_profiles: { ...committed.speech.core_tts_profiles } as Record<string, unknown>,
    }
    const speechChangedAt = {
      voices: Object.fromEntries(Object.entries(committed.speechChangedAt.voices).map(([provider, entries]) => [provider, { ...entries }])) as Record<string, Record<string, number>>,
      instructions: { ...committed.speechChangedAt.instructions } as Record<string, number>,
      core_tts_profiles: { ...committed.speechChangedAt.core_tts_profiles } as Record<string, number>,
    }
    const strategies: Record<string, Record<string, unknown>> = Object.fromEntries(Object.entries(committed.strategies).map(([name, entry]) => [name, { ...entry }]))
    const strategyChangedAt: Record<string, Record<string, number>> = Object.fromEntries(Object.entries(committed.strategyChangedAt).map(([name, entry]) => [name, { ...entry }]))
    // A slot's objects are the working copies; created only when a change is applied.
    const slotOf = (change: AnyChoiceChange, create: boolean): Slot | undefined => {
      if ("strategy" in change) {
        const at = change.strategy
        const values = create ? ownOrCreate(strategies, at.strategy, () => ({})) : own(strategies, at.strategy)
        const revisions = create ? ownOrCreate(strategyChangedAt, at.strategy, () => ({})) : own(strategyChangedAt, at.strategy)
        return values || revisions ? { values: values ?? {}, revisions: revisions ?? {}, key: at.field } : undefined
      }
      if ("speech" in change) {
        const at = change.speech
        if (at.map === "voices") {
          const values = create ? ownOrCreate(speech.voices, at.provider, () => ({})) : own(speech.voices, at.provider)
          const revisions = create ? ownOrCreate(speechChangedAt.voices, at.provider, () => ({})) : own(speechChangedAt.voices, at.provider)
          return values || revisions ? { values: values ?? {}, revisions: revisions ?? {}, key: at.language } : undefined
        }
        return { values: speech[at.map], revisions: speechChangedAt[at.map], key: at.language }
      }
      const at = parsePath(change.field)
      if ("field" in at) return { values: fields, revisions: changedAt, key: at.field }
      const values = create ? ownOrCreate(tasks, at.task, () => ({})) : own(tasks, at.task)
      const revisions = create ? ownOrCreate(taskChangedAt, at.task, () => ({})) : own(taskChangedAt, at.task)
      return values || revisions ? { values: values ?? {}, revisions: revisions ?? {}, key: at.key } : undefined
    }
    const stale = changes.filter(change => {
      const slot = slotOf(change, false)
      const at = (slot && own(slot.revisions, slot.key)) ?? 0
      return expectedRevision > committed.revision || at > expectedRevision
    })
    if (stale.length) {
      throw new SettingsConflictError(stale.map(change => "speech" in change ? change.speech : "strategy" in change ? change.strategy : change.field), expectedRevision, snapshotOf(committed))
    }

    const next = committed.revision + 1
    let changed = false
    for (const change of changes) {
      const { values, revisions, key } = slotOf(change, true)!
      const current = own(values, key) as { state: string; value: unknown } | undefined
      if (change.action === "reset") {
        if (!current) continue
        delete values[key]
      } else {
        if (current?.state === "user" && JSON.stringify(current.value) === JSON.stringify(change.value)) continue
        values[key] = { state: "user", value: change.value }
      }
      revisions[key] = next
      changed = true
    }
    if (!changed) return snapshotOf(committed)
    for (const id of Object.keys(tasks)) if (!Object.keys(tasks[id]).length) delete tasks[id]
    for (const provider of Object.keys(speech.voices)) if (!Object.keys(speech.voices[provider]).length) delete speech.voices[provider]
    for (const name of Object.keys(strategies)) if (!Object.keys(strategies[name]).length) delete strategies[name]
    return snapshotOf(publishCommitted(dir, committed, {
      revision: next, fields: fields as ModelChoiceValues, changedAt: changedAt as ModelChoiceChangedAt,
      tasks: tasks as TaskChoicesValues, taskChangedAt: taskChangedAt as TaskChoicesChangedAt,
      speech: speech as SpeechChoicesValues, speechChangedAt: speechChangedAt as SpeechChoicesChangedAt,
      strategies: strategies as StrategyChoicesValues, strategyChangedAt: strategyChangedAt as StrategyChoicesChangedAt,
      registrations: committed.registrations,
    }))
  })
}
