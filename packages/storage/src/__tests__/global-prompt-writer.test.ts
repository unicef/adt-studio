// Child processes import the BUILT module (dist/). Build before running this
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
import { GlobalPromptWriterOwner, GlobalPromptWriterReservation } from "@adt/types"
import { BookBusyError, isBookWriterArtifact, retainBookDatabase, withBookWriter } from "../book-writer.js"
import * as gate from "../global-prompt-writer.js"
import {
  GlobalPromptBusyError, GlobalPromptReleaseError, captureCurrentGlobalPromptWriter, ownsGlobalPromptWriter, withGlobalPromptWriter,
} from "../global-prompt-writer.js"
import * as barrel from "../index.js"

const LOCK = ".global-prompt-writer.json"
const NOT_RECOVERED = "GLOBAL_PROMPTS_BUSY: Global prompt ownership could not be recovered. Recovery evidence has been preserved."
const CHANGED = "GLOBAL_PROMPTS_BUSY: Global prompt ownership changed while it was held. Recovery evidence has been preserved."
const BUSY = "GLOBAL_PROMPTS_BUSY: Global prompts may still be in use. Finish any active work and close other ADT Studio apps, then retry."
const built = pathToFileURL(path.resolve(import.meta.dirname, "../../dist/global-prompt-writer.js")).href

let base: string
let root: string
const children: ChildProcess[] = []
beforeEach(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "adt-global-writer-")))
  root = path.join(base, "prompts")
  fs.mkdirSync(path.join(root, ".prompt-store"), { recursive: true })
  fs.writeFileSync(path.join(root, ".prompt-store", "kept.json"), "committed selection")
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit"); child.kill("SIGKILL"); await exited
  }
  fs.rmSync(base, { recursive: true, force: true })
})

const STORE = { ".prompt-store/": "", ".prompt-store/kept.json": "committed selection" }
const lockFile = (dir = root) => path.join(dir, LOCK)
/** Every entry below a folder: directories, link targets and file bytes. */
function tree(folder = root, prefix = ""): Record<string, string> {
  const found: Record<string, string> = {}
  for (const name of fs.readdirSync(folder).sort()) {
    const file = path.join(folder, name), stat = fs.lstatSync(file)
    if (stat.isSymbolicLink()) found[`${prefix}${name}@`] = fs.readlinkSync(file)
    else if (stat.isDirectory()) Object.assign(found, { [`${prefix}${name}/`]: "" }, tree(file, `${prefix}${name}/`))
    else found[`${prefix}${name}`] = fs.readFileSync(file, "utf8")
  }
  return found
}
/** `message: null` accepts any text of this domain's refusal. */
function refused(operation: () => unknown, message: string | null = BUSY): GlobalPromptBusyError {
  try { operation() } catch (error) {
    expect(error).toBeInstanceOf(GlobalPromptBusyError)
    expect(error).not.toBeInstanceOf(BookBusyError)
    if (message !== null) expect((error as Error).message).toBe(message)
    return error as GlobalPromptBusyError
  }
  throw new Error("expected a refusal")
}
const ownerRecord = (pid: number, extra: Record<string, unknown> = {}) =>
  ({ format: "adt-global-prompt-owner-v1", token: randomUUID(), pid, host: os.hostname(), ...extra })
const exitedPid = () => spawnSync(process.execPath, ["-e", ""]).pid
async function kill(child: ChildProcess) { const exited = once(child, "exit"); child.kill("SIGKILL"); await exited }

type Report = { won?: number; refused?: string; message?: string }
/** A real process that takes the gate and holds it until told to release. */
function contender(dir = root): { child: ChildProcess; report: Promise<Report> } {
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    const { withGlobalPromptWriter } = await import(process.argv[1])
    try {
      await withGlobalPromptWriter(process.argv[2], async () => {
        process.send({ won: process.pid })
        await new Promise(resolve => process.once("message", resolve))
      })
      process.disconnect()
    } catch (error) { process.send({ refused: error.code ?? error.name, message: error.message }, () => process.disconnect()) }
  `, built, dir], { stdio: ["ignore", "ignore", "inherit", "ipc"] })
  children.push(child)
  const report = new Promise<Report>((resolve, reject) => {
    child.once("message", message => resolve(message as Report))
    child.once("exit", code => reject(new Error(`contender exited ${code} without reporting`)))
  })
  return { child, report }
}
async function holder(dir = root) {
  const { child, report } = contender(dir)
  expect(await report).toEqual({ won: child.pid })
  return child
}
async function finish(child: ChildProcess) { const exited = once(child, "exit"); child.send("release"); await exited }

/** A real process stopped inside one synchronous admission, at a filesystem
 * boundary. SIGKILL there runs no `finally`. Markers live outside the root. */
async function paused(boundary: string, resume = "") {
  const marker = path.join(base, `paused-${children.length}`)
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import fs from "node:fs"
    import path from "node:path"
    const { withGlobalPromptWriter } = await import(process.argv[1])
    const [, , root, boundary, marker, resume] = process.argv
    const lock = path.join(root, ${JSON.stringify(LOCK)}), recovery = lock + ".recovery"
    function at(event) {
      if (event !== boundary) return
      fs.writeFileSync(marker, "paused")
      if (!resume) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000); throw new Error("barrier timeout") }
      const deadline = Date.now() + 10000
      while (!fs.existsSync(resume)) {
        if (Date.now() > deadline) throw new Error("resume timeout")
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
      }
    }
    const rename = fs.renameSync, unlink = fs.unlinkSync
    fs.renameSync = function (from, to) {
      from = String(from); to = String(to)
      const event = to === lock ? "owner"
        : to === recovery || (to.startsWith(recovery + ".") && !to.includes(".completed-")) ? "reservation"
        : from === recovery ? "retirement" : "other"
      at("before-" + event); const result = rename.call(fs, from, to); at("after-" + event); return result
    }
    fs.unlinkSync = function (file) {
      const event = String(file) === lock ? "release" : "other"
      at("before-" + event); const result = unlink.call(fs, file); at("after-" + event); return result
    }
    try { withGlobalPromptWriter(root, () => at("in-gate")) }
    catch (error) { process.stderr.write(String(error.code)); process.exitCode = 23 }
  `, built, root, boundary, marker, resume], { stdio: ["ignore", "ignore", "pipe"] })
  children.push(child)
  let stderr = ""; child.stderr!.on("data", data => { stderr += data })
  await vi.waitFor(() => {
    if (child.exitCode !== null) throw new Error(`Child exited before ${boundary}: ${stderr}`)
    expect(fs.existsSync(marker)).toBe(true)
  }, { timeout: 10_000 })
  return child
}

const boundaries = ["reservation", "owner", "retirement", "retired removal", "owner release"] as const
/** Sharing violations injected at one protocol boundary of this process. */
function fault(boundary: typeof boundaries[number], persistent = false, code = "EPERM") {
  let failures = 0, enabled = true
  const refuse = () => {
    if (!enabled || (!persistent && failures)) return
    failures++
    throw Object.assign(new Error("injected sharing violation"), { code })
  }
  const lock = lockFile(), recovery = `${lock}.recovery`
  const rename = fs.renameSync, rm = fs.rmSync, unlink = fs.unlinkSync
  vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if ((boundary === "reservation" && String(to) === recovery) || (boundary === "owner" && String(to) === lock) ||
        (boundary === "retirement" && String(from) === recovery)) refuse()
    return rename(from, to)
  })
  vi.spyOn(fs, "rmSync").mockImplementation((file, options) => {
    if (boundary === "retired removal" && String(file).startsWith(`${recovery}.completed-`)) refuse()
    return rm(file, options)
  })
  vi.spyOn(fs, "unlinkSync").mockImplementation(file => {
    if (boundary === "owner release" && String(file) === lock) refuse()
    return unlink(file)
  })
  return { clear: () => { enabled = false }, failures: () => failures }
}

describe("root identity", () => {
  it("refuses a missing root with the filesystem's error and creates nothing", () => {
    const missing = path.join(base, "absent", "prompts")
    for (const call of [() => withGlobalPromptWriter(missing, () => "unsafe"), () => captureCurrentGlobalPromptWriter(missing)]) {
      let thrown: unknown
      try { call() } catch (error) { thrown = error }
      expect(thrown).not.toBeInstanceOf(GlobalPromptBusyError)
      expect((thrown as NodeJS.ErrnoException).code).toBe("ENOENT")
    }
    expect(ownsGlobalPromptWriter(missing)).toBe(false)
    expect(fs.readdirSync(base)).toEqual(["prompts"])
  })

  it("refuses a root that is a file, changing nothing", () => {
    const file = path.join(base, "prompts.txt")
    fs.writeFileSync(file, "not a folder")
    let thrown: unknown
    try { withGlobalPromptWriter(file, () => "unsafe") } catch (error) { thrown = error }
    expect((thrown as NodeJS.ErrnoException).code).toBe("ENOTDIR")
    expect(thrown).not.toBeInstanceOf(GlobalPromptBusyError)
    expect(ownsGlobalPromptWriter(file)).toBe(false)
    expect(tree(base)).toEqual({ "prompts/": "", "prompts/.prompt-store/": "", "prompts/.prompt-store/kept.json": "committed selection", "prompts.txt": "not a folder" })
  })

  it.each(["ino", "dev"] as const)("refuses a root whose %s the filesystem does not report", field => {
    const lstat = fs.lstatSync
    vi.spyOn(fs, "lstatSync").mockImplementation(((file: fs.PathLike, options?: fs.StatOptions) => {
      const stat = lstat(file, options as fs.StatOptions)
      if (String(file) !== root || !options?.bigint) return stat
      return Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, { [field]: 0n })
    }) as typeof fs.lstatSync)
    const operation = vi.fn()
    refused(() => withGlobalPromptWriter(root, operation),
      "GLOBAL_PROMPTS_BUSY: The global prompt folder could not be identified on this filesystem, so its ownership cannot be established.")
    expect(operation).not.toHaveBeenCalled()
    expect(ownsGlobalPromptWriter(root)).toBe(false)
    expect(tree()).toEqual(STORE)
  })

  it("joins through a link in the holding context, under the canonical path, and refuses it elsewhere", async () => {
    const link = path.join(base, "link")
    fs.symlinkSync(root, link)
    // Scheduled before the scope exists, so it runs outside the holding context.
    let elsewhere: unknown
    const attempted = new Promise<void>(resolve => setTimeout(() => {
      try { elsewhere = withGlobalPromptWriter(link, () => "unsafe") } catch (error) { elsewhere = error }
      resolve()
    }, 10))
    await withGlobalPromptWriter(link, async () => {
      const bytes = fs.readFileSync(lockFile())
      expect(captureCurrentGlobalPromptWriter(link).canonicalRootDir).toBe(root)
      expect(ownsGlobalPromptWriter(root)).toBe(true)
      expect(withGlobalPromptWriter(root, () => withGlobalPromptWriter(link, () => "joined"))).toBe("joined")
      await attempted
      expect(elsewhere).toBeInstanceOf(GlobalPromptBusyError)
      expect(fs.readFileSync(lockFile())).toEqual(bytes)
    })
    expect(tree()).toEqual(STORE)
    const { child, report } = contender(link)
    expect(await report).toEqual({ won: child.pid })
    refused(() => withGlobalPromptWriter(root, () => "unsafe"))
    await finish(child)
  })

  it.skipIf(!fs.existsSync(os.tmpdir().toUpperCase()))("treats another letter case of the root as the same canonical root", () => {
    const shouted = path.join(base, "PROMPTS")
    withGlobalPromptWriter(shouted, () => {
      expect(captureCurrentGlobalPromptWriter(shouted).canonicalRootDir).toBe(root)
      expect(ownsGlobalPromptWriter(root)).toBe(true)
      expect(withGlobalPromptWriter(root, () => "joined")).toBe("joined")
    })
    expect(tree()).toEqual(STORE)
  })

  it("keeps two physical roots independent, whatever they are called", () => {
    const other = path.join(base, "other")
    fs.mkdirSync(other)
    withGlobalPromptWriter(root, () => {
      expect(ownsGlobalPromptWriter(other)).toBe(false)
      expect(() => captureCurrentGlobalPromptWriter(other)).toThrow(GlobalPromptBusyError)
      expect(withGlobalPromptWriter(other, () => ownsGlobalPromptWriter(other) && ownsGlobalPromptWriter(root))).toBe(true)
      expect(fs.readdirSync(other)).toEqual([])
    })
  })

  it("refuses a moved root under its new path, releases neither it nor a copy at the old path, and recovers it later", async () => {
    const moved = path.join(base, "moved")
    let bytes = Buffer.alloc(0)
    const failure = await withGlobalPromptWriter(root, async () => {
      const witness = captureCurrentGlobalPromptWriter(root)
      bytes = fs.readFileSync(lockFile())
      fs.renameSync(root, moved)
      refused(() => withGlobalPromptWriter(moved, () => "unsafe"))
      expect(ownsGlobalPromptWriter(moved)).toBe(false)
      refused(() => witness.assertActive(), CHANGED)
      // A different directory now stands at the admitted path: a copy, lock included.
      fs.cpSync(moved, root, { recursive: true })
      expect(ownsGlobalPromptWriter(root)).toBe(false)
      refused(() => witness.assertActive(), CHANGED)
      return "done"
    }).then(() => undefined, error => error)
    expect(failure).toBeInstanceOf(GlobalPromptReleaseError)
    expect(failure.operation).toEqual({ result: "done" })
    // Neither directory was released: the copy was never admitted, the original is no longer at its path.
    expect(tree()).toEqual({ ...STORE, [LOCK]: bytes.toString() })
    expect(tree(moved)).toEqual({ ...STORE, [LOCK]: bytes.toString() })
    // The unwound token is authority for the physical root only, not for the path it was admitted under.
    refused(() => withGlobalPromptWriter(root, () => "unsafe"))
    expect(tree()).toEqual({ ...STORE, [LOCK]: bytes.toString() })
    expect(withGlobalPromptWriter(moved, () => "recovered")).toBe("recovered")
    expect(tree(moved)).toEqual(STORE)
  })

  it.each([
    ["its reservation is published", `${LOCK}.recovery`],
    ["its owner is published", LOCK],
  ])("refuses a root replaced during admission once %s, and changes nothing in the replacement", (_, published) => {
    const moved = path.join(base, "moved")
    const replacement = { "replacement.txt": "another folder" }
    const rename = fs.renameSync
    let evidence: Record<string, string> | undefined
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      rename(from, to)
      if (evidence || String(to) !== path.join(root, published)) return
      // Another directory takes the admitted path; the admitted one keeps its evidence under a new name.
      rename(root, moved)
      fs.mkdirSync(root)
      fs.writeFileSync(path.join(root, "replacement.txt"), replacement["replacement.txt"])
      evidence = tree(moved)
    })
    const operation = vi.fn(() => "unsafe")
    refused(() => withGlobalPromptWriter(root, operation), CHANGED)
    expect(operation).not.toHaveBeenCalled()
    expect(tree()).toEqual(replacement)
    expect(evidence).toHaveProperty([`${LOCK}.recovery/owner.json`])
    if (published === LOCK) expect(evidence).toHaveProperty([LOCK])
    expect(tree(moved)).toEqual(evidence)
    vi.restoreAllMocks()
    // The evidence is this process's own unwound token for that physical root.
    expect(withGlobalPromptWriter(moved, () => "recovered")).toBe("recovered")
    expect(tree(moved)).toEqual(STORE)
    expect(tree()).toEqual(replacement)
  })
})

describe("lifetime and scope", () => {
  it("holds one private owner record for exactly the operation, synchronous or not", async () => {
    const seen = withGlobalPromptWriter(root, () => {
      expect(fs.statSync(lockFile()).mode & 0o777).toBe(process.platform === "win32" ? 0o666 : 0o600)
      expect(tree()).toEqual({ ...STORE, [LOCK]: fs.readFileSync(lockFile(), "utf8") })
      return GlobalPromptWriterOwner.parse(JSON.parse(fs.readFileSync(lockFile(), "utf8")))
    })
    expect(seen).toMatchObject({ format: "adt-global-prompt-owner-v1", pid: process.pid, host: os.hostname() })
    expect(tree()).toEqual(STORE)
    expect(await withGlobalPromptWriter(root, async () => { await Promise.resolve(); return ownsGlobalPromptWriter(root) })).toBe(true)
    expect(ownsGlobalPromptWriter(root)).toBe(false)
    expect(tree()).toEqual(STORE)
  })

  it("propagates the operation's own error or rejection unchanged and releases", async () => {
    const thrown = new Error("operation failed")
    expect(() => withGlobalPromptWriter(root, () => { throw thrown })).toThrow(thrown)
    await expect(withGlobalPromptWriter(root, async () => { throw thrown })).rejects.toBe(thrown)
    expect(tree()).toEqual(STORE)
    expect(withGlobalPromptWriter(root, () => "usable")).toBe("usable")
  })

  it("joins nested calls and background work of its own context until the outermost scope settles", async () => {
    let background: Promise<boolean> | undefined
    await withGlobalPromptWriter(root, async () => {
      const bytes = fs.readFileSync(lockFile())
      background = withGlobalPromptWriter(root, async () => {
        await new Promise(resolve => setTimeout(resolve, 20))
        return ownsGlobalPromptWriter(root) && fs.readFileSync(lockFile()).equals(bytes)
      })
      expect(withGlobalPromptWriter(root, () => fs.readFileSync(lockFile()))).toEqual(bytes)
      expect(fs.readFileSync(lockFile())).toEqual(bytes)
    })
    // The outer operation settled first; the nested scope still holds the same admission.
    expect(fs.existsSync(lockFile())).toBe(true)
    refused(() => withGlobalPromptWriter(root, () => "unsafe"))
    expect(await background).toBe(true)
    expect(tree()).toEqual(STORE)
  })

  it("refuses another async context of this process without touching the disk", async () => {
    let release = () => {}
    const held = withGlobalPromptWriter(root, () => new Promise<void>(resolve => { release = resolve }))
    const before = tree()
    const operation = vi.fn()
    refused(() => withGlobalPromptWriter(root, operation))
    expect(ownsGlobalPromptWriter(root)).toBe(false)
    refused(() => captureCurrentGlobalPromptWriter(root))
    expect(operation).not.toHaveBeenCalled()
    expect(tree()).toEqual(before)
    release(); await held
    expect(withGlobalPromptWriter(root, () => "admitted")).toBe("admitted")
    expect(tree()).toEqual(STORE)
  })

  it("expires with the scope: leftover continuations hold nothing and may only start a new admission", async () => {
    let witness: ReturnType<typeof captureCurrentGlobalPromptWriter> | undefined
    let leftover: Promise<unknown> | undefined
    await withGlobalPromptWriter(root, async () => {
      witness = captureCurrentGlobalPromptWriter(root)
      leftover = new Promise(resolve => setTimeout(() => resolve([
        ownsGlobalPromptWriter(root),
        (() => { try { witness!.assertActive(); return "active" } catch (error) { return (error as Error).message } })(),
        (() => { try { captureCurrentGlobalPromptWriter(root); return "captured" } catch (error) { return (error as Error).message } })(),
        withGlobalPromptWriter(root, () => [ownsGlobalPromptWriter(root), fs.existsSync(lockFile())]),
      ]), 20))
    })
    expect(await leftover).toEqual([false, BUSY, BUSY, [true, true]])
    refused(() => witness!.assertActive())
    expect(tree()).toEqual(STORE)
  })

  it("refuses a leftover continuation of a settled nested scope while the outer scope still holds", async () => {
    let resume!: () => void
    let leftover: Promise<unknown> | undefined
    await withGlobalPromptWriter(root, async () => {
      const bytes = fs.readFileSync(lockFile())
      await withGlobalPromptWriter(root, async () => {
        // Registered inside the nested scope; it runs only after that scope settled.
        leftover = new Promise<void>(resolve => { resume = resolve }).then(() => {
          try { return withGlobalPromptWriter(root, () => "joined") } catch (error) { return error }
        })
      })
      resume()
      const outcome = await leftover
      expect(outcome).toBeInstanceOf(GlobalPromptBusyError)
      expect((outcome as Error).message).toBe(BUSY)
      expect(ownsGlobalPromptWriter(root)).toBe(true)
      expect(fs.readFileSync(lockFile())).toEqual(bytes)
    })
    expect(tree()).toEqual(STORE)
  })

  it("refuses a captured witness called from another async context while its own scope is still active", async () => {
    let witness!: ReturnType<typeof captureCurrentGlobalPromptWriter>
    let captured!: () => void, finish!: () => void
    const ready = new Promise<void>(resolve => { captured = resolve })
    const held = withGlobalPromptWriter(root, async () => {
      witness = captureCurrentGlobalPromptWriter(root)
      captured()
      await new Promise<void>(resolve => { finish = resolve })
      witness.assertActive()
    })
    await ready
    const before = tree()
    // This context holds no scope for the root, and neither does one holding another root.
    refused(() => witness.assertActive())
    const other = path.join(base, "other")
    fs.mkdirSync(other)
    withGlobalPromptWriter(other, () => { refused(() => witness.assertActive()) })
    expect(tree()).toEqual(before)
    finish(); await held
    expect(tree()).toEqual(STORE)
  })

  it("gives a frozen read-only witness of one scope: nested expiry, reacquisition and other contexts", async () => {
    refused(() => captureCurrentGlobalPromptWriter(root))
    let first: ReturnType<typeof captureCurrentGlobalPromptWriter> | undefined
    await withGlobalPromptWriter(root, async () => {
      const outer = first = captureCurrentGlobalPromptWriter(root)
      expect(Object.isFrozen(outer)).toBe(true)
      expect(Object.keys(outer).sort()).toEqual(["assertActive", "canonicalRootDir"])
      const before = tree()
      let nested: typeof outer | undefined
      await withGlobalPromptWriter(root, async () => {
        nested = captureCurrentGlobalPromptWriter(root)
        await Promise.resolve()
        nested.assertActive(); outer.assertActive()
      })
      refused(() => nested!.assertActive())
      outer.assertActive()
      expect(tree()).toEqual(before)
    })
    withGlobalPromptWriter(root, () => {
      refused(() => first!.assertActive())
      captureCurrentGlobalPromptWriter(root).assertActive()
    })
  })

  it("refuses the witness and the release once the lock names another token, leaving the successor's bytes", () => {
    const successor = JSON.stringify(ownerRecord(process.pid))
    const failure = refused(() => withGlobalPromptWriter(root, () => {
      const witness = captureCurrentGlobalPromptWriter(root)
      fs.writeFileSync(lockFile(), successor)
      refused(() => witness.assertActive(), CHANGED)
      refused(() => withGlobalPromptWriter(root, () => "unsafe"), CHANGED)
      fs.writeFileSync(path.join(root, "side-effect"), "stands")
      return "published"
    }), "GLOBAL_PROMPTS_BUSY: Global prompt ownership could not be released, and its evidence has been preserved. Whatever the operation changed was not undone. Reload the prompts before retrying.")
    expect(failure).toBeInstanceOf(GlobalPromptReleaseError)
    expect((failure as GlobalPromptReleaseError).operation).toEqual({ result: "published" })
    expect(tree()).toEqual({ ...STORE, [LOCK]: successor, "side-effect": "stands" })
    // The successor is a live process this one holds no unwound token for.
    refused(() => withGlobalPromptWriter(root, () => "unsafe"))
    expect(fs.readFileSync(lockFile(), "utf8")).toBe(successor)
  })

  it("refuses an admission that re-enters while the same root is being admitted", () => {
    const rename = fs.renameSync
    let reentered: unknown
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (reentered === undefined) try { reentered = withGlobalPromptWriter(root, () => "unsafe") } catch (error) { reentered = error }
      return rename(from, to)
    })
    expect(withGlobalPromptWriter(root, () => "admitted")).toBe("admitted")
    expect(reentered).toBeInstanceOf(GlobalPromptBusyError)
    expect(tree()).toEqual(STORE)
  })
})

describe("recorded owners", () => {
  it("never displaces a live process, and admits once it releases", async () => {
    const child = await holder()
    const before = tree()
    refused(() => withGlobalPromptWriter(root, () => "unsafe"))
    refused(() => withGlobalPromptWriter(root, () => "unsafe"))
    expect(tree()).toEqual(before)
    await finish(child)
    expect(withGlobalPromptWriter(root, () => "admitted")).toBe("admitted")
    expect(tree()).toEqual(STORE)
  }, 20_000)

  it.skipIf(process.platform === "win32")("never displaces a paused process, which finishes its own work afterwards", async () => {
    const child = await holder()
    const before = tree()
    child.kill("SIGSTOP")
    refused(() => withGlobalPromptWriter(root, () => "unsafe"))
    expect(tree()).toEqual(before)
    child.kill("SIGCONT")
    await finish(child)
    expect(child.exitCode).toBe(0)
    expect(tree()).toEqual(STORE)
  }, 20_000)

  it("recovers a process killed inside the gate, keeping committed prompts", async () => {
    const child = await holder()
    await kill(child)
    expect(Object.keys(tree())).toContain(LOCK)
    expect(withGlobalPromptWriter(root, () => "recovered")).toBe("recovered")
    expect(tree()).toEqual(STORE)
  }, 20_000)

  // A record without kernel incarnation evidence is what every platform but
  // Linux writes. The shared predicate decides it: gone on this host is proof.
  it("recovers an owner without incarnation evidence only after its real process exits", async () => {
    const idle = spawn(process.execPath, ["-e", "setInterval(() => undefined, 1000)"], { stdio: "ignore" })
    children.push(idle)
    await once(idle, "spawn")
    const bytes = JSON.stringify(ownerRecord(idle.pid!))
    fs.writeFileSync(lockFile(), bytes)
    refused(() => withGlobalPromptWriter(root, () => "unsafe"))
    expect(tree()).toEqual({ ...STORE, [LOCK]: bytes })
    await kill(idle)
    expect(withGlobalPromptWriter(root, () => "recovered")).toBe("recovered")
    expect(tree()).toEqual(STORE)
  })

  const evidence: Array<[string, () => void, string]> = [
    ["a foreign host", () => fs.writeFileSync(lockFile(), JSON.stringify({ ...ownerRecord(exitedPid()), host: `${os.hostname()}-elsewhere` })), BUSY],
    ["malformed bytes", () => fs.writeFileSync(lockFile(), "{"), NOT_RECOVERED],
    ["a book owner record", () => fs.writeFileSync(lockFile(), JSON.stringify({ token: randomUUID(), pid: exitedPid(), host: os.hostname() })), NOT_RECOVERED],
    ["an owner with an extra key", () => fs.writeFileSync(lockFile(), JSON.stringify(ownerRecord(exitedPid(), { coordinatedDatabases: [] }))), NOT_RECOVERED],
    ["a hard-linked owner", () => {
      fs.writeFileSync(path.join(base, "elsewhere.json"), JSON.stringify(ownerRecord(exitedPid())))
      fs.linkSync(path.join(base, "elsewhere.json"), lockFile())
    }, "GLOBAL_PROMPTS_BUSY: Global prompt ownership evidence is not a regular private file."],
    ["a linked owner", () => {
      fs.writeFileSync(path.join(base, "elsewhere.json"), JSON.stringify(ownerRecord(exitedPid())))
      fs.symlinkSync(path.join(base, "elsewhere.json"), lockFile())
    }, "GLOBAL_PROMPTS_BUSY: Global prompt ownership evidence is not a regular private file."],
  ]
  let realEperm = false
  try { process.kill(1, 0) } catch (error) { realEperm = (error as NodeJS.ErrnoException).code === "EPERM" }
  if (realEperm) evidence.push(["a process whose probe is denied", () => fs.writeFileSync(lockFile(), JSON.stringify(ownerRecord(1))), BUSY])

  it.each(evidence)("retains %s as found, twice, without running the operation", (_kind, arrange, message) => {
    arrange()
    const before = tree(base)
    const operation = vi.fn()
    refused(() => withGlobalPromptWriter(root, operation), message)
    refused(() => withGlobalPromptWriter(root, operation), message)
    expect(operation).not.toHaveBeenCalled()
    expect(tree(base)).toEqual(before)
  })

  // Regression: a strict record with one extra key is not a record, even
  // when every owner it names is provably gone.
  it.each([
    ["an extra top-level key", (record: Record<string, unknown>) => ({ ...record, note: "x" })],
    ["an extra owner key", (record: Record<string, unknown>) => ({ ...record, owner: { ...(record.owner as object), coordinatedDatabases: [] } })],
    ["the book format", (record: Record<string, unknown>) => ({ ...record, format: "adt-book-admission-v1" })],
    ["an unrelated file beside the record", (record: Record<string, unknown>) => record],
  ])("retains a dead owner's reservation with %s", (kind, alter) => {
    const owner = ownerRecord(exitedPid())
    const valid = { format: "adt-global-prompt-admission-v1", rootToken: owner.token, owner }
    expect(GlobalPromptWriterReservation.safeParse(valid).success).toBe(true)
    const recovery = `${lockFile()}.recovery`
    fs.mkdirSync(recovery)
    fs.writeFileSync(path.join(recovery, "owner.json"), JSON.stringify(alter(valid)))
    if (kind.startsWith("an unrelated")) fs.writeFileSync(path.join(recovery, "unrelated"), "preserve")
    else expect(GlobalPromptWriterReservation.safeParse(alter(valid)).success).toBe(false)
    const before = tree()
    refused(() => withGlobalPromptWriter(root, () => "unsafe"), kind.startsWith("an unrelated") ? BUSY : NOT_RECOVERED)
    expect(tree()).toEqual(before)
  })
})

describe("competing processes and interruptions", () => {
  it.each(["fresh", "dead"])("admits exactly one of six contenders (%s owner)", async mode => {
    if (mode === "dead") await kill(await holder())
    const group = Array.from({ length: 6 }, () => contender())
    const reports = await Promise.all(group.map(item => item.report))
    const winners = group.filter((_item, index) => reports[index].won)
    expect(winners).toHaveLength(1)
    for (const report of reports) if (!report.won) expect(report.refused).toBe("GLOBAL_PROMPTS_BUSY")
    expect(GlobalPromptWriterOwner.parse(JSON.parse(fs.readFileSync(lockFile(), "utf8"))).pid).toBe(winners[0].child.pid)
    refused(() => withGlobalPromptWriter(root, () => "unsafe"))
    await finish(winners[0].child)
    await Promise.all(group.map(item => item.child.exitCode === null ? once(item.child, "exit") : undefined))
    expect(withGlobalPromptWriter(root, () => "admitted")).toBe("admitted")
    expect(tree()).toEqual(STORE)
  }, 30_000)

  it.each(["before-reservation", "after-reservation", "before-owner", "after-owner", "before-retirement", "after-retirement", "in-gate", "before-release", "after-release"])(
    "reopens after SIGKILL at %s with committed prompts intact and no residue", async boundary => {
      await kill(await paused(boundary))
      expect(withGlobalPromptWriter(root, () => "reopened")).toBe("reopened")
      expect(tree()).toEqual(STORE)
    }, 20_000)

  it("recovers repeated killed reclaimers, excluding competitors at each successor", async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const child = await paused("after-reservation")
      const before = tree()
      refused(() => withGlobalPromptWriter(root, () => "unsafe"))
      expect(tree()).toEqual(before)
      await kill(child)
    }
    expect(withGlobalPromptWriter(root, () => "reopened")).toBe("reopened")
    expect(tree()).toEqual(STORE)
  }, 30_000)

  it("cleans orphan successors after a reclaimer dies immediately after retiring its root", async () => {
    await kill(await paused("after-reservation"))
    await kill(await paused("after-retirement"))
    expect(withGlobalPromptWriter(root, () => "reopened")).toBe("reopened")
    expect(tree()).toEqual(STORE)
  }, 20_000)

  it("a delayed successor cannot replace a new live owner after its old root completes", async () => {
    await kill(await paused("after-reservation"))
    const resume = path.join(base, "resume")
    const delayed = await paused("before-reservation", resume)
    await withGlobalPromptWriter(root, async () => {
      const bytes = fs.readFileSync(lockFile())
      const exited = once(delayed, "exit")
      fs.writeFileSync(resume, "resume")
      await exited
      expect(delayed.exitCode).toBe(23)
      expect(fs.readFileSync(lockFile())).toEqual(bytes)
    })
    expect(withGlobalPromptWriter(root, () => "still usable")).toBe("still usable")
    expect(tree()).toEqual(STORE)
  }, 20_000)
})

describe("faults and unknown outcomes", () => {
  it.each(boundaries.flatMap(boundary => ["EPERM", "EBUSY", "EACCES"].map(code => ({ boundary, code }))))(
    "retries one transient $code at $boundary without refusing the operation", ({ boundary, code }) => {
      const injected = fault(boundary, false, code)
      expect(withGlobalPromptWriter(root, () => "saved")).toBe("saved")
      expect(injected.failures()).toBe(1)
      expect(tree()).toEqual(STORE)
    })

  it.each(boundaries)("bounds a persistent failure at %s, keeps its evidence and recovers in this process once it clears", boundary => {
    const injected = fault(boundary, true)
    const operation = vi.fn(() => "saved")
    const failure = refused(() => withGlobalPromptWriter(root, operation), null)
    // Bound the attempted syscalls, not wall time on a loaded worker.
    expect(injected.failures()).toBe(5)
    const afterOperation = boundary === "owner release"
    expect(failure instanceof GlobalPromptReleaseError).toBe(afterOperation)
    expect(operation).toHaveBeenCalledTimes(afterOperation ? 1 : 0)
    if (afterOperation) expect((failure as GlobalPromptReleaseError).operation).toEqual({ result: "saved" })
    const retained = tree()
    expect(Object.keys(retained).some(name => name.startsWith(LOCK))).toBe(boundary !== "reservation")
    // Still this live process's evidence: no other process may take it.
    if (boundary !== "reservation") {
      const other = spawnSync(process.execPath, ["--input-type=module", "-e", `
        const { withGlobalPromptWriter } = await import(process.argv[1])
        try { withGlobalPromptWriter(process.argv[2], () => process.exit(24)) } catch (error) { process.exit(error.code === "GLOBAL_PROMPTS_BUSY" ? 0 : 25) }
      `, built, root], { encoding: "utf8", timeout: 15_000 })
      expect(other.status, other.stderr).toBe(0)
      expect(tree()).toEqual(retained)
    }
    injected.clear()
    expect(withGlobalPromptWriter(root, () => "reopened")).toBe("reopened")
    expect(tree()).toEqual(STORE)
  }, 30_000)

  it.each(["returned", "threw", "resolved", "rejected"])("reports a failed release after the operation %s without hiding what it did", async kind => {
    const injected = fault("owner release", true)
    const problem = new Error("operation failed")
    const operation = (): unknown => {
      fs.writeFileSync(path.join(root, "side-effect"), "stands")
      if (kind === "returned") return "value"
      if (kind === "threw") throw problem
      return kind === "resolved" ? Promise.resolve("value") : Promise.reject(problem)
    }
    let failure: unknown
    try { await withGlobalPromptWriter(root, operation) } catch (error) { failure = error }
    expect(failure).toBeInstanceOf(GlobalPromptReleaseError)
    const release = failure as GlobalPromptReleaseError
    expect(release.code).toBe("GLOBAL_PROMPTS_BUSY")
    expect(release.operation).toEqual(kind === "returned" || kind === "resolved" ? { result: "value" } : { error: problem })
    expect(release.cause).toBe(release.releaseFailure)
    expect(release.releaseFailure).toBeInstanceOf(GlobalPromptBusyError)
    expect(release.releaseFailure).not.toBeInstanceOf(GlobalPromptReleaseError)
    // Nothing was rolled back, and the lock still names this admission.
    expect(tree()).toMatchObject({ "side-effect": "stands" })
    expect(GlobalPromptWriterOwner.parse(JSON.parse(fs.readFileSync(lockFile(), "utf8"))).pid).toBe(process.pid)
    expect(ownsGlobalPromptWriter(root)).toBe(false)
    injected.clear()
    expect(withGlobalPromptWriter(root, () => "reopened")).toBe("reopened")
    expect(tree()).toEqual({ ...STORE, "side-effect": "stands" })
  })

  it("lets a joined call return its result; only the outermost scope reports the failed release", () => {
    const injected = fault("owner release", true)
    let inner: unknown
    const failure = refused(() => withGlobalPromptWriter(root, () => { inner = withGlobalPromptWriter(root, () => "inner"); return "outer" }),
      null) as GlobalPromptReleaseError
    expect(inner).toBe("inner")
    expect(failure.operation).toEqual({ result: "outer" })
    injected.clear()
    expect(withGlobalPromptWriter(root, () => "reopened")).toBe("reopened")
  })

  it("never treats another root's unwound token as this root's recovery authority", () => {
    const injected = fault("owner", true)
    refused(() => withGlobalPromptWriter(root, () => "unsafe"), null)
    injected.clear()
    const other = path.join(base, "other")
    fs.mkdirSync(other)
    fs.cpSync(`${lockFile()}.recovery`, `${lockFile(other)}.recovery`, { recursive: true })
    const before = tree(other)
    refused(() => withGlobalPromptWriter(other, () => "unsafe"))
    expect(tree(other)).toEqual(before)
    expect(withGlobalPromptWriter(root, () => "reopened")).toBe("reopened")
    expect(tree()).toEqual(STORE)
    refused(() => withGlobalPromptWriter(other, () => "unsafe"))
  })
})

describe("residue and domain isolation", () => {
  const completed = (owner: Record<string, unknown>) => {
    const name = `${LOCK}.recovery.completed-${randomUUID()}`
    fs.mkdirSync(path.join(root, name))
    fs.writeFileSync(path.join(root, name, "owner.json"), JSON.stringify({ format: "adt-global-prompt-admission-v1", rootToken: owner.token, owner }))
    return name
  }

  it("removes only recognized inert artifacts of provably gone owners and retains everything else", async () => {
    const live = spawn(process.execPath, ["-e", "setInterval(() => undefined, 1000)"], { stdio: "ignore" })
    children.push(live)
    await once(live, "spawn")
    const gone = [completed(ownerRecord(exitedPid())), `${LOCK}.preparing-${randomUUID()}`]
    fs.writeFileSync(path.join(root, gone[1]), JSON.stringify(ownerRecord(exitedPid())))
    const kept = [
      completed(ownerRecord(live.pid!)),
      completed({ ...ownerRecord(exitedPid()), host: `${os.hostname()}-elsewhere` }),
      `${LOCK}.preparing-${randomUUID()}`,
      `${LOCK}.recovery.preparing-${randomUUID()}`,
      `${LOCK}.notes`,
      `${LOCK}.recovery.completed-not-a-token`,
      ".book-writer.json.recovery.completed-" + randomUUID(),
    ]
    fs.writeFileSync(path.join(root, kept[2]), JSON.stringify(ownerRecord(live.pid!)))
    fs.mkdirSync(path.join(root, kept[3]))
    fs.writeFileSync(path.join(root, kept[4]), "someone's notes")
    fs.writeFileSync(path.join(root, kept[5]), "unknown")
    fs.mkdirSync(path.join(root, kept[6]))
    fs.writeFileSync(path.join(root, kept[6], "owner.json"), JSON.stringify({ format: "adt-book-admission-v1", rootToken: randomUUID(), owner: { token: randomUUID(), pid: exitedPid(), host: os.hostname() } }))
    const before = tree()
    expect(withGlobalPromptWriter(root, () => "admitted")).toBe("admitted")
    const after = tree()
    for (const name of gone) expect(Object.keys(after).filter(key => key.startsWith(name))).toEqual([])
    for (const key of Object.keys(before)) if (!gone.some(name => key.startsWith(name))) expect(after[key]).toBe(before[key])
    expect(Object.keys(after).filter(key => kept.some(name => key.startsWith(name))).length).toBeGreaterThanOrEqual(kept.length)
    // The book recognizer is unchanged and sees none of the global names.
    for (const name of [LOCK, ...gone, ...kept.slice(0, 6)]) expect(isBookWriterArtifact(root, name)).toBe(false)
  })

  it("stops cleaning, refuses and changes nothing in a directory that replaced the root mid-cleanup", () => {
    const gone = [completed(ownerRecord(exitedPid())), completed(ownerRecord(exitedPid()))]
    const moved = path.join(base, "moved")
    const rename = fs.renameSync, rm = fs.rmSync
    let replacement: Record<string, string> | undefined, evidence: Record<string, string> | undefined
    vi.spyOn(fs, "rmSync").mockImplementation((file, options) => {
      rm(file, options)
      if (replacement || !gone.some(name => String(file) === path.join(root, name))) return
      // A copy, the other artifact and the new lock included, takes the admitted path.
      rename(root, moved)
      fs.cpSync(moved, root, { recursive: true })
      replacement = tree()
      evidence = tree(moved)
    })
    const operation = vi.fn(() => "unsafe")
    refused(() => withGlobalPromptWriter(root, operation), CHANGED)
    expect(operation).not.toHaveBeenCalled()
    expect(Object.keys(replacement!).filter(key => gone.some(name => key.startsWith(name))).length).toBe(2)
    expect(tree()).toEqual(replacement)
    expect(evidence).toHaveProperty([LOCK])
    expect(tree(moved)).toEqual(evidence)
    vi.restoreAllMocks()
    expect(withGlobalPromptWriter(moved, () => "recovered")).toBe("recovered")
    expect(tree(moved)).toEqual(STORE)
    expect(tree()).toEqual(replacement)
  })

  it("admits when a recognized inert artifact cannot be removed, keeping it as evidence until a later admission removes it", () => {
    const artifact = path.join(root, completed(ownerRecord(exitedPid())))
    const rm = fs.rmSync
    let failures = 0
    const spy = vi.spyOn(fs, "rmSync").mockImplementation((file, options) => {
      if (String(file) === artifact) { failures++; throw Object.assign(new Error("injected sharing violation"), { code: "EPERM" }) }
      return rm(file, options)
    })
    const before = tree()
    const operation = vi.fn(() => "admitted")
    expect(withGlobalPromptWriter(root, operation)).toBe("admitted")
    expect(operation).toHaveBeenCalledTimes(1)
    expect(failures).toBe(5)
    expect(tree()).toEqual(before)
    spy.mockRestore()
    expect(withGlobalPromptWriter(root, () => "cleaned")).toBe("cleaned")
    expect(tree()).toEqual(STORE)
  })

  it("keeps an anonymous empty preparation left by SIGKILL and still admits", () => {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import fs from "node:fs"
      const { withGlobalPromptWriter } = await import(process.argv[1])
      const mkdir = fs.mkdirSync
      fs.mkdirSync = function (file, ...args) {
        const result = mkdir.call(this, file, ...args)
        if (String(file).includes(".recovery.preparing-")) process.kill(process.pid, "SIGKILL")
        return result
      }
      withGlobalPromptWriter(process.argv[2], () => {})
    `, built, root], { encoding: "utf8", timeout: 15_000 })
    expect(child.signal, child.stderr).toBe("SIGKILL")
    const before = tree()
    expect(Object.keys(before).filter(name => name.startsWith(LOCK))).toHaveLength(1)
    expect(withGlobalPromptWriter(root, () => "admitted")).toBe("admitted")
    expect(tree()).toEqual(before)
  })

  it("shares a directory with a live book writer and its database without either domain touching the other", async () => {
    fs.writeFileSync(path.join(root, "book.db"), "book database")
    const pin = retainBookDatabase(path.join(root, "book.db"))
    try {
      await withBookWriter(root, async () => {
        const book = fs.readFileSync(path.join(root, ".book-writer.json"))
        const child = await holder()
        const global = fs.readFileSync(lockFile())
        refused(() => withGlobalPromptWriter(root, () => "unsafe"))
        // Book admission, residue recognition and database pins are unaffected by a live global owner.
        expect(withBookWriter(root, () => "joined")).toBe("joined")
        retainBookDatabase(path.join(root, "book.db"))()
        expect(fs.readFileSync(lockFile())).toEqual(global)
        await kill(child)
        expect(withGlobalPromptWriter(root, () => fs.readFileSync(path.join(root, ".book-writer.json")))).toEqual(book)
        expect(fs.readFileSync(path.join(root, ".book-writer.json"))).toEqual(book)
      })
    } finally { pin() }
    expect(tree()).toEqual({ ...STORE, "book.db": "book database" })
  }, 20_000)

  it("leaves a stranded book lock, its mutex and book residue exactly as found", async () => {
    fs.writeFileSync(path.join(root, "book.db"), "book database")
    const bookOwner = spawn(process.execPath, ["--input-type=module", "-e", `
      const { withBookWriter, retainBookDatabase } = await import(process.argv[1])
      await withBookWriter(process.argv[2], async () => {
        retainBookDatabase(process.argv[2] + "/book.db")
        process.send("held"); await new Promise(() => setInterval(() => undefined, 1000))
      })
    `, pathToFileURL(path.resolve(import.meta.dirname, "../../dist/book-writer.js")).href, root], { stdio: ["ignore", "ignore", "inherit", "ipc"] })
    children.push(bookOwner)
    await once(bookOwner, "message")
    fs.mkdirSync(path.join(root, "book.db.lock"))
    const stranded = tree()
    expect(withGlobalPromptWriter(root, () => "admitted")).toBe("admitted")
    expect(tree()).toEqual(stranded)
    expect(() => withBookWriter(root, () => "unsafe")).toThrow(BookBusyError)
    await kill(bookOwner)
    expect(withGlobalPromptWriter(root, () => "admitted")).toBe("admitted")
    expect(tree()).toEqual(stranded)
  }, 20_000)
})

describe("module boundary", () => {
  const packageRoot = path.resolve(import.meta.dirname, "../..")
  const text = fs.readFileSync(path.join(packageRoot, "src", "global-prompt-writer.ts"), "utf8")

  it("exposes exactly the gate, its witness, its copy inspection and its two errors, privately", () => {
    expect(Object.keys(gate).sort()).toEqual([
      "GlobalPromptBusyError", "GlobalPromptReleaseError", "assertNoKnownLiveGlobalPromptOwner", "captureCurrentGlobalPromptWriter",
      "ownsGlobalPromptWriter", "withGlobalPromptWriter",
    ])
    for (const name of Object.keys(gate)) expect(barrel).not.toHaveProperty(name)
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"))
    expect(JSON.stringify(manifest.exports)).not.toMatch(/global-prompt-writer|\*|\/"/)
    expect(fs.readFileSync(path.join(packageRoot, "src", "index.ts"), "utf8")).not.toMatch(/global-prompt/i)
  })

  it("takes its proof, mechanics and nothing else: no environment, configuration, provisioning or probe of its own", () => {
    const specifiers = [...text.matchAll(/^import .* from "([^"]+)"$/gm)].map(match => match[1])
    expect(specifiers.sort()).toEqual([
      "./book-admission-protocol.js", "./process-ownership.js", "@adt/types", "node:async_hooks", "node:crypto", "node:fs", "node:os", "node:path",
    ])
    expect(text).not.toMatch(/process\.env|mkdir|process\.kill\(|\/proc\/|PROMPT_OVERRIDES_DIR|rootId|\.book-writer|writeFileSync|copyFileSync|cpSync/)
    expect(text).toContain("abandoned.get(key)?.has(owner.token) === true) || processOwnerProvenDead(owner)")
    expect(text).toContain("reserveAdmission(root.dir, owner, recorded => recoverableOwner(root.key, recorded), markIssued)")
    // Copy inspection reuses the shared liveness predicate and the physical key; it has no probe of its own.
    expect(text).toContain("if (localLeases.has(root.key) || admitting.has(root.key)) throw new GlobalPromptBusyError()")
    expect(text).toContain("if (owners.some(owner => processOwnerKnownLive(owner))) throw new GlobalPromptBusyError()")
  })

  it("has no production importer", () => {
    const repo = path.resolve(packageRoot, "../..")
    const found: string[] = []
    const walk = (folder: string) => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const file = path.join(folder, entry.name)
        if (entry.isDirectory()) {
          if (!/^(node_modules|dist.*|out|build|release|coverage|__tests__|\..*)$/.test(entry.name)) walk(file)
        } else if (/\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name) && entry.name !== "global-prompt-writer.ts" &&
          /global-prompt-writer|withGlobalPromptWriter|captureCurrentGlobalPromptWriter|ownsGlobalPromptWriter|GlobalPromptReleaseError|assertNoKnownLiveGlobalPromptOwner/.test(fs.readFileSync(file, "utf8"))) {
          found.push(path.relative(repo, file).split(path.sep).join("/"))
        }
      }
    }
    for (const tier of ["packages", "apps", "scripts"]) walk(path.join(repo, tier))
    // The protocol module only names this file in a comment; the dormant
    // mutation adapter is its one importer and has none itself.
    expect(found).toEqual(["packages/storage/src/book-admission-protocol.ts", "packages/storage/src/global-prompt-mutations.ts"])
  })
})
