// RELOCATED ARTIFACT, NOT RE-EXECUTED: copied from the harness that produced
// docs/verification/export-responsiveness-synthetic-2026-12-29.md. Only path
// resolution and comments/metadata changed; it was not run after relocation.
// Launch the exact production-built API bundle (apps/api/dist/api-server.mjs)
// against a disposable books directory, with a minimal, secret-free env.
import fs from "node:fs"
import path from "node:path"
import { spawn, execFileSync } from "node:child_process"
import { REPO_ROOT } from "./lib.mjs"

export const SERVER_BUNDLE = path.join(REPO_ROOT, "apps/api/dist/api-server.mjs")
// The exact esbuild server bundle deadlocks at startup at 4718b2c4c (see
// the verification record). "tsc" runs the same `pnpm build`
// output unbundled under native Node ESM: apps/api/dist/index.js importing
// packages/*/dist through the workspace links. Recorded as a deviation.
export const SERVER_ENTRIES = { bundle: SERVER_BUNDLE, tsc: path.join(REPO_ROOT, "apps/api/dist/index.js") }
export const serverEntryName = () => process.env.ADT_1209_SERVER_ENTRY ?? "tsc"

/** @param {{runDir:string, booksDir:string, port:number, logFile:string}} o */
export async function startApi(o) {
  const conf = path.join(o.runDir, "conf")
  // Read-only copies of the checked-in global config so nothing in the
  // checkout can be written by the server.
  if (!fs.existsSync(conf)) {
    fs.mkdirSync(conf, { recursive: true })
    fs.copyFileSync(path.join(REPO_ROOT, "config.yaml"), path.join(conf, "config.yaml"))
    fs.cpSync(path.join(REPO_ROOT, "config"), path.join(conf, "config"), { recursive: true })
  }
  const home = path.join(o.runDir, "home")
  fs.mkdirSync(home, { recursive: true })
  const env = {
    PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: home,
    TMPDIR: process.env.TMPDIR ?? "/tmp",
    NODE_ENV: "production",
    PROJECT_ROOT: REPO_ROOT,
    BOOKS_DIR: o.booksDir,
    PROMPTS_DIR: path.join(REPO_ROOT, "prompts"),
    CONFIG_PATH: path.join(conf, "config.yaml"),
    CONFIG_FOLDER_PATH: path.join(conf, "config"),
    WEB_ASSETS_DIR: path.join(REPO_ROOT, "assets/adt"),
    PORT: String(o.port),
  }
  const out = fs.openSync(o.logFile, "a")
  // /usr/bin/time -l reports the child's maximum resident set size at exit.
  const entry = SERVER_ENTRIES[serverEntryName()]
  if (!entry) throw new Error(`unknown ADT_1209_SERVER_ENTRY ${serverEntryName()}`)
  const child = spawn("/usr/bin/time", ["-l", process.execPath, entry], { cwd: o.runDir, env, stdio: ["ignore", out, out] })
  const timePid = child.pid
  let nodePid = null
  const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })))
  const base = `http://127.0.0.1:${o.port}/api`
  const deadline = Date.now() + 30_000
  for (;;) {
    if (child.exitCode !== null) throw new Error(`API exited early (code ${child.exitCode}); see ${o.logFile}`)
    try {
      const r = await fetch(`${base}/health`)
      if (r.ok) break
    } catch { /* not listening yet */ }
    if (Date.now() > deadline) throw new Error("API did not become healthy in 30 s")
    await new Promise((r) => setTimeout(r, 200))
  }
  try { nodePid = Number(execFileSync("/usr/bin/pgrep", ["-P", String(timePid)]).toString().trim().split("\n")[0]) } catch { nodePid = null }
  return {
    base, timePid, nodePid, entry: { name: serverEntryName(), path: path.relative(REPO_ROOT, entry) }, env: { ...env, HOME: "<run>/home" },
    rssKb() {
      if (!nodePid) return null
      try { return Number(execFileSync("/bin/ps", ["-o", "rss=", "-p", String(nodePid)]).toString().trim()) } catch { return null }
    },
    /** Stop exactly this server: SIGTERM to our own node PID only. */
    async stop() {
      if (nodePid) { try { process.kill(nodePid, "SIGTERM") } catch { /* already gone */ } }
      else { try { process.kill(timePid, "SIGTERM") } catch { /* already gone */ } }
      const timer = setTimeout(() => { try { if (nodePid) process.kill(nodePid, "SIGKILL") } catch {} }, 10_000)
      const result = await exited
      clearTimeout(timer)
      fs.closeSync(out)
      const log = fs.readFileSync(o.logFile, "utf8")
      const m = /(\d+)\s+maximum resident set size/.exec(log)
      return { ...result, maxRssBytesFromTime: m ? Number(m[1]) : null }
    },
  }
}
