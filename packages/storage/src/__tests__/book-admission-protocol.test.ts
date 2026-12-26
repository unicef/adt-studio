import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { BookWriterOwner, BookWriterReservation } from "@adt/types"
import * as protocol from "../book-admission-protocol.js"
import { reserveAdmission } from "../book-admission-protocol.js"
import * as writer from "../book-writer.js"
import { BookBusyError, retainBookDatabase, withBookWriter } from "../book-writer.js"
import * as barrel from "../index.js"

let root: string
let dir: string
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "adt-admission-protocol-")))
  dir = path.join(root, "book")
  fs.mkdirSync(dir)
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

const lockFile = () => path.join(dir, ".book-writer.json")
const recoveryDir = () => `${lockFile()}.recovery`
/** A record no predicate on this host can prove dead or live. */
const foreignOwner = () => ({ token: randomUUID(), pid: process.pid, host: `${os.hostname()}-elsewhere` })

function refusal(operation: () => unknown): BookBusyError {
  try { operation() } catch (error) {
    expect(error).toBeInstanceOf(BookBusyError)
    return error as BookBusyError
  }
  throw new Error("expected a refusal")
}

// Existing suites match only the BOOK_BUSY substring. These pin the complete
// user-facing text, so moving the protocol cannot reword a refusal.
describe("refusal messages", () => {
  const admissions = [
    { via: "withBookWriter", admit: () => withBookWriter(dir, () => "unsafe") },
    { via: "retainBookDatabase", admit: () => retainBookDatabase(path.join(dir, "book.db")) },
  ]

  it.each(admissions)("default refusal for an owner that cannot be proven dead ($via)", ({ admit }) => {
    const bytes = JSON.stringify(foreignOwner())
    fs.writeFileSync(lockFile(), bytes)
    const error = refusal(admit)
    expect(error.message).toBe("BOOK_BUSY: This book may still be in use. Finish any active work and close other book apps, then retry. If it stays unavailable, go to Library, select this book, and choose Recover a copy. If recovery is also refused, restart your computer and try again.")
    expect(error.name).toBe("BookBusyError")
    expect(error.code).toBe("BOOK_BUSY")
    expect(fs.readFileSync(lockFile(), "utf8")).toBe(bytes)
    expect(fs.readdirSync(dir)).toEqual([".book-writer.json"])
  })

  it("persistent sharing violation while publishing the reservation", () => {
    const rename = fs.renameSync
    let attempts = 0
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to) === recoveryDir()) { attempts++; throw Object.assign(new Error("injected"), { code: "EBUSY" }) }
      return rename(from, to)
    })
    expect(refusal(() => withBookWriter(dir, () => "unsafe")).message)
      .toBe("BOOK_BUSY: Book ownership files are temporarily unavailable. Retry after the filesystem operation finishes.")
    expect(attempts).toBe(5)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it("hardlinked owner evidence", () => {
    fs.writeFileSync(lockFile(), JSON.stringify(foreignOwner()))
    fs.linkSync(lockFile(), path.join(root, "second-name.json"))
    expect(refusal(() => withBookWriter(dir, () => "unsafe")).message)
      .toBe("BOOK_BUSY: Book ownership evidence is not a regular private file.")
    expect(fs.readdirSync(dir)).toEqual([".book-writer.json"])
  })

  it.each(admissions)("owner bytes the filesystem will not accept ($via)", ({ admit }) => {
    const write = fs.writeSync.bind(fs)
    vi.spyOn(fs, "writeSync").mockImplementation(((fd: number, buffer: unknown, ...rest: unknown[]) => {
      if (Buffer.isBuffer(buffer) && buffer.includes('"token"')) return 0
      return Reflect.apply(write, fs, [fd, buffer, ...rest])
    }) as typeof fs.writeSync)
    expect(refusal(admit).message).toBe("BOOK_BUSY: Database ownership evidence could not be saved.")
    // The owner was never published: the reservation is retained as evidence.
    expect(fs.readdirSync(dir)).toEqual([".book-writer.json.recovery"])
  })

  it("wraps a non-busy failure without exposing it", () => {
    fs.writeFileSync(lockFile(), "{ not an owner record")
    const error = refusal(() => withBookWriter(dir, () => "unsafe"))
    expect(error.message).toBe("BOOK_BUSY: Book ownership could not be recovered. Recovery evidence has been preserved.")
    expect(fs.readFileSync(lockFile(), "utf8")).toBe("{ not an owner record")
    expect(fs.readdirSync(dir)).toEqual([".book-writer.json"])
  })
})

// The protocol is driven directly below. Recovery authority is whatever the
// injected predicate says, so no record here needs a real process behind it.
const owner = (): BookWriterOwner => ({ token: randomUUID(), pid: process.pid, host: os.hostname() })
const format = "adt-book-admission-v1" as const

function writeReservation(file: string, record: BookWriterReservation): void {
  fs.mkdirSync(file)
  fs.writeFileSync(path.join(file, "owner.json"), JSON.stringify(record))
}
/** A root reservation followed by `successors` abandoned successors. */
function abandonedChain(successors: number): BookWriterOwner[] {
  const owners = [owner()]
  writeReservation(recoveryDir(), { format, rootToken: owners[0].token, owner: owners[0] })
  for (let depth = 0; depth < successors; depth++) {
    const next = owner(), predecessorToken = owners.at(-1)!.token
    writeReservation(`${recoveryDir()}.${predecessorToken}`, { format, rootToken: owners[0].token, predecessorToken, owner: next })
    owners.push(next)
  }
  return owners
}
/** Every entry under the book directory with its exact bytes. */
function snapshot(base = dir, prefix = ""): Record<string, string> {
  const entries: Record<string, string> = {}
  for (const name of fs.readdirSync(base).sort()) {
    const file = path.join(base, name)
    if (fs.lstatSync(file).isDirectory()) Object.assign(entries, { [`${prefix}${name}/`]: "" }, snapshot(file, `${prefix}${name}/`))
    else entries[prefix + name] = fs.readFileSync(file, "latin1")
  }
  return entries
}
const readRecord = (file: string) => JSON.parse(fs.readFileSync(path.join(file, "owner.json"), "utf8"))

describe("error identity", () => {
  it("is one constructor through the barrel, book-writer.js and the protocol module", () => {
    expect(writer.BookBusyError).toBe(protocol.BookBusyError)
    expect(barrel.BookBusyError).toBe(protocol.BookBusyError)
    const error = new barrel.BookBusyError("Example.")
    expect(error).toBeInstanceOf(Error)
    expect({ name: error.name, code: error.code, message: error.message })
      .toEqual({ name: "BookBusyError", code: "BOOK_BUSY", message: "BOOK_BUSY: Example." })
  })

  it("is what the protocol itself throws", () => {
    fs.writeFileSync(lockFile(), JSON.stringify(owner()))
    expect(() => reserveAdmission(dir, owner(), () => false, () => undefined)).toThrow(barrel.BookBusyError)
  })
})

describe("recovery authority", () => {
  it("asks the predicate about the recorded lock owner and records it as previous", () => {
    const recorded = owner()
    fs.writeFileSync(lockFile(), JSON.stringify(recorded))
    const asked: BookWriterOwner[] = []
    const markIssued = vi.fn()
    const me = owner()
    const reservation = reserveAdmission(dir, me, candidate => { asked.push(candidate); return true }, markIssued)
    expect(asked).toEqual([recorded])
    expect(markIssued).toHaveBeenCalledTimes(1)
    expect(reservation.previous).toEqual(recorded)
    expect([...reservation.ownerTokens]).toEqual([me.token])
    expect(readRecord(recoveryDir())).toEqual({ format, rootToken: me.token, owner: me, previous: recorded })
  })

  it("asks nothing when there is no recorded owner", () => {
    const recoverable = vi.fn(() => false)
    const reservation = reserveAdmission(dir, owner(), recoverable, () => undefined)
    expect(recoverable).not.toHaveBeenCalled()
    expect(reservation.previous).toBeUndefined()
  })

  it("refuses a lock owner the predicate does not release, changing nothing", () => {
    fs.writeFileSync(lockFile(), JSON.stringify(owner()))
    const before = snapshot()
    const markIssued = vi.fn()
    expect(refusal(() => reserveAdmission(dir, owner(), () => false, markIssued)).message)
      .toBe(new BookBusyError().message)
    expect(markIssued).not.toHaveBeenCalled()
    expect(snapshot()).toEqual(before)
  })

  it("asks the predicate about every chain owner in order before claiming the leaf", () => {
    const owners = abandonedChain(2)
    const asked: string[] = []
    const me = owner()
    const reservation = reserveAdmission(dir, me, candidate => { asked.push(candidate.token); return true }, () => undefined)
    expect(asked).toEqual(owners.map(item => item.token))
    expect([...reservation.ownerTokens]).toEqual([...owners.map(item => item.token), me.token])
    const leaf = owners.at(-1)!.token
    expect(readRecord(`${recoveryDir()}.${leaf}`))
      .toEqual({ format, rootToken: owners[0].token, predecessorToken: leaf, owner: me })
  })

  it.each([0, 1, 2])("refuses when the predicate rejects the chain owner at depth %i, changing nothing", depth => {
    const owners = abandonedChain(2)
    const before = snapshot()
    const asked: string[] = []
    const markIssued = vi.fn()
    expect(refusal(() => reserveAdmission(dir, owner(), candidate => {
      asked.push(candidate.token)
      return candidate.token !== owners[depth].token
    }, markIssued)).message).toBe(new BookBusyError().message)
    expect(asked).toEqual(owners.slice(0, depth + 1).map(item => item.token))
    expect(markIssued).not.toHaveBeenCalled()
    expect(snapshot()).toEqual(before)
  })

  it("does not let an approving predicate waive a malformed chain", () => {
    const owners = abandonedChain(1)
    const successor = `${recoveryDir()}.${owners[0].token}`
    fs.writeFileSync(path.join(successor, "owner.json"), JSON.stringify({ ...readRecord(successor), rootToken: randomUUID() }))
    const before = snapshot()
    const markIssued = vi.fn()
    expect(() => reserveAdmission(dir, owner(), () => true, markIssued)).toThrow(BookBusyError)
    expect(markIssued).not.toHaveBeenCalled()
    expect(snapshot()).toEqual(before)
  })
})

describe("markIssued ordering", () => {
  it("fires before a root reservation or its preparation exists on disk", () => {
    let seen: string[] | undefined
    const markIssued = vi.fn(() => { seen = fs.readdirSync(dir) })
    reserveAdmission(dir, owner(), () => true, markIssued)
    expect(markIssued).toHaveBeenCalledTimes(1)
    expect(seen).toEqual([])
    expect(fs.readdirSync(dir)).toEqual([".book-writer.json.recovery"])
  })

  it("fires before a successor or its preparation exists on disk", () => {
    abandonedChain(1)
    const before = snapshot()
    let seen: Record<string, string> | undefined
    const markIssued = vi.fn(() => { seen = snapshot() })
    reserveAdmission(dir, owner(), () => true, markIssued)
    expect(markIssued).toHaveBeenCalledTimes(1)
    expect(seen).toEqual(before)
    expect(Object.keys(snapshot()).length).toBe(Object.keys(before).length + 2)
  })
})

describe("release", () => {
  it("retires only its own successor on refusal and leaves the predecessor root byte-identical", () => {
    abandonedChain(1)
    const before = snapshot()
    const reservation = reserveAdmission(dir, owner(), () => true, () => undefined)
    expect(snapshot()).not.toEqual(before)
    reservation.release(false)
    expect(snapshot()).toEqual(before)
  })

  it("retires a root it published itself on refusal", () => {
    const reservation = reserveAdmission(dir, owner(), () => true, () => undefined)
    reservation.release(false)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it("retires the root first on completion, then the rest of the chain", () => {
    const owners = abandonedChain(2)
    const me = owner()
    const reservation = reserveAdmission(dir, me, () => true, () => undefined)
    const successors = owners.map(item => `${recoveryDir()}.${item.token}`)
    const steps: string[] = []
    const rename = fs.renameSync, rm = fs.rmSync
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      // Nothing else may have been retired when the root is renamed away.
      if (String(from) === recoveryDir()) expect(successors.every(file => fs.existsSync(file))).toBe(true)
      steps.push(`rename ${path.basename(String(from))} -> ${path.basename(String(to))}`)
      return rename(from, to)
    })
    vi.spyOn(fs, "rmSync").mockImplementation((file, options) => {
      steps.push(`remove ${path.basename(String(file))}`)
      return rm(file, options)
    })
    reservation.release(true)
    const root = ".book-writer.json.recovery"
    expect(steps).toEqual([
      `rename ${root} -> ${root}.completed-${me.token}`,
      `remove ${root}.completed-${me.token}`,
      ...successors.map(file => `remove ${path.basename(file)}`),
    ])
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it.each([true, false])("throws and removes nothing once the root changed (completed: %s)", completed => {
    const owners = abandonedChain(1)
    const reservation = reserveAdmission(dir, owner(), () => true, () => undefined)
    const replacement = owner()
    fs.writeFileSync(path.join(recoveryDir(), "owner.json"), JSON.stringify({ format, rootToken: replacement.token, owner: replacement }))
    const before = snapshot()
    expect(Object.keys(before)).toContain(`.book-writer.json.recovery.${owners[1].token}/owner.json`)
    expect(refusal(() => reservation.release(completed)).message).toBe(new BookBusyError().message)
    expect(snapshot()).toEqual(before)
  })
})

describe("stale root", () => {
  it("withdraws a claimed successor when the root was replaced during the claim", () => {
    const owners = abandonedChain(0)
    const claimed = `${recoveryDir()}.${owners[0].token}`
    const replacement = owner()
    const replaced = JSON.stringify({ format, rootToken: replacement.token, owner: replacement })
    const rename = fs.renameSync
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      rename(from, to)
      if (String(to) === claimed) fs.writeFileSync(path.join(recoveryDir(), "owner.json"), replaced)
    })
    const markIssued = vi.fn()
    expect(() => reserveAdmission(dir, owner(), () => true, markIssued)).toThrow(BookBusyError)
    // Evidence was written, so the caller must learn its token was issued.
    expect(markIssued).toHaveBeenCalledTimes(1)
    expect(snapshot()).toEqual({ ".book-writer.json.recovery/": "", ".book-writer.json.recovery/owner.json": replaced })
  })
})

describe("module boundary", () => {
  const packageRoot = path.resolve(import.meta.dirname, "../..")
  const source = (name: string) => fs.readFileSync(path.join(packageRoot, "src", name), "utf8")

  it("exposes only what book-writer.ts calls", () => {
    expect(Object.keys(protocol).sort()).toEqual([
      "BookBusyError", "changeLease", "entryExists", "lockName", "publishOwner", "readOwner", "readReservation", "reserveAdmission",
    ])
    expect(protocol.lockName).toBe(".book-writer.json")
  })

  it("is not exported from the package barrel or the exports map", () => {
    for (const name of Object.keys(protocol)) {
      if (name !== "BookBusyError") expect(barrel).not.toHaveProperty(name)
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"))
    // Reject only what would expose this module: a subpath or target naming
    // it, or a wildcard or directory pattern that could resolve to it.
    const exposed = (value: unknown): string[] => typeof value === "string" ? [value]
      : value && typeof value === "object" ? Object.entries(value).flatMap(([key, inner]) => [key, ...exposed(inner)])
      : []
    const entries = exposed(manifest.exports)
    expect(entries).toContain(".")
    for (const entry of entries) {
      expect(entry).not.toMatch(/book-admission-protocol/i)
      expect(entry).not.toContain("*")
      expect(entry.endsWith("/"), entry).toBe(false)
    }
  })

  it("has book-writer.ts as its only production importer", () => {
    const repo = path.resolve(packageRoot, "../..")
    const importers: string[] = []
    const walk = (folder: string) => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const file = path.join(folder, entry.name)
        if (entry.isDirectory()) {
          if (!/^(node_modules|dist.*|out|build|release|coverage|__tests__|\..*)$/.test(entry.name)) walk(file)
        } else if (/\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name) &&
          entry.name !== "book-admission-protocol.ts" && fs.readFileSync(file, "utf8").includes("book-admission-protocol")) {
          importers.push(path.relative(repo, file).split(path.sep).join("/"))
        }
      }
    }
    for (const tier of ["packages", "apps", "scripts"]) walk(path.join(repo, tier))
    expect(importers).toEqual(["packages/storage/src/book-writer.ts"])
  })

  it("imports no liveness evidence, registry or writer module, and book-writer.ts keeps the recovery decision", () => {
    const specifiers = [...source("book-admission-protocol.ts").matchAll(/^import .* from "([^"]+)"$/gm)].map(match => match[1])
    expect(specifiers.sort()).toEqual(["@adt/types", "node:crypto", "node:fs", "node:path"])
    expect(source("book-admission-protocol.ts")).not.toMatch(/process\.kill\(|\/proc\/|hostname\(|localLeases|abandoned\.|admitting\./)
    const bookWriter = source("book-writer.ts")
    expect(bookWriter).toMatch(/^function recoverableOwner\(dir: string, owner: BookWriterOwner\): boolean \{$/m)
    expect(bookWriter).toContain("reserveAdmission(dir, owner, recorded => recoverableOwner(dir, recorded), markIssued)")
    expect(bookWriter).not.toMatch(/^(export )?class BookBusyError/m)
  })
})
