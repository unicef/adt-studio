// Synthetic, reproducible N-page book (default 120 pages, 2 sections/page), modelled on
// packages/pipeline/src/__tests__/package-web.test.ts "bounds caption inventory reads and
// refreshes shared image owners" (24 pages) and apps/api/src/routes/package.test.ts (120 docs).
// NOT representative of a real book. No real/private assets. Deterministic content only.
// Usage: node make-fixture.mjs --wt <worktree> --out <booksDir> [--label syn1089] [--pages 120] [--img 160x120]
import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"
import { arg, loadWorktree, treeManifest } from "./common.mjs"

const wt = arg("wt"); const out = path.resolve(arg("out")); const label = arg("label", "syn1089")
const pages = Number(arg("pages", 120)); const [W, Hh] = String(arg("img", "160x120")).split("x").map(Number)
if (!wt || !out) throw new Error("--wt and --out required")
if (fs.existsSync(path.join(out, label))) throw new Error(`refusing to overwrite ${path.join(out, label)}`)
fs.mkdirSync(out, { recursive: true })
const { storage: S } = await loadWorktree(wt)

// Deterministic PNG: seeded LCG noise, RGB8, no deps.
function png(seed, w = W, h = Hh) {
  let x = seed >>> 0 || 1
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let r = 0; r < h; r++) { raw[r * (w * 3 + 1)] = 0; for (let i = 1; i <= w * 3; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; raw[r * (w * 3 + 1) + i] = x >>> 24 } }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([len, td, crc]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))])
}
const img = (imageId, pageId, seed) => ({ imageId, pageId, buffer: png(seed), format: "png", width: W, height: Hh, hash: `syn-${imageId}` })
const pid = (n) => `pg${String(n).padStart(3, "0")}`
const src = (id) => `/api/books/${label}/images/${id}`
const im = (id) => `<img data-id="${id}" src="${src(id)}">`

// Expected-output oracle (written alongside so compare-outputs can check semantics, not just bytes).
const expected = {}
const storage = S.createBookStorage(label, out)
try {
  storage.transaction(() => {
    storage.putNodeData("metadata", "book", { title: "Synthetic 1089 benchmark book", language_code: "en", authors: [], publisher: null, languages: ["en"], reasoning: "synthetic" })
    for (let n = 1; n <= pages; n++) {
      const p = pid(n)
      const images = [img(`${p}_im001`, p, n * 10 + 1), img(`${p}_im002`, p, n * 10 + 2)]
      if (n === 1) images.push(img("pg001_im_logo", p, 900001), img("pg001_im_ornament", p, 900002), img("pg001_im_fallback", p, 900003))
      if (n === 2) images.push(img("pg002_im_icon", p, 900004))
      storage.putExtractedPage({ pageId: p, pageNumber: n, text: `Synthetic page ${n}`, images, pageImage: img(`${p}_page`, p, n * 10) })
      const shared1 = ["pg001_im_logo", `${p}_im001`, "pg001_im_ornament"]
      const shared2 = [`${p}_im002`, ...(n % 3 === 0 ? ["pg002_im_icon"] : []), ...(n === pages ? ["pg001_im_fallback"] : [])]
      storage.putNodeData("page-sectioning", p, { reasoning: "synthetic", sections: [1, 2].map((s) => ({ sectionId: `${p}_sec00${s}`, sectionType: "content", nodes: [], backgroundColor: "#ffffff", textColor: "#000000", pageNumber: n, isPruned: false })) })
      storage.putNodeData("web-rendering", p, { sections: [shared1, shared2].map((ids, i) => ({ sectionId: `${p}_sec00${i + 1}`, sectionIndex: i, sectionType: "content", reasoning: "synthetic",
        html: `<main><h1 data-id="${p}_s${i + 1}_h">Page ${n} section ${i + 1}</h1><p data-id="${p}_s${i + 1}_t">Synthetic body text for page ${n}.</p>${ids.map(im).join("")}</main>` })) })
      const captions = [
        { imageId: `${p}_im001`, reasoning: "synthetic", caption: `Figure ${n}.1 description` },
        { imageId: `${p}_im002`, reasoning: "synthetic", caption: `Figure ${n}.2 description` },
      ]
      if (n === 1) captions.push({ imageId: "pg001_im_logo", reasoning: "synthetic", caption: "Shared logo (owner pg001)" }, { imageId: "pg001_im_ornament", reasoning: "synthetic", caption: "Ornament owner text", decorative: true })
      if (n === 2) captions.push({ imageId: "pg002_im_icon", reasoning: "synthetic", caption: "Shared icon (owner pg002)" })
      if (n > 1 && n % 5 === 0) captions.push({ imageId: "pg001_im_logo", reasoning: "synthetic", caption: `Obsolete local logo text ${n}` })
      if (n === pages) captions.push({ imageId: "pg001_im_fallback", reasoning: "synthetic", caption: "Local fallback" })
      storage.putNodeData("image-captioning", p, { captions })
      expected[`${p}_sec001`] = { "pg001_im_logo": { alt: "Shared logo (owner pg001)" }, [`${p}_im001`]: { alt: `Figure ${n}.1 description` }, "pg001_im_ornament": { decorative: true } }
      expected[`${p}_sec002`] = { [`${p}_im002`]: { alt: `Figure ${n}.2 description` }, ...(n % 3 === 0 ? { "pg002_im_icon": { alt: "Shared icon (owner pg002)" } } : {}), ...(n === pages ? { "pg001_im_fallback": { alt: "Local fallback" } } : {}) }
    }
  })
} finally { storage.close() }
const bookDir = path.join(out, label)
fs.writeFileSync(path.join(out, `${label}.expected.json`), JSON.stringify({ forbiddenAltSubstrings: ["Obsolete local logo text", "Ornament owner text"], sections: expected }, null, 1))
fs.writeFileSync(path.join(out, `${label}.manifest.json`), JSON.stringify({ generator: "make-fixture.mjs", generatorWorktree: path.resolve(wt), pages, sectionsPerPage: 2, img: `${W}x${Hh}`, files: treeManifest(bookDir) }, null, 1))
console.log(JSON.stringify({ bookDir, pages, sections: pages * 2 }))
