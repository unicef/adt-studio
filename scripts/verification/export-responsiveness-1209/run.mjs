// RELOCATED ARTIFACT, NOT RE-EXECUTED: copied from the harness that produced
// docs/verification/export-responsiveness-synthetic-2026-12-29.md. Only path
// resolution and comments/metadata changed; it was not run after relocation.
// #1209 public HTTP API harness for export responsiveness verification.
//
//   node run.mjs smoke   <out-dir>            functional smoke (NOT performance evidence)
//   node run.mjs measure <out-dir> --isolated-window-confirmed [--iterations N]
//
// Everything goes through the public HTTP API of the production-built bundle.
// No storage/publication/package guard is bypassed or patched.
import fs from "node:fs"
import path from "node:path"
import { performance } from "node:perf_hooks"
import nodeHttp from "node:http"
import { EVIDENCE_DIR, FIXTURE_LABEL, FIXTURE_PAGES, sha256, treeDigest, textId, silenceWav, writeJson } from "./lib.mjs"
import { startApi } from "./server.mjs"

const [mode, outArg, ...rest] = process.argv.slice(2)
if (!["smoke", "measure"].includes(mode) || !outArg) {
  console.error("usage: run.mjs smoke|measure <out-dir> [--isolated-window-confirmed] [--iterations N]")
  process.exit(2)
}
const outDir = path.resolve(outArg)
if (fs.existsSync(outDir)) { console.error(`refusing: ${outDir} exists (each run uses a fresh directory)`); process.exit(3) }
const SEED_BOOKS = path.join(EVIDENCE_DIR, "run/fixture-books")
const SNAPSHOT_BOOKS = path.join(EVIDENCE_DIR, "run/snapshot-books")
const label = FIXTURE_LABEL
const now = () => performance.now()

if (mode === "measure") {
  // Performance numbers are only meaningful in a window that has been
  // cleared of concurrent load. This flag is the explicit acknowledgement.
  if (!rest.includes("--isolated-window-confirmed")) {
    console.error("refusing: measurement requires an isolated window cleared of concurrent load; pass --isolated-window-confirmed")
    process.exit(4)
  }
  if (!fs.existsSync(SNAPSHOT_BOOKS)) { console.error("refusing: run the smoke first; it freezes the measurement snapshot"); process.exit(5) }
}

fs.mkdirSync(outDir, { recursive: true })
const record = { mode, startedAt: new Date().toISOString(), label, steps: [] }
const save = () => writeJson(path.join(outDir, "result.json"), record)
const step = (name, data) => { const s = { name, at: new Date().toISOString(), ...data }; record.steps.push(s); save(); console.log(`[${mode}] ${name}`, JSON.stringify(data).slice(0, 400)); return s }

const adtDigest = (booksDir) => treeDigest(path.join(booksDir, label, "adt"))

/** Measured requests use node:http with agent:false: one fresh TCP connection
 * per request, so no pooled keep-alive socket can fail or queue a probe on the
 * client side. Multipart uploads (setup only, never measured) use fetch. */
function http(base, method, url, init = {}) {
  if (init.body instanceof FormData) return fetchHttp(base, method, url, init)
  return new Promise((resolve, reject) => {
    const t0 = now(); let tHeaders = null
    const req = nodeHttp.request(`${base}${url}`, { method, agent: false, headers: init.headers ?? {} }, (res) => {
      tHeaders = now() - t0
      const chunks = []
      res.on("data", (c) => chunks.push(c))
      res.on("end", () => {
        const buf = Buffer.concat(chunks); const tBody = now() - t0
        let json = null
        if ((res.headers["content-type"] ?? "").includes("json")) { try { json = JSON.parse(buf.toString("utf8")) } catch {} }
        resolve({ status: res.statusCode, ms: { headers: +tHeaders.toFixed(1), body: +tBody.toFixed(1) }, json, bytes: buf.length, sha256: sha256(buf), contentType: res.headers["content-type"] ?? null })
      })
      res.on("error", reject)
    })
    req.on("error", reject)
    req.end()
  })
}

async function fetchHttp(base, method, url, init) {
  const t0 = now()
  const res = await fetch(`${base}${url}`, { method, ...init })
  const tHeaders = now() - t0
  const buf = Buffer.from(await res.arrayBuffer())
  const tBody = now() - t0
  let json = null
  if ((res.headers.get("content-type") ?? "").includes("json")) { try { json = JSON.parse(buf.toString("utf8")) } catch {} }
  return { status: res.status, ms: { headers: +tHeaders.toFixed(1), body: +tBody.toFixed(1) }, json, bytes: buf.length, sha256: sha256(buf), contentType: res.headers.get("content-type") }
}

/** Book SSE stream: records every frame (task/progress) with a client timestamp. */
function subscribe(base, t0) {
  const events = []
  const ctrl = new AbortController()
  const done = (async () => {
    try {
      const res = await fetch(`${base}/books/${label}/stages/status`, { headers: { accept: "text/event-stream" }, signal: ctrl.signal })
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ""
      for (;;) {
        const { done, value } = await reader.read(); if (done) break
        buf += dec.decode(value, { stream: true })
        let i
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const frame = buf.slice(0, i); buf = buf.slice(i + 2)
          const ev = /^event: ?(.*)$/m.exec(frame)?.[1]; const data = /^data: ?(.*)$/m.exec(frame)?.[1]
          let parsed = data; try { parsed = JSON.parse(data) } catch {}
          events.push({ tMs: +(now() - t0()).toFixed(1), event: ev, data: parsed })
        }
      }
    } catch (e) { if (e.name !== "AbortError") events.push({ error: String(e) }) }
  })()
  return { events, close: async () => { ctrl.abort(); await done } }
}

async function uploadSilence(base) {
  const wav = silenceWav(0.5)
  const results = { uploaded: 0, failures: [], wavSha256: sha256(wav), wavBytes: wav.length, seconds: 0.5, format: "PCM16 mono 8 kHz, all-zero samples" }
  for (let i = 1; i <= FIXTURE_PAGES; i++) {
    const id = textId(i)
    const outputs = await http(base, "GET", `/books/${label}/outputs`)
    const status = outputs.json?.outputs?.find((o) => o.identity.kind === "audio" && o.identity.id === id && o.identity.language === "en" && o.identity.voiceSlot === "primary")
    if (!status) { results.failures.push({ id, reason: "no audio output identity offered", status: outputs.status }); continue }
    const form = new FormData()
    form.set("textId", id); form.set("language", "en"); form.set("voiceSlot", "primary")
    form.set("audio", new File([wav], `${id}.wav`, { type: "audio/wav" }))
    form.set("baseline", JSON.stringify({ identity: status.identity, signature: status.signature, contentHash: status.contentHash }))
    const r = await http(base, "POST", `/books/${label}/tts/upload-one`, { body: form })
    if (r.status === 201) results.uploaded++
    else results.failures.push({ id, status: r.status, body: r.json })
    if (results.failures.length >= 3) break // stop early: a guard refusal is the finding, not something to retry
  }
  return results
}

async function waitTerminal(base, taskId, t0, { timeoutMs = 30 * 60_000, pollMs = 500 } = {}) {
  const polls = []
  const deadline = now() + timeoutMs
  for (;;) {
    const r = await http(base, "GET", `/books/${label}/tasks`)
    const task = r.json?.tasks?.find((t) => t.taskId === taskId)
    polls.push({ tMs: +(now() - t0).toFixed(1), status: r.status, latencyMs: r.ms.headers, taskStatus: task?.status ?? null })
    if (task && task.status !== "running") return { task, polls }
    if (now() > deadline) return { task: task ?? null, polls, timedOut: true }
    await new Promise((res) => setTimeout(res, pollMs))
  }
}

/** Fire read probes on a fixed schedule from this (separate) process while the
 * export runs; never wait for the previous probe. The busy probe is a read-only
 * download that the writer admission must either refuse truthfully (409
 * BOOK_BUSY) or serve; both are recorded as observed. */
function startProbes(base, t0, { intervalMs, busyEvery, maxOutstanding = 64 }) {
  const probes = []
  let n = 0, outstanding = 0, stopped = false
  const kinds = [
    ["health", "/health"],
    ["books-list", "/books"],
    ["book-tasks", `/books/${label}/tasks`],
  ]
  const fire = async (kind, url) => {
    if (outstanding >= maxOutstanding) { probes.push({ kind, skipped: "max-outstanding", tSendMs: +(now() - t0).toFixed(1) }); return }
    outstanding++
    const tSend = now() - t0
    try {
      const r = await http(base, "GET", url)
      probes.push({ kind, tSendMs: +tSend.toFixed(1), status: r.status, code: r.json?.code ?? null, latencyMs: r.ms.headers, totalMs: r.ms.body, bytes: r.bytes })
    } catch (e) { probes.push({ kind, tSendMs: +tSend.toFixed(1), error: String(e), cause: e?.code ?? e?.cause?.code ?? null }) }
    finally { outstanding-- }
  }
  const timer = setInterval(() => {
    if (stopped) return
    n++
    if (busyEvery && n % busyEvery === 0) fire("busy-download-adt", `/books/${label}/export-adt`)
    else { const [k, u] = kinds[n % kinds.length]; fire(k, u) }
  }, intervalMs)
  return { probes, stop: async () => { stopped = true; clearInterval(timer); while (outstanding > 0) await new Promise((r) => setTimeout(r, 50)) } }
}

function summarize(probes) {
  const by = {}
  for (const p of probes) {
    if (p.latencyMs === undefined) continue
    const k = `${p.kind}:${p.status}${p.code ? `:${p.code}` : ""}`
    ;(by[k] ??= []).push(p.latencyMs)
  }
  const out = { _errors: probes.filter((p) => p.error).length, _skipped: probes.filter((p) => p.skipped).length }
  for (const [k, v] of Object.entries(by)) {
    v.sort((a, b) => a - b)
    const q = (f) => v[Math.min(v.length - 1, Math.floor(f * v.length))]
    out[k] = { n: v.length, p50: q(0.5), p95: q(0.95), max: v[v.length - 1], over1s: v.filter((x) => x >= 1000).length }
  }
  return out
}

/** One public export: submission latency, SSE task/progress, terminal state,
 * total duration, concurrent probes, RSS samples, output hashes before/after. */
async function exportOnce(api, booksDir, name, probeOpts) {
  const before = adtDigest(booksDir)
  let t0v = 0; const t0 = () => t0v
  const sse = subscribe(api.base, t0)
  await new Promise((r) => setTimeout(r, 300)) // let the SSE "ready" frame arrive
  const rss = []
  const rssTimer = setInterval(() => { const kb = api.rssKb(); if (kb) rss.push({ tMs: +(now() - t0v).toFixed(0), kb }) }, 250)
  t0v = now()
  const probes = probeOpts ? startProbes(api.base, t0v, probeOpts) : null
  const submit = await http(api.base, "POST", `/books/${label}/prepare-export?format=adt`)
  const submitMs = submit.ms.headers
  const taskId = submit.json?.taskId
  const terminal = taskId ? await waitTerminal(api.base, taskId, t0v) : null
  const tTerminalObserved = now() - t0v
  if (probes) await probes.stop()
  clearInterval(rssTimer)
  await new Promise((r) => setTimeout(r, 300))
  await sse.close()
  const after = adtDigest(booksDir)
  const sseTask = sse.events.filter((e) => e.event === "task")
  const result = {
    submission: { status: submit.status, body: submit.json, latencyMsToHeaders: submitMs },
    terminal: terminal && { status: terminal.task?.status ?? null, error: terminal.task?.error ?? null, timedOut: terminal.timedOut ?? false,
      serverStartedAt: terminal.task?.startedAt ?? null, serverCompletedAt: terminal.task?.completedAt ?? null,
      serverDurationMs: terminal.task?.completedAt && terminal.task?.startedAt ? terminal.task.completedAt - terminal.task.startedAt : null,
      warnings: terminal.task?.result?.warnings?.length ?? null, polls: terminal.polls.length, firstPollLatencyMs: terminal.polls[0]?.latencyMs ?? null },
    clientObservedTerminalMs: +tTerminalObserved.toFixed(1),
    sse: { frames: sse.events.length, taskFrames: sseTask.map((e) => ({ tMs: e.tMs, type: e.data?.type, message: e.data?.message, percent: e.data?.percent })) },
    probes: probes ? { raw: probes.probes, summary: summarize(probes.probes) } : null,
    rss: { samples: rss.length, peakKb: rss.reduce((m, s) => Math.max(m, s.kb), 0) || null },
    previousOutput: { before, after, changed: before.digest !== after.digest },
  }
  step(name, { ...result, probes: result.probes && { summary: result.probes.summary, count: result.probes.raw.length } })
  writeJson(path.join(outDir, `${name}.detail.json`), result)
  return result
}

async function download(api, name) {
  const r = await http(api.base, "GET", `/books/${label}/export-adt`)
  return step(name, { status: r.status, bytes: r.bytes, sha256: r.sha256, contentType: r.contentType, code: r.json?.code ?? null, latencyMsToHeaders: r.ms.headers, totalMs: r.ms.body })
}

const audioInBundle = (booksDir) => {
  const f = path.join(booksDir, label, "adt/content/i18n/en/audios.json")
  if (!fs.existsSync(f)) return { audiosJson: false, entries: 0 }
  const map = JSON.parse(fs.readFileSync(f, "utf8"))
  const dir = path.join(booksDir, label, "adt/content/i18n/en/audio")
  return { audiosJson: true, entries: Object.keys(map).length, files: fs.existsSync(dir) ? fs.readdirSync(dir).length : 0 }
}

const port = 39000 + Math.floor(Math.random() * 500)
let api = null
try {
  if (mode === "smoke") {
    const booksDir = path.join(outDir, "books")
    fs.cpSync(SEED_BOOKS, booksDir, { recursive: true })
    step("fixture-copied", { from: SEED_BOOKS, bookTree: treeDigest(path.join(booksDir, label)) })
    api = await startApi({ runDir: outDir, booksDir, port, logFile: path.join(outDir, "api.log") })
    step("api-started", { base: api.base, nodePid: api.nodePid, timePid: api.timePid, entry: api.entry, env: api.env })
    step("health", await http(api.base, "GET", "/health"))
    const listed = await http(api.base, "GET", "/books")
    step("books-list", { status: listed.status, admitted: JSON.stringify(listed.json ?? "").includes(label) })
    step("upload-silence-audio", await uploadSilence(api.base))
    step("package-status-before", await http(api.base, "GET", `/books/${label}/package-adt/status`))
    // Export 1: no previous output exists yet; proves submission/task/progress/terminal.
    await exportOnce(api, booksDir, "export-1", { intervalMs: 1000, busyEvery: 0 })
    step("audio-in-bundle-1", audioInBundle(booksDir))
    await download(api, "download-1")
    // Export 2: previous output exists; one probe of each kind proves the
    // concurrent-read and busy-probe machinery. Timing is NOT evidence.
    await exportOnce(api, booksDir, "export-2", { intervalMs: 150, busyEvery: 4 })
    step("audio-in-bundle-2", audioInBundle(booksDir))
    await download(api, "download-2")
    step("package-status-after", await http(api.base, "GET", `/books/${label}/package-adt/status`))
    const stopped = await api.stop(); api = null
    step("api-stopped", stopped)
    // Freeze the post-smoke book (audio + a previous output) as the measurement snapshot.
    if (!fs.existsSync(SNAPSHOT_BOOKS)) {
      fs.cpSync(booksDir, SNAPSHOT_BOOKS, { recursive: true })
      step("snapshot-frozen", { to: SNAPSHOT_BOOKS, bookTree: treeDigest(path.join(SNAPSHOT_BOOKS, label)), adt: adtDigest(SNAPSHOT_BOOKS) })
    }
  } else {
    const iterIdx = rest.indexOf("--iterations")
    const iterations = iterIdx >= 0 ? Math.max(1, Math.min(5, Number(rest[iterIdx + 1]) || 3)) : 3
    record.iterations = iterations
    for (let i = 1; i <= iterations; i++) {
      const iterDir = path.join(outDir, `iter-${i}`)
      const booksDir = path.join(iterDir, "books")
      fs.cpSync(SNAPSHOT_BOOKS, booksDir, { recursive: true })
      step(`iter-${i}-snapshot-copied`, { bookTree: treeDigest(path.join(booksDir, label)), adt: adtDigest(booksDir) })
      api = await startApi({ runDir: iterDir, booksDir, port: port + i, logFile: path.join(iterDir, "api.log") })
      step(`iter-${i}-api-started`, { nodePid: api.nodePid, entry: api.entry, idleRssKb: api.rssKb() })
      // Warm the process the same way each time, then measure one export.
      for (const u of ["/health", "/books", `/books/${label}/tasks`, `/books/${label}/package-adt/status`]) await http(api.base, "GET", u)
      await exportOnce(api, booksDir, `iter-${i}-export`, { intervalMs: 250, busyEvery: 8 })
      await download(api, `iter-${i}-download`)
      const stopped = await api.stop(); api = null
      step(`iter-${i}-api-stopped`, stopped)
    }
  }
  record.outcome = "finished"
} catch (e) {
  record.outcome = "error"; record.error = String(e?.stack ?? e)
  console.error(e)
} finally {
  if (api) { try { step("api-stopped-after-error", await api.stop()) } catch {} }
  record.finishedAt = new Date().toISOString()
  save()
}
process.exit(record.outcome === "finished" ? 0 : 1)
