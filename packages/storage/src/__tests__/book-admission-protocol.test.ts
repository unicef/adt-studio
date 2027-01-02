import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { pathToFileURL } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { BookWriterOwner, BookWriterReservation, GlobalPromptBusyCode, GlobalPromptWriterOwner, GlobalPromptWriterReservation } from "@adt/types"
import * as protocol from "../book-admission-protocol.js"
import { GlobalPromptBusyError, globalPromptAdmission, reserveAdmission } from "../book-admission-protocol.js"
import * as writer from "../book-writer.js"
import { BookBusyError, retainBookDatabase, withBookWriter } from "../book-writer.js"
import * as barrel from "../index.js"
import { processOwnerKnownLive, processOwnerProvenDead } from "../process-ownership.js"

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
const globalOwner = (): GlobalPromptWriterOwner => ({ format: "adt-global-prompt-owner-v1", ...owner() })
const globalFormat = "adt-global-prompt-admission-v1" as const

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

// A reservation whose owner is its own successor never reaches a leaf. A walk
// that stopped detecting this would spin inside one synchronous call, which no
// timer in the same process can interrupt. So the real reserveAdmission of the
// built module (run `pnpm build` first) runs in a child process that this
// process can kill. Only a report from the child passes: running out of time
// is a failure, never a refusal.
const builtProtocol = pathToFileURL(path.resolve(import.meta.dirname, "../../dist/book-admission-protocol.js")).href
const chainWalker = `
  const built = await import(process.argv[1])
  const { reserveAdmission } = [built, built.globalPromptAdmission].find(instance => instance.lockName === process.argv[2])
  process.on("message", ({ dir, owner }) => {
    const asked = []
    let issued = 0, outcome
    try {
      reserveAdmission(dir, owner, candidate => { asked.push(candidate.token); return true }, () => { issued++ })
      outcome = { admitted: true }
    } catch (error) { outcome = { refused: { name: error.name, code: error.code, message: error.message } } }
    process.send({ ...outcome, asked, issued })
  })
  process.send({ ready: true })
`
type ChainWalk = { admitted?: true; refused?: { name: string; code?: string; message: string }; asked: string[]; issued: number }

/** Start-up and the operation have separate deadlines and separate errors,
 * and the child has always ended, by itself or by SIGKILL, when this settles. */
async function walkChainInChild(lock: string, bookDir: string, me: { token: string }): Promise<{ report: ChainWalk; ended: string }> {
  const child = spawn(process.execPath, ["--input-type=module", "-e", chainWalker, builtProtocol, lock], { stdio: ["ignore", "ignore", "pipe", "ipc"] })
  let stderr = ""
  child.stderr!.on("data", chunk => { stderr += String(chunk) })
  const ended = new Promise<string>(resolve => {
    child.once("exit", (code, signal) => resolve(`code ${code}, signal ${signal}`))
    child.once("error", error => resolve(`not started: ${error.message}`))
  })
  const within = async <T>(ms: number, failure: string, wanted: Promise<T>): Promise<T> => {
    let timer: NodeJS.Timeout | undefined
    try {
      return await Promise.race([wanted, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${failure} within ${ms} ms; the child was killed`)), ms)
      })])
    } finally { clearTimeout(timer) }
  }
  // The child stays connected until told otherwise, so ending before a
  // message is always a failure of the child and never a lost report.
  const message = (phase: string) => Promise.race([
    new Promise<unknown>(resolve => child.once("message", resolve)),
    ended.then(how => { throw new Error(`${phase}: the child ended without reporting (${how})\n${stderr}`) }),
  ])
  try {
    expect(await within(15_000, "READINESS FAILURE: the child did not load the built module", message("READINESS FAILURE"))).toEqual({ ready: true })
    const reported = message("OPERATION FAILURE")
    child.send({ dir: bookDir, owner: me })
    const report = await within(10_000, "OPERATION DEADLINE: reserveAdmission did not return", reported) as ChainWalk
    child.disconnect()
    return { report, ended: await within(5_000, "EXIT FAILURE: the child did not end after reporting", ended) }
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
    await ended
  }
}

type Domain<Owner extends { token: string }, Format extends string> = {
  name: string
  lock: string
  format: Format
  owner: () => Owner
  Busy: new (message?: string) => Error
  Other: new (message?: string) => Error
  reserveAdmission: (dir: string, owner: Owner, recoverable: (owner: Owner) => boolean, markIssued: () => void) =>
    { previous?: Owner; ownerTokens: Set<string>; release(completed: boolean): void }
}

/** The same cases over each fixed domain; only its literals and error differ. */
function protocolSuite<Owner extends { token: string }, Format extends string>(
  { name, lock, format, owner, Busy, Other, reserveAdmission }: Domain<Owner, Format>,
): void {
  const lockFile = () => path.join(dir, lock)
  const recoveryDir = () => `${lockFile()}.recovery`
  const refusal = (operation: () => unknown): Error => {
    try { operation() } catch (error) {
      expect(error).toBeInstanceOf(Busy)
      expect(error).not.toBeInstanceOf(Other)
      return error as Error
    }
    throw new Error("expected a refusal")
  }
  function writeReservation(file: string, record: { format: Format; rootToken: string; owner: Owner; predecessorToken?: string }): void {
    fs.mkdirSync(file)
    fs.writeFileSync(path.join(file, "owner.json"), JSON.stringify(record))
  }
  /** A root reservation followed by `successors` abandoned successors. */
  function abandonedChain(successors: number): Owner[] {
    const owners = [owner()]
    writeReservation(recoveryDir(), { format, rootToken: owners[0].token, owner: owners[0] })
    for (let depth = 0; depth < successors; depth++) {
      const next = owner(), predecessorToken = owners.at(-1)!.token
      writeReservation(`${recoveryDir()}.${predecessorToken}`, { format, rootToken: owners[0].token, predecessorToken, owner: next })
      owners.push(next)
    }
    return owners
  }

  describe(`${name}: recovery authority`, () => {
    it("asks the predicate about the recorded lock owner and records it as previous", () => {
      const recorded = owner()
      fs.writeFileSync(lockFile(), JSON.stringify(recorded))
      const asked: Owner[] = []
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
        .toBe(new Busy().message)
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
      }, markIssued)).message).toBe(new Busy().message)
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
      expect(() => reserveAdmission(dir, owner(), () => true, markIssued)).toThrow(Busy)
      expect(markIssued).not.toHaveBeenCalled()
      expect(snapshot()).toEqual(before)
    })
  })

  describe(`${name}: chain cycle`, () => {
    it("refuses a reservation that is its own successor instead of walking it forever", async () => {
      const [self] = abandonedChain(0)
      writeReservation(`${recoveryDir()}.${self.token}`, { format, rootToken: self.token, predecessorToken: self.token, owner: self })
      const before = snapshot()
      expect(Object.keys(before)).toHaveLength(4)
      const { report, ended } = await walkChainInChild(lock, dir, owner())
      const busy: Error & { code?: string } = new Busy(), other: Error & { code?: string } = new Other()
      // The predicate approved the one owner it was asked about, so this
      // refusal is the walk's own and no token was issued for it.
      expect(report).toEqual({ refused: { name: busy.name, code: busy.code, message: busy.message }, asked: [self.token], issued: 0 })
      expect(busy.code).not.toBe(other.code)
      expect(ended).toBe("code 0, signal null")
      expect(snapshot()).toEqual(before)
    }, 45_000)
  })

  describe(`${name}: markIssued ordering`, () => {
    it("fires before a root reservation or its preparation exists on disk", () => {
      let seen: string[] | undefined
      const markIssued = vi.fn(() => { seen = fs.readdirSync(dir) })
      reserveAdmission(dir, owner(), () => true, markIssued)
      expect(markIssued).toHaveBeenCalledTimes(1)
      expect(seen).toEqual([])
      expect(fs.readdirSync(dir)).toEqual([`${lock}.recovery`])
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

  describe(`${name}: release`, () => {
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
      const root = `${lock}.recovery`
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
      expect(Object.keys(before)).toContain(`${lock}.recovery.${owners[1].token}/owner.json`)
      expect(refusal(() => reservation.release(completed)).message).toBe(new Busy().message)
      expect(snapshot()).toEqual(before)
    })
  })

  describe(`${name}: stale root`, () => {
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
      expect(() => reserveAdmission(dir, owner(), () => true, markIssued)).toThrow(Busy)
      // Evidence was written, so the caller must learn its token was issued.
      expect(markIssued).toHaveBeenCalledTimes(1)
      expect(snapshot()).toEqual({ [`${lock}.recovery/`]: "", [`${lock}.recovery/owner.json`]: replaced })
    })
  })
}

protocolSuite({ name: "book", lock: ".book-writer.json", format, owner, Busy: BookBusyError, Other: GlobalPromptBusyError, reserveAdmission })
protocolSuite({
  name: "global prompts", lock: ".global-prompt-writer.json", format: globalFormat, owner: globalOwner,
  Busy: GlobalPromptBusyError, Other: BookBusyError, reserveAdmission: globalPromptAdmission.reserveAdmission,
})

// Mechanics of the fixed global instance only. Nothing here is a gate: recovery
// authority is the injected predicate and no production code calls the instance.
const globalLock = () => path.join(dir, ".global-prompt-writer.json")
const globalRecovery = () => `${globalLock()}.recovery`
function globalRefusal(operation: () => unknown): GlobalPromptBusyError {
  try { operation() } catch (error) {
    expect(error).toBeInstanceOf(GlobalPromptBusyError)
    expect(error).not.toBeInstanceOf(BookBusyError)
    return error as GlobalPromptBusyError
  }
  throw new Error("expected a refusal")
}

describe("global prompts: refusals", () => {
  it("default refusal for an owner the predicate does not release", () => {
    const bytes = JSON.stringify(globalOwner())
    fs.writeFileSync(globalLock(), bytes)
    const error = globalRefusal(() => globalPromptAdmission.reserveAdmission(dir, globalOwner(), () => false, () => undefined))
    expect(error.message).toBe("GLOBAL_PROMPTS_BUSY: Global prompts may still be in use. Finish any active work and close other ADT Studio apps, then retry.")
    expect(error.name).toBe("GlobalPromptBusyError")
    expect(error.code).toBe(GlobalPromptBusyCode.value)
    expect(snapshot()).toEqual({ ".global-prompt-writer.json": bytes })
  })

  it("persistent sharing violation while publishing the reservation", () => {
    const rename = fs.renameSync
    let attempts = 0
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to) === globalRecovery()) { attempts++; throw Object.assign(new Error("injected"), { code: "EBUSY" }) }
      return rename(from, to)
    })
    expect(globalRefusal(() => globalPromptAdmission.reserveAdmission(dir, globalOwner(), () => true, () => undefined)).message)
      .toBe("GLOBAL_PROMPTS_BUSY: Global prompt ownership files are temporarily unavailable. Retry after the filesystem operation finishes.")
    expect(attempts).toBe(5)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it("hardlinked owner evidence", () => {
    fs.writeFileSync(globalLock(), JSON.stringify(globalOwner()))
    fs.linkSync(globalLock(), path.join(root, "second-name.json"))
    const recoverable = vi.fn(() => true)
    expect(globalRefusal(() => globalPromptAdmission.reserveAdmission(dir, globalOwner(), recoverable, () => undefined)).message)
      .toBe("GLOBAL_PROMPTS_BUSY: Global prompt ownership evidence is not a regular private file.")
    expect(recoverable).not.toHaveBeenCalled()
    expect(fs.readdirSync(dir)).toEqual([".global-prompt-writer.json"])
  })

  it("owner bytes the filesystem will not accept", () => {
    const previous = JSON.stringify(globalOwner())
    fs.writeFileSync(globalLock(), previous)
    vi.spyOn(fs, "writeSync").mockReturnValue(0)
    expect(globalRefusal(() => globalPromptAdmission.publishOwner(globalLock(), globalOwner())).message)
      .toBe("GLOBAL_PROMPTS_BUSY: Global prompt ownership evidence could not be saved.")
    // The prior owner is intact and the preparation is gone.
    expect(snapshot()).toEqual({ ".global-prompt-writer.json": previous })
  })
})

describe("global prompts: publication", () => {
  const mode = (file: string) => fs.statSync(file).mode & 0o777

  it("publishes the owner as exact private bytes, replacing a prior owner whole", () => {
    const first = globalOwner(), second = globalOwner()
    globalPromptAdmission.publishOwner(globalLock(), first)
    expect(globalPromptAdmission.readOwner(globalLock())).toEqual(first)
    globalPromptAdmission.publishOwner(globalLock(), second)
    expect(snapshot()).toEqual({ ".global-prompt-writer.json": JSON.stringify(second) })
    if (process.platform !== "win32") expect(mode(globalLock())).toBe(0o600)
  })

  it("publishes a reservation as a private directory holding one exact record", () => {
    const me = globalOwner()
    globalPromptAdmission.reserveAdmission(dir, me, () => true, () => undefined)
    const bytes = JSON.stringify({ format: globalFormat, rootToken: me.token, owner: me })
    expect(snapshot()).toEqual({ ".global-prompt-writer.json.recovery/": "", ".global-prompt-writer.json.recovery/owner.json": bytes })
    expect(globalPromptAdmission.readReservation(globalRecovery())).toEqual(JSON.parse(bytes))
    if (process.platform !== "win32") {
      expect(mode(globalRecovery())).toBe(0o700)
      expect(mode(path.join(globalRecovery(), "owner.json"))).toBe(0o600)
    }
  })
})

describe("domain isolation", () => {
  it("neither owner schema accepts the other domain's record", () => {
    const book = owner(), global = globalOwner()
    expect(GlobalPromptWriterOwner.safeParse(global).success).toBe(true)
    expect(BookWriterOwner.safeParse(book).success).toBe(true)
    // A book owner without coordinatedDatabases differs only by the format key.
    expect(GlobalPromptWriterOwner.safeParse(book).success).toBe(false)
    expect(BookWriterOwner.safeParse(global).success).toBe(false)
    expect(GlobalPromptWriterOwner.safeParse({ ...global, format: "adt-book-owner-v1" }).success).toBe(false)
    expect(GlobalPromptWriterOwner.safeParse({ ...global, coordinatedDatabases: ["book.db"] }).success).toBe(false)
  })

  it("neither reservation schema accepts the other domain's format or owner", () => {
    const book = owner(), global = globalOwner()
    const bookRecord = { format, rootToken: book.token, owner: book }
    const globalRecord = { format: globalFormat, rootToken: global.token, owner: global }
    expect(BookWriterReservation.safeParse(bookRecord).success).toBe(true)
    expect(GlobalPromptWriterReservation.safeParse(globalRecord).success).toBe(true)
    for (const crossed of [bookRecord, { ...globalRecord, format }, { ...globalRecord, owner: book }, { ...globalRecord, previous: book }]) {
      expect(GlobalPromptWriterReservation.safeParse(crossed).success, JSON.stringify(crossed)).toBe(false)
    }
    for (const crossed of [globalRecord, { ...bookRecord, format: globalFormat }, { ...bookRecord, owner: global }, { ...bookRecord, previous: global }]) {
      expect(BookWriterReservation.safeParse(crossed).success, JSON.stringify(crossed)).toBe(false)
    }
  })

  // The parse failure is not a typed refusal, exactly as in the book domain,
  // where book-writer.ts wraps it. What matters: nothing is asked or written.
  const reads = [
    { reader: "global", lock: globalLock, foreign: owner, foreignFormat: format, read: globalPromptAdmission.readOwner,
      reserve: (recoverable: () => boolean, markIssued: () => void) => globalPromptAdmission.reserveAdmission(dir, globalOwner(), recoverable, markIssued) },
    { reader: "book", lock: lockFile, foreign: globalOwner, foreignFormat: globalFormat, read: protocol.readOwner,
      reserve: (recoverable: () => boolean, markIssued: () => void) => reserveAdmission(dir, owner(), recoverable, markIssued) },
  ]
  it.each(reads)("the $reader domain refuses to read the other domain's owner or reservation", ({ lock, foreign, foreignFormat, read, reserve }) => {
    const recoverable = vi.fn(() => true), markIssued = vi.fn()
    fs.writeFileSync(lock(), JSON.stringify(foreign()))
    const withOwner = snapshot()
    expect(() => read(lock())).toThrow()
    expect(() => reserve(recoverable, markIssued)).toThrow()
    expect(snapshot()).toEqual(withOwner)

    fs.rmSync(lock())
    const record = foreign()
    fs.mkdirSync(`${lock()}.recovery`)
    fs.writeFileSync(path.join(`${lock()}.recovery`, "owner.json"), JSON.stringify({ format: foreignFormat, rootToken: record.token, owner: record }))
    const withReservation = snapshot()
    expect(() => reserve(recoverable, markIssued)).toThrow()
    expect(snapshot()).toEqual(withReservation)
    expect(recoverable).not.toHaveBeenCalled()
    expect(markIssued).not.toHaveBeenCalled()
  })

  it("keeps independent artifacts: neither domain sees, asks about or changes the other's", () => {
    const bookHolder = owner(), globalHolder = globalOwner()
    fs.writeFileSync(lockFile(), JSON.stringify(bookHolder))
    fs.writeFileSync(globalLock(), JSON.stringify(globalHolder))
    const asked: string[] = []
    const ask = (candidate: { token: string }) => { asked.push(candidate.token); return true }
    const bookReservation = reserveAdmission(dir, owner(), ask, () => undefined)
    const globalReservation = globalPromptAdmission.reserveAdmission(dir, globalOwner(), ask, () => undefined)
    expect(asked).toEqual([bookHolder.token, globalHolder.token])
    expect(bookReservation.previous).toEqual(bookHolder)
    expect(globalReservation.previous).toEqual(globalHolder)
    expect(fs.readdirSync(dir).sort()).toEqual([
      ".book-writer.json", ".book-writer.json.recovery", ".global-prompt-writer.json", ".global-prompt-writer.json.recovery",
    ])
    const held = snapshot()
    bookReservation.release(true)
    const bookReleased = snapshot()
    expect(Object.keys(bookReleased)).toEqual(Object.keys(held).filter(name => !name.startsWith(".book-writer.json.recovery")))
    for (const name of Object.keys(bookReleased)) expect(bookReleased[name]).toBe(held[name])
    globalReservation.release(true)
    expect(snapshot()).toEqual({ ".book-writer.json": JSON.stringify(bookHolder), ".global-prompt-writer.json": JSON.stringify(globalHolder) })
  })

  it("is read by the existing process proof predicates without conversion", () => {
    expect(processOwnerKnownLive(globalOwner())).toBe(true)
    expect(processOwnerProvenDead(globalOwner())).toBe(false)
    expect(processOwnerKnownLive({ ...globalOwner(), host: `${os.hostname()}-elsewhere` })).toBe(false)
  })
})

// Real processes against the built module (run `pnpm build` first). This shows
// the reservation mechanics alone under competition and a killed holder. The
// gate's authority, lifetime and cleanup are in global-prompt-writer.test.ts.
describe("global prompts: competing processes", () => {
  const built = pathToFileURL(path.resolve(import.meta.dirname, "../../dist/book-admission-protocol.js")).href
  const contender = `
    import { randomUUID } from "node:crypto"
    import os from "node:os"
    const { globalPromptAdmission } = await import(process.argv[1])
    const owner = { format: "adt-global-prompt-owner-v1", token: randomUUID(), pid: process.pid, host: os.hostname() }
    try {
      globalPromptAdmission.reserveAdmission(process.argv[2], owner, () => false, () => undefined)
      process.send({ won: owner })
      setInterval(() => undefined, 1000)
    } catch (error) { process.send({ refused: error.code ?? error.name }, () => process.disconnect()) }
  `

  it("admits one of four contenders and preserves a killed holder's reservation for a successor", async () => {
    const children = Array.from({ length: 4 }, () =>
      spawn(process.execPath, ["--input-type=module", "-e", contender, built, dir], { stdio: ["ignore", "ignore", "inherit", "ipc"] }))
    try {
      const reports = await Promise.all(children.map(child => new Promise<{ won?: GlobalPromptWriterOwner; refused?: string }>((resolve, reject) => {
        child.once("message", message => resolve(message as { won?: GlobalPromptWriterOwner; refused?: string }))
        child.once("exit", code => reject(new Error(`contender exited ${code} without reporting`)))
      })))
      const winners = reports.flatMap((report, index) => report.won ? [{ owner: report.won, child: children[index] }] : [])
      expect(winners).toHaveLength(1)
      // A loser sees the root and is refused, or loses the rename itself.
      for (const report of reports) if (!report.won) expect(["GLOBAL_PROMPTS_BUSY", "ENOTEMPTY", "EEXIST"]).toContain(report.refused)
      const [{ owner: holder, child }] = winners
      expect(holder.pid).toBe(child.pid)
      const bytes = JSON.stringify({ format: globalFormat, rootToken: holder.token, owner: holder })
      const held = { ".global-prompt-writer.json.recovery/": "", ".global-prompt-writer.json.recovery/owner.json": bytes }
      expect(snapshot()).toEqual(held)
      expect(processOwnerKnownLive(holder)).toBe(true)

      const exited = new Promise(resolve => child.once("exit", resolve))
      child.kill("SIGKILL")
      await exited
      expect(snapshot()).toEqual(held)
      expect(processOwnerKnownLive(holder)).toBe(false)
      if (process.platform !== "linux") expect(processOwnerProvenDead(holder)).toBe(true)

      globalRefusal(() => globalPromptAdmission.reserveAdmission(dir, globalOwner(), () => false, () => undefined))
      expect(snapshot()).toEqual(held)
      const me = globalOwner()
      const reservation = globalPromptAdmission.reserveAdmission(dir, me, candidate => candidate.token === holder.token, () => undefined)
      expect([...reservation.ownerTokens]).toEqual([holder.token, me.token])
      expect(readRecord(`${globalRecovery()}.${holder.token}`))
        .toEqual({ format: globalFormat, rootToken: holder.token, predecessorToken: holder.token, owner: me })
      reservation.release(false)
      expect(snapshot()).toEqual(held)
    } finally { for (const child of children) child.kill("SIGKILL") }
  }, 20_000)
})

describe("module boundary", () => {
  const packageRoot = path.resolve(import.meta.dirname, "../..")
  const source = (name: string) => fs.readFileSync(path.join(packageRoot, "src", name), "utf8")
  /** Production files under packages, apps and scripts whose text matches. */
  function productionFiles(pattern: RegExp): string[] {
    const repo = path.resolve(packageRoot, "../..")
    const found: string[] = []
    const walk = (folder: string) => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const file = path.join(folder, entry.name)
        if (entry.isDirectory()) {
          if (!/^(node_modules|dist.*|out|build|release|coverage|__tests__|\..*)$/.test(entry.name)) walk(file)
        } else if (/\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name) &&
          entry.name !== "book-admission-protocol.ts" && pattern.test(fs.readFileSync(file, "utf8"))) {
          found.push(path.relative(repo, file).split(path.sep).join("/"))
        }
      }
    }
    for (const tier of ["packages", "apps", "scripts"]) walk(path.join(repo, tier))
    return found.sort()
  }

  it("exposes only what book-writer.ts calls, plus the fixed global and Settings instances and their errors", () => {
    expect(Object.keys(protocol).sort()).toEqual([
      "BookBusyError", "GlobalPromptBusyError", "SettingsBusyError", "artifactOwner", "changeLease", "emptyPreparation", "entryExists",
      "globalPromptAdmission", "lockName", "publishOwner", "readOwner", "readReservation", "reserveAdmission", "settingsAdmission",
    ])
    expect(protocol.lockName).toBe(".book-writer.json")
    expect(Object.keys(globalPromptAdmission).sort())
      .toEqual(["artifactOwner", "changeLease", "emptyPreparation", "lockName", "publishOwner", "readOwner", "readReservation", "reserveAdmission"])
    expect(globalPromptAdmission.lockName).toBe(".global-prompt-writer.json")
    expect(Object.isFrozen(globalPromptAdmission)).toBe(true)
    expect(Object.keys(protocol.settingsAdmission).sort()).toEqual(Object.keys(globalPromptAdmission).sort())
    expect(protocol.settingsAdmission.lockName).toBe(".settings-writer.json")
    expect(Object.isFrozen(protocol.settingsAdmission)).toBe(true)
  })

  it("is closed over three literal domains: the factory is private and called exactly three times", () => {
    const text = source("book-admission-protocol.ts")
    expect(text.match(/\badmissionProtocol\b/g)).toHaveLength(4)
    expect(text).toMatch(/^function admissionProtocol</m)
    expect(text).toMatch(/^export const \{ lockName, changeLease, readOwner, readReservation, reserveAdmission, publishOwner, artifactOwner, emptyPreparation \} = admissionProtocol\(\{$/m)
    expect(text).toMatch(/^export const globalPromptAdmission = Object\.freeze\(admissionProtocol\(\{$/m)
    expect(text).toMatch(/^export const settingsAdmission = Object\.freeze\(admissionProtocol\(\{$/m)
    expect([...text.matchAll(/^  lockName: (.*),$/gm)].map(match => match[1])).toEqual(['".book-writer.json"', '".global-prompt-writer.json"', '".settings-writer.json"'])
    expect([...text.matchAll(/^  format: (.*),$/gm)].map(match => match[1])).toEqual(['"adt-book-admission-v1"', '"adt-global-prompt-admission-v1"', '"adt-settings-admission-v1"'])
  })

  it("is not exported from the package barrel or the exports map", () => {
    for (const name of Object.keys(protocol)) {
      // The gates' errors are re-exported so the package has exactly one constructor of each.
      if (name !== "BookBusyError" && name !== "SettingsBusyError") expect(barrel).not.toHaveProperty(name)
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

  it("has the three gates as its only production importers, and the dormant global gate as the only user of the global instance", () => {
    const gates = ["packages/storage/src/book-writer.ts", "packages/storage/src/global-prompt-writer.ts", "packages/storage/src/settings-writer.ts"]
    expect(productionFiles(/book-admission-protocol/)).toEqual(gates)
    expect(productionFiles(/globalPromptAdmission|GlobalPromptBusyError|\.global-prompt-writer/)).toEqual([gates[1]])
    expect(productionFiles(/GlobalPromptWriter(Owner|Reservation)|GlobalPromptBusyCode|adt-global-prompt-/))
      .toEqual([gates[1], "packages/types/src/prompt-storage.ts"])
    // The global gate's only external non-test importer is the dormant mutation adapter.
    expect(productionFiles(/global-prompt-writer\.js|withGlobalPromptWriter/)).toEqual(["packages/storage/src/global-prompt-mutations.ts", gates[1]])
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
