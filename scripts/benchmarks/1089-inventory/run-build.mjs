// One process = one cold start; --repeat N reuses the process (warm JIT/module) with a NEW
// disposable fixture copy each iteration, so the package build cache can never be hit.
// Modes:
//   direct : packageAdtWeb() with the same options runPackaging() passes (no accessibility audit,
//            no prepareSectioningRun). Isolates the bundle build that 15fc0bd4 changes.
//   route  : POST /books/:label/package-adt on createPackageRoutes() without a task service
//            (synchronous production route incl. cache check, JSDOM+Chromium a11y audit).
// --count  : direct mode only, wraps storage in a counting Proxy. NEVER combine with timing claims.
// Usage: node run-build.mjs --wt <worktree> --template <booksDir> --work <scratchRoot> [--label syn1089]
//        [--mode direct|route] [--repeat 1] [--count] [--keep]
// cwd should be <worktree> (production resolves prompts/ and config/ relative to cwd/projectRoot).
// Measurement limits (documented, not changed):
//   wallMs     = performance.now() around the build/request only. Excludes node startup, module import,
//                fixture copy and cleanup. Cold-process total is only in the external `/usr/bin/time -l`
//                output written to the run's .err file by run-matched.sh; report it separately.
//   cpu*Ms     = process.cpuUsage() of THIS node process only.
//   maxRssMiB  = process.resourceUsage().maxRSS of THIS node process (process-lifetime peak, so warm
//                iterations inherit earlier peaks). Both exclude child processes: route mode's Chromium
//                (accessibility audit) CPU/RSS are NOT included.
//   route mode : whether the Chromium audit executed or silently fell back to JSDOM-only
//                (apps/api/src/routes/package.ts catch around runBrowserAccessibilityAssessment) is NOT
//                recorded by this harness. No claim of browser-audit execution may be made from it.
import fs from "node:fs"
import path from "node:path"
import { performance } from "node:perf_hooks"
import { arg, loadWorktree } from "./common.mjs"

const wt = path.resolve(arg("wt")); const template = path.resolve(arg("template")); const work = path.resolve(arg("work"))
const label = arg("label", "syn1089"); const mode = arg("mode", "direct"); const repeat = Number(arg("repeat", 1))
const count = arg("count", false) === true; const keep = arg("keep", false) === true
if (count && mode !== "direct") throw new Error("--count requires --mode direct")
const configPath = path.join(wt, "config.yaml"); const promptsDir = path.join(wt, "prompts"); const configDir = path.join(wt, "config")
const webAssetsDir = path.join(wt, "assets", "adt")
const W = await loadWorktree(wt)
fs.mkdirSync(work, { recursive: true })

function countingStorage(inner, counters) {
  const inInventory = () => (new Error().stack ?? "").includes("buildImageInventory")
  return new Proxy(inner, { get(target, prop, recv) {
    const v = Reflect.get(target, prop, recv)
    if (typeof v !== "function") return v
    return (...a) => {
      const key = String(prop)
      counters.calls[key] = (counters.calls[key] ?? 0) + 1
      if (key === "getLatestNodeData") counters.nodeReads[a[0]] = (counters.nodeReads[a[0]] ?? 0) + 1
      if (key === "getPages" || key === "getImageMeta" || key === "getLatestNodeData") {
        if (inInventory()) { counters.inventory[key] = (counters.inventory[key] ?? 0) + 1 }
      }
      return v.apply(target, a)
    }
  } })
}

if (count) Error.stackTraceLimit = 100
const results = []
for (let i = 0; i < repeat; i++) {
  const booksDir = path.join(work, `iter-${String(i + 1).padStart(2, "0")}`)
  if (fs.existsSync(booksDir)) throw new Error(`refusing to reuse ${booksDir}`)
  fs.mkdirSync(booksDir, { recursive: true })
  fs.cpSync(path.join(template, label), path.join(booksDir, label), { recursive: true })
  const bookDir = path.join(booksDir, label)
  const counters = { calls: {}, nodeReads: {}, inventory: {} }
  global.gc?.()
  const cpu0 = process.cpuUsage(); const t0 = performance.now()
  let status
  if (mode === "direct") {
    const raw = W.storage.createBookStorage(label, booksDir)
    const storage = count ? countingStorage(raw, counters) : raw
    try {
      const config = W.pipeline.loadBookConfig(label, booksDir, configPath)
      const meta = raw.getLatestNodeData("metadata", "book")?.data
      const language = W.pipeline.normalizeLocale(config.editing_language ?? meta?.language_code ?? "en")
      const outputLanguages = [...new Set([language, ...(config.output_languages ?? [])].map((c) => W.pipeline.normalizeLocale(c)))]
      const title = meta?.title ?? label
      const hash = W.pipeline.computePackagingInputHash({ storage, bookDir, label, language, outputLanguages, title, webAssetsDir,
        applyBodyBackground: config.apply_body_background, config, promptsDir, configDir })
      const r = await W.pipeline.packageAdtWeb(storage, { promptsDir, configDir, bookDir, label, language, outputLanguages, title, webAssetsDir,
        bundleVersion: hash.slice(0, 16), applyBodyBackground: config.apply_body_background, config, speechConfig: config.speech,
        fixedLayout: W.pipeline.isFixedLayoutBook(config), reflowableFont: config.reflowable_font, quizMatchBookStyle: config.quiz_generation?.match_book_style ?? true })
      status = { ok: true, warnings: r.warnings?.length ?? 0 }
    } finally { raw.close() }
  } else {
    const { createPackageRoutes } = await W.routes()
    const app = createPackageRoutes(booksDir, webAssetsDir, configPath, undefined, promptsDir)
    const res = await app.request(`/books/${label}/package-adt`, { method: "POST" })
    const body = await res.text()
    status = { ok: res.status === 200, http: res.status, body: body.slice(0, 300) }
  }
  const wallMs = performance.now() - t0; const cpu = process.cpuUsage(cpu0)
  const ru = process.resourceUsage()
  const htmlCount = fs.existsSync(path.join(bookDir, "adt")) ? fs.readdirSync(path.join(bookDir, "adt")).filter((f) => f.endsWith(".html")).length : 0
  results.push({ iteration: i + 1, mode, count, wallMs: Math.round(wallMs), cpuUserMs: Math.round(cpu.user / 1000), cpuSysMs: Math.round(cpu.system / 1000),
    maxRssMiB: Math.round(ru.maxRSS / 1024), heapUsedMiB: Math.round(process.memoryUsage().heapUsed / 2 ** 20), htmlCount, status, outputDir: path.join(bookDir, "adt"), ...(count ? { counters } : {}) })
  if (!keep && i < repeat - 1) fs.rmSync(booksDir, { recursive: true, force: true })
}
console.log(JSON.stringify({ worktree: wt, node: process.version, pid: process.pid, argv: process.argv.slice(2), results }, null, 1))
