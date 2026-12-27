// #1206 F1: the page list and page detail expose a fixed-layout page's
// positioned render owners next to its unchanged semantic sections. The
// Storyboard is produced by the real stage route with the deterministic fixed
// renderer (no model call); only screenshots are stubbed. The selection must
// equal `getRenderSectioningSelection`, including JSON-null, legacy and
// unreadable positioned state, and the reads must write nothing.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Storage } from "@adt/storage"
import { PIPELINE, PageRenderOwners, PageRenderTree } from "@adt/types"

vi.mock("@adt/pipeline", async original => ({
  ...await original<typeof import("@adt/pipeline")>(),
  createScreenshotRenderer: async () => ({ screenshot: async () => "c2NyZWVuc2hvdA==", close: async () => {} }),
}))

const label = "fixed"
let root: string, configPath: string, prompts: string, app: Hono
let storageModule: typeof import("@adt/storage")
let pipelineModule: typeof import("@adt/pipeline")
let service: { getStatus(label: string): { active: unknown } }

const para = (textId: string, top: number, text: string) => ({ kind: "paragraph" as const, textId, top, left: 40, lineHeight: 24, segments: [{ text, style: { "font-size": "18px" } }], text })
const leaf = (nodeId: string, role: string, text: string) => ({ nodeId, role, text, isPruned: false })
const semantic = (pageNumber: number, sections: Array<[string, ReturnType<typeof leaf>[]]>) => ({
  source: "ai", reasoning: "semantic fixture",
  sections: sections.map(([sectionId, nodes]) => ({ sectionId, sectionType: "text_only", pageNumber, isPruned: false, backgroundColor: "#ffffff", textColor: "#000000", nodes })),
})
/** The audit fixture: pg001 has semantic owners pg001_sec002/003 and no
 * pg001_sec001; pg002's first semantic owner coincides with its positioned ID. */
const PAGES = {
  pg001: { n: 1, positioned: [para("pg001_p001", 60, "Rivers of the North"), para("pg001_p002", 140, "Rivers carry water to the sea."), para("pg001_p003", 420, "Mountains are tall and cold.")],
    semantic: semantic(1, [["pg001_sec002", [leaf("pg001_gp001_tx001", "chapter_title", "Rivers of the North"), leaf("pg001_gp002_tx001", "text", "Rivers carry water to the sea.")]],
      ["pg001_sec003", [leaf("pg001_gp003_tx001", "text", "Mountains are tall and cold.")]]]) },
  pg002: { n: 2, positioned: [para("pg002_p001", 60, "Lakes"), para("pg002_p002", 140, "Lakes hold still water.")],
    semantic: semantic(2, [["pg002_sec001", [leaf("pg002_gp001_tx001", "chapter_title", "Lakes")]], ["pg002_sec002", [leaf("pg002_gp002_tx001", "text", "Lakes hold still water.")]]]) },
}

function read<T>(fn: (storage: Storage) => T): T {
  const storage = storageModule.createBookStorage(label, root)
  try { return fn(storage) } finally { storage.close() }
}

function seed() {
  read(storage => {
    for (const [pageId, page] of Object.entries(PAGES)) {
      const positionedText = { drawItems: page.positioned, pageWidth: 600, pageHeight: 800, renderWidth: 600, renderHeight: 800 }
      storage.putExtractedPage({ pageId, pageNumber: page.n, text: page.positioned.map(item => item.text).join("\n"), positionedText, images: [],
        pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from(`pixels ${pageId}`), hash: `fixture-${pageId}`, width: 1, height: 1, format: "png" } })
      storage.putNodeData("positioned-text", pageId, positionedText)
      storage.putNodeData("image-filtering", pageId, { images: [] })
      storage.putNodeData("page-sectioning", pageId, page.semantic)
    }
    for (const stage of PIPELINE) if (stage.name === "extract" || stage.name === "sectioning") for (const step of stage.steps) storage.markStepCompleted(step.name)
  })
  storageModule.writeSectioningLifecycle(path.join(root, label), "page", true)
}

async function createApp() {
  storageModule = await import("@adt/storage")
  pipelineModule = await import("@adt/pipeline")
  const [{ createBookRoutes }, { createPageRoutes }, { createStageRoutes }, { createStageRunner }, { createStageService }, { createBookEventBus }, { createPageErrorDecisions }, { errorHandler }] = await Promise.all([
    import("./books.js"), import("./pages.js"), import("./stages.js"), import("../services/stage-runner.js"),
    import("../services/stage-service.js"), import("../services/book-event-bus.js"), import("../services/page-error-decisions.js"), import("../middleware/error-handler.js")])
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus)
  const stageService = createStageService(createStageRunner(), bus, decisions)
  service = stageService
  return new Hono().onError(errorHandler)
    .route("/", createBookRoutes(root, undefined, configPath, undefined, undefined, prompts))
    .route("/", createStageRoutes(stageService, bus, decisions, root, prompts, "", configPath))
    .route("/", createPageRoutes(root, prompts, "", configPath))
}

async function ok<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await app.request(url, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const json = await response.json()
  expect(response.status, JSON.stringify(json)).toBe(200)
  return json as T
}
type Summary = { pageId: string; sections: Array<{ sectionId: string; sectionIndex: number; sectionType: string; isPruned: boolean; textPreview: string }>; sectionCount: number; renderOwners: unknown }
type Detail = { sectioningTree: { sections: Array<{ sectionId: string; isPruned: boolean; nodes: Array<{ nodeId: string; text?: string }> }> }; renderTree: unknown; versions: { sectioning: number } }
const list = async () => Object.fromEntries((await ok<Summary[]>("GET", `/books/${label}/pages`)).map(page => [page.pageId, page]))
const detail = (pageId: string) => ok<Detail>("GET", `/books/${label}/pages/${pageId}`)

async function runFixedStoryboard() {
  await ok("POST", `/books/${label}/stages/run`, { fromStage: "storyboard", toStage: "storyboard", pageErrorPolicy: "stop" })
  await vi.waitFor(() => expect(service.getStatus(label).active).toBeNull(), { timeout: 15_000 })
}

/** Every stored row, so a read can be shown to write nothing. */
const allRows = () => read(storage => {
  const db = storageModule.openBookDb(path.join(root, label, `${label}.db`))
  try {
    return {
      data: db.all("SELECT node, item_id, version, data FROM node_data ORDER BY node, item_id, version"),
      current: db.all("SELECT * FROM node_current ORDER BY node, item_id"),
    }
  } finally { db.close(); void storage }
})
const counts = (pageId: string) => read(storage => Object.fromEntries(["page-sectioning", "fixed-layout-sectioning", "web-rendering"]
  .map(node => [node, storage.getAllNodeVersions(node, pageId).length])))
/** The pipeline's own render-tree selection, which the projection must equal. */
const selection = (pageId: string) => read(storage => {
  const selected = pipelineModule.getRenderSectioningSelection(storage, pageId)
  return selected ? { node: selected.node, version: selected.row.version } : null
})
function insertRaw(pageId: string, data: string | null) {
  const db = storageModule.openBookDb(path.join(root, label, `${label}.db`))
  try {
    const [{ next }] = db.all("SELECT COALESCE(MAX(version), 0) + 1 AS next FROM node_data WHERE node = 'fixed-layout-sectioning' AND item_id = ?", [pageId]) as Array<{ next: number }>
    db.run("INSERT INTO node_data (node, item_id, version, data) VALUES ('fixed-layout-sectioning', ?, ?, ?)", [pageId, next, data])
    db.run("INSERT OR REPLACE INTO node_current (node, item_id, version) VALUES ('fixed-layout-sectioning', ?, ?)", [pageId, next])
    return next
  } finally { db.close() }
}

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "page-render-owners-")); configPath = path.join(root, "config.yaml"); prompts = path.join(root, "prompts")
  fs.mkdirSync(prompts)
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\ndefault_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  app = await createApp()
  seed()
  await runFixedStoryboard()
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

it("lists positioned owners beside the unchanged semantic sections, with no ID or index mapping", async () => {
  const pages = await list()
  // Semantic rows stay exactly what Sectioning saved.
  expect(pages.pg001.sections.map(section => section.sectionId)).toEqual(["pg001_sec002", "pg001_sec003"])
  expect(pages.pg001.sectionCount).toBe(2)
  expect(pages.pg002.sections.map(section => section.sectionId)).toEqual(["pg002_sec001", "pg002_sec002"])

  const owners = PageRenderOwners.parse(pages.pg001.renderOwners)
  expect(owners).toMatchObject({ status: "positioned", version: selection("pg001")!.version })
  expect(selection("pg001")?.node).toBe("fixed-layout-sectioning")
  expect(owners.status === "positioned" && owners.sections).toEqual([{ sectionId: "pg001_sec001", sectionIndex: 0, sectionType: "fixed-layout-page", isActivity: false, isPruned: false,
    textPreview: "Rivers of the North\nRivers carry water to the sea.\nMountains are tall and cold." }])
  // Collision control: pg002_sec001 exists in both trees. The owner is the
  // whole positioned page, never semantic section 0 ("Lakes" alone).
  const collision = PageRenderOwners.parse(pages.pg002.renderOwners)
  expect(collision.status === "positioned" && collision.sections.map(section => [section.sectionId, section.textPreview]))
    .toEqual([["pg002_sec001", "Lakes\nLakes hold still water."]])

  const tree = PageRenderTree.parse((await detail("pg001")).renderTree)
  expect(tree.status === "positioned" && tree.sections.map(section => [section.sectionId, section.nodes.map(node => node.nodeId)]))
    .toEqual([["pg001_sec001", ["pg001_p001", "pg001_p002", "pg001_p003"]]])
  // The positioned owners match the published rendering by stable ID.
  const rendering = read(storage => storage.getLatestNodeData("web-rendering", "pg001")?.data) as { sections: Array<{ sectionId: string }> }
  expect(rendering.sections.map(section => section.sectionId)).toEqual(["pg001_sec001"])
})

it("semantic reorder, prune and text saves change Sectioning only; owners and pairs stay put", async () => {
  const before = { owners: (await list()).pg001.renderOwners, counts: counts("pg001") }
  const current = await detail("pg001")
  const tree = structuredClone(current.sectioningTree)
  tree.sections.reverse()
  tree.sections[0].isPruned = true
  tree.sections[1].nodes[1].text = "Rivers carry water to the ocean."
  await ok("PUT", `/books/${label}/pages/pg001/sectioning`, { ...tree, baseVersion: current.versions.sectioning })

  const after = await list()
  expect(after.pg001.sections.map(section => [section.sectionId, section.isPruned])).toEqual([["pg001_sec003", true], ["pg001_sec002", false]])
  expect(after.pg001.renderOwners).toEqual(before.owners)
  expect(counts("pg001")).toEqual({ ...before.counts, "page-sectioning": before.counts["page-sectioning"] + 1 })
  expect(PageRenderTree.parse((await detail("pg001")).renderTree)).toMatchObject({ status: "positioned", sections: [{ sectionId: "pg001_sec001", isPruned: false }] })
})

it("list and detail reads are read-only and select only the current positioned row", async () => {
  // An older, unreadable positioned version must not be parsed or used once a
  // readable version is selected: only the selected row is read.
  read(storage => storage.putNodeData("fixed-layout-sectioning", "pg002", read(s => s.getLatestNodeData("fixed-layout-sectioning", "pg002")?.data)))
  const broken = insertRaw("pg002", "{not json")
  read(storage => expect(storage.setCurrentNodeVersion("fixed-layout-sectioning", "pg002", broken - 1)).toBe(true))
  const snapshot = allRows()
  const pages = await list()
  await detail("pg001"); await detail("pg002")
  expect(allRows()).toEqual(snapshot)
  expect(PageRenderOwners.parse(pages.pg002.renderOwners)).toMatchObject({ status: "positioned", version: broken - 1 })
  expect(selection("pg002")).toEqual({ node: "fixed-layout-sectioning", version: broken - 1 })
})

it("a JSON-null positioned row falls back to the semantic tree, like the render resolver", async () => {
  read(storage => storage.putNodeData("fixed-layout-sectioning", "pg001", null))
  const pages = await list()
  expect(pages.pg001.renderOwners).toBeNull()
  expect((await detail("pg001")).renderTree).toBeNull()
  expect(selection("pg001")?.node).toBe("page-sectioning")
  // Untouched page keeps its positioned owner.
  expect(PageRenderOwners.parse(pages.pg002.renderOwners).status).toBe("positioned")
})

it("an unreadable positioned row has no owner and never falls back to the semantic tree", async () => {
  const version = insertRaw("pg001", "{not json")
  const pages = await list()
  expect(PageRenderOwners.parse(pages.pg001.renderOwners)).toEqual({ status: "unreadable", version })
  expect(PageRenderTree.parse((await detail("pg001")).renderTree)).toEqual({ status: "unreadable", version })
  // The resolver also refuses a semantic fallback here.
  expect(selection("pg001")).toBeNull()
  // A schema-invalid (but parseable) positioned row is treated the same way.
  const invalid = insertRaw("pg002", JSON.stringify({ sections: "nope" }))
  expect(PageRenderOwners.parse((await list()).pg002.renderOwners)).toEqual({ status: "unreadable", version: invalid })
  // Semantic rows are still reported for Sectioning.
  expect(pages.pg001.sections.map(section => section.sectionId)).toEqual(["pg001_sec002", "pg001_sec003"])
})

it("an older book with its positioned tree in page-sectioning lists those sections directly", async () => {
  // Legacy producer: no dedicated positioned node; page-sectioning is the render tree.
  const positioned = read(storage => storage.getLatestNodeData("fixed-layout-sectioning", "pg001")?.data)
  const db = storageModule.openBookDb(path.join(root, label, `${label}.db`))
  try {
    // Simulate the legacy layout on a temp copy of this synthetic book only.
    db.run("DELETE FROM node_current WHERE node = 'fixed-layout-sectioning'")
    db.run("DELETE FROM node_data WHERE node = 'fixed-layout-sectioning'")
  } finally { db.close() }
  read(storage => storage.putNodeData("page-sectioning", "pg001", positioned))
  const pages = await list()
  expect(pages.pg001.renderOwners).toBeNull()
  expect(pages.pg001.sections.map(section => section.sectionId)).toEqual(["pg001_sec001"])
  expect(selection("pg001")?.node).toBe("page-sectioning")
})
