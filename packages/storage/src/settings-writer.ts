/**
 * SPEC-0011 slice S (#1367): the Settings writer gate.
 *
 * Private to @adt/storage: not in the package barrel or the package.json
 * exports map. Its only importer is settings-overlay.ts. It gives the fixed
 * Settings instance of the admission protocol the authority and lifetime rules
 * that the global prompt gate gives its own instance, and adds no
 * lock format, wait protocol or liveness probe of its own. Reads of committed
 * choices never need this gate.
 *
 * Contracts every caller must hold:
 *
 * 1. THE LOCK PARTITION IS THE PHYSICAL DIRECTORY, resolved by the operating
 *    system to its canonical path and identified by device and inode. A missing
 *    directory is refused with the filesystem's own error; nothing is created
 *    here. Publishing the owner, releasing it and removing residue each first
 *    confirm the path still names the admitted directory.
 *
 * 2. ONE ADMISSION PER DIRECTORY, NO WAITING. Contention is refused with
 *    `SETTINGS_BUSY`, never queued or retried, in this process and across
 *    processes. Settings admission never nests.
 *
 * 3. RECOVERY NEEDS PROOF. A recorded owner is replaced only when the shared
 *    process-ownership predicate proves it dead, or when it is this process's
 *    own token left by a failed and fully unwound admission or release of this
 *    module instance, for this same directory. Book and global prompt evidence
 *    are other domains: their records fail this domain's strict schemas and
 *    authorize nothing here, and this domain's records authorize nothing there.
 *
 * 4. THE SCOPE IS SYNCHRONOUS. The operation must not return a promise, so
 *    nothing runs after release while believing it holds the directory.
 *
 * 5. RELEASE REMOVES ONLY THIS ADMISSION'S OWN LOCK. If it cannot, nothing is
 *    removed, the evidence stays and `SettingsReleaseError` is thrown IN PLACE
 *    OF the operation's result or error, which it carries as `operation`.
 *    Nothing the operation did is undone, so a caller must treat the outcome as
 *    unknown and re-read before reporting or retrying.
 */
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { SettingsWriterOwner } from "@adt/types"
import { SettingsBusyError, entryExists, settingsAdmission } from "./book-admission-protocol.js"
import { linuxProcessIdentity, processOwnerProvenDead } from "./process-ownership.js"

export { SettingsBusyError }

const { lockName, changeLease, readOwner, reserveAdmission, publishOwner, artifactOwner } = settingsAdmission

const NOT_RECOVERED = "Settings ownership could not be recovered. Its evidence has been preserved."
const CHANGED = "Settings ownership changed while it was held. Its evidence has been preserved."
const NOT_RELEASED = "Settings ownership could not be released, and its evidence has been preserved. Whether the change was saved is unknown; reload Settings before retrying."
const NOT_IDENTIFIED = "The settings folder could not be identified on this filesystem, so its ownership cannot be established."

export type SettingsOperationOutcome = { result: unknown } | { error: unknown }

/** The lock could not be released after the operation settled; see contract 5. */
export class SettingsReleaseError extends SettingsBusyError {
  constructor(readonly releaseFailure: unknown, readonly operation: SettingsOperationOutcome) {
    super(NOT_RELEASED)
    this.name = "SettingsReleaseError"
    this.cause = releaseFailure
  }
}

type Root = { dir: string; key: string }
// Keyed by the directory's physical identity, never by a path spelling.
const held = new Set<string>()
const abandoned = new Map<string, Set<string>>()
function rememberAbandoned(key: string, token: string): void {
  const tokens = abandoned.get(key) ?? new Set<string>()
  tokens.add(token)
  abandoned.set(key, tokens)
}

function physicalRoot(rootDir: string): Root {
  const dir = fs.realpathSync.native(rootDir)
  const stat = fs.lstatSync(dir, { bigint: true })
  if (!stat.isDirectory()) {
    throw Object.assign(new Error("ENOTDIR: the settings folder is not a directory"), { code: "ENOTDIR" })
  }
  if (stat.ino <= 0n || stat.dev <= 0n) throw new SettingsBusyError(NOT_IDENTIFIED)
  return { dir, key: `${stat.dev}:${stat.ino}` }
}

function unmoved(root: Root): boolean {
  try {
    const current = physicalRoot(root.dir)
    return current.dir === root.dir && current.key === root.key
  } catch { return false }
}

function recoverableOwner(key: string, owner: SettingsWriterOwner): boolean {
  return (!held.has(key) && owner.pid === process.pid && owner.host === os.hostname() &&
    abandoned.get(key)?.has(owner.token) === true) || processOwnerProvenDead(owner)
}

/** Only this domain's complete inert artifacts whose owner is recoverable. */
function cleanAbandonedArtifacts(root: Root): boolean {
  let complete = true
  for (const name of fs.readdirSync(root.dir)) {
    const owner = artifactOwner(root.dir, name)
    if (!owner || !recoverableOwner(root.key, owner)) continue
    if (!unmoved(root)) throw new SettingsBusyError(CHANGED)
    try { changeLease(() => fs.rmSync(path.join(root.dir, name), { recursive: true })) }
    catch { complete = false /* Inert artifacts do not block an admission. */ }
  }
  return complete
}

function acquire(root: Root): () => void {
  const token = randomUUID()
  let issued = false
  try { return acquireLock(root, token, () => { issued = true }) }
  catch (error) {
    if (issued) rememberAbandoned(root.key, token)
    if (error instanceof SettingsBusyError) throw error
    // Includes evidence this domain's strict schemas do not accept.
    throw Object.assign(new SettingsBusyError(NOT_RECOVERED), { cause: error })
  }
}

function acquireLock(root: Root, token: string, markIssued: () => void): () => void {
  const lock = path.join(root.dir, lockName)
  const owner: SettingsWriterOwner = {
    format: "adt-settings-owner-v1", token, pid: process.pid, host: os.hostname(), linuxProcess: linuxProcessIdentity(process.pid),
  }
  let reservation: ReturnType<typeof reserveAdmission> | undefined
  let changed = false
  let published = false
  try {
    reservation = reserveAdmission(root.dir, owner, recorded => recoverableOwner(root.key, recorded), markIssued)
    const previous = entryExists(lock) ? readOwner(lock) : undefined
    if (previous) {
      if (!recoverableOwner(root.key, previous) || (previous.token !== reservation.previous?.token &&
        !reservation.ownerTokens.has(previous.token))) throw new SettingsBusyError()
    } else if (reservation.previous) throw new SettingsBusyError()
    changed = true
    if (!unmoved(root)) throw new SettingsBusyError(CHANGED)
    publishOwner(lock, owner)
    published = true
  } finally {
    if (reservation && (published || !changed) && unmoved(root)) reservation.release(published)
  }
  try {
    const recorded = readOwner(lock)
    if (!unmoved(root) || recorded.token !== token || recorded.pid !== process.pid) throw new SettingsBusyError(CHANGED)
  } catch (error) {
    rememberAbandoned(root.key, token)
    throw error instanceof SettingsBusyError ? error : new SettingsBusyError(CHANGED)
  }
  if (cleanAbandonedArtifacts(root)) abandoned.delete(root.key)
  return () => {
    try {
      if (!unmoved(root) || readOwner(lock).token !== token) throw new SettingsBusyError(CHANGED)
      changeLease(() => fs.unlinkSync(lock))
    } catch (error) {
      rememberAbandoned(root.key, token)
      throw error
    }
  }
}

/** The one writer admission boundary for a settings directory; see the contracts above. */
export function withSettingsWriter<T>(settingsDir: string, operation: () => T): T {
  const root = physicalRoot(settingsDir)
  // Synchronous scopes: only the operation of a held scope can get here again.
  if (held.has(root.key)) throw new SettingsBusyError()
  const release = acquire(root)
  held.add(root.key)
  const settle = (outcome: SettingsOperationOutcome) => {
    held.delete(root.key)
    try { release() } catch (failure) { throw new SettingsReleaseError(failure, outcome) }
  }
  let result: T
  try {
    result = operation()
    if (result instanceof Promise) throw new TypeError("A settings writer operation must be synchronous.")
  } catch (error) { settle({ error }); throw error }
  settle({ result })
  return result
}
