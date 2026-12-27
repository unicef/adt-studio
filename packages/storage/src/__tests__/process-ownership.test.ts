import { afterEach, describe, expect, it, vi } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { BookBusyError, assertNoKnownLiveBookOwner, withBookWriter } from "../book-writer.js"
import * as barrel from "../index.js"
import {
  linuxProcessIdentity, processOwnerKnownLive, processOwnerProvenDead, type ProcessOwnerEvidence,
} from "../process-ownership.js"

const children: ChildProcess[] = []
const dirs: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await once(child, "exit") }
  }
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

/** A real idle process. Its record is captured while it runs, as a writer would. */
async function liveProcess(): Promise<{ child: ChildProcess; owner: ProcessOwnerEvidence }> {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" })
  children.push(child)
  await once(child, "spawn")
  return { child, owner: { pid: child.pid!, host: os.hostname(), linuxProcess: linuxProcessIdentity(child.pid!) } }
}

async function exitedProcess(): Promise<ProcessOwnerEvidence> {
  const { child, owner } = await liveProcess()
  child.kill("SIGKILL")
  await once(child, "exit")
  return owner
}

const self = (): ProcessOwnerEvidence =>
  ({ pid: process.pid, host: os.hostname(), linuxProcess: linuxProcessIdentity(process.pid) })
const classify = (owner: ProcessOwnerEvidence) =>
  ({ dead: processOwnerProvenDead(owner), live: processOwnerKnownLive(owner) })

// Kernel evidence is used only where this host actually supplies it.
const kernelIdentity = linuxProcessIdentity(process.pid)
const realEperm = (() => {
  try { process.kill(1, 0); return false }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM" }
})()

describe("real processes", () => {
  it("classifies an exited process as proven dead and not live", async () => {
    expect(classify(await exitedProcess())).toEqual({ dead: true, live: false })
  })

  it("classifies a running process as live and not dead, then dead once it exits", async () => {
    const { child, owner } = await liveProcess()
    expect(classify(owner)).toEqual({ dead: false, live: true })
    child.kill("SIGKILL")
    await once(child, "exit")
    expect(classify(owner)).toEqual({ dead: true, live: false })
  })

  it("classifies this process as live and not dead", () => {
    expect(classify(self())).toEqual({ dead: false, live: true })
  })

  it("treats a running legacy record without incarnation evidence as live, never dead", async () => {
    const { owner } = await liveProcess()
    expect(classify({ pid: owner.pid, host: owner.host })).toEqual({ dead: false, live: true })
  })

  it.skipIf(!realEperm)("treats a real permission-denied probe (PID 1) as live, never dead", () => {
    expect(classify({ pid: 1, host: os.hostname() })).toEqual({ dead: false, live: true })
  })

  it("makes no claim about a foreign host, whether its PID is running or gone here", async () => {
    const running = await liveProcess()
    const gone = await exitedProcess()
    for (const owner of [running.owner, gone, self()]) {
      expect(classify({ ...owner, host: `${os.hostname()}-elsewhere` })).toEqual({ dead: false, live: false })
    }
  })

  it.skipIf(!!kernelIdentity)("makes no claim about a recorded Linux incarnation it cannot verify here", async () => {
    const linuxProcess = { bootId: randomUUID(), pidNamespace: "pid:[1]", startTicks: "1" }
    const running = await liveProcess()
    const gone = await exitedProcess()
    for (const owner of [running.owner, gone]) {
      expect(classify({ ...owner, linuxProcess })).toEqual({ dead: false, live: false })
    }
  })
})

describe("probe outcomes", () => {
  const probe = (code: string | undefined) => vi.spyOn(process, "kill").mockImplementation(() => {
    if (code) throw Object.assign(new Error(code), { code })
    return true
  })
  const legacy = (): ProcessOwnerEvidence => ({ pid: process.pid, host: os.hostname() })

  it("EPERM is unverifiable-live: live, never dead", () => {
    probe("EPERM")
    expect(classify(legacy())).toEqual({ dead: false, live: true })
  })

  it("ESRCH on this host is proven dead", () => {
    probe("ESRCH")
    expect(classify(legacy())).toEqual({ dead: true, live: false })
  })

  it("an unrecognized probe failure is neither death proof nor liveness", () => {
    probe("EINVAL")
    expect(classify(legacy())).toEqual({ dead: false, live: false })
  })

  it("does not probe a foreign host's PID at all", () => {
    const kill = probe("ESRCH")
    expect(classify({ pid: process.pid, host: `${os.hostname()}-elsewhere` })).toEqual({ dead: false, live: false })
    expect(kill).not.toHaveBeenCalled()
  })

  it("reads the host through the default os object on every call", () => {
    const owner = legacy()
    vi.spyOn(os, "hostname").mockReturnValue(`${owner.host}-renamed`)
    expect(classify(owner)).toEqual({ dead: false, live: false })
  })

  it("is never both proven dead and known live", async () => {
    const running = await liveProcess()
    const gone = await exitedProcess()
    const identities = [undefined, kernelIdentity, { bootId: randomUUID(), pidNamespace: "pid:[1]", startTicks: "1" }]
    for (const code of [undefined, "ESRCH", "EPERM", "EINVAL", "real"]) {
      vi.restoreAllMocks()
      if (code !== "real") probe(code)
      for (const base of [running.owner, gone, self()]) {
        for (const host of [base.host, "elsewhere"]) {
          for (const linuxProcess of [base.linuxProcess, ...identities]) {
            const result = classify({ pid: base.pid, host, linuxProcess })
            expect(result.dead && result.live, JSON.stringify({ code, host, linuxProcess })).toBe(false)
          }
        }
      }
    }
  })
})

// Only where the kernel supplies incarnation evidence. Skipped, not simulated, elsewhere.
describe.skipIf(!kernelIdentity)("Linux kernel incarnation evidence", () => {
  it("records this process's boot, namespace and start ticks from procfs", () => {
    expect(kernelIdentity!.bootId).toBe(fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim())
    expect(kernelIdentity!.pidNamespace).toBe(fs.readlinkSync("/proc/self/ns/pid"))
    expect(kernelIdentity!.startTicks).toMatch(/^\d+$/)
  })

  it("proves death when a running PID has different start ticks (PID reuse)", async () => {
    const { owner } = await liveProcess()
    const recycled = { ...owner.linuxProcess!, startTicks: (BigInt(owner.linuxProcess!.startTicks) + 1n).toString() }
    expect(classify({ ...owner, linuxProcess: recycled })).toEqual({ dead: true, live: false })
    expect(classify(owner)).toEqual({ dead: false, live: true })
  })

  it.each(["bootId", "pidNamespace"] as const)("makes no claim on a %s mismatch without matching container identity", async (field) => {
    const { owner } = await liveProcess()
    const { dockerContainerId: _unused, ...native } = owner.linuxProcess!
    const linuxProcess = { ...native, [field]: field === "bootId" ? randomUUID() : "pid:[1]" }
    expect(classify({ ...owner, linuxProcess })).toEqual({ dead: false, live: false })
    const gone = await exitedProcess()
    expect(classify({ ...gone, linuxProcess })).toEqual({ dead: false, live: false })
  })

  it("does not prove death when procfs is unreadable, even for recycled-looking ticks", async () => {
    const { owner } = await liveProcess()
    const recycled = { ...owner.linuxProcess!, startTicks: (BigInt(owner.linuxProcess!.startTicks) + 1n).toString() }
    // Deny only the target's procfs entries. Every other read is forwarded, so
    // this process's boot and namespace identity stays readable and the
    // refusal comes from the target's missing incarnation evidence alone.
    const target = `/proc/${owner.pid}/`
    const readFileSync = fs.readFileSync
    const denied: string[] = []
    vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (typeof file === "string" && file.startsWith(target)) {
        denied.push(file)
        throw Object.assign(new Error("denied"), { code: "EACCES" })
      }
      return Reflect.apply(readFileSync, fs, [file, ...rest])
    }) as typeof fs.readFileSync)
    expect(linuxProcessIdentity(process.pid)).toEqual(kernelIdentity)
    expect(processOwnerProvenDead({ ...owner, linuxProcess: recycled })).toBe(false)
    expect(denied).toContain(`${target}stat`)
  })
})

describe("evidence, not authority", () => {
  function book() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-process-ownership-"))
    dirs.push(root)
    const bookDir = path.join(root, "book")
    fs.mkdirSync(bookDir)
    return bookDir
  }
  const record = (owner: ProcessOwnerEvidence) => ({ token: randomUUID(), ...owner })

  it("neither predicate being true unlocks nothing and does not waive other reservation evidence", async () => {
    const bookDir = book()
    const foreign = record({ pid: process.pid, host: `${os.hostname()}-elsewhere` })
    expect(classify(foreign)).toEqual({ dead: false, live: false })
    const lock = path.join(bookDir, ".book-writer.json")
    fs.writeFileSync(lock, JSON.stringify(foreign))

    // Unknown ownership never admits a writer to the source.
    expect(() => withBookWriter(bookDir, () => undefined)).toThrow(BookBusyError)
    expect(JSON.parse(fs.readFileSync(lock, "utf8"))).toEqual(foreign)
    // The caller's own scan, not this predicate, decides whether a copy may start.
    expect(() => assertNoKnownLiveBookOwner(bookDir)).not.toThrow()

    // A live owner recorded only as a reservation's predecessor still refuses.
    const { owner } = await liveProcess()
    const reservation = path.join(bookDir, ".book-writer.json.recovery")
    fs.mkdirSync(reservation)
    fs.writeFileSync(path.join(reservation, "owner.json"), JSON.stringify({
      format: "adt-book-admission-v1", rootToken: foreign.token, owner: foreign, previous: record(owner),
    }))
    expect(() => assertNoKnownLiveBookOwner(bookDir)).toThrow(BookBusyError)
    expect(JSON.parse(fs.readFileSync(lock, "utf8"))).toEqual(foreign)
  })

  it("a local lease refuses a copy whatever the predicates say about the recorded owner", () => {
    const bookDir = book()
    withBookWriter(bookDir, () => {
      vi.spyOn(process, "kill").mockImplementation(() => { throw Object.assign(new Error("gone"), { code: "ESRCH" }) })
      expect(() => assertNoKnownLiveBookOwner(bookDir)).toThrow(BookBusyError)
    })
  })
})

describe("package boundary", () => {
  it("is not exported from the package barrel or the exports map", () => {
    for (const name of ["linuxProcessIdentity", "processOwnerProvenDead", "processOwnerKnownLive"]) {
      expect(barrel).not.toHaveProperty(name)
    }
    const manifest = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../../package.json"), "utf8"))
    // Reject only what would expose this module: a subpath or target naming
    // it, or a wildcard pattern that could resolve to it. Unrelated exports
    // are not pinned here.
    const exposed = (value: unknown): string[] => typeof value === "string" ? [value]
      : value && typeof value === "object" ? Object.entries(value).flatMap(([key, inner]) => [key, ...exposed(inner)])
      : []
    const entries = exposed(manifest.exports)
    expect(entries).toContain(".")
    for (const entry of entries) {
      expect(entry).not.toMatch(/process-ownership/i)
      expect(entry).not.toContain("*")
      expect(entry.endsWith("/"), entry).toBe(false) // legacy directory mapping
    }
  })

  it("leaves book-writer.ts with no second liveness probe", () => {
    const source = fs.readFileSync(path.resolve(import.meta.dirname, "../book-writer.ts"), "utf8")
    expect(source).not.toMatch(/process\.kill\(|\/proc\//)
  })
})
