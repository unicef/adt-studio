/**
 * SPEC-0028 measurement: does a reader-only, per-element text scale reach the text of
 * packaged pages, and does every page keep its width, so it only grows downward?
 *
 * It opens every page a packaged book lists (`<book>/adt/content/pages.json`: content pages,
 * quiz pages, an `index.html` page) from disk (file://), names what it leaves out, applies the
 * pass the spec describes, and reports per book and in total:
 *   - the share of visible text drawn at the chosen multiple of its 100 % size, or at the cap;
 *   - the pages that are wider at a size than at 100 % (they would scroll sideways), without
 *     and with the fit step, and what the fit step had to do;
 *   - the pages where a box that hides its overflow cuts text off at a size and not at 100 %;
 *   - the time one pass takes.
 * The pass here is a prototype of the spec's rules, not the reader's code.
 *
 * Run from the repository root, after `pnpm install`:
 *   node scripts/probes/spec-0028-text-scale.mjs <books-dir> [--engine chromium|firefox|webkit]
 *     [--widths 1366,768,390,320] [--scales 1.25,1.5,1.75,2] [--json out.json] [--limit pages-per-book]
 * Read-only: it never writes into a book.
 *
 * In `--reader` mode it also reports the pages where text is drawn over other text at a size
 * and not at 100 % (AC-19): two text nodes of the page content count when a line of one
 * covers at least a fifth of a line of the other.
 *
 * With `--reader` nothing is injected: the pages are loaded with the reader they ship, once
 * at 100 % and once per size (the size is put in the reader's own storage), and the two
 * states are compared. Use it on books exported with a reader that has the setting.
 *   node scripts/probes/spec-0028-text-scale.mjs <books-dir> --reader [--url http://host/base/]
 *     [--workers 4] [--pages list.txt] [--settle 350] (other options as above)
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
const readerMode = args.includes("--reader")
const baseUrl = option("url", null)
const workers = Number(option("workers", "4"))
// --pages <file>: measure only the pages the file lists, one "<book>/<page>.html" a line.
const onlyPages = option("pages", null) ? new Set(fs.readFileSync(option("pages", null), "utf8").split("\n").map((line) => line.trim()).filter(Boolean)) : null
// --settle <ms>: how long reader mode waits after a load before it reads the page.
const settleMs = Number(option("settle", "350"))

/**
 * Runs in the page. `action`: "measure" (the 100 % state), "apply" (the pass, once) or
 * "check" (one size). `fit` adds the fit step: the writes that keep a page as wide as it
 * is at 100 %, so larger text makes it longer and never wider.
 */
function inPage({ action, scale, fit }) {
  const CAP = innerWidth < 640 ? 48 : 72
  const root = document.documentElement
  const content = document.getElementById("content")
  const textNodes = () => {
    const found = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node; (node = walker.nextNode()); ) {
      const length = node.textContent.trim().length
      const el = node.parentElement
      if (!length || !el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue
      if (!el.getClientRects().length || getComputedStyle(el).visibility === "hidden") continue
      found.push({ node, el, length, inContent: !!el.closest("#content"), inSvg: !!el.closest("svg") })
    }
    return found
  }
  /** True when a box that hides its overflow cuts this text off. */
  const cutOff = (t) => {
    const range = document.createRange(); range.selectNodeContents(t.node)
    const box = range.getBoundingClientRect()
    if (box.width === 0) return false
    for (let a = t.el; a && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a)
      const hidesX = /hidden|clip/.test(cs.overflowX), hidesY = /hidden|clip/.test(cs.overflowY)
      if (!hidesX && !hidesY) continue
      const r = a.getBoundingClientRect()
      if ((hidesX && (box.right > r.right + 2 || box.left < r.left - 2)) || (hidesY && (box.bottom > r.bottom + 2 || box.top < r.top - 2))) return true
    }
    return false
  }
  const pageWidth = () => root.scrollWidth
  if (action === "measure") {
    const texts = textNodes()
    window.__base = new Map(texts.map((t) => [t.el, parseFloat(getComputedStyle(t.el).fontSize)]))
    window.__baseWidth = pageWidth()
    window.__baseCut = new Set(texts.filter(cutOff).map((t) => t.node))
    return { sideways: pageWidth() > innerWidth + 1, chars: texts.reduce((sum, t) => sum + t.length, 0) }
  }
  if (action === "apply") {
    // Measure settled sizes: the reader's buttons animate a change of size.
    const still = document.createElement("style")
    still.textContent = "*, *::before, *::after { transition: none !important; animation: none !important; }"
    document.head.append(still)
    const started = performance.now()
    // The properties that only slant or turn a box in the plane; none when its transform also hides, moves or flips it.
    const slant = (transform, rotate, scale) => {
      const found = []
      if (transform !== "none") {
        const m = transform.match(/^matrix\(([^)]+)\)$/)?.[1].split(",").map(Number)
        if (!m || Math.abs(m[4]) > 0.01 || Math.abs(m[5]) > 0.01 || Math.abs(m[0] * m[3] - m[1] * m[2]) < 1e-6) return []
        // A slant or a turn alone keeps the box's size; one that also resizes it is left out.
        const near = (value, target) => Math.abs(value - target) < 1e-3
        if (!near(m[1], 0) || !near(m[2], 0)) {
          if (!near(m[0] * m[3] - m[1] * m[2], 1)) return []
          if (!near(m[0] * m[0] + m[1] * m[1], 1) && !(near(m[0], 1) && near(m[3], 1))) return []
          found.push("transform")
        }
      }
      if (rotate !== "none") {
        if (!/^-?[\d.]+(e-?\d+)?(deg|grad|rad|turn)$/.test(rotate.trim())) return []
        found.push("rotate")
      }
      if (scale !== "none" && scale.trim().split(/\s+/).some((part) => !(Math.abs(parseFloat(part)) > 0))) return []
      return found
    }
    const elements = [document.body, ...document.body.querySelectorAll("*")].filter((el) => !el.closest("svg, [data-text-scale-skip]") && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|BR|IMG|PICTURE|VIDEO|AUDIO|CANVAS|IFRAME)$/.test(el.tagName))
    // Read everything first, then write: one layout.
    const read = elements.map((el) => {
      const cs = getComputedStyle(el)
      const inContent = !!content && content !== el && content.contains(el)
      return {
        size: parseFloat(cs.fontSize), lineHeight: parseFloat(cs.lineHeight), inContent,
        item: inContent && /flex|grid/.test(getComputedStyle(el.parentElement).display),
        minWidth: cs.minWidth, maxWidth: cs.maxWidth, whiteSpace: cs.whiteSpace, position: cs.position, display: cs.display, shrink: cs.flexShrink, vertical: /^(vertical|sideways)/.test(cs.writingMode),
        margins: parseFloat(cs.marginLeft) + parseFloat(cs.marginRight), hides: /hidden|clip/.test(cs.overflowY),
        tilted: cs.transform !== "none" || (cs.rotate ?? "none") !== "none" || (cs.scale ?? "none") !== "none",
        slant: slant(cs.transform, cs.rotate ?? "none", cs.scale ?? "none"),
      }
    })
    window.__tilted = []
    window.__slanted = []
    window.__hiders = []
    elements.forEach((el, i) => {
      const r = read[i]
      if (!(r.size > 0)) return
      // The size: each element carries its own.
      el.style.setProperty("font-size", `min(calc(${r.size}px * var(--adt-text-scale, 1)), ${Math.max(r.size, CAP)}px)`, "important")
      if (r.lineHeight > 0) el.style.setProperty("line-height", String(r.lineHeight / r.size), "important")
      if (!fit || !r.inContent) return
      // The fit step: a box may get narrower than its text, never wider than its container.
      const control = /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !/^(checkbox|radio)$/.test(el.type)
      const text = el.textContent.trim()
      const unwrappable = r.item && text !== "" && (r.vertical || (!/\s/.test(text) && Array.from(text).length <= 4))
      if (r.item && r.minWidth === "auto") { if (!unwrappable) el.style.setProperty("min-width", "0", "important") }
      else if (r.minWidth.endsWith("px") && parseFloat(r.minWidth) > 0) el.style.setProperty("min-width", `min(${r.minWidth}, 100%)`, "important")
      const room = r.margins > 0 ? `calc(100% - ${r.margins}px)` : "100%"
      if (r.item || control || el.tagName === "TABLE" || /^inline-(block|flex|grid)$/.test(r.display)) el.style.setProperty("max-width", r.maxWidth === "none" ? room : `min(${r.maxWidth}, ${room})`, "important")
      if (r.whiteSpace === "nowrap" && r.position !== "absolute") el.style.setProperty("white-space", "normal", "important")
      if (r.item && r.shrink === "0" && text && !unwrappable) el.style.setProperty("flex-shrink", "1", "important")
      if (r.tilted) window.__tilted.push(el)
      if (r.slant.length) window.__slanted.push([el, r.slant])
      if (r.hides && el.scrollHeight <= el.clientHeight + 2) window.__hiders.push([el, el.getBoundingClientRect().height])
    })
    if (fit) {
      const style = document.createElement("style")
      style.textContent = "html[data-text-size] #content { overflow-wrap: anywhere; } html[data-text-size] #content :where(fieldset, th, td) { min-width: 0; }"
      document.head.append(style)
    }
    return { passMs: performance.now() - started, elements: elements.length }
  }
  const setScale = (value) => { root.style.setProperty("--adt-text-scale", String(value)); root.setAttribute("data-text-size", String(Math.round(value * 100))) }
  const wider = () => pageWidth() > Math.max(innerWidth, window.__baseWidth) + 1
  setScale(scale)
  const out = { chars: 0, scaled: 0, capped: 0, svg: 0, missed: 0, cut: 0, wider: false, straightened: 0, grown: 0, steppedDown: false, missedSamples: [], cutSamples: [] }
  if (fit) {
    // A box that hides its overflow and is now too short for its content grows downward.
    for (const [el, height] of window.__hiders) {
      if (el.style.getPropertyValue("max-height") === "none" || el.scrollHeight <= el.clientHeight + 2) continue
      el.style.setProperty("height", "auto", "important")
      el.style.setProperty("max-height", "none", "important")
      el.style.setProperty("min-height", `${height}px`, "important")
      if (el.scrollHeight > el.clientHeight + 2) el.style.setProperty("min-height", `${el.scrollHeight}px`, "important")
      window.__grown = (window.__grown ?? 0) + 1
    }
  }
  if (fit && wider()) {
    // A tilted box that no longer fits is drawn straight.
    for (const el of window.__tilted) {
      const box = el.getBoundingClientRect()
      if (el.style.getPropertyValue("rotate") === "none" || (box.left >= -1 && box.right <= innerWidth + 1)) continue
      for (const property of ["transform", "rotate", "scale"]) el.style.setProperty(property, "none", "important")
      window.__straightened = (window.__straightened ?? 0) + 1
    }
    // Still wider: the boxes that are only slanted or turned in the plane, and draw something, lose that
    // too, kept only when that makes the page fit. A transform that hides, moves or resizes a box stays.
    if (wider()) {
      const tried = window.__slanted.filter(([el]) => {
        const box = el.getBoundingClientRect()
        return el.style.getPropertyValue("transform") !== "none" && box.width >= 1 && box.height >= 1
      })
      const before = tried.map(([el, properties]) => properties.map((property) => [property, el.style.getPropertyValue(property), el.style.getPropertyPriority(property)]))
      for (const [el, properties] of tried) for (const property of properties) el.style.setProperty(property, "none", "important")
      if (tried.length && !wider()) window.__straightened = (window.__straightened ?? 0) + tried.length
      else tried.forEach(([el], i) => { for (const [property, value, priority] of before[i]) { if (value) el.style.setProperty(property, value, priority); else el.style.removeProperty(property) } })
    }
    // Last resort: the next smaller size, until the page fits. Reported, then undone for the check below.
    let used = scale
    while (wider() && used > 1) { used -= 0.25; setScale(used) }
    out.steppedDown = used !== scale
    setScale(scale)
  }
  for (const t of textNodes()) {
    out.chars += t.length
    const base = window.__base.get(t.el)
    const now = parseFloat(getComputedStyle(t.el).fontSize)
    const want = base === undefined ? NaN : Math.min(base * scale, Math.max(base, CAP))
    if (t.inSvg) out.svg += t.length
    else if (Math.abs(now - want) <= 0.01 * want + 0.05) { out.scaled += t.length; if (want < base * scale - 0.05) out.capped += t.length }
    else { out.missed += t.length; if (out.missedSamples.length < 3) out.missedSamples.push(`${t.el.tagName.toLowerCase()}.${String(t.el.className).slice(0, 40)} ${base}→${now}`) }
    if (t.inContent && !t.inSvg && !window.__baseCut.has(t.node) && cutOff(t)) { out.cut += t.length; if (out.cutSamples.length < 2) out.cutSamples.push(`${t.el.tagName.toLowerCase()}.${String(t.el.className).slice(0, 50)} "${t.node.textContent.trim().slice(0, 30)}"`) }
  }
  out.wider = wider()
  out.straightened = window.__straightened ?? 0
  out.grown = window.__grown ?? 0
  return out
}

/**
 * The pages of a book are the ones it lists in `adt/content/pages.json`: content pages,
 * quiz pages and, in some books, `index.html`. Everything left out is reported.
 */
const notMeasured = []
const books = fs.readdirSync(booksDir)
  .filter((name) => fs.statSync(path.join(booksDir, name, "adt"), { throwIfNoEntry: false })?.isDirectory())
  .map((name) => {
    const adt = path.join(booksDir, name, "adt")
    const read = (file) => (fs.existsSync(path.join(adt, file)) ? fs.readFileSync(path.join(adt, file), "utf8").trim() : null)
    let listed
    try {
      listed = [...new Set(JSON.parse(read("content/pages.json")).map((entry) => entry.href).filter((href) => typeof href === "string"))]
    } catch {
      notMeasured.push(`${name}: no readable adt/content/pages.json, the book is not measured`)
      return null
    }
    let pages = listed.filter((file) => fs.existsSync(path.join(adt, file)))
    for (const file of listed) if (!pages.includes(file)) notMeasured.push(`${name}/${file}: listed in pages.json, file missing`)
    for (const file of fs.readdirSync(adt).filter((file) => file.endsWith(".html") && !listed.includes(file)).sort()) notMeasured.push(`${name}/${file}: not listed in pages.json (the book does not show it as a page)`)
    if (onlyPages) pages = pages.filter((file) => onlyPages.has(`${name}/${file}`))
    if (limit > 0 && pages.length > limit) {
      notMeasured.push(`${name}: ${pages.length - limit} of ${pages.length} listed pages left out by --limit ${limit}`)
      pages = pages.slice(0, limit)
    }
    const kinds = { content: pages.filter((file) => /^pg\d/.test(file)).length, quiz: pages.filter((file) => /^qz\d/.test(file)).length }
    kinds.other = pages.length - kinds.content - kinds.quiz
    return { label: name, adt, pages, kinds, buildVersion: read(".build-version"), buildHash: read(".build-hash")?.slice(0, 12) ?? null }
  })
  .filter((book) => book && book.pages.length > 0)
if (books.length === 0) { console.error(`No packaged book (a folder with adt/content/pages.json and its pages) under ${booksDir}`); for (const line of notMeasured) console.error(`  ${line}`); process.exit(1) }

/** Runs in the page, reader mode: what is drawn now, keyed so two loads can be compared. */
function readerSnapshot() {
  const root = document.documentElement
  const keyOf = (node) => { const parts = []; for (let n = node; n && n !== document.body; n = n.parentNode) parts.push(Array.prototype.indexOf.call(n.parentNode.childNodes, n)); return parts.reverse().join(".") }
  const cutOff = (node, el) => {
    const range = document.createRange(); range.selectNodeContents(node)
    const box = range.getBoundingClientRect()
    if (box.width === 0) return false
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a)
      const hidesX = /hidden|clip/.test(cs.overflowX), hidesY = /hidden|clip/.test(cs.overflowY)
      if (!hidesX && !hidesY) continue
      const r = a.getBoundingClientRect()
      if ((hidesX && (box.right > r.right + 2 || box.left < r.left - 2)) || (hidesY && (box.bottom > r.bottom + 2 || box.top < r.top - 2))) return true
    }
    return false
  }
  const texts = []
  // The drawn line boxes of each text node of the page content, for the overlap check (AC-19).
  const lines = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node; (node = walker.nextNode()); ) {
    const length = node.textContent.trim().length
    const el = node.parentElement
    if (!length || !el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue
    const cs = getComputedStyle(el)
    if (!el.getClientRects().length || cs.visibility === "hidden") continue
    const inContent = !!el.closest("#content")
    if (inContent && !el.closest("svg") && !el.closest("[data-text-scale-skip]") && Number(cs.opacity) !== 0) {
      const range = document.createRange(); range.selectNodeContents(node)
      const what = `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} "${node.textContent.trim().slice(0, 24)}"`
      const nodeKey = keyOf(node)
      // Only the part of a line that is drawn counts: a box that clips its content (hidden overflow, a
      // clip path) hides the rest. Text kept for screen readers alone sits in a clipped 1 px box and is
      // not drawn at all.
      const clips = []
      for (let box = el; box && box !== document.body; box = box.parentElement) {
        const style = getComputedStyle(box)
        if (style.display !== "inline" && (style.overflowX !== "visible" || style.overflowY !== "visible" || style.clipPath !== "none")) clips.push(box.getBoundingClientRect())
      }
      for (const r of range.getClientRects()) {
        let left = r.left, right = r.right, top = r.top, bottom = r.bottom
        for (const c of clips) { left = Math.max(left, c.left); right = Math.min(right, c.right); top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom) }
        if (right - left > 1 && bottom - top > 1) lines.push({ key: nodeKey, what, left, right, top, bottom })
      }
    }
    texts.push({ key: keyOf(node), length, size: parseFloat(cs.fontSize), lineHeight: cs.lineHeight, inContent, inSvg: !!el.closest("svg"), skip: !!el.closest("[data-text-scale-skip]"), cut: inContent && cutOff(node, el), what: `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} "${node.textContent.trim().slice(0, 24)}"` })
  }
  // Two text nodes overlap when a line of one covers at least a fifth of a line of the other
  // (of the smaller of the two boxes). Lines of one node are not compared with each other:
  // a tight line height makes them touch at every size.
  const overlaps = new Map()
  lines.sort((a, b) => a.top - b.top)
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i]
    for (let j = i + 1; j < lines.length && lines[j].top < a.bottom; j++) {
      const b = lines[j]
      if (a.key === b.key) continue
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (w <= 2 || h <= 2) continue
      const smaller = Math.min((a.right - a.left) * (a.bottom - a.top), (b.right - b.left) * (b.bottom - b.top))
      if (w * h < 0.2 * smaller) continue
      const pair = a.key < b.key ? `${a.key}|${b.key}` : `${b.key}|${a.key}`
      if (!overlaps.has(pair)) overlaps.set(pair, `${a.what} over ${b.what}`)
    }
  }
  const inline = (property, value) => [...document.querySelectorAll("#content [style]")].filter((el) => el.style.getPropertyValue(property) === value && el.style.getPropertyPriority(property) === "important").length
  return {
    texts,
    overlaps: [...overlaps].slice(0, 500),
    images: [...document.querySelectorAll("#content img")].map((img) => { const r = img.getBoundingClientRect(); return [keyOf(img), Math.round(r.width), Math.round(r.height)] }),
    pageWidth: root.scrollWidth, viewport: innerWidth,
    attr: root.getAttribute("data-text-size"), scale: root.style.getPropertyValue("--adt-text-scale"),
    styleElements: document.querySelectorAll("style[data-adt-text-scale]").length,
    declarations: [...document.querySelectorAll("[style]")].filter((el) => /--adt-text-scale/.test(el.getAttribute("style"))).length,
    straightened: inline("rotate", "none"), grown: inline("max-height", "none"), ownLine: inline("flex-basis", "100%"),
    // The pass never makes an item with nothing to wrap shrinkable; only the measured correction does (AC-27).
    shrunk: [...document.querySelectorAll("#content [style]")].filter((el) => { const text = el.textContent.trim(); return /^0(px)?$/.test(el.style.getPropertyValue("min-width")) && text !== "" && !/\s/.test(text) && Array.from(text).length <= 4 && /flex|grid/.test(getComputedStyle(el.parentElement).display) }).length,
    // The reader keeps only its last pass; the observer below saw each one as it was recorded.
    // The first of a load is the pass at boot (AC-23); a later one follows a font that arrived.
    passMs: (window.__adtPasses ?? [])[0] ?? Math.max(0, ...performance.getEntriesByName("adt-text-scale:page").map((entry) => entry.duration)),
    laterPassMs: Math.max(0, ...(window.__adtPasses ?? []).slice(1)),
    laterPasses: Math.max(0, (window.__adtPasses ?? []).length - 1),
    laterPassesMs: (window.__adtPasses ?? []).slice(1),
    elements: document.body.querySelectorAll("*").length,
  }
}

const browser = await playwright[engine].launch()
const key = (width, scale, fit) => `${width}|${scale}|${fit ? "fit" : "raw"}`
const count = () => ({ wider: {}, straightened: {}, grown: {}, ownLine: {}, shrunk: {}, steppedDown: {}, cutPages: {}, cutChars: {}, overlapPages: {}, overlapPairs: {} })
const total = { pages: 0, fixture: { pages: 0, lineHeight: 0, relative: 0, samples: [] }, chars: 0, scaled: 0, capped: 0, svg: 0, missed: 0, passMs: 0, passes: 0, maxPassMs: 0, laterPasses: 0, maxLaterPassMs: 0, bootPasses: {}, elements: 0, sidewaysAt100: Object.fromEntries(widths.map((w) => [w, 0])), ...count(), missedSamples: [], cutSamples: [], overlapSamples: [], overlapList: [], widerSamples: [], steppedSamples: [], unmatched: 0, imagePages: 0, imageSamples: [], leftAt100: [], correctionSamples: [] }
const perBook = []
const ready = (page) => page.waitForFunction(() => { const c = document.getElementById("content"); return !c || !c.classList.contains("opacity-0") }, null, { timeout: 4000 }).catch(() => {})

async function measurePage(context, book, file, record) {
  const page = await context.newPage()
  try {
    await page.goto(`file://${path.join(book.adt, file)}`, { waitUntil: "load" })
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 })
      // One load per width and mode: the 100 % sizes depend on the viewport. The pass runs
      // once; after it a size is a change of one variable (plus the fit check).
      for (const fit of [false, true]) {
        await page.reload({ waitUntil: "load" })
        await ready(page)
        await page.waitForTimeout(150)
        const base = await page.evaluate(inPage, { action: "measure" })
        const pass = await page.evaluate(inPage, { action: "apply", fit })
        for (const scale of scales) {
          const result = await page.evaluate(inPage, { action: "check", scale, fit })
          record(width, scale, fit, base, { ...result, ...(scale === scales[0] ? pass : {}) }, file)
        }
      }
    }
  } finally {
    await page.close()
  }
}

/**
 * Runs in the page, reader mode, at a size above 100: two things only a browser shows.
 * AC-24: a child added after the pass inherits an absolute line height as a child that was
 * there before it does. AC-25: lengths in a font-relative unit follow their element's text.
 */
async function readerFixture() {
  const content = document.getElementById("content")
  if (!content) return null
  const settle = () => new Promise((resolve) => setTimeout(resolve, 60))
  const host = document.createElement("div")
  host.innerHTML = `<div style="font-size:20px;line-height:30px;margin-left:2em;padding-left:1em;transition:none"><span style="font-size:10px">first</span><img alt="" style="width:3em;height:1em;max-width:none" src="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAACADs="></div>`
  content.append(host)
  await settle()
  const parent = host.firstElementChild
  const late = document.createElement("span")
  late.style.fontSize = "10px"
  late.textContent = "late"
  parent.append(late)
  await settle()
  const px = (el, property) => parseFloat(getComputedStyle(el).getPropertyValue(property))
  const text = (el) => ({ size: px(el, "font-size"), lineHeight: px(el, "line-height") })
  const out = {
    used: Number(document.documentElement.style.getPropertyValue("--adt-text-scale") || "1"),
    first: text(parent.querySelector("span")), late: text(late),
    marginLeft: px(parent, "margin-left"), paddingLeft: px(parent, "padding-left"), imageWidth: parent.querySelector("img").getBoundingClientRect().width,
  }
  host.remove()
  await settle()
  return out
}

/** Reader mode: one load at 100 %, one per size, per width; compares the two states. */
async function measurePageWithReader(context, book, file, record) {
  const page = await context.newPage()
  await page.addInitScript(() => {
    window.__adtPasses = []
    try {
      new PerformanceObserver((list) => { for (const entry of list.getEntries()) if (entry.name === "adt-text-scale:page") window.__adtPasses.push(entry.duration) }).observe({ entryTypes: ["measure"] })
    } catch { /* no observer: the snapshot falls back to the last pass */ }
  })
  const target = baseUrl ? new URL(`${book.label}/adt/${file}`, baseUrl).href : `file://${path.join(book.adt, file)}`
  const load = async (size) => {
    await page.evaluate((value) => { if (value === 100) localStorage.removeItem("textSize"); else localStorage.setItem("textSize", String(value)) }, size)
    await page.reload({ waitUntil: "load" })
    await ready(page)
    await page.waitForTimeout(settleMs)
    return page.evaluate(readerSnapshot)
  }
  try {
    await page.goto(target, { waitUntil: "load" })
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 })
      const base = await load(100)
      const baseText = new Map(base.texts.map((t) => [t.key, t]))
      const baseImages = new Map(base.images.map(([key, w, h]) => [key, `${w}x${h}`]))
      const baseOverlaps = new Set(base.overlaps.map(([pair]) => pair))
      const cap = width < 640 ? 48 : 72
      for (const scale of scales) {
        const now = await load(Math.round(scale * 100))
        const used = Number(now.scale || "1")
        const out = { chars: 0, scaled: 0, capped: 0, svg: 0, missed: 0, cut: 0, unmatched: 0, missedSamples: [], cutSamples: [], passMs: now.passMs, laterPassMs: now.laterPassMs, laterPasses: now.laterPasses, laterPassesMs: now.laterPassesMs, elements: now.elements }
        for (const t of now.texts) {
          if (t.skip) continue
          out.chars += t.length
          const before = baseText.get(t.key)
          if (!before) { out.unmatched += t.length; continue }
          const want = Math.min(before.size * used, Math.max(before.size, cap))
          if (t.inSvg) out.svg += t.length
          else if (Math.abs(t.size - want) <= 0.01 * want + 0.05) { out.scaled += t.length; if (want < before.size * used - 0.05) out.capped += t.length }
          else { out.missed += t.length; if (out.missedSamples.length < 3) out.missedSamples.push(`${t.what} ${before.size}→${t.size}`) }
          if (t.inContent && !t.inSvg && !before.cut && t.cut) { out.cut += t.length; if (out.cutSamples.length < 2) out.cutSamples.push(t.what) }
        }
        // Text over other text at this size and not at 100 % (AC-19), in pairs of text nodes.
        const newOverlaps = now.overlaps.filter(([pair]) => !baseOverlaps.has(pair))
        out.overlap = newOverlaps.length
        out.overlapSamples = newOverlaps.slice(0, 2).map(([, what]) => what)
        out.wider = now.pageWidth > Math.max(now.viewport, base.pageWidth) + 1
        out.steppedDown = used !== scale
        out.used = used
        out.straightened = now.straightened
        out.grown = now.grown
        out.ownLine = now.ownLine
        out.shrunk = now.shrunk
        out.imagesChanged = now.images.filter(([key, w, h]) => baseImages.has(key) && baseImages.get(key) !== `${w}x${h}`).length
        out.leftAt100 = base.attr !== null || base.scale !== "" || base.styleElements > 0 || base.declarations > 0
        if (width === widths[0] && scale === scales[scales.length - 1]) {
          const f = await page.evaluate(readerFixture)
          if (f) {
            const near = (a, b) => Math.abs(a - b) <= 0.5
            const want = { size: 10 * f.used, lineHeight: 30 * f.used }
            out.fixture = {
              lineHeight: near(f.first.size, want.size) && near(f.first.lineHeight, want.lineHeight) && near(f.late.size, want.size) && near(f.late.lineHeight, want.lineHeight),
              relative: near(f.marginLeft, 40 * f.used) && near(f.paddingLeft, 20 * f.used) && near(f.imageWidth, 60 * f.used),
              seen: `first ${f.first.size}/${f.first.lineHeight}, late ${f.late.size}/${f.late.lineHeight}, margin ${f.marginLeft}, padding ${f.paddingLeft}, image ${f.imageWidth}, at ×${f.used}`,
            }
          }
        }
        record(width, scale, true, { sideways: base.pageWidth > base.viewport + 1 }, out, file)
      }
    }
  } finally {
    await page.close()
  }
}

for (const book of books) {
  const context = await browser.newContext({ viewport: { width: widths[0], height: 800 } })
  const stats = { label: book.label, pages: book.pages.length, kinds: book.kinds, buildVersion: book.buildVersion, buildHash: book.buildHash, chars: 0, scaled: 0, missed: 0, svg: 0, wider: {}, cut: {}, overlap: {} }
  const add = (table, k) => { table[k] = (table[k] ?? 0) + 1 }
  const record = (width, scale, fit, base, result, file) => {
    const k = key(width, scale, fit)
    if (fit) {
      // Reach and speed are reported for the full pass, with the fit step.
      total.chars += result.chars; total.scaled += result.scaled; total.capped += result.capped; total.svg += result.svg; total.missed += result.missed
      if (result.passMs !== undefined) { total.passMs += result.passMs; total.passes += 1; total.elements += result.elements; total.maxPassMs = Math.max(total.maxPassMs, result.passMs); total.laterPasses += result.laterPasses ?? 0; total.maxLaterPassMs = Math.max(total.maxLaterPassMs, result.laterPassMs ?? 0); const timed = (total.bootPasses[`${book.label}/${file}`] ??= { elements: 0, ms: [] }); timed.elements = Math.max(timed.elements, result.elements); timed.ms.push(Math.round(result.passMs * 10) / 10); (total.loads ??= []).push({ page: `${book.label}/${file}`, width, size: scale, elements: result.elements, bootMs: Math.round(result.passMs * 10) / 10, laterMs: (result.laterPassesMs ?? []).map((ms) => Math.round(ms * 10) / 10) }) }
      stats.chars += result.chars; stats.scaled += result.scaled; stats.missed += result.missed; stats.svg += result.svg
      for (const sample of result.missedSamples) if (total.missedSamples.length < 12) total.missedSamples.push(`${book.label}/${file} @${width} ×${scale}: ${sample}`)
      if (scale === scales[0] && base.sideways) total.sidewaysAt100[width] += 1
      if (result.straightened) add(total.straightened, k)
      if (result.grown) add(total.grown, k)
      if (result.ownLine) add(total.ownLine, k)
      if (result.shrunk) add(total.shrunk, k)
      if (result.steppedDown) add(total.steppedDown, k)
      if (result.steppedDown && total.steppedSamples.length < 400) total.steppedSamples.push(`${book.label}/${file} @${width} ×${scale}${result.used === undefined ? "" : ` (size in use ×${result.used})`}`)
      if (result.unmatched) total.unmatched += result.unmatched
      if (result.imagesChanged) { total.imagePages += 1; if (total.imageSamples.length < 20) total.imageSamples.push(`${book.label}/${file} @${width} ×${scale}: ${result.imagesChanged}`) }
      if (result.leftAt100 && scale === scales[0]) total.leftAt100.push(`${book.label}/${file} @${width}`)
      if (result.fixture) {
        total.fixture.pages += 1
        if (result.fixture.lineHeight) total.fixture.lineHeight += 1
        if (result.fixture.relative) total.fixture.relative += 1
        if (!(result.fixture.lineHeight && result.fixture.relative) && total.fixture.samples.length < 10) total.fixture.samples.push(`${book.label}/${file}: ${result.fixture.seen}`)
      }
      if (result.straightened || result.grown) total.correctionSamples.push(`${book.label}/${file} @${width} ×${scale}: straightened ${result.straightened}, grown ${result.grown}`)
    }
    if (result.wider) { add(total.wider, k); (stats.wider[k] ??= []).push(file); if (fit && total.widerSamples.length < 20) total.widerSamples.push(`${book.label}/${file} @${width} ×${scale}`) }
    if (result.overlap) {
      add(total.overlapPages, k); total.overlapPairs[k] = (total.overlapPairs[k] ?? 0) + result.overlap; (stats.overlap[k] ??= []).push(file)
      total.overlapList.push({ page: `${book.label}/${file}`, width, size: scale, pairs: result.overlap, samples: result.overlapSamples })
      for (const sample of result.overlapSamples) if (total.overlapSamples.length < 40) total.overlapSamples.push(`${book.label}/${file} @${width} ×${scale}: ${sample}`)
    }
    if (result.cut) {
      add(total.cutPages, k); total.cutChars[k] = (total.cutChars[k] ?? 0) + result.cut; (stats.cut[k] ??= []).push(file)
      for (const sample of result.cutSamples) if (fit && total.cutSamples.length < 40) total.cutSamples.push(`${book.label}/${file} @${width} ×${scale}: ${sample}`)
    }
  }
  const queue = [...book.pages]
  if (readerMode) {
    // The size lives in the reader's storage, which pages of one context share: one context per worker.
    await Promise.all(Array.from({ length: workers }, async () => {
      const own = await browser.newContext({ viewport: { width: widths[0], height: 800 } })
      for (let file; (file = queue.shift()); ) await measurePageWithReader(own, book, file, record)
      await own.close()
    }))
  } else {
    await Promise.all(Array.from({ length: workers }, async () => { for (let file; (file = queue.shift()); ) await measurePage(context, book, file, record) }))
  }
  await context.close()
  total.pages += book.pages.length
  perBook.push(stats)
  console.log(`${book.label}: ${book.pages.length} pages (${book.kinds.content} content, ${book.kinds.quiz} quiz, ${book.kinds.other} other), build ${book.buildVersion ?? "?"} ${book.buildHash ?? ""}, text at its multiple or the cap ${(100 * stats.scaled / Math.max(1, stats.chars)).toFixed(2)} %, inside SVG ${(100 * stats.svg / Math.max(1, stats.chars)).toFixed(2)} %, missed ${(100 * stats.missed / Math.max(1, stats.chars)).toFixed(2)} %`)
}
await browser.close()

const row = (label, cell) => { for (const width of widths) console.log(`${String(width).padEnd(8)}${label(width)}${scales.map((s) => cell(width, s).padEnd(12)).join("")}`) }
const head = `width   ${"".padEnd(11)}${scales.map((s) => `${Math.round(s * 100)} %`.padEnd(12)).join("")}`
console.log(`\n${engine}, ${baseUrl ?? "file://"}, ${readerMode ? "the reader's own pass" : "the probe's prototype pass"}, ${books.length} books, ${total.pages} pages`)
if (readerMode) {
  console.log(`text not present at 100 % (not compared): ${(100 * total.unmatched / Math.max(1, total.chars)).toFixed(2)} %`)
  console.log(`pages with something of the feature left at 100 %: ${total.leftAt100.length}${total.leftAt100.length ? `\n  ${total.leftAt100.slice(0, 10).join("\n  ")}` : ""}`)
  console.log(`fixture at ×${scales[scales.length - 1]}, ${widths[0]} px, on ${total.fixture.pages} pages: a child added later has the line height of one that was there (AC-24) on ${total.fixture.lineHeight}; em margin, padding and image width follow the text (AC-25) on ${total.fixture.relative}${total.fixture.samples.length ? `\n  ${total.fixture.samples.join("\n  ")}` : ""}`)
  console.log(`page loads where an image changed size: ${total.imagePages}${total.imageSamples.length ? `\n  ${total.imageSamples.join("\n  ")}` : ""}`)
}
console.log(`text at its multiple or the cap: ${(100 * total.scaled / total.chars).toFixed(2)} % (of which capped ${(100 * total.capped / total.chars).toFixed(2)} %), inside SVG ${(100 * total.svg / total.chars).toFixed(2)} %, missed ${(100 * total.missed / total.chars).toFixed(2)} %`)
console.log(`one pass: ${(total.passMs / total.passes).toFixed(1)} ms on average over ${Math.round(total.elements / total.passes)} elements, ${total.maxPassMs.toFixed(1)} ms at most`)
const median = (values) => { const sorted = [...values].sort((x, y) => x - y); return sorted.length ? (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2 : 0 }
// AC-23: the median pass at boot on the page with the most elements.
const largest = Object.entries(total.bootPasses).sort((x, y) => y[1].elements - x[1].elements)[0]
if (largest) {
  total.largestPage = { page: largest[0], elements: largest[1].elements, loads: largest[1].ms.length, medianMs: median(largest[1].ms), maxMs: Math.max(...largest[1].ms) }
  total.medianPassMs = median(Object.values(total.bootPasses).flatMap((timed) => timed.ms))
  console.log(`the page with the most elements, ${largest[0]} (${largest[1].elements}): median pass ${total.largestPage.medianMs.toFixed(1)} ms over ${largest[1].ms.length} loads, ${total.largestPage.maxMs.toFixed(1)} ms at most; median over all pages ${total.medianPassMs.toFixed(1)} ms`)
}
if (readerMode) console.log(`that is the pass at boot; later passes on the same load (a font arrived): ${total.laterPasses}, ${total.maxLaterPassMs.toFixed(1)} ms at most`)
console.log(`\npages wider than at 100 % (without the fit step / with it); "at 100 %" = pages that already scroll sideways:`)
console.log(head.replace("width   ".padEnd(19), "width   at 100 %   "))
row((w) => String(total.sidewaysAt100[w]).padEnd(11), (w, s) => `${total.wider[key(w, s, false)] ?? 0} / ${total.wider[key(w, s, true)] ?? 0}`)
console.log(`\nwith the fit step: pages where a tilted box was drawn straight / a box grew downward / a squeezed row item got a line of its own / kept-width row items shrank / a smaller size was needed:`)
console.log(head)
row(() => "".padEnd(11), (w, s) => `${total.straightened[key(w, s, true)] ?? 0} / ${total.grown[key(w, s, true)] ?? 0} / ${total.ownLine[key(w, s, true)] ?? 0} / ${total.shrunk[key(w, s, true)] ?? 0} / ${total.steppedDown[key(w, s, true)] ?? 0}`)
console.log(`\npages whose content has text cut off by a box that hides its overflow, and not at 100 % (without the fit step / with it):`)
console.log(head)
row(() => "".padEnd(11), (w, s) => `${total.cutPages[key(w, s, false)] ?? 0} / ${total.cutPages[key(w, s, true)] ?? 0}`)
if (readerMode) {
  console.log(`\npages whose content has text over other text, and not at 100 % (pages / pairs of texts):`)
  console.log(head)
  row(() => "".padEnd(11), (w, s) => `${total.overlapPages[key(w, s, true)] ?? 0} / ${total.overlapPairs[key(w, s, true)] ?? 0}`)
  const overlapping = new Set(total.overlapList.map((item) => item.page))
  console.log(`distinct pages with such text at any size or width: ${overlapping.size}${overlapping.size ? `\n  ${[...overlapping].slice(0, 60).join("\n  ")}` : ""}`)
}
if (total.steppedSamples.length) console.log(`\nshown at a smaller size:\n  ${total.steppedSamples.join("\n  ")}`)
if (total.correctionSamples.length) console.log(`\ncorrections (first 30):\n  ${total.correctionSamples.slice(0, 30).join("\n  ")}`)
console.log(notMeasured.length ? `\nnot measured:\n  ${notMeasured.join("\n  ")}` : "\nnot measured: nothing; every page listed in each book's pages.json was measured")
if (total.missedSamples.length) console.log(`\nmissed text, samples:\n  ${total.missedSamples.join("\n  ")}`)
if (total.widerSamples.length) console.log(`\nstill wider with the fit step:\n  ${total.widerSamples.join("\n  ")}`)
if (total.cutSamples.length) console.log(`\ncut-off text with the fit step, samples:\n  ${total.cutSamples.join("\n  ")}`)
if (total.overlapSamples.length) console.log(`\ntext over other text, samples:\n  ${total.overlapSamples.join("\n  ")}`)
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ engine, widths, scales, total, perBook, notMeasured }, null, 2))
