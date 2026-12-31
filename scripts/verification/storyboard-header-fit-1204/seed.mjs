// #1204 Storyboard header fit: synthetic book seeder (no network, no provider).
// Two books with the same two pages, saved Sectioning and HTML:
//   p1: web-rendering v1 {source:"ai"} then v2 {source:"manual"}  -> manual page with an eligible generated predecessor
//   p2: web-rendering v1 with no source                            -> page made before edits were tracked
// "topbar-agent-book" also has a book config.yaml naming an agent model on the local Ollama provider, which is
// never started: it only makes the existing agent-conditional header buttons render. Nothing is invoked.
// Usage: node seed.mjs <tmpRoot>  (writes <tmpRoot>/books/* and <tmpRoot>/res/{config.yaml,prompts,configfolder}).
// Requires `pnpm build` (reads packages/*/dist).
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
const storageMod = await import(pathToFileURL(path.join(repo, "packages/storage/dist/index.js")).href)
const { PIPELINE } = await import(pathToFileURL(path.join(repo, "packages/types/dist/index.js")).href)
const [root] = process.argv.slice(2)
const books = path.join(root, "books"), res = path.join(root, "res")
fs.mkdirSync(path.join(res, "prompts"), { recursive: true }); fs.mkdirSync(path.join(res, "configfolder"), { recursive: true }); fs.mkdirSync(books, { recursive: true })
// The model points at a local provider that is not running: any generation would fail loudly.
fs.writeFileSync(path.join(res, "config.yaml"), "structure_types: {}\nrole_types: {}\ndefault_model: ollama:render\ndefault_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      max_retries: 0\n")
fs.writeFileSync(path.join(res, "prompts", "web_generation_html.liquid"), '{% chat role: "system" %}RENDER {{ section_id }}{% endchat %}')
const leaf = (p, i) => `p${p}_text${i}`
const section = (p, i) => ({ sectionId: `p${p}_sec00${i}`, sectionType: "text", pageNumber: p, isPruned: false, backgroundColor: "white", textColor: "black",
  nodes: [{ nodeId: leaf(p, i), role: "text", text: `Words ${p}.${i}`, isPruned: false }] })
const html = (p, i, word) => `<section data-section-id="p${p}_sec00${i}"><p data-id="${leaf(p, i)}">${word} ${p}.${i}</p></section>`
const rendering = (n, word, source) => ({ ...(source ? { source } : {}), sections: [1, 2].map((i, sectionIndex) => ({ sectionId: `p${n}_sec00${i}`, sectionIndex, sectionType: "text", reasoning: "fixture", html: html(n, i, word) })) })
for (const [label, bookConfig] of [["topbar-book", null], ["topbar-agent-book", "agents:\n  model: ollama:render\n"]]) {
if (fs.existsSync(path.join(books, label))) { console.error("refusing: book exists"); process.exit(3) }
const s = storageMod.createBookStorage(label, books)
const versions = {}
try {
  for (const n of [1, 2]) {
    const pageId = `p${n}`
    s.putExtractedPage({ pageId, pageNumber: n, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [],
      pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from(`pixels ${n}`), hash: `fixture-${n}`, width: 10, height: 20, format: "png" } })
    s.putNodeData("page-sectioning", pageId, { reasoning: "fixture", sections: [section(n, 1), section(n, 2)] })
    s.putNodeData("image-filtering", pageId, { images: [] })
  }
  versions.p1 = [s.putNodeData("web-rendering", "p1", rendering(1, "Generated", "ai")), s.putNodeData("web-rendering", "p1", rendering(1, "Edited", "manual"))]
  versions.p2 = [s.putNodeData("web-rendering", "p2", rendering(2, "Legacy"))]
  for (const stage of PIPELINE) for (const step of stage.steps) s.markStepCompleted(step.name)
} finally { s.close() }
storageMod.writeSectioningLifecycle(path.join(books, label), "page", true)
console.log(JSON.stringify({ label, books, versions, bookConfig }))
if (bookConfig) fs.writeFileSync(path.join(books, label, "config.yaml"), bookConfig)
}
