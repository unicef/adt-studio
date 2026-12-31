// #1204 Storyboard header fit: real-browser regression check.
//
//   node scripts/verification/storyboard-header-fit-1204/run.mjs <out-dir>
//
// Seeds two synthetic books into a fresh temp directory (seed.mjs), starts the actual API (tsx, no watch)
// and the actual Studio (Vite) from this checkout with a minimal env, drives headless Chromium (the
// Playwright already installed for packages/pipeline), then stops the two servers it started and removes the
// temp directory. Process ownership is by recorded identity only (process-owner.mjs): pid, start time and
// command are re-read before every signal, a reused pid is refused, and the API's descendants (including a
// Chromium it launches in its own session for screenshots) are recorded and verified gone. A cleanup that
// cannot verify every recorded identity gone fails the run (exit 2). No provider is configured or reachable: every non-127.0.0.1
// request is aborted, and any POST that could restore, render, run, retry or start an agent is aborted and
// recorded (none are expected; header controls are measured, never clicked).
//
// Exit 0 only if every check passes in every run; 1 if any check fails; 2 on a harness error.
// Requires `pnpm install` and `pnpm build`. Writes <out-dir>/result.json and header screenshots.
//
// Bounded scope: page p1 and p2 of a two-section synthetic book, English, Desktop preview active,
// 1280x720 (the desktop window's minWidth/minHeight) and 1440x900 (control), with and without an agent
// model. It does not prove fit for more section buttons, longer labels, other locales or the
// Windows/Linux window controls.
import fs from "node:fs"
import os from "node:os"
import net from "node:net"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { startOwned, refreshOwned, stopOwned } from "./process-owner.mjs"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, "../../..")
const [outArg] = process.argv.slice(2)
if (!outArg) { console.error("usage: run.mjs <out-dir>"); process.exit(2) }
const OUT = path.resolve(outArg)
if (fs.existsSync(OUT)) { console.error(`refusing: ${OUT} exists (use a fresh directory)`); process.exit(2) }
fs.mkdirSync(OUT, { recursive: true })
const { chromium } = createRequire(path.join(REPO, "packages/pipeline/package.json"))("playwright")

const BAR = "div.drag-region.h-10"
const REVERT = "Revert to last generated version"
const rec = { startedAt: new Date().toISOString(), runs: {}, semantics: {}, aborted: [], consoleErrors: [], processes: {} }
const save = () => fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify(rec, null, 2))

const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.unref(); s.on("error", reject); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)) }) })
const sleep = ms => new Promise(r => setTimeout(r, ms))

const owners = {}
// Paths in result.json are relative to the checkout / temp root.
const rel = text => String(text).split(REPO).join("<repo>").split(os.tmpdir()).join("<tmp>")
async function start(name, cwd, cmd, args, env) {
  rec.processes[name] = { cwd: path.relative(REPO, cwd), cmd: rel([path.basename(cmd), ...args].join(" ")) }
  const owner = await startOwned(name, cwd, cmd, args, env, path.join(OUT, `${name}.log`))
  owners[name] = owner
  rec.processes[name].leader = owner.leader && { ...owner.leader, command: rel(owner.leader.command) }
  return owner
}
let cleanedUp = null
let browser = null
function cleanup() {
  cleanedUp ??= (async () => {
    // The harness's own browser first (Playwright's own signal handlers are disabled at launch), then the servers.
    if (browser) { await browser.close().catch(e => { rec.browserCloseError = String(e?.message ?? e) }); rec.browserClosed = true }
    for (const name of ["studio", "api"]) {
      if (!owners[name]) continue
      const r = await stopOwned(owners[name])
      rec.processes[name].stop = JSON.parse(rel(JSON.stringify(r)))
      rec.processes[name].exit = owners[name].exit
    }
    fs.rmSync(tmp, { recursive: true, force: true })
    rec.tmpRemoved = !fs.existsSync(tmp)
  })()
  return cleanedUp
}
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, async () => { rec.interrupted = sig; await cleanup().catch(() => {}); save(); process.exit(130) })

// ---- geometry ------------------------------------------------------------------------------------
async function measure(page) {
  return page.evaluate((BAR) => {
    const bar = [...document.querySelectorAll(BAR)].find(b => [...b.querySelectorAll("button")].some(x => /^v\s*\d+/.test(x.textContent.trim())))
    if (!bar) return { error: "Storyboard bar not found" }
    const R = el => { const b = el.getBoundingClientRect(); return { x: +b.x.toFixed(2), y: +b.y.toFixed(2), w: +b.width.toFixed(2), h: +b.height.toFixed(2), right: +b.right.toFixed(2), bottom: +b.bottom.toFixed(2) } }
    const bs = getComputedStyle(bar), barRect = R(bar)
    // Content box: inside the bar's padding (on Windows/Linux the window controls sit after the children).
    const content = { left: barRect.x + parseFloat(bs.paddingLeft), right: barRect.right - parseFloat(bs.paddingRight) }
    const inBar = r => r.x >= content.left - 0.5 && r.right <= content.right + 0.5 && r.y >= barRect.y - 0.5 && r.bottom <= barRect.bottom + 0.5 && r.x >= -0.5 && r.right <= innerWidth + 0.5
    const name = el => (el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("placeholder") || el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80)
    const lh = el => { const st = getComputedStyle(el); const v = parseFloat(st.lineHeight); return Number.isFinite(v) ? v : parseFloat(st.fontSize) * 1.2 }
    const controls = [...bar.querySelectorAll("button, a[href], input, [tabindex]:not([tabindex='-1'])")].filter(el => el.getClientRects().length > 0).map(el => {
      const r = R(el)
      return { role: el.tagName === "A" ? "link" : el.tagName === "INPUT" ? "textbox" : "button", name: name(el), pressed: el.getAttribute("aria-pressed"),
        disabled: !!el.disabled || el.getAttribute("aria-disabled") === "true", rect: r, fullyVisible: inBar(r),
        clipped: el.tagName !== "INPUT" && el.scrollWidth > el.clientWidth + 1, cls: el.className?.toString?.() ?? "" }
    })
    const icon = bar.querySelector("div.rounded-full.w-6.h-6")
    const title = bar.querySelector("h2")
    const pageSpan = [...bar.querySelectorAll("span")].find(s => /^Page\s+\d+$/.test(s.textContent.trim()))
    // Wrap detection per text node: client rects grouped by top within half a line height.
    const wrapped = []
    const tw = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT)
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (!n.textContent.trim() || !n.parentElement || n.parentElement.getClientRects().length === 0) continue
      const rg = document.createRange(); rg.selectNodeContents(n)
      const tol = lh(n.parentElement) / 2, tops = []
      for (const b of rg.getClientRects()) if (b.width > 0.5 && b.height > 0.5 && !tops.some(t => Math.abs(t - b.top) < tol)) tops.push(b.top)
      if (tops.length > 1) wrapped.push({ text: n.textContent.trim().slice(0, 40), lines: tops.length })
    }
    const pageN = pageSpan ? { text: pageSpan.textContent.trim(), rect: R(pageSpan), lineHeight: lh(pageSpan), fullyVisible: inBar(R(pageSpan)) } : null
    const items = { icon: icon ? { rect: R(icon), fullyVisible: inBar(R(icon)) } : null, title: title ? { text: title.textContent.trim(), rect: R(title), fullyVisible: inBar(R(title)), clipped: title.scrollWidth > title.clientWidth + 1 } : null, pageN }
    const centres = [...controls.map(c => c.rect.y + c.rect.h / 2), ...(icon ? [items.icon.rect.y + items.icon.rect.h / 2] : []), ...(pageN ? [pageN.rect.y + pageN.rect.h / 2] : [])]
    return { bar: { rect: barRect, content, scroll: [bar.scrollWidth, bar.clientWidth] }, window: { w: innerWidth, docScrollW: document.documentElement.scrollWidth },
      controls, items, wrapped, centreSpread: +(Math.max(...centres) - Math.min(...centres)).toFixed(2), askAiWidth: controls.find(c => c.role === "textbox")?.rect.w ?? null }
  }, BAR)
}

function judge(m) {
  const c = {}, add = (k, ok, d) => { c[k] = { ok: !!ok, ...(d !== undefined && { detail: d }) } }
  const near = (a, b) => Math.abs(a - b) < 0.5
  add("bar height 40", near(m.bar.rect.h, 40), m.bar.rect.h)
  add("bar has no horizontal overflow", m.bar.scroll[0] <= m.bar.scroll[1], m.bar.scroll)
  add("document has no horizontal overflow", m.window.docScrollW <= m.window.w, m.window)
  add("no text node wraps", m.wrapped.length === 0, m.wrapped)
  add("Page N present on one line", m.items.pageN && m.items.pageN.rect.h <= m.items.pageN.lineHeight + 0.5, m.items.pageN)
  add("Page N inside the bar content box", m.items.pageN?.fullyVisible, m.items.pageN?.rect)
  add("stage icon 24x24 inside the bar content box", m.items.icon && near(m.items.icon.rect.w, 24) && near(m.items.icon.rect.h, 24) && m.items.icon.fullyVisible, m.items.icon)
  add("stage title inside the bar, not clipped", m.items.title?.fullyVisible && !m.items.title.clipped, m.items.title)
  const out = m.controls.filter(x => !x.fullyVisible).map(x => ({ name: x.name, rect: x.rect }))
  add("every control inside the bar content box and the viewport", out.length === 0, { contentBox: m.bar.content, out })
  const clipped = m.controls.filter(x => x.clipped).map(x => x.name)
  add("no control content clipped", clipped.length === 0, clipped)
  const sq = []
  for (const x of m.controls) {
    if (/\bw-7\b/.test(x.cls) && /\bh-7\b/.test(x.cls) && !(near(x.rect.w, 28) && near(x.rect.h, 28))) sq.push({ name: x.name, want: "28x28", rect: x.rect })
    if (/\bmin-w-\[20px\]/.test(x.cls) && (x.rect.w < 19.5 || !near(x.rect.h, 20))) sq.push({ name: x.name, want: ">=20 x 20", rect: x.rect })
    if (/\bh-6\b/.test(x.cls) && !near(x.rect.h, 24)) sq.push({ name: x.name, want: "h24", rect: x.rect })
  }
  add("fixed-size controls keep their declared box", sq.length === 0, sq)
  add("one shared vertical centre (+-1px)", m.centreSpread <= 1, m.centreSpread)
  add("Ask AI field at least its 100px minimum", m.askAiWidth === null || m.askAiWidth >= 99.5, m.askAiWidth)
  return c
}

async function storyboardBar(page) {
  const bar = page.locator(BAR).filter({ has: page.getByRole("button", { name: /^v\s*\d+/ }) })
  if (await bar.count() !== 1) throw new Error(`expected one Storyboard bar, got ${await bar.count()}`)
  return bar
}
async function focusAndTab(page, m, checks) {
  const bar = await storyboardBar(page)
  const live = []
  for (const h of await bar.locator("button, a[href], input, [tabindex]:not([tabindex='-1'])").elementHandles()) if (await h.evaluate(el => el.getClientRects().length > 0)) live.push(h)
  const enabled = m.controls.filter(x => !x.disabled)
  const focus = []
  for (let i = 0; i < live.length; i++) {
    if (m.controls[i]?.disabled) continue
    focus.push(await live[i].evaluate((el, BAR) => {
      el.focus()
      const b = el.getBoundingClientRect(), bar = el.closest(BAR), br = bar.getBoundingClientRect(), st = getComputedStyle(bar)
      return { focused: document.activeElement === el, visible: b.left >= br.left + parseFloat(st.paddingLeft) - 0.5 && b.right <= Math.min(innerWidth, br.right - parseFloat(st.paddingRight)) + 0.5 }
    }, BAR))
  }
  checks["every enabled control takes focus and is inside the bar when focused"] = { ok: focus.length === enabled.length && focus.every(f => f.focused && f.visible), detail: focus.map((f, i) => ({ name: enabled[i]?.name, ...f })).filter(f => !f.focused || !f.visible) }
  await live[m.controls.findIndex(x => !x.disabled)].evaluate(el => el.focus())
  const order = []
  for (let i = 0; i < enabled.length; i++) {
    order.push(await page.evaluate(() => { const el = document.activeElement; return (el?.getAttribute("aria-label") || el?.getAttribute("title") || el?.getAttribute("placeholder") || el?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80) }))
    await page.keyboard.press("Tab")
  }
  checks["Tab walks the enabled controls in DOM order"] = { ok: JSON.stringify(order) === JSON.stringify(enabled.map(x => x.name)), detail: { order } }
}
async function waitFrameText(page, text) {
  for (let i = 0; i < 60; i++) {
    for (const f of page.frames()) { try { if ((await f.locator("body").innerText({ timeout: 500 })).includes(text)) return } catch {} }
    await sleep(500)
  }
  throw new Error(`preview text not found: ${text}`)
}
const revertButtons = page => page.evaluate(label => [...document.querySelectorAll("button")].filter(b => b.textContent.trim() === label && b.offsetParent !== null)
  .map(b => ({ inPopover: !!b.closest("[data-radix-popper-content-wrapper]"), inBar: !!b.closest("div.drag-region.h-10") })), REVERT)

// ---- run -----------------------------------------------------------------------------------------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "adt-1204-header-"))
let failed = null
try {
  const node = process.execPath
  execFileSync(node, [path.join(HERE, "seed.mjs"), tmp], { stdio: ["ignore", fs.openSync(path.join(OUT, "seed.log"), "w"), "inherit"] })
  const api = await freePort(), web = await freePort()
  const PATH = `${path.dirname(node)}:/usr/bin:/bin:/usr/sbin:/sbin`
  // Interpreters are spawned directly (not the node_modules/.bin shell shims, which exec and change identity).
  await start("api", path.join(REPO, "apps/api"), node, [path.join(REPO, "node_modules/tsx/dist/cli.mjs"), "src/index.ts"], {
    PATH, PORT: String(api), PROJECT_ROOT: REPO, BOOKS_DIR: path.join(tmp, "books"), PROMPTS_DIR: path.join(tmp, "res/prompts"),
    CONFIG_PATH: path.join(tmp, "res/config.yaml"), CONFIG_FOLDER_PATH: path.join(tmp, "res/configfolder"),
    CLAUDE_AGENT_EXECUTABLE: path.join(tmp, "absent/claude"), CODEX_EXECUTABLE: path.join(tmp, "absent/codex") })
  await start("studio", path.join(REPO, "apps/studio"), node, [path.join(REPO, "apps/studio/node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", String(web), "--strictPort"], {
    PATH, API_PROXY_TARGET: `http://127.0.0.1:${api}` })
  save()
  let ready = false
  for (let i = 0; i < 120 && !ready; i++) {
    for (const [name, o] of Object.entries(owners)) if (o.exit) throw new Error(`${name} exited during startup: ${JSON.stringify(o.exit)} (see ${name}.log)`)
    try { ready = (await fetch(`http://127.0.0.1:${api}/api/books`)).ok && (await fetch(`http://127.0.0.1:${web}/`)).ok } catch {}
    if (!ready) await sleep(500)
  }
  if (!ready) throw new Error("API or Studio did not become ready in 60s (see api.log / studio.log)")
  for (const o of Object.values(owners)) refreshOwned(o)

  // Playwright's default SIGINT handler closes its browsers and calls process.exit(130), which would end the
  // process before the servers are stopped; the harness's own handler runs the full cleanup instead.
  browser = await chromium.launch({ headless: true, handleSIGINT: false, handleSIGTERM: false })
  rec.browser = { name: "chromium", version: browser.version() }
  for (const [book, agent] of [["topbar-book", false], ["topbar-agent-book", true]]) {
    for (const [vname, viewport] of [["1280x720", { width: 1280, height: 720 }], ["1440x900", { width: 1440, height: 900 }]]) {
      const page = await browser.newPage({ viewport })
      page.on("console", msg => { if (msg.type() === "error") rec.consoleErrors.push({ book, vname, text: msg.text().slice(0, 300) }) })
      await page.route("**/*", route => {
        const req = route.request(), url = new URL(req.url())
        if (url.hostname !== "127.0.0.1") { rec.aborted.push({ why: "external", url: url.origin }); return route.abort() }
        if (req.method() === "POST" && /\/(restore|re-render|rerender|stages\/run|run|retry|agent|agents|ai-edit|chat|generate)/.test(url.pathname)) { rec.aborted.push({ why: "guard", path: url.pathname }); return route.abort() }
        return route.continue()
      })
      for (const [pageId, version, text] of [["p1", 2, "Edited 1.1"], ["p2", 1, "Legacy 2.1"]]) {
        const key = `${agent ? "agent" : "no-agent"}@${vname}/${pageId}`
        const run = rec.runs[key] = { book, viewport, pageId }
        await page.goto(`http://127.0.0.1:${web}/books/${book}/storyboard/${pageId}`, { waitUntil: "domcontentloaded" })
        await page.locator(BAR).getByRole("button", { name: new RegExp(`^v\\s*${version}`) }).waitFor({ timeout: 30000 })
        await waitFrameText(page, text)
        await sleep(1500)
        run.m = await measure(page)
        if (run.m.error) throw new Error(`${key}: ${run.m.error}`)
        run.checks = judge(run.m)
        await focusAndTab(page, run.m, run.checks)
        run.inventory = run.m.controls.map(x => [x.role, x.name, x.disabled, x.pressed])
        run.askAiWidth = run.m.askAiWidth
        run.shot = `${key.replace(/[@/]/g, "_")}.png`
        await page.screenshot({ path: path.join(OUT, run.shot), clip: { x: 0, y: 0, width: viewport.width, height: 80 } })
        // Existing version-menu semantics (SPEC-0002 Storyboard amendment), unchanged by this fix.
        const bar = await storyboardBar(page)
        const before = JSON.stringify(run.inventory)
        run.checks["no Revert outside the version menu"] = { ok: (await revertButtons(page)).length === 0 }
        await bar.getByRole("button", { name: new RegExp(`^v\\s*${version}`) }).click()
        await page.getByText("Version history").first().waitFor()
        if (pageId === "p1") {
          await page.getByRole("button", { name: REVERT }).waitFor({ timeout: 15000 })
          const rv = await revertButtons(page)
          run.checks["p1: Revert only inside the version menu, enabled"] = { ok: rv.length === 1 && rv[0].inPopover && !rv[0].inBar && await page.getByRole("button", { name: REVERT }).isEnabled(), detail: rv }
        } else {
          await page.waitForResponse(r => r.url().includes("/pages/p2/storyboard-revert"), { timeout: 10000 }).catch(() => undefined)
          await sleep(1000)
          run.checks["p2: version menu has no Revert"] = { ok: (await page.getByRole("button", { name: REVERT }).count()) === 0 }
        }
        const open = await measure(page)
        run.checks["header controls unchanged while the version menu is open"] = { ok: JSON.stringify(open.controls.map(x => [x.role, x.name, x.disabled, x.pressed])) === before }
        await page.keyboard.press("Escape")
        await page.getByText("Version history").first().waitFor({ state: "hidden" })
        if (pageId === "p2") {
          const markers = await page.evaluate(() => [...document.querySelectorAll('[role="img"][aria-label="Edited manually"]')].map(m => m.closest("button")?.innerText.replace(/\s+/g, " ").trim().slice(0, 40)))
          run.checks["Edited manually markers only on page 1 rows"] = { ok: markers.length > 0 && markers.every(t => /pg 1\b/.test(t)), detail: markers }
        }
        run.failing = Object.entries(run.checks).filter(([, v]) => !v.ok).map(([k]) => k)
        save()
      }
      // Existing protection disclosure in the Storyboard Re-run dialog (opened, then cancelled).
      if (!agent && vname === "1280x720") {
        await page.goto(`http://127.0.0.1:${web}/books/${book}/storyboard/settings?tab=overview`, { waitUntil: "domcontentloaded" })
        const rerun = page.getByRole("button", { name: /^Re-run/ }).first()
        await rerun.waitFor({ timeout: 30000 })
        await rerun.click()
        const dialog = page.getByRole("dialog").first()
        await dialog.waitFor({ timeout: 15000 })
        await sleep(1000)
        const text = (await dialog.innerText()).replace(/\s+/g, " ")
        rec.semantics["Re-run dialog discloses pages made before edits were tracked"] = { ok: /made before edits were tracked/.test(text) }
        await dialog.getByRole("button", { name: "Cancel" }).click()
        await dialog.waitFor({ state: "hidden" })
      }
      await page.close()
    }
  }
  for (const a of ["no-agent", "agent"]) for (const p of ["p1", "p2"]) {
    rec.semantics[`${a}/${p}: same control inventory at 1280 and 1440`] = { ok: JSON.stringify(rec.runs[`${a}@1280x720/${p}`].inventory) === JSON.stringify(rec.runs[`${a}@1440x900/${p}`].inventory) }
  }
  rec.semantics["no request aborted, no console error"] = { ok: rec.aborted.length === 0 && rec.consoleErrors.length === 0, detail: { aborted: rec.aborted, consoleErrors: rec.consoleErrors } }
} catch (error) { failed = rel(error?.stack ?? error) } finally {
  if (browser) await browser.close().catch(() => {})
  await cleanup()
}
const cleanupOk = Object.values(rec.processes).every(p => p.stop?.ok) && rec.tmpRemoved
if (!cleanupOk && !failed) failed = "cleanup could not verify every recorded process gone (see processes in result.json)"
const failing = [...Object.entries(rec.runs).flatMap(([k, r]) => (r.failing ?? []).map(f => `${k}: ${f}`)), ...Object.entries(rec.semantics).filter(([, v]) => !v.ok).map(([k]) => k)]
rec.result = failed ? { error: failed } : failing.length ? { failed: failing } : { passed: true, runs: Object.keys(rec.runs).length, checks: Object.values(rec.runs).reduce((n, r) => n + Object.keys(r.checks).length, 0) + Object.keys(rec.semantics).length }
save()
console.log(JSON.stringify({ result: rec.result, askAi: Object.fromEntries(Object.entries(rec.runs).map(([k, r]) => [k, r.askAiWidth])), processes: Object.fromEntries(Object.entries(rec.processes).map(([k, p]) => [k, p.stop && { ok: p.stop.ok, recorded: p.stop.recorded.length, final: p.stop.final.map(f => f.state).join(","), actions: p.stop.decisions.map(d => d.action).join(",") }])) }, null, 1))
process.exit(rec.interrupted ? 130 : failed ? 2 : failing.length ? 1 : 0)
