/**
 * SPEC-0028 measurement: does a reader-only, per-element text scale reach the text of
 * packaged pages, and which pages start to scroll sideways?
 *
 * It opens every packaged page (`<book>/adt/pg*.html`) from disk (file://), applies the
 * pass the spec describes, and reports per book and in total:
 *   - the share of visible text drawn at the chosen multiple of its 100 % size, or at the cap;
 *   - the pages that scroll sideways at a size but not at 100 %, with and without the
 *     layout rules;
 *   - the time one pass takes.
 * The pass here is a prototype of the spec's rules, not the reader's code.
 *
 * Run from the repository root, after `pnpm install`:
 *   node scripts/probes/spec-0028-text-scale.mjs <books-dir> [--engine chromium|firefox|webkit]
 *     [--widths 1366,768,390,320] [--scales 1.25,1.5,1.75,2] [--json out.json] [--limit pages-per-book]
 * Read-only: it never writes into a book.
 */
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"

const tree = process.env.ADT_TREE ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const playwright = createRequire(path.join(tree, "packages/pipeline/package.json"))("playwright")

const args = process.argv.slice(2)
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1] }
const booksDir = args[0] && !args[0].startsWith("--") ? path.resolve(args[0]) : null
if (!booksDir) { console.error("usage: node scripts/probes/spec-0028-text-scale.mjs <books-dir> [options]"); process.exit(2) }
const engine = option("engine", "chromium")
const widths = option("widths", "1366,768,390,320").split(",").map(Number)
const scales = option("scales", "1.25,1.5,1.75,2").split(",").map(Number)
const limit = Number(option("limit", "0"))
const jsonOut = option("json", null)

/** Generic layout rules for wider text (#1212). Not part of SPEC-0028: measured to size a possible follow-up. */
const LAYOUT_RULES = `
html[data-text-size] #content fieldset { min-width: 0; }
html[data-text-size] #content :where(.flex, .inline-flex, .grid) > * { min-width: 0; overflow-wrap: break-word; }
html[data-text-size] #content :where(.flex, .inline-flex):has(> input, > select, > textarea, > label) { flex-wrap: wrap; }
html[data-text-size] #content :where(.whitespace-nowrap) { white-space: normal; }
html[data-text-size] #content :where(.shrink-0):not(img, svg, picture, video) { flex-shrink: 1; }
html[data-text-size] #content :where(input:not([type=checkbox], [type=radio]), select, textarea) { max-width: 100%; }
html[data-text-size] #content table { display: block; max-width: 100%; overflow-x: auto; }
`

/** Runs in the page. `action`: "measure" (the 100 % state), "apply" (the pass, once) or "check" (one size). */
function inPage({ action, scale, layoutRules }) {
  const CAP = innerWidth < 640 ? 48 : 72
  const root = document.documentElement
  const textParents = () => {
    const found = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node; (node = walker.nextNode()); ) {
      const length = node.textContent.trim().length
      const el = node.parentElement
      if (!length || !el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue
      if (!el.getClientRects().length || getComputedStyle(el).visibility === "hidden") continue
      found.push({ el, length, inContent: !!el.closest("#content"), inSvg: !!el.closest("svg") })
    }
    return found
  }
  const sideways = () => root.scrollWidth > innerWidth + 1
  if (action === "measure") {
    const texts = textParents()
    window.__base = new Map(texts.map((t) => [t.el, parseFloat(getComputedStyle(t.el).fontSize)]))
    return { sideways: sideways(), chars: texts.reduce((sum, t) => sum + t.length, 0) }
  }
  if (action === "apply") {
  // Measure settled sizes: the reader's buttons animate a change of size.
  const still = document.createElement("style")
  still.textContent = "*, *::before, *::after { transition: none !important; animation: none !important; }"
  document.head.append(still)
  // The pass: read every element's rendered size, then write the scaled size on it.
  const started = performance.now()
  const elements = [document.body, ...document.body.querySelectorAll("*")].filter((el) => !el.closest("svg, [data-text-scale-skip]") && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|BR|IMG|PICTURE|VIDEO|AUDIO|CANVAS|IFRAME)$/.test(el.tagName))
  const read = elements.map((el) => { const cs = getComputedStyle(el); return [parseFloat(cs.fontSize), parseFloat(cs.lineHeight)] })
  elements.forEach((el, i) => {
    const [size, lineHeight] = read[i]
    if (!(size > 0)) return
    el.style.setProperty("font-size", `min(calc(${size}px * var(--adt-text-scale, 1)), ${Math.max(size, CAP)}px)`, "important")
    if (lineHeight > 0) el.style.setProperty("line-height", String(lineHeight / size), "important")
  })
  return { passMs: performance.now() - started, elements: elements.length }
  }
  root.style.setProperty("--adt-text-scale", String(scale))
  root.setAttribute("data-text-size", String(Math.round(scale * 100)))
  document.getElementById("probe-layout")?.remove()
  if (layoutRules) { const style = document.createElement("style"); style.id = "probe-layout"; style.textContent = layoutRules; document.head.append(style) }
  const texts = textParents()
  const out = { chars: 0, scaled: 0, capped: 0, svg: 0, missed: 0, contentChars: 0, contentScaled: 0, sideways: false, missedSamples: [] }
  for (const t of texts) {
    out.chars += t.length
    if (t.inContent) out.contentChars += t.length
    const base = window.__base.get(t.el)
    const now = parseFloat(getComputedStyle(t.el).fontSize)
    const want = base === undefined ? NaN : Math.min(base * scale, Math.max(base, CAP))
    if (t.inSvg) out.svg += t.length
    else if (Math.abs(now - want) <= 0.01 * want + 0.05) { out.scaled += t.length; if (t.inContent) out.contentScaled += t.length; if (want < base * scale - 0.05) out.capped += t.length }
    else { out.missed += t.length; if (out.missedSamples.length < 3) out.missedSamples.push(`${t.el.tagName.toLowerCase()}.${String(t.el.className).slice(0, 40)} ${base}→${now}`) }
  }
  out.sideways = sideways()
  return out
}

const books = fs.readdirSync(booksDir)
  .filter((name) => fs.statSync(path.join(booksDir, name, "adt"), { throwIfNoEntry: false })?.isDirectory())
  .map((name) => {
    const entry = { name }
    const adt = path.join(booksDir, entry.name, "adt")
    const read = (file) => (fs.existsSync(path.join(adt, file)) ? fs.readFileSync(path.join(adt, file), "utf8").trim() : null)
    let pages = fs.readdirSync(adt).filter((file) => /^pg\d+.*\.html$/.test(file)).sort()
    if (limit > 0) pages = pages.slice(0, limit)
    return { label: entry.name, adt, pages, buildVersion: read(".build-version"), buildHash: read(".build-hash")?.slice(0, 12) ?? null }
  })
  .filter((book) => book.pages.length > 0)
if (books.length === 0) { console.error(`No packaged book (a folder with adt/pg*.html) under ${booksDir}`); process.exit(1) }

const browser = await playwright[engine].launch()
const key = (width, scale, rules) => `${width}|${scale}|${rules ? "rules" : "raw"}`
const total = { pages: 0, chars: 0, scaled: 0, capped: 0, svg: 0, missed: 0, passMs: 0, passes: 0, elements: 0, sidewaysAt100: Object.fromEntries(widths.map((w) => [w, 0])), sideways: {}, missedSamples: [] }
const perBook = []

async function measurePage(context, book, file, record) {
  const page = await context.newPage()
  try {
    await page.goto(`file://${path.join(book.adt, file)}`, { waitUntil: "load" })
    await page.waitForFunction(() => { const c = document.getElementById("content"); return !c || !c.classList.contains("opacity-0") }, null, { timeout: 4000 }).catch(() => {})
    await page.waitForTimeout(300)
    for (const width of widths) {
      // One load per width: the 100 % sizes depend on the viewport. The pass runs once;
      // after it a size is only a change of one variable.
      await page.setViewportSize({ width, height: 800 })
      await page.reload({ waitUntil: "load" })
      await page.waitForFunction(() => { const c = document.getElementById("content"); return !c || !c.classList.contains("opacity-0") }, null, { timeout: 4000 }).catch(() => {})
      const base = await page.evaluate(inPage, { action: "measure" })
      const pass = await page.evaluate(inPage, { action: "apply" })
      for (const rules of [false, true]) {
        for (const scale of scales) {
          const result = await page.evaluate(inPage, { action: "check", scale, layoutRules: rules ? LAYOUT_RULES : null })
          record(width, scale, rules, base, { ...result, ...(scale === scales[0] ? pass : {}) }, file)
        }
      }
    }
  } finally {
    await page.close()
  }
}

for (const book of books) {
  const context = await browser.newContext({ viewport: { width: widths[0], height: 800 } })
  const stats = { label: book.label, pages: book.pages.length, buildVersion: book.buildVersion, buildHash: book.buildHash, chars: 0, scaled: 0, missed: 0, svg: 0, sideways: {} }
  const record = (width, scale, rules, base, result, file) => {
    const k = key(width, scale, rules)
    if (!rules) {
      total.chars += result.chars; total.scaled += result.scaled; total.capped += result.capped; total.svg += result.svg; total.missed += result.missed
      if (result.passMs !== undefined) { total.passMs += result.passMs; total.passes += 1; total.elements += result.elements }
      stats.chars += result.chars; stats.scaled += result.scaled; stats.missed += result.missed; stats.svg += result.svg
      for (const sample of result.missedSamples) if (total.missedSamples.length < 12) total.missedSamples.push(`${book.label}/${file} @${width} ×${scale}: ${sample}`)
      if (scale === scales[0] && base.sideways) total.sidewaysAt100[width] += 1
    }
    if (result.sideways && !base.sideways) { total.sideways[k] = (total.sideways[k] ?? 0) + 1; (stats.sideways[k] ??= []).push(file) }
  }
  const queue = [...book.pages]
  await Promise.all(Array.from({ length: 4 }, async () => { for (let file; (file = queue.shift()); ) await measurePage(context, book, file, record) }))
  await context.close()
  total.pages += book.pages.length
  perBook.push(stats)
  console.log(`${book.label}: ${book.pages.length} pages, build ${book.buildVersion ?? "?"} ${book.buildHash ?? ""}, text at its multiple or the cap ${(100 * stats.scaled / Math.max(1, stats.chars)).toFixed(2)} %, inside SVG ${(100 * stats.svg / Math.max(1, stats.chars)).toFixed(2)} %, missed ${(100 * stats.missed / Math.max(1, stats.chars)).toFixed(2)} %`)
}
await browser.close()

console.log(`\n${engine}, file://, ${books.length} books, ${total.pages} pages`)
console.log(`text at its multiple or the cap: ${(100 * total.scaled / total.chars).toFixed(2)} % (of which capped ${(100 * total.capped / total.chars).toFixed(2)} %), inside SVG ${(100 * total.svg / total.chars).toFixed(2)} %, missed ${(100 * total.missed / total.chars).toFixed(2)} %`)
console.log(`one pass: ${(total.passMs / total.passes).toFixed(1)} ms on average over ${Math.round(total.elements / total.passes)} elements`)
console.log(`\npages that scroll sideways at a size but not at 100 % (raw / with the layout rules):`)
console.log(`width   at 100 %   ${scales.map((s) => `${Math.round(s * 100)} %`.padEnd(12)).join("")}`)
for (const width of widths) {
  console.log(`${String(width).padEnd(8)}${String(total.sidewaysAt100[width]).padEnd(11)}${scales.map((s) => `${total.sideways[key(width, s, false)] ?? 0} / ${total.sideways[key(width, s, true)] ?? 0}`.padEnd(12)).join("")}`)
}
if (total.missedSamples.length) console.log(`\nmissed text, samples:\n  ${total.missedSamples.join("\n  ")}`)
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ engine, widths, scales, total, perBook }, null, 2))
