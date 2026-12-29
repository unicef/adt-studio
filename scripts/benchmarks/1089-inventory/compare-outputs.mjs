// Compare two packaged adt/ trees (pre vs post) and check the fixture oracle.
// Normalization rules (applied ONLY to report a normalized diff; raw byte diff is always reported first):
//   N1  none for *.html / *.json / *.css / *.js / images: raw bytes compared as-is.
//   N2  files whose raw bytes differ are listed verbatim; no file is declared equal unless sha256 matches
//       raw, or matches after replacing the literal absolute bookDir path of each side with "<BOOKDIR>"
//       and the literal booksDir with "<BOOKSDIR>" (reported separately as "equal after N2").
//   N3  each side's own bundleVersion (16 hex, read from that side's assets/config.json) -> "<BUNDLE_VERSION>",
//       applied GLOBALLY to every compared file whose raw bytes differ (not a per-file list). This includes
//       route-mode .build-version (whose whole content is the bundleVersion) as well as AGENTS.md,
//       assets/config.json, assets/offline-preloader.js and .build-owners.
//       Reason: computePackagingInputHash fingerprints web-asset file mtimes, which differ between the
//       two worktrees even though asset bytes are identical (verified by assets-*.sha256).
//   N4  .build-owners: "preloader" must equal sha256(raw assets/offline-preloader.js) on that side
//       (checked, else failure); it is then replaced with "<PRELOADER_SHA>". Every other field is raw.
//   N5  .build-hash (route mode only): the full 64-hex package input hash. Must start with that side's
//       bundleVersion (checked, else failure); replaced with "<BUILD_HASH>". Same mtime cause as N3.
//   Files equal only after N2-N5 are listed by name under equalAfterNormalization.
// Semantic check (independent of bytes): for every <img data-id> in every section HTML, the extracted
// (alt, role, aria-hidden) triple must be identical pre vs post. The ORACLE checks only alt and aria-hidden
// (decorative: alt="" and aria-hidden="true"; informative: exact alt and not aria-hidden). role is NOT
// checked against the oracle; role="presentation" was observed by review grep only.
// Usage: node compare-outputs.mjs --a <adtDirPre> --b <adtDirPost> --expected <file>
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import { arg, listFiles } from "./common.mjs"

const A = path.resolve(arg("a")); const B = path.resolve(arg("b")); const expectedFile = arg("expected")
const h = (buf) => crypto.createHash("sha256").update(buf).digest("hex")
const versionOf = (adt) => JSON.parse(fs.readFileSync(path.join(adt, "assets/config.json"), "utf8")).bundleVersion
const integrity = []
const norm = (buf, adt, rel) => { const bookDir = path.dirname(adt); const booksDir = path.dirname(bookDir); const v = versionOf(adt)
  if (!/^[0-9a-f]{16}$/.test(v)) throw new Error(`unexpected bundleVersion ${v}`)
  let t = buf.toString("latin1").split(bookDir).join("<BOOKDIR>").split(booksDir).join("<BOOKSDIR>").split(v).join("<BUNDLE_VERSION>")
  if (rel === ".build-owners") { const o = JSON.parse(t); const want = h(fs.readFileSync(path.join(adt, "assets/offline-preloader.js")))
    if (o.preloader !== want) integrity.push({ adt, rel, preloader: o.preloader, want }); o.preloader = "<PRELOADER_SHA>"; t = JSON.stringify(o) }
  if (rel === ".build-hash") { if (!/^[0-9a-f]{64}$/.test(buf.toString("latin1").trim()) || !buf.toString("latin1").startsWith(v)) integrity.push({ adt, rel }); t = "<BUILD_HASH>" }
  return Buffer.from(t, "latin1") }
const fa = listFiles(A), fb = listFiles(B)
const onlyA = fa.filter((f) => !fb.includes(f)), onlyB = fb.filter((f) => !fa.includes(f))
const rawEqual = [], n2Equal = [], differ = []
for (const f of fa.filter((f) => fb.includes(f))) {
  const x = fs.readFileSync(path.join(A, f)), y = fs.readFileSync(path.join(B, f))
  if (h(x) === h(y)) rawEqual.push(f)
  else if (h(norm(x, A, f)) === h(norm(y, B, f))) n2Equal.push(f)
  else differ.push(f)
}
function imgs(html) {
  const out = {}
  for (const m of html.matchAll(/<img\b[^>]*>/g)) {
    const tag = m[0]; const attr = (n) => { const r = tag.match(new RegExp(`\\s${n}="([^"]*)"`)); return r ? r[1] : null }
    const id = attr("data-id"); if (!id) continue
    ;(out[id] ??= []).push({ alt: attr("alt"), role: attr("role"), ariaHidden: attr("aria-hidden") })
  }
  return out
}
const semantic = { sectionsChecked: 0, mismatchesPrePost: [], oracleFailures: [], forbiddenHits: [] }
if (expectedFile) {
  const exp = JSON.parse(fs.readFileSync(expectedFile, "utf8"))
  for (const [sectionId, want] of Object.entries(exp.sections)) {
    const file = `${sectionId}.html`
    const sides = [A, B].map((d) => fs.existsSync(path.join(d, file)) ? fs.readFileSync(path.join(d, file), "utf8") : null)
    if (sides.some((s) => s === null)) { semantic.oracleFailures.push({ sectionId, missing: sides.map((s) => s === null) }); continue }
    semantic.sectionsChecked++
    const [ia, ib] = sides.map(imgs)
    if (JSON.stringify(ia) !== JSON.stringify(ib)) semantic.mismatchesPrePost.push({ sectionId, pre: ia, post: ib })
    for (const [side, im, html] of [["pre", ia, sides[0]], ["post", ib, sides[1]]]) {
      for (const bad of exp.forbiddenAltSubstrings) if (html.includes(bad)) semantic.forbiddenHits.push({ side, sectionId, bad })
      for (const [id, w] of Object.entries(want)) {
        const got = im[id]
        if (!got?.length) { semantic.oracleFailures.push({ side, sectionId, id, reason: "img missing" }); continue }
        for (const g of got) {
          const ok = w.decorative ? (g.alt === "" && g.ariaHidden === "true") : (g.alt === w.alt && g.ariaHidden !== "true")
          if (!ok) semantic.oracleFailures.push({ side, sectionId, id, want: w, got: g })
        }
      }
    }
  }
}
const report = { a: A, b: B, files: { a: fa.length, b: fb.length, onlyA, onlyB, rawEqual: rawEqual.length, equalAfterNormalization: n2Equal, differ, integrity, bundleVersion: { a: versionOf(A), b: versionOf(B) } },
  semantic: { ...semantic, mismatchesPrePost: semantic.mismatchesPrePost.slice(0, 5), mismatchCount: semantic.mismatchesPrePost.length, oracleFailureCount: semantic.oracleFailures.length, oracleFailures: semantic.oracleFailures.slice(0, 10) } }
console.log(JSON.stringify(report, null, 1))
process.exitCode = integrity.length || onlyA.length || onlyB.length || differ.length || semantic.mismatchesPrePost.length || semantic.oracleFailures.length || semantic.forbiddenHits.length ? 1 : 0
