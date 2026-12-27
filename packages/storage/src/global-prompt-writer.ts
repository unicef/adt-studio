/**
 * SPEC-0011 slice B2 (#1366): the global prompt writer gate.
 *
 * INACTIVE and private to @adt/storage. Nothing in production imports this
 * module; it is not in the package barrel or the package.json exports map. It
 * gives the fixed global instance of the admission protocol the authority and
 * lifetime rules that book-writer.ts gives the book instance: who may recover a
 * recorded owner, how long an admission lasts, and who may release it. It adds
 * no lock format, wait protocol or liveness probe of its own.
 *
 * What it does NOT do: choose, default, create or provision a root (no
 * environment variable or configuration is read), mutate prompts, copy or
 * recover a root, or serve readers. A mutation adapter over this gate is a
 * separate unit. Reads of committed prompts never need this gate.
 *
 * Contracts every caller must hold:
 *
 * 1. THE LOCK PARTITION IS THE PHYSICAL DIRECTORY. The caller passes a
 *    directory path. It is resolved by the operating system to its canonical
 *    path, and its device and inode identify it. A logical root id plays no
 *    part. A missing root is refused with the filesystem's own error (`ENOENT`,
 *    or `ENOTDIR` for a path that is not a directory) and nothing is created. A
 *    directory whose identity the filesystem does not report is refused as
 *    busy: without it, two names of one directory could not be told apart.
 *    The protocol acts by path, so publishing the owner, releasing the
 *    reservation and removing residue each first confirm that the path still
 *    names the admitted directory. If it does not, admission is refused and a
 *    directory that replaced it is not changed. Path-based calls cannot exclude
 *    a replacement made between that check and the call itself.
 *
 * 2. ONE ADMISSION PER ROOT, NO WAITING. Contention is refused with
 *    `GLOBAL_PROMPTS_BUSY`, never queued or retried. A call made in the async
 *    context of a scope that already holds the root joins that admission, also
 *    when it names the root through a link or other spelling the operating
 *    system resolves to the same canonical path. Any other async context of
 *    this process is refused while the root is held. A name that reaches the
 *    held directory by another canonical path (the directory was moved, or is
 *    mounted twice) is refused, in every context.
 *
 * 3. RECOVERY NEEDS PROOF. A recorded owner is replaced only when the existing
 *    process-ownership predicate proves it dead, or when it is this process's
 *    own token, left by an admission or release of this module instance that
 *    failed and fully unwound, for this same physical root. A live, paused,
 *    permission-denied, foreign-host or otherwise unverifiable owner is never
 *    replaced, and neither age nor a missing record waives that.
 *
 * 4. THE SCOPE ENDS WHEN THE OPERATION SETTLES. Work that continues afterwards
 *    holds nothing: `ownsGlobalPromptWriter` is false and a witness refuses.
 *
 * 5. RELEASE REMOVES ONLY THIS ADMISSION'S OWN LOCK. If the root moved, the
 *    lock names another token or it cannot be removed, nothing is removed, the
 *    evidence stays and `GlobalPromptReleaseError` is thrown IN PLACE OF the
 *    operation's result or error, which it carries as `operation`. Nothing the
 *    operation did is undone. A caller must treat the outcome as unknown and
 *    re-read before reporting or retrying.
 */
import { AsyncLocalStorage } from "node:async_hooks"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { GlobalPromptWriterOwner } from "@adt/types"
import { GlobalPromptBusyError, entryExists, globalPromptAdmission } from "./book-admission-protocol.js"
import { linuxProcessIdentity, processOwnerProvenDead } from "./process-ownership.js"

export { GlobalPromptBusyError }

const { lockName, changeLease, readOwner, reserveAdmission, publishOwner, artifactOwner } = globalPromptAdmission

const NOT_RECOVERED = "Global prompt ownership could not be recovered. Recovery evidence has been preserved."
const CHANGED = "Global prompt ownership changed while it was held. Recovery evidence has been preserved."
const NOT_RELEASED = "Global prompt ownership could not be released, and its evidence has been preserved. Whatever the operation changed was not undone. Reload the prompts before retrying."
const NOT_IDENTIFIED = "The global prompt folder could not be identified on this filesystem, so its ownership cannot be established."

/** What the operation itself did before the release failed. */
export type GlobalPromptOperationOutcome = { result: unknown } | { error: unknown }

/** The lock could not be released after the operation settled; see contract 5. */
export class GlobalPromptReleaseError extends GlobalPromptBusyError {
  constructor(
    /** Why the lock could not be released. Its evidence is retained on disk. */
    readonly releaseFailure: unknown,
    /** The operation's own result or error. Its side effects stand. */
    readonly operation: GlobalPromptOperationOutcome,
  ) {
    super(NOT_RELEASED)
    this.name = "GlobalPromptReleaseError"
    this.cause = releaseFailure
  }
}

type Root = { dir: string; key: string }
type Lease = { token: string; root: Root; writers: number; release: () => void }
type WriterScope = { lease: Lease; active: boolean }
const context = new AsyncLocalStorage<ReadonlyMap<string, WriterScope>>()
// All three are keyed by the root's physical identity, never by a path
// spelling or a logical root id.
const localLeases = new Map<string, Lease>()
// Only failed, fully unwound admissions/releases from this module instance may
// be reclaimed while their PID is alive. A copied token supplies no authority
// in another root.
const abandoned = new Map<string, Set<string>>()
const admitting = new Set<string>()
function rememberAbandoned(key: string, token: string): void {
  const tokens = abandoned.get(key) ?? new Set<string>()
  tokens.add(token)
  abandoned.set(key, tokens)
}

/** Resolving a root never creates it. The operating system's own resolution
 * also settles the stored spelling on filesystems that ignore case. */
function physicalRoot(rootDir: string): Root {
  const dir = fs.realpathSync.native(rootDir)
  const stat = fs.lstatSync(dir, { bigint: true })
  if (!stat.isDirectory()) {
    throw Object.assign(new Error("ENOTDIR: the global prompt folder is not a directory"), { code: "ENOTDIR" })
  }
  if (stat.ino <= 0n || stat.dev <= 0n) throw new GlobalPromptBusyError(NOT_IDENTIFIED)
  return { dir, key: `${stat.dev}:${stat.ino}` }
}

/** The admitted directory is still the one at its canonical path. */
function unmoved(root: Root): boolean {
  try {
    const current = physicalRoot(root.dir)
    return current.dir === root.dir && current.key === root.key
  } catch { return false }
}

/** The same rule as the book's: this process's own unwound token for this
 * physical root, or an owner the shared predicate proves dead. */
function recoverableOwner(key: string, owner: GlobalPromptWriterOwner): boolean {
  return (!localLeases.has(key) && owner.pid === process.pid && owner.host === os.hostname() &&
    abandoned.get(key)?.has(owner.token) === true) || processOwnerProvenDead(owner)
}

/** Only this domain's complete inert artifacts whose owner is recoverable.
 * Everything else in the root, known or not, is left as it is. */
function cleanAbandonedArtifacts(root: Root): boolean {
  let complete = true
  for (const name of fs.readdirSync(root.dir)) {
    const owner = artifactOwner(root.dir, name)
    if (!owner || !recoverableOwner(root.key, owner)) continue
    // Removal acts by path: never in a directory that replaced this root.
    if (!unmoved(root)) throw new GlobalPromptBusyError(CHANGED)
    try { changeLease(() => fs.rmSync(path.join(root.dir, name), { recursive: true })) }
    catch { complete = false /* Inert artifacts do not block an admission. */ }
  }
  return complete
}

function verifyLease(lease: Lease): void {
  try {
    if (!unmoved(lease.root)) throw new GlobalPromptBusyError()
    const owner = readOwner(path.join(lease.root.dir, lockName))
    if (owner.token !== lease.token || owner.pid !== process.pid) throw new GlobalPromptBusyError()
  } catch { throw new GlobalPromptBusyError(CHANGED) }
}

function acquire(root: Root): Lease {
  if (admitting.has(root.key)) throw new GlobalPromptBusyError()
  admitting.add(root.key)
  const token = randomUUID()
  let issued = false
  try { return acquireLease(root, token, () => { issued = true }) }
  catch (error) {
    // Ordinary contention wrote no evidence and must not accumulate tokens.
    if (issued) rememberAbandoned(root.key, token)
    if (error instanceof GlobalPromptBusyError) throw error
    // Includes evidence this domain's strict schemas do not accept.
    throw new GlobalPromptBusyError(NOT_RECOVERED)
  } finally { admitting.delete(root.key) }
}

function acquireLease(root: Root, token: string, markIssued: () => void): Lease {
  const lock = path.join(root.dir, lockName)
  const owner: GlobalPromptWriterOwner = {
    format: "adt-global-prompt-owner-v1", token, pid: process.pid, host: os.hostname(), linuxProcess: linuxProcessIdentity(process.pid),
  }
  let reservation: ReturnType<typeof reserveAdmission> | undefined
  let changed = false
  let published = false
  try {
    reservation = reserveAdmission(root.dir, owner, recorded => recoverableOwner(root.key, recorded), markIssued)
    const previous = entryExists(lock) ? readOwner(lock) : undefined
    if (previous) {
      if (!recoverableOwner(root.key, previous) || (previous.token !== reservation.previous?.token &&
        !reservation.ownerTokens.has(previous.token))) throw new GlobalPromptBusyError()
    } else if (reservation.previous) throw new GlobalPromptBusyError()
    // Keep the prior valid lock until its complete successor replaces it.
    changed = true
    // Publication acts by path: only into the directory that was admitted.
    if (!unmoved(root)) throw new GlobalPromptBusyError(CHANGED)
    publishOwner(lock, owner)
    published = true
  } finally {
    // So does release. A directory that replaced the admitted one is never
    // changed; the reservation stays where it was published, as evidence.
    if (reservation && (published || !changed) && unmoved(root)) reservation.release(published)
  }
  const lease: Lease = {
    token, root, writers: 0,
    release() {
      lease.writers--
      if (lease.writers !== 0) return
      localLeases.delete(root.key)
      try {
        // A moved or replaced root is not ours to change, and neither is a
        // lock that names another token.
        if (!unmoved(root) || readOwner(lock).token !== token) throw new GlobalPromptBusyError(CHANGED)
        changeLease(() => fs.unlinkSync(lock))
      } catch (error) {
        rememberAbandoned(root.key, token)
        throw error
      }
    },
  }
  // The directory admitted is the one that was resolved, and it holds this lock.
  verifyLease(lease)
  if (cleanAbandonedArtifacts(root)) abandoned.delete(root.key)
  localLeases.set(root.key, lease)
  return lease
}

/** True only inside the async context of an unsettled scope for this root. */
export function ownsGlobalPromptWriter(rootDir: string): boolean {
  let root: Root
  try { root = physicalRoot(rootDir) } catch { return false } // A missing root owns nothing.
  const scope = context.getStore()?.get(root.key)
  return !!scope?.active && scope.lease.writers > 0 && scope.lease.root.dir === root.dir && localLeases.get(root.key) === scope.lease
}

/** Internal witness for this exact writer scope, not a new admission. It only
 * reads. A nested scope's witness expires with that scope even while an outer
 * scope keeps the same admission. */
export function captureCurrentGlobalPromptWriter(rootDir: string) {
  const root = physicalRoot(rootDir)
  const scope = context.getStore()?.get(root.key)
  if (!scope?.active || scope.lease.root.dir !== root.dir) throw new GlobalPromptBusyError()
  const lease = scope.lease
  const assertActive = () => {
    const current = context.getStore()?.get(root.key)
    if (!scope.active || !current?.active || current.lease !== lease ||
        lease.writers <= 0 || localLeases.get(root.key) !== lease) throw new GlobalPromptBusyError()
    verifyLease(lease)
  }
  assertActive()
  return Object.freeze({ canonicalRootDir: root.dir, assertActive })
}

/** The one writer admission boundary for the global prompt root. The operation
 * may be synchronous or return a promise; the scope ends when it settles. */
export function withGlobalPromptWriter<T>(rootDir: string, operation: () => T): T {
  const root = physicalRoot(rootDir)
  const inherited = context.getStore()
  const existing = inherited?.get(root.key)
  const held = localLeases.get(root.key)
  let lease: Lease
  if (held) {
    // Held by another async context, or reached by another canonical path.
    if (!existing?.active || existing.lease !== held || held.root.dir !== root.dir) throw new GlobalPromptBusyError()
    verifyLease(held)
    lease = held
  } else lease = acquire(root)
  lease.writers++
  const operationScope: WriterScope = { lease, active: true }
  const scope = new Map(inherited)
  scope.set(root.key, operationScope)
  const settle = (outcome: GlobalPromptOperationOutcome) => {
    operationScope.active = false
    try { lease.release() } catch (failure) { throw new GlobalPromptReleaseError(failure, outcome) }
  }
  return context.run(scope, () => {
    let result: T
    try { result = operation() } catch (error) { settle({ error }); throw error }
    if (result instanceof Promise) {
      return result.then(
        value => { settle({ result: value }); return value },
        error => { settle({ error }); throw error },
      ) as T
    }
    settle({ result })
    return result
  })
}
