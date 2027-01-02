// Private to @adt/storage: keep this module out of the package barrel and the
// package.json exports map. Its only importers are the three gates:
// book-writer.ts, which re-exports BookBusyError so the package still has
// exactly one such constructor, global-prompt-writer.ts and settings-writer.ts.
//
// It holds the on-disk mechanics of admission only: the owner record, the
// reservation chain and their publication. It decides nothing about who may
// recover an owner. reserveAdmission asks its caller through `recoverable`,
// and every local registry, lease lifetime, database mutex and artifact rule
// stays in book-writer.ts.
//
// The mechanics are closed over exactly three fixed domains: the book, exported
// under its original names, global prompts (`globalPromptAdmission`), whose
// only caller is the dormant gate in global-prompt-writer.ts, and Settings
// model choices (`settingsAdmission`), whose only caller is settings-writer.ts.
// Their lock names, formats, schemas and errors are literals below; nothing is
// caller-configurable. All instances are mechanics only, including the
// recognition of their own inert artifacts: recovery authority, registries,
// lease lifetimes and the decision to clean anything stay with the gates.
//
// The default `fs` object is imported deliberately: tests intercept this same
// object, exactly as they did while this code lived in book-writer.ts.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { BookWriterOwner, BookWriterReservation, GlobalPromptWriterOwner, GlobalPromptWriterReservation, SettingsWriterOwner, SettingsWriterReservation } from "@adt/types"

export class BookBusyError extends Error {
  readonly code = "BOOK_BUSY"
  constructor(message = "This book may still be in use. Finish any active work and close other book apps, then retry. If it stays unavailable, go to Library, select this book, and choose Recover a copy. If recovery is also refused, restart your computer and try again.") {
    super(`BOOK_BUSY: ${message}`)
    this.name = "BookBusyError"
  }
}

export class GlobalPromptBusyError extends Error {
  readonly code = "GLOBAL_PROMPTS_BUSY"
  constructor(message = "Global prompts may still be in use. Finish any active work and close other ADT Studio apps, then retry.") {
    super(`GLOBAL_PROMPTS_BUSY: ${message}`)
    this.name = "GlobalPromptBusyError"
  }
}

export class SettingsBusyError extends Error {
  readonly code = "SETTINGS_BUSY"
  constructor(message = "Settings are being saved by another ADT Studio app or window. Your changes are kept; retry in a moment.") {
    super(`SETTINGS_BUSY: ${message}`)
    this.name = "SettingsBusyError"
  }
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

type AdmissionRecord<Owner, Format> = { format: Format; rootToken: string; owner: Owner; previous?: Owner; predecessorToken?: string }

/** Not exported, and instantiated exactly three times at the bottom of this module. */
function admissionProtocol<Owner extends { token: string }, Format extends string>(domain: {
  lockName: string
  format: Format
  parseOwner: (value: unknown) => Owner
  parseReservation: (value: unknown) => AdmissionRecord<Owner, Format>
  busy: (message?: string) => Error
  unavailable: string
  notPrivate: string
  notSaved: string
}) {
  const { lockName } = domain

  /** Rare sharing violations can outlive one syscall, especially on Windows.
   * The healthy path never waits; a persistent failure remains a typed refusal. */
  function changeLease(operation: () => void): void {
    for (let attempt = 0; ; attempt++) {
      try { operation(); return } catch (error) {
        if (!["EPERM", "EBUSY", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
        if (attempt === 4) throw domain.busy(domain.unavailable)
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * 2 ** attempt)
      }
    }
  }

  function readOwner(lock: string): Owner {
    const stat = fs.lstatSync(lock)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw domain.busy(domain.notPrivate)
    return domain.parseOwner(JSON.parse(fs.readFileSync(lock, "utf8")))
  }

  function readReservation(file: string): AdmissionRecord<Owner, Format> {
    const stat = fs.lstatSync(file)
    if (!stat.isDirectory() || stat.isSymbolicLink() || fs.readdirSync(file).join() !== "owner.json") throw domain.busy()
    const record = path.join(file, "owner.json")
    const recordStat = fs.lstatSync(record)
    if (!recordStat.isFile() || recordStat.isSymbolicLink() || recordStat.nlink !== 1) throw domain.busy()
    return domain.parseReservation(JSON.parse(fs.readFileSync(record, "utf8")))
  }

  /** The canonical reservation is never empty or partly written. rename of a
   * prepared nonempty directory cannot replace another nonempty reservation. */
  function publishReservation(file: string, record: AdmissionRecord<Owner, Format>): void {
    const prepared = `${file}.preparing-${record.owner.token}`
    fs.mkdirSync(prepared, { mode: 0o700 })
    try {
      const fd = fs.openSync(path.join(prepared, "owner.json"), "wx", 0o600)
      try { fs.writeFileSync(fd, JSON.stringify(record)); fs.fsyncSync(fd) }
      finally { fs.closeSync(fd) }
      syncLeaseDirectory(prepared)
      if (entryExists(file)) throw domain.busy()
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
  function reserveAdmission(dir: string, owner: Owner, recoverable: (owner: Owner) => boolean, markIssued: () => void) {
    const recovery = path.join(dir, `${lockName}.recovery`)
    const lock = path.join(dir, lockName)
    let root: AdmissionRecord<Owner, Format>
    const chain: Array<{ file: string; record: AdmissionRecord<Owner, Format> }> = []
    if (!entryExists(recovery)) {
      const previous = entryExists(lock) ? readOwner(lock) : undefined
      if (previous && !recoverable(previous)) throw domain.busy()
      root = { format: domain.format, rootToken: owner.token, owner, ...(previous ? { previous } : {}) }
      markIssued()
      publishReservation(recovery, root)
      chain.push({ file: recovery, record: root })
    } else {
      root = readReservation(recovery)
      if (root.rootToken !== root.owner.token || root.predecessorToken) throw domain.busy()
      let file = recovery, record = root
      const seen = new Set<string>()
      for (;;) {
        if (seen.has(record.owner.token) || !recoverable(record.owner)) throw domain.busy()
        seen.add(record.owner.token)
        chain.push({ file, record })
        file = `${recovery}.${record.owner.token}`
        const predecessorToken = record.owner.token
        if (entryExists(file)) {
          record = readReservation(file)
          if (record.rootToken !== root.rootToken || record.predecessorToken !== predecessorToken || record.previous) throw domain.busy()
        } else {
          record = { format: domain.format, rootToken: root.rootToken, predecessorToken, owner }
          markIssued()
          publishReservation(file, record)
          chain.push({ file, record })
          try {
            if (readReservation(recovery).rootToken !== root.rootToken) throw domain.busy()
          } catch (error) { changeLease(() => fs.rmSync(file, { recursive: true })); throw error }
          break
        }
      }
    }
    return {
      previous: root.previous,
      ownerTokens: new Set(chain.map(item => item.record.owner.token)),
      release(completed: boolean) {
        if (readReservation(recovery).rootToken !== root.rootToken) throw domain.busy()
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
  function publishOwner(lock: string, owner: Owner): void {
    const prepared = `${lock}.preparing-${randomUUID()}`
    const fd = fs.openSync(prepared, "wx", 0o600)
    let open = true
    try {
      const bytes = Buffer.from(JSON.stringify(owner))
      let offset = 0
      while (offset < bytes.length) {
        const written = fs.writeSync(fd, bytes, offset, bytes.length - offset, offset)
        if (written <= 0) throw domain.busy(domain.notSaved)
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

  const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"
  // The lock name is one of the three literals below, quoted for use in a pattern.
  const quoted = lockName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

  /** Recognize only complete, inert protocol artifacts, never arbitrary files
   * sharing a prefix, symlinks, SQLite mutexes or canonical active reservations.
   * It names the artifact's owner; whether that owner may be cleaned up is the
   * caller's recovery decision, exactly as for `recoverable`. */
  function artifactOwner(dir: string, name: string): Owner | undefined {
    if (!name.startsWith(lockName + ".")) return undefined
    try {
      if (new RegExp(`^${quoted}\\.preparing-${uuid}$`).test(name)) return readOwner(path.join(dir, name))
      const orphan = name.match(new RegExp(`^${quoted}\\.recovery\\.(${uuid})$`))
      if (orphan) {
        const record = readReservation(path.join(dir, name))
        if (record.predecessorToken !== orphan[1] || record.previous || record.rootToken === record.owner.token) return undefined
        const root = path.join(dir, `${lockName}.recovery`)
        if (entryExists(root) && readReservation(root).rootToken === record.rootToken) return undefined
        return record.owner
      }
      const match = name.match(new RegExp(`^${quoted}\\.recovery(?:\\.(${uuid}))?\\.(preparing|completed)-(${uuid})$`))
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

  /** Death immediately after mkdir can leave an empty preparation. It holds
   * no data and names no owner, so nothing permits deleting it automatically. */
  function emptyPreparation(dir: string, name: string): boolean {
    if (!new RegExp(`^${quoted}\\.recovery(?:\\.${uuid})?\\.(?:preparing|completed)-${uuid}$`).test(name)) return false
    try {
      const file = path.join(dir, name)
      return fs.lstatSync(file).isDirectory() && fs.readdirSync(file).length === 0
    } catch { return false }
  }

  return { lockName, changeLease, readOwner, readReservation, reserveAdmission, publishOwner, artifactOwner, emptyPreparation }
}

// The book instance keeps its original export names, lock name and messages.
export const { lockName, changeLease, readOwner, readReservation, reserveAdmission, publishOwner, artifactOwner, emptyPreparation } = admissionProtocol({
  lockName: ".book-writer.json",
  format: "adt-book-admission-v1",
  parseOwner: value => BookWriterOwner.parse(value),
  parseReservation: value => BookWriterReservation.parse(value),
  busy: message => new BookBusyError(message),
  unavailable: "Book ownership files are temporarily unavailable. Retry after the filesystem operation finishes.",
  notPrivate: "Book ownership evidence is not a regular private file.",
  notSaved: "Database ownership evidence could not be saved.",
})

/** Mechanics only. Its artifacts and records are never valid in the book
 * domain, nor the book's here: names, formats and strict schemas all differ. */
export const globalPromptAdmission = Object.freeze(admissionProtocol({
  lockName: ".global-prompt-writer.json",
  format: "adt-global-prompt-admission-v1",
  parseOwner: value => GlobalPromptWriterOwner.parse(value),
  parseReservation: value => GlobalPromptWriterReservation.parse(value),
  busy: message => new GlobalPromptBusyError(message),
  unavailable: "Global prompt ownership files are temporarily unavailable. Retry after the filesystem operation finishes.",
  notPrivate: "Global prompt ownership evidence is not a regular private file.",
  notSaved: "Global prompt ownership evidence could not be saved.",
}))

/** Mechanics only. Its artifacts and records are never valid in the book or
 * global prompt domains, nor theirs here: names, formats and strict schemas differ. */
export const settingsAdmission = Object.freeze(admissionProtocol({
  lockName: ".settings-writer.json",
  format: "adt-settings-admission-v1",
  parseOwner: value => SettingsWriterOwner.parse(value),
  parseReservation: value => SettingsWriterReservation.parse(value),
  busy: message => new SettingsBusyError(message),
  unavailable: "Settings ownership files are temporarily unavailable. Retry after the filesystem operation finishes.",
  notPrivate: "Settings ownership evidence is not a regular private file.",
  notSaved: "Settings ownership evidence could not be saved.",
}))
