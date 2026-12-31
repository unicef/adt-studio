// Cleanup controls for process-owner.mjs. Run: node --test scripts/verification/storyboard-header-fit-1204/
// Decision logic uses a mocked process table (no real signal can reach anything). Lifecycle tests use only
// synthetic node children this test spawns, each carrying a unique marker in its command line.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { decide, parsePs, descendantsOf, startOwned, stopOwned, refreshOwned, realSys } from "./process-owner.mjs"

const id = (pid, over = {}) => ({ pid, ppid: 1, pgid: pid, lstart: "Thu Dec 31 10:00:00 2026", command: `node fixture-${pid}`, ...over })
function mockSys(rows, self = 42) {
  const kills = []
  return { kills, sys: { self, ps: pids => (pids ? rows.filter(r => pids.includes(r.pid)) : rows), kill: (t, s) => { kills.push([t, s]); const e = new Error("ESRCH"); e.code = "ESRCH"; throw e }, sleep: async () => {} } }
}

test("parsePs reads pid, ppid, pgid, stat, five-token lstart and command", () => {
  const [r] = parsePs("  501   42   501 Ss   Thu Dec  31 10:28:15 2026     node /x/tsx src/index.ts\n")
  assert.deepEqual(r, { pid: 501, ppid: 42, pgid: 501, stat: "Ss", lstart: "Thu Dec 31 10:28:15 2026", command: "node /x/tsx src/index.ts" })
})

test("decide: same pid with another start time or command is a reused pid and is refused", () => {
  const rec = id(500)
  assert.equal(decide(rec, id(500)), "signal")
  assert.equal(decide(rec, undefined), "gone")
  assert.equal(decide(rec, id(500, { lstart: "Thu Dec 31 10:00:01 2026" })), "refuse-reused")
  assert.equal(decide(rec, id(500, { command: "/usr/sbin/someone-else" })), "refuse-changed")
  assert.equal(decide(rec, id(500, { stat: "Z", command: "<defunct>" })), "gone")
  assert.equal(decide(rec, id(500, { stat: "Z", lstart: "Thu Dec 31 10:00:01 2026" })), "refuse-reused")
})

test("descendantsOf follows parent links, including a child in its own session", () => {
  const t = [id(500, { ppid: 42 }), id(501, { ppid: 500, pgid: 500 }), id(502, { ppid: 501, pgid: 502 }), id(900, { ppid: 1 })]
  assert.deepEqual(descendantsOf(500, t).map(r => r.pid), [501, 502])
})

test("reused leader pid: nothing is signalled, the refusal is recorded, our process counts as gone", async () => {
  const leader = id(500, { ppid: 42 })
  const { sys, kills } = mockSys([id(500, { ppid: 7, lstart: "Thu Dec 31 11:11:11 2026", command: "/Applications/Other.app/x" })])
  const r = await stopOwned({ name: "api", pid: 500, leader, known: [leader] }, { termWaitMs: 0, killWaitMs: 0 }, sys)
  assert.deepEqual(kills, [])
  assert.ok(r.decisions.some(d => d.action === "refuse-reused" && d.target === 500))
  assert.deepEqual(r.final.map(f => f.state), ["gone"])
  assert.equal(r.ok, true)
})

test("same pid and start time with another command: not signalled, reported unverified, stop fails", async () => {
  const leader = id(500, { ppid: 42, command: "/bin/sh shim" })
  const { sys, kills } = mockSys([id(500, { ppid: 42, command: "node real-entry.mjs" })])
  const r = await stopOwned({ name: "api", pid: 500, leader, known: [leader] }, { termWaitMs: 0, killWaitMs: 0 }, sys)
  assert.deepEqual(kills, [])
  assert.ok(r.decisions.some(d => d.action === "refuse-changed"))
  assert.deepEqual(r.final.map(f => f.state), ["unverified"])
  assert.equal(r.ok, false)
})

test("exited leader: only recorded group members are signalled, individually; an unrecorded member is refused", async () => {
  const leader = id(500, { ppid: 42 })
  const recorded = id(501, { ppid: 500, pgid: 500 })
  const rows = [id(501, { ppid: 1, pgid: 500 }), id(777, { ppid: 1, pgid: 500, command: "unknown" })]
  const { sys, kills } = mockSys(rows)
  const r = await stopOwned({ name: "api", pid: 500, leader, known: [leader, recorded] }, { termWaitMs: 0, killWaitMs: 0 }, sys)
  assert.ok(kills.every(([t]) => t === 501), JSON.stringify(kills))
  assert.ok(kills.some(([t, s]) => t === 501 && s === "SIGTERM"))
  assert.ok(r.decisions.some(d => d.action === "leader-gone"))
  assert.ok(r.decisions.some(d => d.action === "refuse-unknown-group-member" && d.target === 777))
  assert.equal(r.ok, false)
})

// ---- real synthetic children --------------------------------------------------------------------------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "adt-1204-owner-test-"))
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
const marker = `adt1204owner${process.pid}`
// Leader that starts one grandchild in its group (ignores SIGTERM, so KILL is needed) and one in its own
// session (detached, like Playwright's Chromium), then writes their pids.
const leaderScript = `
const { spawn } = require("node:child_process"); const fs = require("node:fs");
const g1 = spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{}); setInterval(()=>{},1000)", "${marker}-ingroup"], { stdio: "ignore" });
const g2 = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)", "${marker}-ownsession"], { stdio: "ignore", detached: true });
fs.writeFileSync(process.argv[1], JSON.stringify([g1.pid, g2.pid])); setInterval(()=>{},1000)`
const stillThere = rows => rows.filter(r => r.command.includes(marker))

async function waitFile(f) { for (let i = 0; i < 100; i++) { if (fs.existsSync(f) && fs.readFileSync(f, "utf8")) return JSON.parse(fs.readFileSync(f, "utf8")); await new Promise(r => setTimeout(r, 50)) } throw new Error("pids file not written") }

test("owned stop: group TERM, KILL for the survivor, detached grandchild signalled by identity, all verified gone", async () => {
  const pidsFile = path.join(tmp, "pids.json")
  const owner = await startOwned("leader", tmp, process.execPath, ["-e", leaderScript, pidsFile, `${marker}-leader`], { PATH: process.env.PATH }, path.join(tmp, "leader.log"))
  assert.equal(owner.leader.ppid, process.pid)
  const [inGroup, ownSession] = await waitFile(pidsFile)
  await new Promise(r => setTimeout(r, 200))
  refreshOwned(owner)
  assert.ok([inGroup, ownSession].every(p => owner.known.some(k => k.pid === p)), "descendants recorded")
  const r = await stopOwned(owner, { termWaitMs: 600, killWaitMs: 3000 })
  assert.equal(r.ok, true, JSON.stringify(r, null, 1))
  assert.ok(r.decisions.some(d => d.action === "SIGTERM group"))
  assert.ok(r.decisions.some(d => d.action === "SIGTERM" && d.target === ownSession), "own-session grandchild signalled individually")
  assert.ok(r.decisions.some(d => d.action === "term-timeout"))
  assert.ok(r.decisions.some(d => d.action.startsWith("SIGKILL")))
  assert.deepEqual(r.final.map(f => f.state), r.final.map(() => "gone"))
  assert.deepEqual(stillThere(realSys.ps()), [])
})

test("failed spawn after another owned child started: the error reaches the caller and the started child is stopped", async () => {
  const started = []
  let error = null
  try {
    started.push(await startOwned("first", tmp, process.execPath, ["-e", "setInterval(()=>{},1000)", `${marker}-first`], { PATH: process.env.PATH }, path.join(tmp, "first.log")))
    started.push(await startOwned("second", tmp, path.join(tmp, "no-such-binary"), [], { PATH: process.env.PATH }, path.join(tmp, "second.log")))
  } catch (e) { error = e } finally {
    for (const o of started) o.stop = await stopOwned(o, { termWaitMs: 2000 })
  }
  assert.match(String(error?.message), /second: spawn failed: ENOENT/)
  assert.equal(started.length, 1)
  assert.equal(started[0].stop.ok, true)
  assert.deepEqual(stillThere(realSys.ps()), [])
})

test("leader that exits on its own: its recorded child is stopped by identity, the group is never signalled", async () => {
  const pidsFile = path.join(tmp, "pids2.json")
  const script = `const { spawn } = require("node:child_process"); const fs = require("node:fs");
const c = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)", "${marker}-orphan"], { stdio: "ignore" }); c.unref();
fs.writeFileSync(process.argv[1], JSON.stringify([c.pid])); setTimeout(() => process.exit(0), 400)`
  const owner = await startOwned("exiting", tmp, process.execPath, ["-e", script, pidsFile, `${marker}-exiting`], { PATH: process.env.PATH }, path.join(tmp, "exiting.log"))
  const [child] = await waitFile(pidsFile)
  await new Promise(r => setTimeout(r, 100))
  refreshOwned(owner)
  for (let i = 0; i < 40 && !owner.exit; i++) await new Promise(r => setTimeout(r, 50))
  assert.ok(owner.exit, "leader exited")
  const r = await stopOwned(owner, { termWaitMs: 2000 })
  assert.ok(r.decisions.some(d => d.action === "leader-gone"))
  assert.ok(!r.decisions.some(d => /group/.test(d.action) && d.action !== "refuse-unknown-group-member"), JSON.stringify(r.decisions))
  assert.ok(r.decisions.some(d => d.action === "SIGTERM" && d.target === child))
  assert.equal(r.ok, true, JSON.stringify(r, null, 1))
  assert.deepEqual(stillThere(realSys.ps()), [])
})
