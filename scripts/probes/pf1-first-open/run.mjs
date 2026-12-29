/**
 * C12A / PF-1 (#1208, archived #1162) first-open / Library / status harness.
 *
 * Public HTTP only, against the bundled production server (apps/api/dist/api-server.mjs)
 * started as a separate Node process per phase. Production source is untouched;
 * server-side numbers come from a harness preload (probe-preload.mjs).
 *
 * Scenarios, each on a fresh copy of one synthetic template (fixture.mjs):
 *   lifecycle  — process 1 (first-ever open: one-time legacy history capture + cold
 *                per-process Storyboard memo), then process 2 (restart: capture
 *                already persisted, memo cold again). Each process: cold Library,
 *                first detail, first step-status, then warm Library / status /
 *                detail ("idle admission") samples.
 *   attribution — which request performs the one-time capture (start-only, then
 *                Library-only), read from the DB between processes.
 *   semantics  — truthful Not-yet-verified on a cold Library, verified after the
 *                detail open, invalidation after an external same-version write,
 *                and busy refusal while another process holds the writer lease.
 *
 * Modes:
 *   --mode smoke    (default) small fixture, 1 warm sample: FUNCTIONAL CHECK ONLY,
 *                   timings recorded but explicitly not a benchmark.
 *   --mode measure  requires --window-granted true (an isolated measurement window
 *                   granted by the coordinator); repeats first-ever/restart runs.
 *
 * node scripts/probes/pf1-first-open/run.mjs --out /tmp/pf1-run [--mode smoke]
 *   [--pages 12] [--sections 3] [--history 1] [--samples 1] [--repeats 1] [--window-granted false]
 */
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { performance } from "node:perf_hooks"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"
import { buildFixture, digestTree, inspectDb, parseArgs } from "./fixture.mjs"

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, "../../..")
const args = parseArgs(process.argv.slice(2), { server: "apps/api/dist/index.js", template: "", out: "", mode: "smoke", pages: 12, sections: 3, history: 1, samples: 1, repeats: 1, "window-granted": false })
if (!args.out) throw new Error("--out is required")
// Default: the tsc build entry (same source as the bundles). The esbuild Docker bundle
// (apps/api/dist/api-server.mjs) needs the Dockerfile's online npm install of its
// externals; run offline here it exits 13 (unsettled top-level await in pipeline init).
const serverBundle = path.resolve(repo, args.server)
if (args.mode === "measure" && !args["window-granted"]) throw new Error("measure mode needs --window-granted true (isolated window from the coordinator)")
if (!["smoke", "measure"].includes(args.mode)) throw new Error(`Unknown mode ${args.mode}`)
const out = path.resolve(args.out)
fs.mkdirSync(out, { recursive: true })
if (fs.readdirSync(out).length) throw new Error(`--out must be empty: ${out}`)

const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")
const sh = (cmd, a) => { try { return execFileSync(cmd, a, { cwd: repo, encoding: "utf8" }).trim() } catch (e) { return `unavailable: ${e.message.split("\n")[0]}` } }
const owned = new Set() // exact PIDs this harness started; only these are ever signalled
const log = (...m) => console.error("[pf1]", ...m)

function receipt() {
  const dist = path.join(repo, "apps/api/dist")
  return {
    source: { head: sh("git", ["rev-parse", "HEAD"]), branch: sh("git", ["rev-parse", "--abbrev-ref", "HEAD"]),
      trackedChanges: sh("git", ["status", "--porcelain", "--untracked-files=no"]) || "none",
      untracked: sh("git", ["status", "--porcelain"]).split("\n").filter(l => l.startsWith("??")) },
    build: { serverEntry: path.relative(repo, serverBundle), serverEntrySha256: sha(serverBundle), serverEntryMtime: fs.statSync(serverBundle).mtime.toISOString(),
      distTrees: ["apps/api/dist", ...["types", "storage", "pipeline", "llm", "pdf", "output", "agents"].map(p => `packages/${p}/dist`)]
        .filter(d => fs.existsSync(path.join(repo, d))).map(d => ({ dir: d, ...(({ tree, files, totalBytes }) => ({ treeSha256: tree, files: files.length, totalBytes }))(digestTree(path.join(repo, d))) })),
      wasm: fs.readdirSync(dist).filter(f => f.endsWith(".wasm")).sort().map(f => ({ file: f, sha256: sha(path.join(dist, f)) })),
      recipe: "pnpm install --offline --frozen-lockfile && pnpm tsc --build (server entry: tsc output; esbuild bundle not used, see header)",
      readerAssets: "not involved (no packaged ADT in fixture; @adt/runtime not built for this check)" },
    runtime: { node: process.version, pnpm: sh("pnpm", ["-v"]), v8: process.versions.v8, sqliteWasm: JSON.parse(fs.readFileSync(createRequire(path.join(repo, "packages/storage/package.json")).resolve("node-sqlite3-wasm/package.json"), "utf8")).version },
    os: { platform: process.platform, arch: process.arch, release: os.release(), productVersion: sh("sw_vers", ["-productVersion"]), build: sh("sw_vers", ["-buildVersion"]),
      cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, totalMemBytes: os.totalmem(), loadavgAtStart: os.loadavg() },
    harness: fs.readdirSync(here).filter(f => f.endsWith(".mjs")).sort().map(f => ({ file: f, sha256: sha(path.join(here, f)) })),
    config: { configYamlSha256: sha(path.join(repo, "config.yaml")), promptsDir: "repo prompts/ (read-only use)" },
  }
}

async function freePort() {
  return new Promise((resolve, reject) => { const s = net.createServer(); s.unref(); s.on("error", reject); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)) }) })
}

/** Start one API process; resolves when it logs readiness. */
async function startApi(booksDir, tag) {
  const port = await freePort()
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, PORT: String(port), BOOKS_DIR: booksDir,
    PROMPTS_DIR: path.join(repo, "prompts"), CONFIG_PATH: path.join(out, "config.yaml"), CONFIG_FOLDER_PATH: path.join(repo, "config"),
    WEB_ASSETS_DIR: path.join(out, "no-web-assets"), PROJECT_ROOT: out, NODE_ENV: "production" }
  const t0 = performance.now()
  const child = spawn(process.execPath, ["--expose-gc", "--import", path.join(here, "probe-preload.mjs"), serverBundle], { cwd: out, env, stdio: ["ignore", "pipe", "pipe", "ipc"] })
  owned.add(child.pid)
  const logFile = fs.createWriteStream(path.join(out, `server-${tag}-${child.pid}.log`))
  child.stdout.pipe(logFile); child.stderr.pipe(logFile)
  const pending = new Map()
  child.on("message", (m) => { const r = pending.get(m?.id); if (r) { pending.delete(m.id); r(m) } })
  let seq = 0
  const ipc = (type, extra = {}) => new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); child.send({ type, id, ...extra }) })
  await new Promise((resolve, reject) => {
    let buf = ""
    const onData = (d) => { buf += d; if (buf.includes("API server running")) { child.stdout.off("data", onData); resolve() } }
    child.stdout.on("data", onData)
    child.once("exit", (code) => reject(new Error(`API ${tag} exited early (${code}); see server log`)))
    setTimeout(() => reject(new Error(`API ${tag} not ready in 60 s`)), 60_000).unref()
  })
  const readyMs = performance.now() - t0
  const startup = (await ipc("probe:read")).stats // spawn → ready, includes module load and startup cleanup
  const base = `http://127.0.0.1:${port}/api`
  async function request(name, urlPath, { gc = false } = {}) {
    await ipc("probe:mark")
    const t = performance.now()
    const res = await fetch(base + urlPath)
    const body = Buffer.from(await res.arrayBuffer())
    const clientMs = performance.now() - t
    const server = (await ipc("probe:read", { gc })).stats
    let json = null; try { json = JSON.parse(body.toString("utf8")) } catch { /* non-JSON */ }
    return { name, path: urlPath, status: res.status, clientMs, responseBytes: body.length, server, json }
  }
  async function stop() {
    const exited = new Promise((r) => child.exitCode !== null ? r(child.exitCode) : child.once("exit", (c, s) => r(s ?? c)))
    process.kill(child.pid, "SIGTERM")
    const timer = setTimeout(() => { if (child.exitCode === null) process.kill(child.pid, "SIGKILL") }, 10_000)
    const how = await exited; clearTimeout(timer); owned.delete(child.pid); logFile.end()
    return how
  }
  return { pid: child.pid, port, readyMs, startup, request, stop }
}

function copyTemplate(template, dest) {
  fs.cpSync(template, dest, { recursive: true })
  const a = digestTree(template).tree, b = digestTree(dest).tree
  assert.equal(b, a, "fresh duplicate must match the template digest")
  return dest
}

const strip = ({ json, ...r }) => r
const card = (res, label) => (Array.isArray(res.json) ? res.json.find(b => b.label === label) : undefined)
const cardView = (c) => c && ({ completedStages: c.completedStages, previewStatus: c.previewStatus, storyboardVerificationPending: c.storyboardVerificationPending ?? false,
  storyboardNeedsReview: c.storyboardNeedsReview ?? false, readUnavailable: c.readUnavailable ?? false, readUnavailableReason: c.readUnavailableReason ?? null })

async function processRun(api, label, samples) {
  const rows = []
  rows.push(await request(api, "library-cold", "/books"))
  rows.push(await request(api, "detail-first", `/books/${label}`))
  rows.push(await request(api, "status-first", `/books/${label}/step-status`))
  for (let i = 0; i < samples; i++) {
    rows.push(await request(api, "library-warm", "/books"))
    rows.push(await request(api, "status-warm", `/books/${label}/step-status`))
    rows.push(await request(api, "detail-warm-idle", `/books/${label}`, { gc: i === samples - 1 }))
  }
  return rows
}
const request = (api, name, p, o) => api.request(name, p, o)

async function lifecycle(template, label, repeat) {
  const books = copyTemplate(template, path.join(out, `lifecycle-${repeat}`, "books"))
  const db = path.join(books, label, `${label}.db`)
  const before = inspectDb(db)
  const phases = []
  for (const phase of ["first-ever-process", "restart-process"]) {
    const api = await startApi(books, `lifecycle${repeat}-${phase}`)
    const rows = await processRun(api, label, args.samples)
    const exit = await api.stop()
    phases.push({ phase, pid: api.pid, readyMs: api.readyMs, startup: api.startup, exit, dbAfter: inspectDb(db),
      libraryColdCard: cardView(card(rows[0], label)), libraryWarmCard: cardView(card(rows.find(r => r.name === "library-warm"), label)),
      detailFirst: rows[1].json && { completedStages: rows[1].json.completedStages, previewStatus: rows[1].json.previewStatus, storyboardNeedsReview: rows[1].json.storyboardNeedsReview ?? false },
      requests: rows.map(strip) })
  }
  return { repeat, before, phases }
}

async function attribution(template, label) {
  const books = copyTemplate(template, path.join(out, "attribution", "books"))
  const db = path.join(books, label, `${label}.db`)
  const steps = [{ step: "fixture", db: inspectDb(db) }]
  let api = await startApi(books, "attr-start-only"); steps.push({ step: "after start+stop, no requests", exit: await api.stop(), db: inspectDb(db) })
  api = await startApi(books, "attr-library-only"); const lib = await api.request("library-cold", "/books")
  steps.push({ step: "after cold Library only", request: strip(lib), card: cardView(card(lib, label)), exit: await api.stop(), db: inspectDb(db) })
  api = await startApi(books, "attr-detail"); const det = await api.request("detail-first", `/books/${label}`)
  steps.push({ step: "after next-process first detail", request: strip(det), exit: await api.stop(), db: inspectDb(db) })
  const first = steps.find(s => s.db.legacyCaptureMarker === 1)
  return { steps, captureFirstPersistedAfter: first?.step ?? "never", witnessesCaptured: first?.db.historyWitnesses ?? 0 }
}

async function semantics(template, label) {
  const books = copyTemplate(template, path.join(out, "semantics", "books"))
  const bookDir = path.join(books, label)
  const checks = []
  const check = (name, ok, evidence) => { checks.push({ name, pass: !!ok, evidence }); if (!ok) log("CHECK FAILED", name, JSON.stringify(evidence)) }
  const api = await startApi(books, "semantics")
  try {
    const cold = cardView(card(await api.request("library-cold", "/books"), label))
    check("cold Library reports verification pending, not a verified Storyboard", cold?.storyboardVerificationPending === true && !cold.completedStages.includes("storyboard"), cold)
    const detail = await api.request("detail-first", `/books/${label}`)
    check("first detail open runs the full proof (200, storyboard established)", detail.status === 200 && detail.json.completedStages.includes("storyboard"), strip(detail))
    const warm = cardView(card(await api.request("library-warm", "/books"), label))
    check("warm Library reuses the verified model of the unchanged book", warm?.storyboardVerificationPending === false && warm.completedStages.includes("storyboard"), warm)

    const write = JSON.parse(execFileSync(process.execPath, [path.join(here, "helpers.mjs"), "same-version-write", bookDir, "p1"], { encoding: "utf8" }).trim())
    const afterWrite = cardView(card(await api.request("library-after-external-write", "/books"), label))
    check("external same-version write invalidates the memo (Library no longer reports verified)", afterWrite && !(afterWrite.storyboardVerificationPending === false && afterWrite.completedStages.includes("storyboard") && !afterWrite.readUnavailable), { write, afterWrite })
    const detailAfterWrite = await api.request("detail-after-external-write", `/books/${label}`)
    checks.push({ name: "detail after external same-version write (recorded outcome, not asserted)", pass: null, evidence: { status: detailAfterWrite.status, body: detailAfterWrite.json } })

    const holder = spawn(process.execPath, [path.join(here, "helpers.mjs"), "hold", bookDir], { stdio: ["pipe", "pipe", "inherit"] })
    owned.add(holder.pid)
    await new Promise((resolve, reject) => { holder.stdout.on("data", d => String(d).includes("held") && resolve()); holder.once("exit", c => reject(new Error(`holder exited ${c}`))) })
    const busyLib = await api.request("library-while-busy", "/books")
    const busyDetail = await api.request("detail-while-busy", `/books/${label}`)
    const busyStatus = await api.request("status-while-busy", `/books/${label}/step-status`)
    const busyCard = cardView(card(busyLib, label))
    check("Library keeps the busy book listed without inventing verified state", busyLib.status === 200 && busyCard && !(busyCard.storyboardVerificationPending === false && busyCard.completedStages.includes("storyboard") && !busyCard.readUnavailable), busyCard)
    check("detail or status refuses as busy while another process holds the writer lease",
      [busyDetail, busyStatus].some(r => r.status === 409 || r.json?.code === "BOOK_BUSY"),
      { detail: { status: busyDetail.status, code: busyDetail.json?.code }, status: { status: busyStatus.status, code: busyStatus.json?.code } })
    const released = new Promise(r => holder.once("exit", r)); holder.stdin.end(); await released; owned.delete(holder.pid)
    const afterRelease = await api.request("detail-after-release", `/books/${label}`)
    checks.push({ name: "detail after lease release (recorded outcome)", pass: null, evidence: { status: afterRelease.status, completedStages: afterRelease.json?.completedStages, code: afterRelease.json?.code } })
  } finally { await api.stop() }
  return { checks }
}

/** Per phase × request name, across repeats and warm samples. Descriptive only. */
function summarize(rep) {
  const groups = new Map()
  const add = (key, v) => { if (!groups.has(key)) groups.set(key, []); groups.get(key).push(v) }
  for (const lc of rep.lifecycle) for (const ph of lc.phases) {
    add(`${ph.phase} | process start→ready`, { clientMs: ph.readyMs, cpuMs: ph.startup.cpuMs.user + ph.startup.cpuMs.system, eldMaxMs: ph.startup.eventLoopDelayMs.max, rssBytes: ph.startup.memory.rss })
    for (const r of ph.requests) add(`${ph.phase} | ${r.name}`, { clientMs: r.clientMs, serverMs: r.server.requests[0]?.serverMs ?? null, cpuMs: r.server.cpuMs.user + r.server.cpuMs.system,
      eldMaxMs: r.server.eventLoopDelayMs.max, bytes: r.responseBytes, status: r.status, maxRssBytes: r.server.memory.maxRssBytes, retainedHeapBytes: r.server.memory.retainedHeapBytes })
  }
  const stat = (xs) => { const v = xs.filter(x => typeof x === "number").sort((a, b) => a - b); if (!v.length) return null
    const q = (p) => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1) + 0.5))]; return { n: v.length, min: v[0], median: q(0.5), p95: q(0.95), max: v[v.length - 1] } }
  const capture = rep.lifecycle.map(lc => ({ repeat: lc.repeat, witnessesBefore: lc.before.historyWitnesses,
    afterFirstEver: lc.phases[0].dbAfter.historyWitnesses, afterRestart: lc.phases[1].dbAfter.historyWitnesses,
    newWitnessesOnRestart: lc.phases[1].dbAfter.historyWitnesses - lc.phases[0].dbAfter.historyWitnesses }))
  return { logicalHistoryCapture: capture, capturePersistedBy: rep.attribution?.captureFirstPersistedAfter,
    requests: Object.fromEntries([...groups].map(([k, rows]) => [k, Object.fromEntries(Object.keys(rows[0]).filter(f => f !== "status").map(f => [f, stat(rows.map(r => r[f]))]).concat([["statuses", [...new Set(rows.map(r => r.status))]]]))])) }
}

// --- main -------------------------------------------------------------------
const started = new Date().toISOString()
process.on("exit", () => { for (const pid of owned) { try { process.kill(pid, "SIGKILL") } catch { /* already gone */ } } })
fs.copyFileSync(path.join(repo, "config.yaml"), path.join(out, "config.yaml"))
const label = "pf1"
const templateDir = path.join(out, "template")
// --template <dir>: reuse a pre-built fixture (from fixture.mjs) byte-for-byte, so separate
// runs or builds compare the same synthetic book. Its manifest must sit beside it.
const fixture = args.template
  ? (() => { const src = path.resolve(args.template); const manifest = JSON.parse(fs.readFileSync(`${src}.manifest.json`, "utf8"))
      copyTemplate(src, templateDir); assert.equal(digestTree(templateDir).tree, manifest.digest.tree, "template digest must match its manifest")
      return { ...manifest, digest: digestTree(templateDir) } })()
  : await buildFixture({ out: templateDir, label, pages: args.pages, sections: args.sections, history: args.history, legacy: true })
log("fixture", fixture.digest.tree, fixture.nodeRows)
const report = {
  kind: "C12A/PF-1 first-open/Library/status harness",
  mode: args.mode,
  timingStatus: args.mode === "smoke" ? "FUNCTIONAL SMOKE — timings are incidental and are NOT a benchmark or baseline" : "measurement window run (see window receipt)",
  representativeAcceptance: "UNFULFILLED — synthetic fixture only; historical qa784/Ceibal/ancient_egypt/qa-manual fixtures not established",
  startedAt: started, args, receipt: receipt(),
  fixture: { label, synthetic: true, legacyPreHistorySchema: true, pages: fixture.pages, sectionsPerPage: fixture.sections, supersededVersionsPerPage: fixture.history,
    db: fixture.nodeRows, treeSha256: fixture.digest.tree, totalBytes: fixture.digest.totalBytes, files: fixture.digest.files,
    notIncluded: ["source PDF", "packaged ADT / Preview bundle (previewStatus stays 'incomplete')", "images/media", "translations/speech", "multiple books"] },
  limits: [
    "Request count is the harness's scripted calls, not a recorded Studio/browser journey.",
    "serverMs = Node http request.start→response.finish (includes routing/serialization), not isolated handler time.",
    "fsBlockIo counts are OS block I/O (page-cache hits excluded on macOS); logical SQL/row reads and Storyboard model builds are unavailable without production instrumentation.",
    "Event-loop delay is sampled at 1 ms resolution by the harness preload; it adds small overhead to every measured process.",
    "Logical history capture is counted from the book DB (witness rows / marker) between processes, never while an API process owns the book.",
    "Event-loop delay windows with no completed 1 ms sample report max 0 (count 0); treat as 'not sampled', not 'no delay'.",
    "Process start → ready includes module loading of the tsc output (not the esbuild/Electron bundle) and startup interrupted-step cleanup.",
    "Peak RSS is process-lifetime maxRSS; retained heap is heapUsed after a forced GC at the end of each process's warm samples (--expose-gc).",
    "Single macOS arm64 host; no Windows/Linux/WSL, Electron utility process or Docker run.",
  ],
  lifecycle: [], attribution: null, semantics: null,
}
for (let r = 1; r <= args.repeats; r++) report.lifecycle.push(await lifecycle(templateDir, label, r))
report.attribution = await attribution(templateDir, label)
report.semantics = await semantics(templateDir, label)
report.finishedAt = new Date().toISOString()
report.loadavgAtEnd = os.loadavg()
report.ownedPidsLeft = [...owned]
const failed = report.semantics.checks.filter(c => c.pass === false)
report.outcome = failed.length ? `FAIL (${failed.length} semantics check(s))` : "PASS (functional)"
report.summary = summarize(report)
fs.writeFileSync(path.join(out, "report.json"), JSON.stringify(report, null, 2))
console.log(JSON.stringify({ outcome: report.outcome, report: path.join(out, "report.json") }))
process.exitCode = failed.length ? 1 : 0
