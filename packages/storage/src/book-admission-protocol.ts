// Private to @adt/storage: keep this module out of the package barrel and the
// package.json exports map. book-writer.ts is its only importer and re-exports
// BookBusyError, so the package still has exactly one such constructor.
//
// It holds the on-disk mechanics of book admission only: the owner record,
// the reservation chain and their publication. It decides nothing about who
// may recover an owner. reserveAdmission asks its caller through
// `recoverable`, and every local registry, lease lifetime, database mutex and
// artifact rule stays in book-writer.ts.
//
// The default `fs` object is imported deliberately: tests intercept this same
// object, exactly as they did while this code lived in book-writer.ts.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { BookWriterOwner, BookWriterReservation } from "@adt/types"

export class BookBusyError extends Error {
  readonly code = "BOOK_BUSY"
  constructor(message = "This book may still be in use. Finish any active work and close other book apps, then retry. If it stays unavailable, go to Library, select this book, and choose Recover a copy. If recovery is also refused, restart your computer and try again.") {
    super(`BOOK_BUSY: ${message}`)
    this.name = "BookBusyError"
  }
}

export const lockName = ".book-writer.json"

/** Rare sharing violations can outlive one syscall, especially on Windows.
 * The healthy path never waits; a persistent failure remains a typed refusal. */
export function changeLease(operation: () => void): void {
  for (let attempt = 0; ; attempt++) {
    try { operation(); return } catch (error) {
      if (!["EPERM", "EBUSY", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
      if (attempt === 4) throw new BookBusyError("Book ownership files are temporarily unavailable. Retry after the filesystem operation finishes.")
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * 2 ** attempt)
    }
  }
}

export function readOwner(lock: string): BookWriterOwner {
  const stat = fs.lstatSync(lock)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new BookBusyError("Book ownership evidence is not a regular private file.")
  return BookWriterOwner.parse(JSON.parse(fs.readFileSync(lock, "utf8")))
}

function syncLeaseDirectory(dir: string): void {
  if (process.platform === "win32") return
  const fd = fs.openSync(dir, "r")
  try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}

export function entryExists(file: string): boolean {
  try { fs.lstatSync(file); return true }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error }
}

export function readReservation(file: string): BookWriterReservation {
  const stat = fs.lstatSync(file)
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.readdirSync(file).join() !== "owner.json") throw new BookBusyError()
  const record = path.join(file, "owner.json")
  const recordStat = fs.lstatSync(record)
  if (!recordStat.isFile() || recordStat.isSymbolicLink() || recordStat.nlink !== 1) throw new BookBusyError()
  return BookWriterReservation.parse(JSON.parse(fs.readFileSync(record, "utf8")))
}

/** The canonical reservation is never empty or partly written. rename of a
 * prepared nonempty directory cannot replace another nonempty reservation. */
function publishReservation(file: string, record: BookWriterReservation): void {
  const prepared = `${file}.preparing-${record.owner.token}`
  fs.mkdirSync(prepared, { mode: 0o700 })
  try {
    const fd = fs.openSync(path.join(prepared, "owner.json"), "wx", 0o600)
    try { fs.writeFileSync(fd, JSON.stringify(record)); fs.fsyncSync(fd) }
    finally { fs.closeSync(fd) }
    syncLeaseDirectory(prepared)
    if (entryExists(file)) throw new BookBusyError()
    changeLease(() => fs.renameSync(prepared, file))
    syncLeaseDirectory(path.dirname(file))
  } finally { if (entryExists(prepared)) changeLease(() => fs.rmSync(prepared, { recursive: true })) }
}

/** A dead reservation is extended, never unlinked by competing reapers. Its
 * token names one exclusive successor. After claiming a successor, revalidate
 * the root: a delayed contender cannot act on a completed/replaced chain.
 * Only the live leaf can change ownership. Completion atomically retires the
 * root FIRST, so death during cleanup cannot strand anonymous evidence.
 * `recoverable` is the caller's recovery authority for the recorded lock
 * owner and every chain owner; nothing here substitutes for it. */
export function reserveAdmission(dir: string, owner: BookWriterOwner, recoverable: (owner: BookWriterOwner) => boolean, markIssued: () => void) {
  const recovery = path.join(dir, `${lockName}.recovery`)
  const lock = path.join(dir, lockName)
  let root: BookWriterReservation
  const chain: Array<{ file: string; record: BookWriterReservation }> = []
  if (!entryExists(recovery)) {
    const previous = entryExists(lock) ? readOwner(lock) : undefined
    if (previous && !recoverable(previous)) throw new BookBusyError()
    root = { format: "adt-book-admission-v1", rootToken: owner.token, owner, ...(previous ? { previous } : {}) }
    markIssued()
    publishReservation(recovery, root)
    chain.push({ file: recovery, record: root })
  } else {
    root = readReservation(recovery)
    if (root.rootToken !== root.owner.token || root.predecessorToken) throw new BookBusyError()
    let file = recovery, record = root
    const seen = new Set<string>()
    for (;;) {
      if (seen.has(record.owner.token) || !recoverable(record.owner)) throw new BookBusyError()
      seen.add(record.owner.token)
      chain.push({ file, record })
      file = `${recovery}.${record.owner.token}`
      const predecessorToken = record.owner.token
      if (entryExists(file)) {
        record = readReservation(file)
        if (record.rootToken !== root.rootToken || record.predecessorToken !== predecessorToken || record.previous) throw new BookBusyError()
      } else {
        record = { format: "adt-book-admission-v1", rootToken: root.rootToken, predecessorToken, owner }
        markIssued()
        publishReservation(file, record)
        chain.push({ file, record })
        try {
          if (readReservation(recovery).rootToken !== root.rootToken) throw new BookBusyError()
        } catch (error) { changeLease(() => fs.rmSync(file, { recursive: true })); throw error }
        break
      }
    }
  }
  return {
    previous: root.previous,
    ownerTokens: new Set(chain.map(item => item.record.owner.token)),
    release(completed: boolean) {
      if (readReservation(recovery).rootToken !== root.rootToken) throw new BookBusyError()
      if (!completed && chain.length > 1) {
        // Refusal must preserve the predecessor's recovery evidence. Retire
        // only our unused successor; no database or owner changes occurred.
        const own = chain.at(-1)!
        const retired = `${own.file}.completed-${owner.token}`
        changeLease(() => fs.renameSync(own.file, retired))
        syncLeaseDirectory(dir)
        changeLease(() => fs.rmSync(retired, { recursive: true }))
        return
      }
      const retired = `${recovery}.completed-${owner.token}`
      changeLease(() => fs.renameSync(recovery, retired))
      syncLeaseDirectory(dir)
      changeLease(() => fs.rmSync(retired, { recursive: true }))
      for (const item of chain.slice(1)) changeLease(() => fs.rmSync(item.file, { recursive: true }))
    },
  }
}

/** Replace complete lease bytes, including capability registration. A killed
 * process leaves either the prior valid lease or the next valid lease. */
export function publishOwner(lock: string, owner: BookWriterOwner): void {
  const prepared = `${lock}.preparing-${randomUUID()}`
  const fd = fs.openSync(prepared, "wx", 0o600)
  let open = true
  try {
    const bytes = Buffer.from(JSON.stringify(owner))
    let offset = 0
    while (offset < bytes.length) {
      const written = fs.writeSync(fd, bytes, offset, bytes.length - offset, offset)
      if (written <= 0) throw new BookBusyError("Database ownership evidence could not be saved.")
      offset += written
    }
    fs.fsyncSync(fd)
    fs.closeSync(fd); open = false
    changeLease(() => fs.renameSync(prepared, lock))
    syncLeaseDirectory(path.dirname(lock))
  } finally {
    if (open) fs.closeSync(fd)
    if (entryExists(prepared)) changeLease(() => fs.unlinkSync(prepared))
  }
}
