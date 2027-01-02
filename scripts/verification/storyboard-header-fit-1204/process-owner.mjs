// Owned-process lifecycle for the #1204 verification harness (macOS/Linux `ps`).
//
// A process is "owned" only by recorded identity: pid + start time (`lstart`) + command, plus the harness as
// parent for the leaders it spawned. Every signal is preceded by a fresh `ps` read of that exact pid; a pid
// whose start time or command differs is a different process (pid reuse) and is never signalled. Nothing is
// selected by name or user.
//
//   startOwned(name, cwd, cmd, args, env, logPath) -> Promise<owner>   rejects on spawn error
//   refreshOwned(owner)                       record the validated leader's current descendants (call while running)
//   stopOwned(owner) -> report                                          TERM, poll, KILL, poll; final states
//
// Leaders are spawned `detached` (their own session and process group). refreshOwned and stopOwned re-read the
// leader and, only while it validates, record its descendants (by parent links, which also finds children that started their own session, e.g. a detached
// Chromium) are snapshotted with full identity. The group is signalled as a group only while the validated
// leader still leads it; otherwise, and for descendants outside the group, each recorded identity is
// re-validated and signalled individually. Group members that were never recorded are refused, not signalled.
// The report lists every recorded identity's final state: "gone", "alive" or "unverified" (same pid and start
// time, other command). Spawn interpreters directly (not shell shims that `exec`), so the identity recorded at
// the spawn event is the one that runs.
import fs from "node:fs"
import { spawn, execFileSync } from "node:child_process"

const sleep = ms => new Promise(r => setTimeout(r, ms))

/** Parse `ps -o pid=,ppid=,pgid=,stat=,lstart=,command=` rows. lstart is five tokens ("Thu Dec 31 10:28:15 2026"). */
export function parsePs(text) {
  const rows = []
  for (const line of text.split("\n")) {
    const t = line.trim().split(/\s+/)
    if (t.length < 10 || !/^\d+$/.test(t[0])) continue
    rows.push({ pid: +t[0], ppid: +t[1], pgid: +t[2], stat: t[3], lstart: t.slice(4, 9).join(" "), command: t.slice(9).join(" ") })
  }
  return rows
}

export const realSys = {
  self: process.pid,
  /** All processes, or only the given pids. */
  ps(pids) {
    const args = ["-ww", "-o", "pid=,ppid=,pgid=,stat=,lstart=,command="]
    if (pids) args.push("-p", pids.join(","))
    else args.unshift("-A")
    try { return parsePs(execFileSync("ps", args, { encoding: "utf8" })) } catch (e) { return parsePs(String(e.stdout ?? "")) }
  },
  kill(target, signal) { process.kill(target, signal) },
  sleep,
}

const sameIdentity = (a, b) => !!a && !!b && a.pid === b.pid && a.lstart === b.lstart && a.command === b.command
// A zombie has exited and only awaits its parent's wait(); ps no longer shows its command.
const isZombie = row => typeof row?.stat === "string" && row.stat.startsWith("Z")

/**
 * Decide whether a recorded identity may be signalled now.
 *  - "gone":           no process has that pid, or it is our process as a zombie (exited, not yet reaped)
 *  - "refuse-reused":  the pid belongs to a process with another start time (our process is gone)
 *  - "refuse-changed": same pid and start time but another command (e.g. it exec'd): ownership can't be proven,
 *                      so it is not signalled and its state is "unverified", never "gone"
 * @returns "signal" | "gone" | "refuse-reused" | "refuse-changed"
 */
export function decide(recorded, current) {
  if (!current) return "gone"
  if (isZombie(current) && current.pid === recorded.pid && current.lstart === recorded.lstart) return "gone"
  if (current.pid !== recorded.pid || current.lstart !== recorded.lstart) return "refuse-reused"
  return current.command === recorded.command ? "signal" : "refuse-changed"
}
const finalState = (recorded, current) => ({ signal: "alive", gone: "gone", "refuse-reused": "gone", "refuse-changed": "unverified" })[decide(recorded, current)]

/** Descendants of `rootPid` by parent links, from one process table snapshot. */
export function descendantsOf(rootPid, table) {
  const out = [], queue = [rootPid]
  while (queue.length) {
    const p = queue.shift()
    for (const row of table) if (row.ppid === p && row.pid !== rootPid && !out.some(o => o.pid === row.pid)) { out.push(row); queue.push(row.pid) }
  }
  return out
}

export function startOwned(name, cwd, cmd, args, env, logPath, sys = realSys) {
  return new Promise((resolve, reject) => {
    const log = fs.openSync(logPath, "w")
    let child
    try { child = spawn(cmd, args, { cwd, env, detached: true, stdio: ["ignore", log, log] }) } catch (e) { fs.closeSync(log); reject(e); return }
    const owner = { name, cwd, spawnedAt: new Date().toISOString(), exit: null, events: [] }
    child.once("error", e => { fs.closeSync(log); owner.events.push(`spawn error: ${e.code ?? e.message}`); reject(Object.assign(new Error(`${name}: spawn failed: ${e.code ?? e.message}`), { owner })) })
    child.once("spawn", async () => {
      fs.closeSync(log)
      owner.pid = child.pid
      // The spawn event can precede exec: until then `ps` shows the parent's command. Record the identity only
      // once the command differs from the harness's own and reads the same twice in a row (up to 3s).
      const selfCommand = sys.ps([sys.self])[0]?.command
      let prev = null, row = null
      for (let i = 0; i < 100; i++) {
        const [r] = sys.ps([child.pid])
        if (!r || r.ppid !== sys.self || owner.exit) { row = null; break }
        if (r.command !== selfCommand && prev && prev.command === r.command && prev.lstart === r.lstart) { row = r; break }
        prev = r.command !== selfCommand ? r : null
        await sys.sleep(30)
      }
      owner.leader = row
      if (!row) owner.events.push("identity not recorded after spawn (exited, re-parented or never exec'd within 3s); it will not be signalled")
      owner.known = row ? [row] : []
      resolve(owner)
    })
    child.once("exit", (code, signal) => { owner.exit = { code, signal, at: new Date().toISOString() } })
  })
}

/** Record the leader's current descendants, only while the leader re-validates. Returns the number recorded. */
export function refreshOwned(owner, sys = realSys) {
  if (!owner.leader) return 0
  const table = sys.ps()
  if (decide(owner.leader, table.find(r => r.pid === owner.leader.pid)) !== "signal") return 0
  for (const d of descendantsOf(owner.leader.pid, table)) if (!owner.known.some(k => sameIdentity(k, d))) owner.known.push(d)
  return owner.known.length
}

/**
 * Stop one owned leader and its recorded descendants. Never signals an identity that does not re-validate.
 * @param {object} owner from startOwned
 * @param {{termWaitMs?: number, killWaitMs?: number, pollMs?: number}} [opts]
 */
export async function stopOwned(owner, opts = {}, sys = realSys) {
  const { termWaitMs = 5000, killWaitMs = 3000, pollMs = 100 } = opts
  const report = { name: owner.name, decisions: [], recorded: [], final: [], ok: false }
  const log = (action, target, detail) => report.decisions.push({ at: new Date().toISOString(), action, target, ...(detail && { detail }) })
  if (!owner.leader) { log("refuse", owner.pid ?? null, "no leader identity was recorded at spawn"); return report }

  // 1. Re-validate the leader; while it validates, add its current descendants to the recorded identities.
  refreshOwned(owner, sys)
  const table = sys.ps()
  const leaderNow = table.find(r => r.pid === owner.leader.pid)
  const leaderValid = decide(owner.leader, leaderNow) === "signal"
  const owned = [...(owner.known ?? [owner.leader])]
  if (!leaderValid) log(leaderNow ? decide(owner.leader, leaderNow) : "leader-gone", owner.leader.pid, leaderNow ? { recorded: owner.leader, current: leaderNow } : undefined)
  // Group members (same pgid = leader pid) not found through parent links: owned only if the validated leader
  // still leads the group (its session is the harness-created one). Otherwise they are unknown: refused.
  // (A process now holding the leader's pid with another identity was refused above; it is not a member.)
  const strays = table.filter(r => r.pgid === owner.leader.pid && r.pid !== owner.leader.pid && !owned.some(o => sameIdentity(o, r)))
  for (const s of strays) {
    if (leaderValid) owned.push(s)
    else log("refuse-unknown-group-member", s.pid, s)
  }
  report.recorded = owned.map(o => ({ ...o, inLeaderGroup: o.pgid === owner.leader.pid }))

  const current = () => { const rows = sys.ps(owned.map(o => o.pid)); return o => rows.find(r => r.pid === o.pid) }
  const alive = () => { const cur = current(); return owned.filter(o => decide(o, cur(o)) === "signal") }
  // Not yet gone: alive, or same pid and start time in a transient state (e.g. exiting, shown as "(node)").
  const pending = () => { const cur = current(); return owned.filter(o => finalState(o, cur(o)) !== "gone") }

  const signalAll = signal => {
    const cur = current()
    const leaderNowValid = decide(owner.leader, cur(owner.leader)) === "signal"
    if (leaderNowValid) {
      try { sys.kill(-owner.leader.pid, signal); log(`${signal} group`, -owner.leader.pid) } catch (e) { log(`${signal} group failed`, -owner.leader.pid, e.code) }
    }
    for (const o of owned) {
      if (leaderNowValid && o.pgid === owner.leader.pid) continue // covered by the group signal
      const d = decide(o, cur(o))
      if (d !== "signal") { if (d !== "gone") log(d, o.pid, { recorded: o, current: cur(o) }); continue }
      try { sys.kill(o.pid, signal); log(signal, o.pid) } catch (e) { log(`${signal} failed`, o.pid, e.code) }
    }
  }
  const waitGone = async ms => { for (let t = 0; t <= ms; t += pollMs) { if (pending().length === 0) return true; await sys.sleep(pollMs) } return pending().length === 0 }

  // 2. TERM, poll; KILL survivors, poll.
  if (pending().length) {
    signalAll("SIGTERM")
    if (!(await waitGone(termWaitMs))) {
      log("term-timeout", null, pending().map(o => o.pid))
      signalAll("SIGKILL")
      await waitGone(killWaitMs)
    }
  }
  // 3. Final state of every recorded identity (a reused pid with another identity counts as ours gone).
  const cur = current()
  report.final = owned.map(o => ({ pid: o.pid, command: o.command.slice(0, 160), state: finalState(o, cur(o)) }))
  // A reused pid (other start time) is not ours and does not fail the stop. An unrecorded member of our group,
  // or a recorded pid whose command changed, is unverified and fails it.
  report.ok = report.final.every(f => f.state === "gone") && !report.decisions.some(d => d.action === "refuse-unknown-group-member")
  return report
}
