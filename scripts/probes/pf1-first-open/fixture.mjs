/**
 * C12A / PF-1 (#1208, archived #1162) — SYNTHETIC first-open fixture.
 *
 * Builds one disposable book through the current build's public storage API
 * (packages/storage/dist), then optionally strips every history-evidence object
 * so the database matches a schema-14 book that predates recovery tracking
 * (same recipe as packages/storage/src/__tests__/history-legacy-open.test.ts).
 * The first open by the API therefore performs the one-time legacy history
 * capture; later opens and restarts do not.
 *
 * This fixture is synthetic. It is NOT the historical qa784/Ceibal/ancient_egypt/
 * qa-manual books, carries no source PDF, no packaged ADT and no media, and does
 * not satisfy #1208's representative-book acceptance.
 *
 * node scripts/probes/pf1-first-open/fixture.mjs --out <dir> [--label pf1] [--pages 12]
 *   [--sections 3] [--history 1] [--legacy true]
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath, pathToFileURL } from "node:url"

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")

export function parseArgs(argv, defaults) {
  const out = { ...defaults }
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, "")
    if (!key || !(key in defaults)) throw new Error(`Unknown option ${argv[i]}`)
    const raw = argv[i + 1]
    out[key] = typeof defaults[key] === "number" ? Number(raw) : typeof defaults[key] === "boolean" ? raw === "true" : raw
  }
  return out
}

export function digestTree(dir) {
  const files = []
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile()) files.push({ file: path.relative(dir, p), bytes: fs.statSync(p).size, sha256: crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex") })
    }
  }
  walk(dir)
  const tree = crypto.createHash("sha256").update(JSON.stringify(files)).digest("hex")
  return { tree, files, totalBytes: files.reduce((n, f) => n + f.bytes, 0) }
}

export async function buildFixture({ out, label = "pf1", pages = 12, sections = 3, history = 1, legacy = true }) {
  const storage = await import(pathToFileURL(path.join(repo, "packages/storage/dist/index.js")).href)
  const { PIPELINE } = await import(pathToFileURL(path.join(repo, "packages/types/dist/index.js")).href)
  const sqlite = createRequire(path.join(repo, "packages/storage/package.json"))("node-sqlite3-wasm")
  fs.mkdirSync(out, { recursive: true })
  if (fs.readdirSync(out).length) throw new Error(`Fixture directory must be empty: ${out}`)

  const leaf = (p, s) => `p${p}_text${s}`
  const sectionId = (p, s) => `p${p}_sec${String(s).padStart(3, "0")}`
  const section = (p, s, rev) => ({ sectionId: sectionId(p, s), sectionType: "text", pageNumber: p, isPruned: false, backgroundColor: "white", textColor: "black",
    nodes: [{ nodeId: leaf(p, s), role: "text", text: `Synthetic words ${p}.${s} r${rev}`, isPruned: false }] })
  const html = (p, s, rev) => `<section data-section-id="${sectionId(p, s)}"><p data-id="${leaf(p, s)}">Synthetic words ${p}.${s} r${rev}</p></section>`

  const book = storage.createBookStorage(label, out)
  try {
    for (let n = 1; n <= pages; n++) {
      const pageId = `p${n}`
      book.putExtractedPage({ pageId, pageNumber: n, text: "Synthetic", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [],
        pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from(`synthetic pixels ${n}`), hash: `synthetic-${n}`, width: 10, height: 20, format: "png" } })
      // `history` superseded versions before the selected one: history depth only.
      for (let rev = 0; rev <= history; rev++) {
        const ids = Array.from({ length: sections }, (_, i) => i + 1)
        book.putNodeData("page-sectioning", pageId, { reasoning: "synthetic", sections: ids.map(s => section(n, s, rev)) })
        book.putNodeData("web-rendering", pageId, { sections: ids.map((s, sectionIndex) => ({ sectionId: sectionId(n, s), sectionIndex, sectionType: "text", reasoning: "synthetic", html: html(n, s, rev) })) })
      }
      book.putNodeData("image-filtering", pageId, { images: [] })
    }
    book.putNodeData("metadata", "book", { title: "PF-1 synthetic fixture", authors: ["synthetic"], publisher: null, language_code: "en", cover_page_number: null, reasoning: "synthetic" })
    for (const stage of PIPELINE) for (const step of stage.steps) book.markStepCompleted(step.name)
  } finally { book.close() }
  storage.writeSectioningLifecycle(path.join(out, label), "page", true)

  const dbPath = path.join(out, label, `${label}.db`)
  if (legacy) {
    const db = new sqlite.Database(dbPath)
    try {
      for (const row of db.all("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'history_%'")) db.exec(`DROP TRIGGER ${row.name}`)
      for (const row of db.all("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'history_%'")) db.exec(`DROP TABLE ${row.name}`)
      for (const row of db.all("PRAGMA table_info(schema_version)")) if (row.name.startsWith("history_")) db.exec(`ALTER TABLE schema_version DROP COLUMN ${row.name}`)
    } finally { db.close() }
  }
  // Remove writer/lock artifacts so copies start unowned (as the acceptance tests do).
  for (const name of fs.readdirSync(path.join(out, label))) if (/\.lock(\.|$)/.test(name) || name.startsWith(".book-writer")) fs.rmSync(path.join(out, label, name), { recursive: true, force: true })
  return { label, pages, sections, history, legacy, nodeRows: inspectDb(dbPath, sqlite), digest: digestTree(out) }
}

/** Read-only counts; call only while no API process owns the book. */
export function inspectDb(dbPath, sqlite) {
  sqlite ??= createRequire(path.join(repo, "packages/storage/package.json"))("node-sqlite3-wasm")
  const db = new sqlite.Database(dbPath, { readOnly: true })
  try {
    const has = (name) => !!db.get("SELECT 1 FROM sqlite_master WHERE name=?", [name])
    const cols = new Set(db.all("PRAGMA table_info(schema_version)").map(r => r.name))
    return {
      schemaVersion: db.get("SELECT version FROM schema_version WHERE id=1")?.version ?? null,
      nodeDataRows: db.get("SELECT COUNT(*) AS n FROM node_data").n,
      historyTables: has("history_witnesses"),
      historyWitnesses: has("history_witnesses") ? db.get("SELECT COUNT(*) AS n FROM history_witnesses").n : 0,
      historySlots: has("history_slots") ? db.get("SELECT COUNT(*) AS n FROM history_slots").n : 0,
      legacyCaptureMarker: cols.has("history_legacy_capture") ? db.get("SELECT history_legacy_capture AS c FROM schema_version WHERE id=1").c : null,
      evidenceGap: cols.has("history_evidence_gap") ? db.get("SELECT history_evidence_gap AS g FROM schema_version WHERE id=1").g : null,
      dbBytes: fs.statSync(dbPath).size,
    }
  } finally { db.close() }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2), { out: "", label: "pf1", pages: 12, sections: 3, history: 1, legacy: true })
  if (!args.out) throw new Error("--out is required")
  const result = await buildFixture(args)
  // Manifest beside the fixture so run.mjs --template can verify and reuse it.
  fs.writeFileSync(`${path.resolve(args.out)}.manifest.json`, JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ ...result, digest: { tree: result.digest.tree, totalBytes: result.digest.totalBytes, files: result.digest.files.length } }, null, 2))
}
