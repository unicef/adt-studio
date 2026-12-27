// Child processes import the BUILT gate (dist/). Build before running this
// file: after a source edit, `vitest run` alone drives the children against a
// stale build while the in-process cases use the source.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { pathToFileURL } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  GlobalPromptBusyError, GlobalPromptReleaseError, assertNoKnownLiveGlobalPromptOwner as inspect, withGlobalPromptWriter,
} from "../global-prompt-writer.js"

const LOCK = ".global-prompt-writer.json"
const BUSY = "GLOBAL_PROMPTS_BUSY: Global prompts may still be in use. Finish any active work and close other ADT Studio apps, then retry."
const NOT_INSPECTED = "GLOBAL_PROMPTS_BUSY: Global prompt ownership could not be inspected. Its evidence has been preserved."
const built = pathToFileURL(path.resolve(import.meta.dirname, "../../dist/global-prompt-writer.js")).href

let base: string
let root: string
const children: ChildProcess[] = []
beforeEach(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "adt-global-inspect-")))
  root = path.join(base, "prompts")
  fs.mkdirSync(path.join(root, ".prompt-store"), { recursive: true })
  fs.writeFileSync(path.join(root, ".prompt-store", "kept.json"), "committed selection")
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) await kill(child)
  fs.rmSync(base, { recursive: true, force: true })
})

const lockFile = (dir = root) => path.join(dir, LOCK)
/** Every entry below a folder: directories, links, FIFOs and file bytes. */
function tree(folder = base, prefix = ""): Record<string, string> {
  const found: Record<string, string> = {}
  for (const name of fs.readdirSync(folder).sort()) {
    const file = path.join(folder, name), stat = fs.lstatSync(file)
    if (stat.isSymbolicLink()) found[`${prefix}${name}@`] = fs.readlinkSync(file)
    else if (stat.isDirectory()) Object.assign(found, { [`${prefix}${name}/`]: "" }, tree(file, `${prefix}${name}/`))
    else if (!stat.isFile()) found[`${prefix}${name}|`] = "special"
    else found[`${prefix}${name}`] = `${stat.ino}:${stat.nlink}:${fs.readFileSync(file, "utf8")}`
  }
  return found
}
function refused(operation: () => unknown, message: string = BUSY): GlobalPromptBusyError {
  try { operation() } catch (error) {
    expect(error).toBeInstanceOf(GlobalPromptBusyError)
    expect((error as Error).message).toBe(message)
    return error as GlobalPromptBusyError
  }
  throw new Error("expected a refusal")
}
/** Inspect twice, by every call afresh, and change nothing. */
function inspectedTwice(outcome: "refused" | "passed", message = BUSY) {
  const before = tree()
  for (let attempt = 0; attempt < 2; attempt++) {
    if (outcome === "refused") refused(() => inspect(root), message)
    else expect(inspect(root)).toBeUndefined()
  }
  expect(tree()).toEqual(before)
}
const owner = (pid: number, extra: Record<string, unknown> = {}) =>
  ({ format: "adt-global-prompt-owner-v1", token: randomUUID(), pid, host: os.hostname(), ...extra })
const exitedPid = () => spawnSync(process.execPath, ["-e", ""]).pid
async function kill(child: ChildProcess) { const exited = once(child, "exit"); child.kill("SIGKILL"); await exited }
function write(name: string, value: unknown) {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
  fs.writeFileSync(path.join(root, name), typeof value === "string" ? value : JSON.stringify(value))
}
let realEperm = false
try { process.kill(1, 0) } catch (error) { realEperm = (error as NodeJS.ErrnoException).code === "EPERM" }
const unprivileged = process.platform !== "win32" && process.getuid?.() !== 0

/** A real process that takes the gate, reports after admission and holds it until told to release. */
async function holder() {
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    const { withGlobalPromptWriter } = await import(process.argv[1])
    await withGlobalPromptWriter(process.argv[2], async () => {
      process.send({ won: process.pid })
      await new Promise(resolve => process.once("message", resolve))
    })
    process.disconnect()
  `, built, root], { stdio: ["ignore", "ignore", "inherit", "ipc"] })
  children.push(child)
  expect(await new Promise((resolve, reject) => {
    child.once("message", resolve)
    child.once("exit", code => reject(new Error(`holder exited ${code} without reporting`)))
  })).toEqual({ won: child.pid })
  return child
}
/** A real idle process that has reported it is running. It records nothing. */
async function idle() {
  const child = spawn(process.execPath, ["-e", "process.send('ready'); setInterval(() => undefined, 1000)"], { stdio: ["ignore", "ignore", "inherit", "ipc"] })
  children.push(child)
  expect((await once(child, "message"))[0]).toBe("ready")
  return child
}

describe("real processes", () => {
  it("refuses a live holder and a paused one, then passes once it is killed, retaining its lock", async () => {
    const child = await holder()
    inspectedTwice("refused")
    if (process.platform !== "win32") {
      child.kill("SIGSTOP")
      inspectedTwice("refused")
      child.kill("SIGCONT")
    }
    const bytes = fs.readFileSync(lockFile(), "utf8")
    await kill(child)
    inspectedTwice("passed")
    // Passing recovered nothing: the gate's own recovery is still what removes it.
    expect(fs.readFileSync(lockFile(), "utf8")).toBe(bytes)
    expect(withGlobalPromptWriter(root, () => "recovered")).toBe("recovered")
    expect(fs.existsSync(lockFile())).toBe(false)
  }, 20_000)

  it("does not disturb a live holder, which finishes its own work afterwards", async () => {
    const child = await holder()
    refused(() => inspect(root))
    const exited = once(child, "exit")
    child.send("release")
    expect(await exited).toEqual([0, null])
    expect(tree()).toEqual({ "prompts/": "", "prompts/.prompt-store/": "", "prompts/.prompt-store/kept.json": expect.stringMatching(/:committed selection$/) })
  }, 20_000)

  // What every platform but Linux records: no incarnation evidence. A responding PID is unverifiable-live.
  it("refuses a responding PID recorded without incarnation evidence until its process exits", async () => {
    const child = await idle()
    write(LOCK, owner(child.pid!))
    inspectedTwice("refused")
    await kill(child)
    inspectedTwice("passed")
  }, 20_000)

  it.runIf(realEperm)("refuses an owner whose probe is denied (EPERM)", () => {
    write(LOCK, owner(1))
    inspectedTwice("refused")
  })
})

describe("observations that are not known live", () => {
  it.each([
    ["a provably exited process", () => owner(exitedPid())],
    ["a foreign host naming a live PID", () => owner(process.pid, { host: `${os.hostname()}-elsewhere` })],
    // Off Linux no identity domain is available; on Linux the boot id differs. Either way: copy-only, not live.
    ["an unverifiable process namespace naming a live PID", () =>
      owner(process.pid, { linuxProcess: { bootId: randomUUID(), pidNamespace: "pid:[1]", startTicks: "1" } })],
  ])("passes %s, retaining it", (_kind, record) => {
    const value = record()
    write(LOCK, value)
    write(`${LOCK}.recovery/owner.json`, { format: "adt-global-prompt-admission-v1", rootToken: value.token, owner: value })
    inspectedTwice("passed")
  })
})

describe("local state, whatever the path or context", () => {
  it("refuses this process's own scope from inside it, through a link and from another async context", async () => {
    fs.symlinkSync(root, path.join(base, "alias"))
    let release!: () => void
    let inside: Promise<void> | undefined
    const held = withGlobalPromptWriter(root, async () => {
      inside = new Promise(resolve => { release = resolve })
      refused(() => inspect(root))
      refused(() => inspect(path.join(base, "alias")))
      await inside
    })
    await Promise.resolve()
    // A context that holds nothing is refused too.
    await new Promise<void>(resolve => setImmediate(() => { refused(() => inspect(root)); resolve() }))
    release()
    await held
    expect(inspect(root)).toBeUndefined()
  })

  it.each([
    ["removed", () => fs.unlinkSync(lockFile())],
    ["replaced by a provably dead owner", () => fs.writeFileSync(lockFile(), JSON.stringify(owner(exitedPid())))],
  ])("refuses while held even when its lock is %s", (_kind, change) => {
    const failure = (() => {
      try {
        withGlobalPromptWriter(root, () => {
          change()
          const before = tree()
          refused(() => inspect(root))
          expect(tree()).toEqual(before)
          return "inspected"
        })
      } catch (error) { return error }
    })()
    // The lock is no longer this scope's, so its release fails; the operation itself completed.
    expect(failure).toBeInstanceOf(GlobalPromptReleaseError)
    expect((failure as GlobalPromptReleaseError).operation).toEqual({ result: "inspected" })
  })

  it("refuses while the root is being admitted, before any of its evidence is on disk", () => {
    const mkdir = fs.mkdirSync
    const seen: unknown[] = []
    vi.spyOn(fs, "mkdirSync").mockImplementation(((dir: fs.PathLike, options?: never) => {
      if (String(dir).startsWith(`${lockFile()}.recovery.preparing-`)) {
        expect(fs.readdirSync(root)).toEqual([".prompt-store"])
        try { inspect(root); seen.push("passed") } catch (error) { seen.push(error) }
      }
      return mkdir(dir, options)
    }) as typeof fs.mkdirSync)
    expect(withGlobalPromptWriter(root, () => "admitted")).toBe("admitted")
    expect(seen).toHaveLength(1)
    expect((seen[0] as Error).message).toBe(BUSY)
  })

  it("refuses a held root moved away under its new name, and its copy at the old name by its live owner", async () => {
    const moved = path.join(base, "moved")
    const failure = await withGlobalPromptWriter(root, async () => {
      fs.renameSync(root, moved)
      refused(() => inspect(moved))
      // Only the physical key refuses here: the moved lock now names a provably gone owner.
      const bytes = fs.readFileSync(lockFile(moved))
      fs.writeFileSync(lockFile(moved), JSON.stringify(owner(exitedPid())))
      refused(() => inspect(moved))
      fs.writeFileSync(lockFile(moved), bytes)
      fs.cpSync(moved, root, { recursive: true })
      refused(() => inspect(root))
      return "inspected"
    }).then(() => undefined, error => error)
    expect(failure).toBeInstanceOf(GlobalPromptReleaseError)
    expect(failure.operation).toEqual({ result: "inspected" })
    // Release failed in the moved root: its lock still names this live process.
    const before = tree()
    refused(() => inspect(moved))
    refused(() => inspect(root))
    expect(tree()).toEqual(before)
  })
})

describe("recorded evidence", () => {
  // `pid` is placed wherever the case puts an owner. Every other owner is provably gone.
  const reservation = (pid: number, extra: Record<string, unknown> = {}) => {
    const first = owner(pid)
    return { format: "adt-global-prompt-admission-v1", rootToken: first.token, owner: first, ...extra }
  }
  const placements: Array<[string, (pid: number) => void]> = [
    ["the lock", pid => write(LOCK, owner(pid))],
    ["an owner preparation", pid => write(`${LOCK}.preparing-${randomUUID()}`, owner(pid))],
    ["the reservation's owner", pid => write(`${LOCK}.recovery/owner.json`, reservation(pid))],
    ["the reservation's previous owner", pid => write(`${LOCK}.recovery/owner.json`, reservation(exitedPid(), { previous: owner(pid) }))],
    ["a successor reservation", pid => {
      const first = reservation(exitedPid())
      write(`${LOCK}.recovery/owner.json`, first)
      write(`${LOCK}.recovery.${first.owner.token}/owner.json`,
        { format: first.format, rootToken: first.rootToken, predecessorToken: first.owner.token, owner: owner(pid) })
    }],
    ["a retired reservation", pid => write(`${LOCK}.recovery.completed-${randomUUID()}/owner.json`, reservation(pid))],
    ["a reservation with extra entries", pid => {
      write(`${LOCK}.recovery/owner.json`, reservation(pid))
      write(`${LOCK}.recovery/unrelated`, "preserve")
    }],
    ["a reservation with malformed metadata", pid => write(`${LOCK}.recovery/owner.json`, reservation(pid, { format: "x", rootToken: 7, note: "x" }))],
    ["the previous owner beside a malformed owner", pid => write(`${LOCK}.recovery/owner.json`, { owner: { pid: "x" }, previous: owner(pid) })],
    ["an unknown name sharing the lock prefix", pid => write(`${LOCK}.unrecognized`, owner(pid))],
  ]
  it.each(placements)("refuses a live owner in %s, retaining every byte", (_kind, arrange) => {
    arrange(process.pid)
    inspectedTwice("refused")
  })
  it.each(placements)("passes the same evidence in %s when its owner is provably gone", (_kind, arrange) => {
    arrange(exitedPid())
    inspectedTwice("passed")
  })

  const elsewhere = () => {
    fs.writeFileSync(path.join(base, "elsewhere.json"), JSON.stringify(owner(process.pid)))
    return path.join(base, "elsewhere.json")
  }
  const unknown: Array<[string, () => void]> = [
    ["a linked lock", () => fs.symlinkSync(elsewhere(), lockFile())],
    ["a hard-linked lock", () => fs.linkSync(elsewhere(), lockFile())],
    ["a linked reservation", () => {
      fs.mkdirSync(path.join(base, "reservation"))
      fs.writeFileSync(path.join(base, "reservation", "owner.json"), JSON.stringify(reservation(process.pid)))
      fs.symlinkSync(path.join(base, "reservation"), `${lockFile()}.recovery`)
    }],
    ["a linked reservation record", () => { fs.mkdirSync(`${lockFile()}.recovery`); fs.symlinkSync(elsewhere(), `${lockFile()}.recovery/owner.json`) }],
    ["malformed bytes", () => write(LOCK, "{")],
    ["a book owner record", () => write(LOCK, { token: randomUUID(), pid: process.pid, host: os.hostname() })],
    ["an owner with an extra key", () => write(LOCK, owner(process.pid, { coordinatedDatabases: [] }))],
    ...(process.platform === "win32" ? [] : [["a FIFO", () => spawnSync("mkfifo", [lockFile()])] as [string, () => void]]),
  ]
  // Not followed and not opened: retained as found. Passing is no unlock either.
  it.each(unknown)("treats %s as unknown: passes without following it, and the gate still refuses", (_kind, arrange) => {
    arrange()
    inspectedTwice("passed")
    const before = tree()
    const operation = vi.fn()
    expect(() => withGlobalPromptWriter(root, operation)).toThrow(GlobalPromptBusyError)
    expect(operation).not.toHaveBeenCalled()
    expect(tree()).toEqual(before)
  })

  it.runIf(unprivileged).each([
    ["an unreadable lock", () => { write(LOCK, owner(exitedPid())); return lockFile() }],
    ["an unlistable reservation", () => { write(`${LOCK}.recovery/owner.json`, reservation(exitedPid())); return `${lockFile()}.recovery` }],
  ])("refuses %s: a record it cannot read is not a negative result", (_kind, arrange) => {
    const file = arrange()
    const mode = fs.statSync(file).mode
    fs.chmodSync(file, 0)
    try {
      const error = refused(() => inspect(root), NOT_INSPECTED)
      expect((error.cause as NodeJS.ErrnoException).code).toBe("EACCES")
      expect(fs.statSync(file).mode & 0o777).toBe(0)
    } finally { fs.chmodSync(file, mode) }
    expect(inspect(root)).toBeUndefined()
  })
})

describe("descriptor identity", () => {
  // Synthetic metadata fault: the opened descriptor reports another inode than
  // the path's `lstat`. No file is replaced and no race is orchestrated.
  it("refuses a reservation record whose descriptor reports a different identity, without reading it", () => {
    const first = owner(exitedPid())
    const source = `${LOCK}.recovery/owner.json`
    const successor = `${LOCK}.recovery.${first.token}/owner.json`
    write(source, { format: "adt-global-prompt-admission-v1", rootToken: first.token, owner: first })
    write(successor, { format: "adt-global-prompt-admission-v1", rootToken: first.token, predecessorToken: first.token, owner: owner(exitedPid()) })
    const bytes = { source: fs.readFileSync(path.join(root, source)), successor: fs.readFileSync(path.join(root, successor)) }
    const stamp = () => { const s = fs.lstatSync(root, { bigint: true }); return `${s.dev}:${s.ino}:${s.mtimeNs}:${s.ctimeNs}` }
    const before = { tree: tree(), stamp: stamp() }
    // Without the fault the same evidence passes, so only the injected identity can refuse it.
    expect(inspect(root)).toBeUndefined()

    const target = path.join(root, source)
    const { openSync, fstatSync } = fs
    let fd: number | undefined
    vi.spyOn(fs, "openSync").mockImplementation(((file: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode | null) => {
      const opened = openSync(file, flags, mode)
      if (String(file) === target) fd = opened
      return opened
    }) as typeof fs.openSync)
    const faults = vi.spyOn(fs, "fstatSync").mockImplementation(((descriptor: number, options?: fs.StatSyncOptions) => {
      if (descriptor !== fd) return fstatSync(descriptor, options)
      // The inspector reads this descriptor's identity as bigint.
      const real = fstatSync(descriptor, { bigint: true })
      return Object.assign(Object.create(Object.getPrototypeOf(real)), real, { ino: real.ino + 1n })
    }) as typeof fs.fstatSync)
    const closed = vi.spyOn(fs, "closeSync")
    const read = vi.spyOn(fs, "readFileSync")
    const mutators = (["writeFileSync", "writeSync", "renameSync", "unlinkSync", "rmSync", "rmdirSync", "mkdirSync", "symlinkSync", "linkSync", "chmodSync", "utimesSync"] as const)
      .map(name => vi.spyOn(fs, name))

    const error = refused(() => inspect(root), NOT_INSPECTED)
    // The guard's own refusal: no filesystem error, the descriptor never read, then closed.
    expect(error.cause).toBeUndefined()
    expect(fd).toBeTypeOf("number")
    expect(faults.mock.calls.filter(([descriptor]) => descriptor === fd)).toHaveLength(1)
    expect(read.mock.calls.filter(([file]) => file === fd)).toHaveLength(0)
    expect(closed.mock.calls.filter(([descriptor]) => descriptor === fd)).toHaveLength(1)
    for (const spy of mutators) expect(spy).not.toHaveBeenCalled()
    vi.restoreAllMocks()
    expect(() => fs.fstatSync(fd!)).toThrow(expect.objectContaining({ code: "EBADF" }))

    // The root did not move or change, so the stability re-check was not what refused.
    expect(stamp()).toBe(before.stamp)
    expect(tree()).toEqual(before.tree)
    expect(fs.readFileSync(path.join(root, source))).toEqual(bytes.source)
    expect(fs.readFileSync(path.join(root, successor))).toEqual(bytes.successor)
    // Nothing was admitted or left held: a fresh inspection passes the unchanged evidence.
    expect(inspect(root)).toBeUndefined()
    expect(stamp()).toBe(before.stamp)
  })
})

describe("unstable roots", () => {
  /** Run `change` once, right after the root has been listed. */
  function afterListing(change: () => void) {
    const readdir = fs.readdirSync
    let done = false
    vi.spyOn(fs, "readdirSync").mockImplementation(((dir: fs.PathLike, options?: never) => {
      const names = readdir(dir, options)
      if (!done && String(dir) === root) { done = true; change() }
      return names
    }) as typeof fs.readdirSync)
  }

  it.each([
    ["an entry appears", () => write(`${LOCK}.recovery/owner.json`, { owner: owner(exitedPid()) })],
    ["an entry vanishes", () => fs.unlinkSync(lockFile())],
    ["the root is replaced", () => { fs.renameSync(root, path.join(base, "moved")); fs.mkdirSync(root) }],
  ])("refuses when %s during the inspection, changes nothing, and a fresh inspection probes again", (kind, change) => {
    write(LOCK, owner(exitedPid()))
    afterListing(change)
    refused(() => inspect(root), NOT_INSPECTED)
    vi.restoreAllMocks()
    const after = tree()
    inspectedTwice("passed")
    expect(tree()).toEqual(after)
    if (kind.includes("replaced")) expect(Object.keys(tree(path.join(base, "moved")))).toContain(LOCK)
  })

  it("refuses a missing root and a file with the filesystem's error, creating nothing", () => {
    fs.writeFileSync(path.join(base, "file"), "not a folder")
    const before = tree()
    expect(() => inspect(path.join(base, "missing"))).toThrow(expect.objectContaining({ code: "ENOENT" }))
    expect(() => inspect(path.join(base, "missing", "deeper"))).toThrow(expect.objectContaining({ code: "ENOENT" }))
    expect(() => inspect(path.join(base, "file"))).toThrow(expect.objectContaining({ code: "ENOTDIR" }))
    expect(tree()).toEqual(before)
  })
})

describe("read-only and gate-free", () => {
  it("writes, removes and admits nothing across every kind of evidence", () => {
    const dead = owner(exitedPid())
    write(LOCK, dead)
    write(`${LOCK}.recovery/owner.json`, { format: "adt-global-prompt-admission-v1", rootToken: dead.token, owner: dead })
    write(`${LOCK}.recovery.completed-${randomUUID()}/owner.json`, { owner: dead })
    write(`${LOCK}.preparing-${randomUUID()}`, owner(exitedPid()))
    fs.mkdirSync(`${lockFile()}.recovery.preparing-${randomUUID()}`)
    const mutators = (["writeFileSync", "writeSync", "renameSync", "unlinkSync", "rmSync", "rmdirSync", "mkdirSync", "symlinkSync", "linkSync", "chmodSync", "utimesSync"] as const)
      .map(name => vi.spyOn(fs, name))
    const opened = vi.spyOn(fs, "openSync")
    inspectedTwice("passed")
    for (const spy of mutators) expect(spy).not.toHaveBeenCalled()
    for (const [, flags] of opened.mock.calls) expect(flags).toBe(fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  })
})
