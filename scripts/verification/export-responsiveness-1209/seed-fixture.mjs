// RELOCATED ARTIFACT, NOT RE-EXECUTED: copied from the harness that produced
// docs/verification/export-responsiveness-synthetic-2026-12-29.md. Only path
// resolution and comments/metadata changed; it was not run after relocation.
// Seed ONE clearly synthetic, disposable book for #1209 evidence.
//
//   node seed-fixture.mjs <books-dir>
//
// Uses only the production-built @adt/storage writers (packages/storage/dist)
// under production writer admission (withBookWriter). No raw SQL, no LLM, no
// network, no publication/package guard is touched: packaging, package proofs
// and downloads are exercised later only through the public HTTP API.
// Audio is NOT seeded here; it is uploaded later through the public
// POST /api/books/:label/tts/upload-one route as synthetic silence.
import fs from "node:fs"
import path from "node:path"
import { REPO_ROOT, FIXTURE_LABEL, FIXTURE_PAGES, pageId, textId, writeJson, treeDigest } from "./lib.mjs"

const booksDir = path.resolve(process.argv[2] ?? "")
if (!process.argv[2]) { console.error("usage: seed-fixture.mjs <books-dir>"); process.exit(2) }
const bookDir = path.join(booksDir, FIXTURE_LABEL)
if (fs.existsSync(bookDir)) { console.error(`refusing: ${bookDir} already exists`); process.exit(3) }

const storageMod = await import(path.join(REPO_ROOT, "packages/storage/dist/index.js"))
const { createBookStorage, withBookWriter } = storageMod

// 1x1 transparent PNG (valid image bytes; synthetic).
const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64")

fs.mkdirSync(bookDir, { recursive: true })
// Book-level config: deterministic speech text (no LLM normalisation), one
// language, OpenAI named only so the manual-upload route can resolve a voice
// slot label. No provider is ever called: uploads are manual recordings.
fs.writeFileSync(path.join(bookDir, "config.yaml"), [
  "editing_language: en",
  "output_languages: [en]",
  "core_tts:",
  "  language_normalization: false",
  "  latex_to_speech: false",
  "speech:",
  "  default_provider: openai",
  "  batch_by_page: false",
  "  word_highlighting: false",
  "",
].join("\n"))

withBookWriter(bookDir, () => {
  const storage = createBookStorage(FIXTURE_LABEL, booksDir)
  try {
    storage.putNodeData("metadata", "book", {
      title: "SYNTHETIC #1209 export responsiveness fixture (not a real book)",
      authors: ["Synthetic fixture generator"],
      publisher: null,
      language_code: "en",
      cover_page_number: 1,
      reasoning: "synthetic fixture for #1209 export responsiveness evidence",
    })
    const catalog = []
    for (let i = 1; i <= FIXTURE_PAGES; i++) {
      const pid = pageId(i)
      const sectionId = `${pid}_sec001`
      const tid = textId(i)
      const text = `Synthetic page ${i} of ${FIXTURE_PAGES}. This sentence exists only to exercise export packaging.`
      storage.putExtractedPage({
        pageId: pid, pageNumber: i, text,
        pageImage: { imageId: `${pid}_page`, buffer: PNG_1x1, format: "png", hash: `synthetic-page-${i}`, width: 1, height: 1 },
        images: [],
      })
      storage.putNodeData("page-sectioning", pid, {
        reasoning: "synthetic",
        sections: [{ sectionId, sectionType: "content", nodes: [], backgroundColor: "#ffffff", textColor: "#000000", pageNumber: i, isPruned: false }],
      })
      storage.putNodeData("web-rendering", pid, {
        sections: [{ sectionId, sectionIndex: 0, sectionType: "content", reasoning: "synthetic",
          html: `<section><h2>Page ${i}</h2><p data-id="${tid}">${text}</p></section>` }],
      })
      catalog.push({ id: tid, text, locations: [{ pageId: pid, sectionId }] })
    }
    storage.putNodeData("text-catalog", "book", { entries: catalog, generatedAt: "synthetic-fixture" })
    const identity = storage.getBookIdentity?.() ?? null
    const pages = storage.getPages().length
    writeJson(path.join(booksDir, `${FIXTURE_LABEL}.seed.json`), {
      label: FIXTURE_LABEL, pages, textEntries: catalog.length, bookIdentity: identity,
      seededAt: new Date().toISOString(), node: process.version,
      bookTree: treeDigest(bookDir, { exclude: (rel) => rel.startsWith(".book-writer") }),
    })
    console.log(JSON.stringify({ label: FIXTURE_LABEL, pages, textEntries: catalog.length, bookIdentity: identity }))
  } finally { storage.close() }
})
