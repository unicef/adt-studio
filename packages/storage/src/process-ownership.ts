// Private to @adt/storage: keep this module out of the package barrel and the
// package.json exports map. It holds the process-ownership EVIDENCE predicates
// shared by the writer protocol. They are observations about a recorded
// process, never authority capabilities:
//
// - neither predicate admits a writer, unlocks a root or authorizes a copy;
// - "neither proven dead nor known live" is an unknown, not a permission.
//   Callers still enforce their own local leases/admissions and must inspect
//   every piece of reservation evidence before acting.
//
// The default `fs`/`os` objects are imported deliberately: tests intercept
// these same objects, exactly as they did while this code lived in
// book-writer.ts.
import fs from "node:fs"
import os from "node:os"
import { BookWriterOwner } from "@adt/types"

/** The recorded fields these predicates read. No new persisted schema. */
export type ProcessOwnerEvidence = Pick<BookWriterOwner, "pid" | "host" | "linuxProcess">

/** Kernel evidence only: no timestamp/age estimate and no new lock protocol.
 * Unknown procfs/container layouts retain the conservative busy fallback. */
export function linuxProcessIdentity(pid: number): BookWriterOwner["linuxProcess"] {
  if (process.platform !== "linux") return undefined
  try {
    // A custom proc mount may expose another namespace's numeric PIDs.
    if (fs.readlinkSync("/proc/self") !== String(process.pid)) return undefined
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8")
    // comm (field 2) can contain spaces and parentheses. starttime is field 22.
    const end = stat.lastIndexOf(") ")
    if (end < 0 || !stat.startsWith(`${pid} (`)) return undefined
    const startTicks = stat.slice(end + 2).trim().split(/\s+/)[19]
    const bootId = fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim()
    const pidNamespace = fs.readlinkSync(`/proc/${pid}/ns/pid`)
    const parsed = BookWriterOwner.shape.linuxProcess.unwrap().safeParse({ bootId, pidNamespace, startTicks })
    if (!parsed.success) return undefined

    // Docker's daemon-owned bind mounts name the container, independently of
    // its configurable hostname. They survive a restart; a sibling container
    // has a different ID even if it shares the book volume and hostname.
    // Require all three corroborating records. Custom/unknown layouts cannot
    // authorize recovery across PID namespaces. No container state is created.
    let dockerContainerId: string | undefined
    try {
      const mounts = fs.readFileSync(`/proc/${pid}/mountinfo`, "utf8").split("\n")
      const ids = ["hostname", "hosts", "resolv.conf"].map((name) => {
        const entries = mounts.map((line) => line.split(" ")).filter((fields) => fields[4] === `/etc/${name}`)
        if (entries.length !== 1) return undefined
        const match = entries[0][3].match(/\/containers\/([a-f0-9]{64})\/(hostname|hosts|resolv\.conf)$/)
        return match?.[2] === name ? match[1] : undefined
      })
      const status = fs.readFileSync(`/proc/${pid}/status`, "utf8")
      const capabilities = ["CapBnd", "CapPrm", "CapEff"].map((field) =>
        status.match(new RegExp(`^${field}:\\s+([a-f0-9]+)$`, "m"))?.[1])
      const uidMap = fs.readFileSync(`/proc/${pid}/uid_map`, "utf8").trim().split(/\s+/)
      const seccomp = status.match(/^Seccomp:\s+(\d+)$/m)?.[1]
      // Privileged/nested namespace setups cannot use the standard Docker
      // lifecycle proof. CAP_SYS_ADMIN is bit 21. Restrict the proof to the
      // shipped rootful/default-seccomp deployment; a custom seccomp filter
      // cannot be identified from procfs and is not certified by this check.
      const standardIsolation = capabilities.every((value) => value && (BigInt(`0x${value}`) & (1n << 21n)) === 0n) &&
        uidMap.join(" ") === "0 0 4294967295" && seccomp === "2"
      if (standardIsolation && ids[0] && ids.every((id) => id === ids[0])) dockerContainerId = ids[0]
    } catch { /* Same-namespace identity remains usable without Docker evidence. */ }
    return { ...parsed.data, ...(dockerContainerId ? { dockerContainerId } : {}) }
  } catch { return undefined }
}

/** True only when the recorded process is proven gone in this verified
 * identity domain. Evidence for the caller's own recovery rules; it does not
 * itself grant recovery, admission or a copy. */
export function processOwnerProvenDead(owner: ProcessOwnerEvidence): boolean {
  if (owner.host !== os.hostname()) return false
  const recorded = owner.linuxProcess
  if (!recorded && process.platform === "linux") {
    // Old leases have no PID namespace. In Docker, a missing numeric PID in
    // this container says nothing about a sibling with the same custom host.
    // Keep the usual default-hostname compatibility only when the daemon's
    // container identity corroborates it. Recognized but unprovable Docker
    // layouts must not fall through to native ESRCH recovery.
    const here = linuxProcessIdentity(process.pid)
    const mounts = fs.readFileSync("/proc/self/mountinfo", "utf8")
    const docker = fs.existsSync("/.dockerenv") || /\/containers\/[a-f0-9]{64}\/(?:hostname|hosts|resolv\.conf) /.test(mounts)
    if (docker && (!here?.dockerContainerId || !/^[a-f0-9]{12,64}$/.test(owner.host) ||
      !here.dockerContainerId.startsWith(owner.host))) return false
  }
  if (recorded) {
    const here = linuxProcessIdentity(process.pid)
    if (!here) return false
    if (recorded.bootId !== here.bootId || recorded.pidNamespace !== here.pidNamespace) {
      // A standard Docker container cannot retain its old init/PID namespace
      // across a restart. Do not extend that proof to sibling containers or
      // arbitrary OCI/custom/nested-namespace layouts.
      return !!recorded.dockerContainerId && recorded.dockerContainerId === here.dockerContainerId
    }
    if (recorded.dockerContainerId !== here.dockerContainerId) return false
  }
  try { process.kill(owner.pid, 0) } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ESRCH"
  }
  if (!recorded) return false // A live legacy PID supplies no incarnation proof.
  const current = linuxProcessIdentity(owner.pid)
  return !!current && current.bootId === recorded.bootId &&
    current.pidNamespace === recorded.pidNamespace &&
    current.dockerContainerId === recorded.dockerContainerId &&
    current.startTicks !== recorded.startTicks
}

/** True when the recorded process responds (or the probe is denied) in this
 * identity domain and is not proven dead. False is NOT permission to copy or
 * unlock: it only means this one record does not identify a live process. */
export function processOwnerKnownLive(owner: ProcessOwnerEvidence): boolean {
  if (owner.host !== os.hostname() || processOwnerProvenDead(owner)) return false
  if (owner.linuxProcess) {
    const here = linuxProcessIdentity(process.pid)
    if (!here || here.bootId !== owner.linuxProcess.bootId || here.pidNamespace !== owner.linuxProcess.pidNamespace ||
        here.dockerContainerId !== owner.linuxProcess.dockerContainerId) return false
  }
  try { process.kill(owner.pid, 0); return true }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM" }
}
