#!/usr/bin/env node
/**
 * Start each built API server bundle under Node and require GET /api/health
 * to answer 200 {"status":"ok"} (#1518). A bundle that exits during startup,
 * for example with code 13 from an unsettled top-level await, fails the check.
 *
 *   node scripts/check-api-bundle-startup.mjs [bundle ...]
 *
 * Defaults to apps/api/dist/api-server.mjs (Docker) and
 * apps/api/dist-electron/api-server.mjs (desktop). This runs each bundle with
 * plain Node; it does not start Electron or a Docker container.
 *
 * Each bundle gets an empty temporary BOOKS_DIR, PORT=0 (an ephemeral port read
 * from the server's own log line) and a small environment without credentials.
 * Only the child this script started is stopped, and its temp dir is removed.
 */
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const STARTUP_TIMEOUT_MS = 60_000
const STOP_TIMEOUT_MS = 10_000
const LISTENING = /API server running on http:\/\/localhost:(\d+)/

const bundles = process.argv.slice(2).length > 0
  ? process.argv.slice(2).map((bundle) => path.resolve(bundle))
  : ["apps/api/dist/api-server.mjs", "apps/api/dist-electron/api-server.mjs"].map((bundle) => path.join(repoRoot, bundle))

function childEnv(booksDir) {
  const env = { NODE_ENV: "production", PROJECT_ROOT: repoRoot, BOOKS_DIR: booksDir, PORT: "0" }
  for (const name of ["PATH", "Path", "HOME", "USERPROFILE", "TMPDIR", "TEMP", "TMP", "SystemRoot", "SYSTEMROOT"]) {
    if (process.env[name] !== undefined) env[name] = process.env[name]
  }
  return env
}

async function checkBundle(bundle) {
  const label = path.relative(repoRoot, bundle)
  if (!fs.existsSync(bundle)) return { label, ok: false, reason: "bundle not found; build it first" }
  const booksDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-bundle-startup-"))
  const child = spawn(process.execPath, [bundle], { cwd: path.dirname(bundle), env: childEnv(booksDir), stdio: ["ignore", "pipe", "pipe"] })
  let output = ""
  const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })))
  const listening = new Promise((resolve) => {
    const read = (chunk) => {
      output += chunk
      const match = LISTENING.exec(output)
      if (match) resolve(Number(match[1]))
    }
    child.stdout.setEncoding("utf8").on("data", read)
    child.stderr.setEncoding("utf8").on("data", read)
  })
  let timer
  const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve("timeout"), STARTUP_TIMEOUT_MS) })
  const tail = () => output.trim().split("\n").slice(-8).join("\n")
  try {
    const first = await Promise.race([listening, exited.then((result) => ({ exited: result })), deadline])
    if (first === "timeout") return { label, ok: false, reason: `no listening log line within ${STARTUP_TIMEOUT_MS} ms`, tail: tail() }
    if (typeof first === "object") return { label, ok: false, reason: `exited during startup (code ${first.exited.code}, signal ${first.exited.signal})`, tail: tail() }
    const response = await fetch(`http://127.0.0.1:${first}/api/health`, { signal: AbortSignal.timeout(10_000) })
    const body = await response.text()
    let status
    try { status = JSON.parse(body).status } catch { status = undefined }
    if (response.status !== 200 || status !== "ok") {
      return { label, ok: false, reason: `GET /api/health answered ${response.status} ${body.slice(0, 200)}`, tail: tail() }
    }
    return { label, ok: true, reason: `GET /api/health 200 {"status":"ok"} on ephemeral port ${first} (pid ${child.pid})` }
  } catch (error) {
    return { label, ok: false, reason: `health request failed: ${error instanceof Error ? error.message : String(error)}`, tail: tail() }
  } finally {
    clearTimeout(timer)
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM")
      const forced = setTimeout(() => child.kill("SIGKILL"), STOP_TIMEOUT_MS)
      await exited
      clearTimeout(forced)
    }
    fs.rmSync(booksDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

let failed = false
for (const bundle of bundles) {
  const result = await checkBundle(bundle)
  console.log(`${result.ok ? "PASS" : "FAIL"} ${result.label}: ${result.reason}`)
  if (result.tail) console.log(result.tail.replace(/^/gm, "  | "))
  if (!result.ok) failed = true
}
process.exit(failed ? 1 : 0)
