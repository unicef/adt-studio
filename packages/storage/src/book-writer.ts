import { AsyncLocalStorage } from "node:async_hooks"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { BookWriterOwner } from "@adt/types"
import {
  BookBusyError, changeLease, entryExists, lockName, publishOwner, readOwner, readReservation, reserveAdmission,
} from "./book-admission-protocol.js"
import { linuxProcessIdentity, processOwnerKnownLive, processOwnerProvenDead } from "./process-ownership.js"

// One constructor for the whole package: defined beside the protocol that
// throws it and re-exported here, so every existing importer is unchanged.
export { BookBusyError }

type Lease = { token: string; references: number; writers: number; databases: Set<string>; release: () => void }
type WriterScope = { lease: Lease; active: boolean }
const context = new AsyncLocalStorage<ReadonlyMap<string, WriterScope>>()
// Database handles in this JS isolate may borrow the same process lease while
// an admitted writer awaits I/O. Borrowing does not install writer authority.
const localLeases = new Map<string, Lease>()
// Only failed, fully unwound admissions/releases from this module instance
// may be reclaimed while their PID is alive. Bind tokens to the canonical book;
// neither a copied token nor an active database handle supplies this authority.
const abandoned = new Map<string, Set<string>>()
const admitting = new Set<string>()
const copyingSources = new Set<string>()
function rememberAbandoned(dir: string, token: string): void {
  const tokens = abandoned.get(dir) ?? new Set<string>()
  tokens.add(token)
  abandoned.set(dir, tokens)
}

// Resolving a path must not create a book: admission for a deleted or
// mistyped label is refused upstream, and new books reserve their directory
// explicitly through withNewBookWriter.
const canonical = (dir: string) => fs.realpathSync(dir)

export function ownsBookWriter(bookDir: string): boolean {
  let dir: string
  try { dir = canonical(bookDir) } catch { return false } // A missing book owns nothing.
  const scope = context.getStore()?.get(dir)
  return !!scope?.active && scope.lease.writers > 0
}

function recoverableOwner(dir: string, owner: BookWriterOwner): boolean {
  return (!localLeases.has(dir) && owner.pid === process.pid && owner.host === os.hostname() &&
    abandoned.get(dir)?.has(owner.token) === true) || processOwnerProvenDead(owner)
}

/** Explicit copy recovery may proceed with unknown ownership, but never with
 * a known live owner. This grants no admission to, or mutation of, the source. */
export function assertNoKnownLiveBookOwner(bookDir: string): void {
  const dir = canonical(bookDir)
  if (localLeases.has(dir) || admitting.has(dir)) throw new BookBusyError()
  for (const name of fs.readdirSync(dir)) {
    if (name !== lockName && !name.startsWith(lockName + ".")) continue
    let owners: BookWriterOwner[] = []
    try {
      const file = path.join(dir, name)
      if (fs.lstatSync(file).isDirectory()) {
        // Even a reservation with unrelated extra entries can identify a live
        // process. Its structural invalidity must not waive the refusal.
        const recordFile = path.join(file, "owner.json")
        const stat = fs.lstatSync(recordFile)
        if (!stat.isFile() || stat.nlink !== 1 || fs.realpathSync(recordFile) !== recordFile) throw new BookBusyError()
        const record = JSON.parse(fs.readFileSync(recordFile, "utf8"))
        owners = [record.owner, record.previous].flatMap(value => {
          const parsed = BookWriterOwner.safeParse(value)
          return parsed.success ? [parsed.data] : []
        })
      } else owners = [readOwner(file)]
    } catch { /* Unverifiable evidence is copied and retained, never unlocked. */ }
    if (owners.some(owner => processOwnerKnownLive(owner))) throw new BookBusyError()
  }
}

/** Avoid our own Library/read admissions changing a stranded source while it
 * is copied. Other processes remain subject to the copy's stability checks. */
export async function withBookRecoverySource<T>(bookDir: string, operation: () => Promise<T>): Promise<T> {
  const dir = canonical(bookDir)
  if (copyingSources.has(dir)) throw new BookBusyError()
  assertNoKnownLiveBookOwner(dir)
  copyingSources.add(dir)
  try { return await operation() }
  finally { copyingSources.delete(dir) }
}

/** Recognize only complete, inert protocol artifacts, never arbitrary files
 * sharing a prefix, symlinks, SQLite mutexes or canonical active reservations. */
function artifactOwner(dir: string, name: string): BookWriterOwner | undefined {
  if (!name.startsWith(lockName + ".")) return undefined
  const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"
  try {
    if (new RegExp(`^\\.book-writer\\.json\\.preparing-${uuid}$`).test(name)) return readOwner(path.join(dir, name))
    const orphan = name.match(new RegExp(`^\\.book-writer\\.json\\.recovery\\.(${uuid})$`))
    if (orphan) {
      const record = readReservation(path.join(dir, name))
      if (record.predecessorToken !== orphan[1] || record.previous || record.rootToken === record.owner.token) return undefined
      const root = path.join(dir, `${lockName}.recovery`)
      if (entryExists(root) && readReservation(root).rootToken === record.rootToken) return undefined
      return record.owner
    }
    const match = name.match(new RegExp(`^\\.book-writer\\.json\\.recovery(?:\\.(${uuid}))?\\.(preparing|completed)-(${uuid})$`))
    if (!match) return undefined
    const record = readReservation(path.join(dir, name))
    if (record.predecessorToken) {
      if (record.rootToken === record.owner.token || record.previous) return undefined
    } else if (record.rootToken !== record.owner.token) return undefined
    if (match[1] ? record.predecessorToken !== match[1] : !!record.predecessorToken) return undefined
    // A completed root may be retired by a later successor. A preparation
    // or completed successor always bears its own owner's token.
    if ((match[2] === "preparing" || match[1]) && record.owner.token !== match[3]) return undefined
    return record.owner
  } catch { return undefined }
}

export function isBookWriterArtifact(bookDir: string, name: string): boolean {
  if (artifactOwner(bookDir, name) !== undefined) return true
  // Death immediately after mkdir can leave an empty preparation. It holds
  // no book data and need not pollute backups or reject first extraction.
  // Preserve it on disk: no owner evidence permits deleting it automatically.
  const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"
  if (!new RegExp(`^\\.book-writer\\.json\\.recovery(?:\\.${uuid})?\\.(?:preparing|completed)-${uuid}$`).test(name)) return false
  try {
    const file = path.join(bookDir, name)
    return fs.lstatSync(file).isDirectory() && fs.readdirSync(file).length === 0
  } catch { return false }
}

function cleanAbandonedArtifacts(dir: string): boolean {
  let complete = true
  for (const name of fs.readdirSync(dir)) {
    const owner = artifactOwner(dir, name)
    if (!owner || !recoverableOwner(dir, owner)) continue
    try { changeLease(() => fs.rmSync(path.join(dir, name), { recursive: true })) }
    catch { complete = false /* Inert artifacts do not block a read. */ }
  }
  return complete
}

function databaseMutexes(dir: string, databases: readonly string[] = []): string[] {
  return [...new Set([
    `${path.basename(dir)}.db.lock`,
    ...databases.map(file => `${file}.lock`),
    ...fs.readdirSync(dir).filter(file => file.endsWith(".db.lock")),
  ])].filter(file => entryExists(path.join(dir, file)))
}

function verifyLocalLease(dir: string, lease: Lease): void {
  try {
    const lock = path.join(dir, lockName)
    // This lease was already published under the reservation. A later reaper
    // must recheck this live owner under its own reservation and cannot revoke
    // it; only token/capability changes invalidate an existing local pin.
    const owner = readOwner(lock)
    if (owner.token !== lease.token || owner.pid !== process.pid ||
      [...lease.databases].some(file => !owner.coordinatedDatabases?.includes(file))) throw new BookBusyError()
  } catch {
    throw new BookBusyError("Book ownership changed while database connections were still open. Recovery evidence has been preserved.")
  }
}

/** Internal witness for this exact writer scope, not a new admission or lease.
 * A nested scope's witness expires with that scope even if an outer writer keeps
 * the same lease alive. Keep this factory out of the package barrel. */
export function captureCurrentBookWriter(bookDir: string) {
  const dir = canonical(bookDir)
  const scope = context.getStore()?.get(dir)
  if (!scope?.active) throw new BookBusyError()
  const lease = scope.lease
  const assertActive = () => {
    const current = context.getStore()?.get(dir)
    if (!scope.active || !current?.active || current.lease !== lease ||
        lease.writers <= 0 || localLeases.get(dir) !== lease) throw new BookBusyError()
    try {
      if (canonical(dir) !== dir) throw new BookBusyError()
    } catch { throw new BookBusyError() }
    verifyLocalLease(dir, lease)
  }
  assertActive()
  return Object.freeze({ canonicalBookDir: dir, assertActive })
}

function acquire(dir: string, databaseFile?: string): Lease {
  if (admitting.has(dir) || copyingSources.has(dir)) throw new BookBusyError()
  admitting.add(dir)
  const token = randomUUID()
  let issued = false
  try { return acquireLease(dir, databaseFile, token, () => { issued = true }) }
  catch (error) {
    // Ordinary contention wrote no evidence and must not accumulate tokens.
    if (issued) rememberAbandoned(dir, token)
    if (error instanceof BookBusyError) throw error
    throw new BookBusyError("Book ownership could not be recovered. Recovery evidence has been preserved.")
  } finally { admitting.delete(dir) }
}

function acquireLease(dir: string, databaseFile: string | undefined, token: string, markIssued: () => void): Lease {
  const lock = path.join(dir, lockName)
  const owner: BookWriterOwner = { token, pid: process.pid, host: os.hostname(), linuxProcess: linuxProcessIdentity(process.pid), coordinatedDatabases: [] }
  const removeOwn = () => {
    if (readOwner(lock).token !== token) throw new BookBusyError("Book ownership changed during admission.")
    changeLease(() => fs.unlinkSync(lock))
  }
  let reservation: ReturnType<typeof reserveAdmission> | undefined
  let changed = false
  let published = false
  try {
    reservation = reserveAdmission(dir, owner, recorded => recoverableOwner(dir, recorded), markIssued)
    const previous = entryExists(lock) ? readOwner(lock) : undefined
    if (previous) {
      if (!recoverableOwner(dir, previous) || (previous.token !== reservation.previous?.token &&
        !reservation.ownerTokens.has(previous.token))) throw new BookBusyError()
    } else if (reservation.previous) throw new BookBusyError()
    const registered = new Set(previous?.coordinatedDatabases ?? [])
    const mutexes = databaseMutexes(dir, [...registered, ...(databaseFile ? [databaseFile] : [])])
    // Validate all candidates before changing any. No age-based lock deletion.
    for (const name of mutexes) {
      const stat = fs.lstatSync(path.join(dir, name))
      if (!registered.has(name.slice(0, -5)) || !stat.isDirectory() || stat.isSymbolicLink() || fs.readdirSync(path.join(dir, name)).length) {
        throw new BookBusyError("An interrupted book write left a database lock with unverified ownership. Recovery evidence has been preserved.")
      }
    }
    for (const name of mutexes) { changed = true; fs.rmdirSync(path.join(dir, name)) }
    // SQLite recovers its own WAL/journals. Keep the prior valid lease until
    // its complete successor is ready, with no empty owner-file crash window.
    changed = true
    // All existing mutexes were validated above. A reader's first database
    // capability can travel in the initial complete owner publication, before
    // SQLite opens, rather than rewriting the same owner a second time.
    if (databaseFile) owner.coordinatedDatabases = [databaseFile]
    publishOwner(lock, owner)
    published = true
  } catch (error) {
    if (error instanceof BookBusyError) throw error
    throw new BookBusyError("Book ownership could not be recovered. Recovery evidence has been preserved.")
  } finally {
    if (reservation && (published || !changed)) reservation.release(published)
  }
  const lease: Lease = {
    token, references: 0, writers: 0, databases: new Set(owner.coordinatedDatabases),
    release() {
      lease.references--
      if (lease.references !== 0) return
      localLeases.delete(dir)
      // Explicit book deletion removes its lease along with the directory.
      if (!fs.existsSync(dir)) return
      try { removeOwn() }
      catch (error) {
        rememberAbandoned(dir, token)
        if (error instanceof BookBusyError) throw error
        throw new BookBusyError("Book ownership could not be released. Retry after the filesystem operation finishes.")
      }
    },
  }
  if (cleanAbandonedArtifacts(dir)) abandoned.delete(dir)
  localLeases.set(dir, lease)
  return lease
}

/** Retain the existing admission protocol for the complete SQLite connection
 * lifetime. All production constructors must call this before opening SQLite.
 * A borrower never becomes an admitted writer through AsyncLocalStorage. */
export function retainBookDatabase(dbPath: string): () => void {
  const dir = canonical(path.dirname(dbPath))
  const filename = path.basename(dbPath)
  const file = path.join(dir, filename)
  if (entryExists(file)) {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || fs.realpathSync(file) !== file) {
      throw new BookBusyError("A database path alias cannot establish mutex ownership.")
    }
  }
  const lease = localLeases.get(dir) ?? acquire(dir, filename)
  lease.references++
  try {
    verifyLocalLease(dir, lease)
    if (!lease.databases.has(filename)) {
      if (entryExists(`${file}.lock`)) throw new BookBusyError("Database mutex ownership could not be verified. Recovery evidence has been preserved.")
      const lock = path.join(dir, lockName)
      const owner = readOwner(lock)
      if (owner.token !== lease.token) throw new BookBusyError("Book ownership changed before opening the database.")
      publishOwner(lock, { ...owner, coordinatedDatabases: [...lease.databases, filename] })
      lease.databases.add(filename)
    }
  } catch (error) { lease.release(); throw error }
  let released = false
  return () => { if (!released) { released = true; lease.release() } }
}

/** One writer admission boundary for API, tasks, runners and CLI. Database pins
 * can outlive an operation; only that operation's active context grants writes.
 * Nested background work has its own scope and remains admitted until settled. */
export function withBookWriter<T>(bookDir: string, operation: () => T): T {
  const dir = canonical(bookDir)
  const inherited = context.getStore()
  const existing = inherited?.get(dir)
  const local = localLeases.get(dir)
  const lease = existing?.active ? existing.lease : local && local.writers === 0 ? local : acquire(dir)
  try { verifyLocalLease(dir, lease) }
  catch (error) {
    if (lease.references === 0) { lease.references++; try { lease.release() } catch { /* Retain uncertain owner evidence. */ } }
    throw error
  }
  lease.references++
  lease.writers++
  const operationScope: WriterScope = { lease, active: true }
  const scope = new Map(inherited)
  scope.set(dir, operationScope)
  const release = () => { operationScope.active = false; lease.writers--; lease.release() }
  return context.run(scope, () => {
    let result: T
    try { result = operation() } catch (err) { release(); throw err }
    if (result instanceof Promise) return result.finally(release) as T
    release()
    return result
  })
}

export function assertBookWriter(bookDir: string): void {
  if (!ownsBookWriter(bookDir)) throw new BookBusyError()
}

/** Reserve a new destination atomically, then use the same writer protocol as
 * extraction. If another process reaches the reservation first, never copy
 * source/archive bytes over its work. Callers must choose their own label. */
export function withNewBookWriter<T>(bookDir: string, operation: () => T): T {
  fs.mkdirSync(path.dirname(bookDir), { recursive: true })
  fs.mkdirSync(bookDir)
  return withBookWriter(bookDir, () => {
    if (fs.readdirSync(bookDir).some((entry) => entry !== lockName)) throw new BookBusyError()
    return operation()
  })
}
