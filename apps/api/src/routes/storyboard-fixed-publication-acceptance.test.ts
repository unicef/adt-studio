// Route-level acceptance of fixed-layout publication identity and preservation
// (#1206). It uses the actual Hono routes (stages, pages, adt-preview,
// package), book storage and the real fixed-layout renderer, which makes no
// model call; no provider is configured. Only screenshots are stubbed.
//
// The fixture deliberately gives pg001's semantic Sectioning section and leaf
// IDs that never occur in its positioned render (pg001_sec002/003 with
// pg001_gp00N_tx001, against the renderer's pg001_sec001 with pg001_p00N).
// pg002 is the collision control: its first semantic section is also
// pg002_sec001. The approved contract (SPEC-0003) is that fixed output is owned
// by the saved positioned tree, never by a semantic section or an array index.
// This file checks the backend side of that contract only; Studio's fixed-
// layout list/editor surfaces are not exercised here.
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest"
import type { Storage } from "@adt/storage"
import { PIPELINE, type DrawItem } from "@adt/types"

vi.mock("@adt/pipeline", async original => ({
  ...await original<typeof import("@adt/pipeline")>(),
  createScreenshotRenderer: async () => ({ screenshot: async () => "c2NyZWVuc2hvdA==", close: async () => {} }),
}))

const label = "fixed"
const prompts = path.resolve("prompts")
let root: string, configPath: string, assets: string, app: Hono
let service: { getStatus: (label: string) => { active: { status: string; error?: string } | null } }
let storageModule: typeof import("@adt/storage")
let pipelineModule: typeof import("@adt/pipeline")

type Leaf = { nodeId: string; role: string; text: string }
const paragraph = (textId: string, top: number, text: string): DrawItem =>
  ({ kind: "paragraph", textId, top, left: 40, lineHeight: 24, segments: [{ text, style: { "font-size": "18px" } }], text })
const fixturePages = {
  pg001: {
    pageNumber: 1,
    positioned: [paragraph("pg001_p001", 60, "Rivers of the North"), paragraph("pg001_p002", 140, "Rivers carry water to the sea."), paragraph("pg001_p003", 420, "Mountains are tall and cold.")],
    semantic: [
      { sectionId: "pg001_sec002", leaves: [{ nodeId: "pg001_gp001_tx001", role: "chapter_title", text: "Rivers of the North" }, { nodeId: "pg001_gp002_tx001", role: "text", text: "Rivers carry water to the sea." }] },
      { sectionId: "pg001_sec003", leaves: [{ nodeId: "pg001_gp003_tx001", role: "text", text: "Mountains are tall and cold." }] },
    ],
  },
  pg002: {
    pageNumber: 2,
    positioned: [paragraph("pg002_p001", 60, "Lakes"), paragraph("pg002_p002", 140, "Lakes hold still water.")],
    semantic: [
      { sectionId: "pg002_sec001", leaves: [{ nodeId: "pg002_gp001_tx001", role: "chapter_title", text: "Lakes" }] },
      { sectionId: "pg002_sec002", leaves: [{ nodeId: "pg002_gp002_tx001", role: "text", text: "Lakes hold still water." }] },
    ],
  },
} satisfies Record<string, { pageNumber: number; positioned: DrawItem[]; semantic: Array<{ sectionId: string; leaves: Leaf[] }> }>
type PageId = keyof typeof fixturePages
const pageIds = Object.keys(fixturePages) as PageId[]
const positionedText = (drawItems: DrawItem[]) => ({ drawItems, pageWidth: 600, pageHeight: 800, renderWidth: 600, renderHeight: 800 })
const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
  "1f15c4890000000d49444154789c6360f8cfc0f01f0005000201a5e7d6c80000000049454e44ae426082", "hex")

/** Extract and Sectioning output only. Storyboard comes from the actual stage run. */
function seed() {
  read(storage => {
    for (const pageId of pageIds) {
      const page = fixturePages[pageId]
      storage.putExtractedPage({ pageId, pageNumber: page.pageNumber, text: page.positioned.map(item => item.kind === "paragraph" ? item.text : "").join("\n"), images: [],
        positionedText: positionedText(page.positioned),
        pageImage: { pageId, imageId: `${pageId}_page`, buffer: png, hash: `fixture-${pageId}`, width: 1, height: 1, format: "png" } })
      // putExtractedPage stores the page row and images only. The fixed renderer
      // reads the separate positioned-text node that Extract writes.
      storage.putNodeData("positioned-text", pageId, positionedText(page.positioned))
      storage.putNodeData("image-filtering", pageId, { images: [] })
      storage.putNodeData("page-sectioning", pageId, { source: "ai", reasoning: "fixture", sections: page.semantic.map(section => ({
        sectionId: section.sectionId, sectionType: "text_only", pageNumber: page.pageNumber, isPruned: false, backgroundColor: "#ffffff", textColor: "#000000",
        nodes: section.leaves.map(leaf => ({ ...leaf, isPruned: false })) })) })
    }
    for (const stage of PIPELINE) if (stage.name === "extract" || stage.name === "sectioning") for (const step of stage.steps) storage.markStepCompleted(step.name)
  })
  storageModule.writeSectioningLifecycle(path.join(root, label), "page", true)
}

/** Name and SHA-256 of every file under a directory, for unchanged-asset checks. */
function treeDigest(dir: string): string[] {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort().map(name => `${name} ${createHash("sha256").update(fs.readFileSync(path.join(dir, name))).digest("hex")}`)
}
let sourceAssetsDigest: string[]
beforeAll(() => {
  // Packaging reads reader assets from a private copy, so the checkout's
  // assets/adt is never a write target. Prebuilt bundles come from `pnpm build`.
  const source = path.resolve("assets/adt")
  for (const bundle of ["base.bundle.min.js", "base.bundle.local.js"]) {
    expect(fs.existsSync(path.join(source, bundle)), `${bundle} is missing: run pnpm build first`).toBe(true)
  }
  sourceAssetsDigest = treeDigest(source)
  assets = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fixed-acceptance-assets-")), "adt")
  fs.cpSync(source, assets, { recursive: true })
})
afterAll(() => {
  expect(treeDigest(path.resolve("assets/adt"))).toEqual(sourceAssetsDigest)
  fs.rmSync(path.dirname(assets), { recursive: true, force: true })
})

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "fixed-acceptance-")); configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\ndefault_render_strategy: fixed_layout\nrender_strategies:\n  fixed_layout:\n    render_type: fixed_layout\n")
  storageModule = await import("@adt/storage")
  pipelineModule = await import("@adt/pipeline")
  const [{ createPageRoutes }, { createPackageRoutes }, { createAdtPreviewRoutes }, { createStageRoutes }, { createStageRunner }, { createStageService }, { createBookEventBus }, { createPageErrorDecisions }, { errorHandler }] = await Promise.all([
    import("./pages.js"), import("./package.js"), import("./adt-preview.js"), import("./stages.js"), import("../services/stage-runner.js"),
    import("../services/stage-service.js"), import("../services/book-event-bus.js"), import("../services/page-error-decisions.js"), import("../middleware/error-handler.js")])
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus), stageService = createStageService(createStageRunner(), bus, decisions)
  service = stageService
  app = new Hono().onError(errorHandler)
    .route("/", createStageRoutes(stageService, bus, decisions, root, prompts, "", configPath))
    .route("/", createAdtPreviewRoutes(root, assets, configPath, prompts))
    .route("/", createPackageRoutes(root, assets, configPath, undefined, prompts))
    .route("/", createPageRoutes(root, prompts, "", configPath))
  seed()
  await runStoryboard()
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

function read<T>(fn: (storage: Storage) => T): T {
  const storage = storageModule.createBookStorage(label, root)
  try { return fn(storage) } finally { storage.close() }
}
async function call(method: string, url: string, body?: unknown) {
  const response = await app.request(url, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  return { status: response.status, text: await response.text() }
}
async function ok<T = Record<string, unknown>>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await call(method, url, body)
  expect(response.status, response.text).toBe(200)
  return JSON.parse(response.text) as T
}
/** The ordinary Storyboard stage run Studio starts; it must finish successfully. */
async function runStoryboard() {
  await ok("POST", `/books/${label}/stages/run`, { fromStage: "storyboard", toStage: "storyboard" })
  await vi.waitFor(() => {
    const active = service.getStatus(label).active
    if (active?.status === "failed") throw new Error(`Storyboard run failed: ${active.error}`)
    expect(active).toBeNull()
  }, { timeout: 15_000 })
}

type Tree = { sections: Array<{ sectionId: string; isPruned: boolean; nodes: Array<Leaf & { isPruned: boolean }> }> }
type PageResponse = { sectioningTree: Tree; versions: { sectioning: number; rendering: number }; rendering: { sections: Array<{ sectionId?: string; sectionIndex: number; html: string }> } }
const page = (pageId: PageId) => ok<PageResponse>("GET", `/books/${label}/pages/${pageId}`)
const sourceUpdateStages = async () => (await ok<{ sourceUpdateStages: string[] }>("GET", `/books/${label}/step-status`)).sourceUpdateStages

const RENDER_NODES = ["fixed-layout-sectioning", "web-rendering", "positioned-text", "image-filtering"] as const
/** Complete history and selection of a page's render inputs and published pair. */
const renderPair = (pageId: PageId) => read(storage => Object.fromEntries(RENDER_NODES.map(node =>
  [node, { rows: storage.getAllNodeVersions(node, pageId), selected: storage.getSelectedNodeVersion(node, pageId) }])))
const sectioningVersions = (pageId: PageId) => read(storage => ({
  versions: storage.getAllNodeVersions("page-sectioning", pageId).map(row => row.version), selected: storage.getSelectedNodeVersion("page-sectioning", pageId) }))
/** Section owner, `data-id`s and visible text of one selected rendering. */
const renderedOwners = (pageId: PageId) => read(storage => {
  const rendering = storage.getLatestNodeData("web-rendering", pageId)?.data as { renderTreeVersion?: number; sections: Array<{ sectionId: string; sectionIndex: number; html: string }> }
  return { renderTreeVersion: rendering.renderTreeVersion, sections: rendering.sections.map(section => ({ sectionId: section.sectionId, sectionIndex: section.sectionIndex,
    dataIds: [...section.html.matchAll(/data-id="([^"]+)"/g)].map(match => match[1]) })) }
})
const previewEntries = () => ok<Array<{ section_id: string; href: string; page_number: number }>>("GET", `/books/${label}/adt-preview/content/pages.json`)
async function packageBook() {
  const packaged = await ok<{ warnings: Array<{ kind: string; pageId?: string }> }>("POST", `/books/${label}/package-adt`)
  const bundle = path.join(root, label, "adt")
  const files = fs.readdirSync(bundle).filter(name => /^pg\d+_sec\d+\.html$/.test(name)).sort()
  return {
    changedPages: packaged.warnings.filter(warning => warning.kind === "storyboard-source-changed").map(warning => warning.pageId).sort(),
    pages: JSON.parse(fs.readFileSync(path.join(bundle, "content", "pages.json"), "utf8")) as unknown,
    files: Object.fromEntries(files.map(name => [name, fs.readFileSync(path.join(bundle, name), "utf8")])),
  }
}
const OWNERS = [
  { section_id: "pg001_sec001", href: "pg001_sec001.html", page_number: 1 },
  { section_id: "pg002_sec001", href: "pg002_sec001.html", page_number: 2 },
]

it("fixed output is owned by the positioned tree in rendering, reading order, preview and package, never by semantic IDs or indexes", async () => {
  // The actual run published one positioned owner per page, paired by version.
  for (const pageId of pageIds) {
    const pair = renderPair(pageId)
    expect(pair["fixed-layout-sectioning"].rows.map(row => row.version)).toEqual([1])
    expect(pair["web-rendering"].rows.map(row => row.version)).toEqual([1])
    const tree = read(storage => storage.getLatestNodeData("fixed-layout-sectioning", pageId)?.data) as Tree
    expect(tree.sections.map(section => [section.sectionId, section.nodes.map(node => node.nodeId)]))
      .toEqual([[`${pageId}_sec001`, fixturePages[pageId].positioned.map(item => item.kind === "paragraph" ? item.textId : "")]])
    expect(renderedOwners(pageId)).toEqual({ renderTreeVersion: 1, sections: [{ sectionId: `${pageId}_sec001`, sectionIndex: 0, dataIds: tree.sections[0].nodes.map(node => node.nodeId) }] })
    expect(read(storage => pipelineModule.getRenderSectioningSelection(storage, pageId)?.node)).toBe("fixed-layout-sectioning")
  }
  // pg001: no semantic section or leaf ID occurs in its output.
  const semantic = (await page("pg001")).sectioningTree.sections
  expect(semantic.map(section => section.sectionId)).toEqual(["pg001_sec002", "pg001_sec003"])
  const rendered = renderedOwners("pg001").sections.flatMap(section => [section.sectionId, ...section.dataIds])
  expect(semantic.flatMap(section => [section.sectionId, ...section.nodes.map(node => node.nodeId)]).filter(id => rendered.includes(id))).toEqual([])

  // Reading order resolves each page's positioned owner, at the page's own slot.
  const order = read(storage => pipelineModule.resolveReadingOrder(storage).items)
  expect(order.map(item => item.kind === "section" ? [item.id, item.pageId, item.sectionIndex] : [item.id])).toEqual([["pg001_sec001", "pg001", 0], ["pg002_sec001", "pg002", 0]])

  // Preview serves exactly those owners; a semantic section ID is not an output page.
  expect(await previewEntries()).toEqual(OWNERS)
  const owned = await call("GET", `/books/${label}/adt-preview/pg001_sec001.html`)
  expect(owned.status).toBe(200)
  expect(owned.text).toContain('data-id="pg001_p003"')
  expect(owned.text).toContain("Mountains are tall and cold.")
  for (const semanticId of ["pg001_sec002", "pg001_sec003", "pg002_sec002"]) {
    expect((await call("GET", `/books/${label}/adt-preview/${semanticId}.html`)).status, semanticId).toBe(404)
  }

  // The packaged bundle agrees with reading order and preview.
  const packaged = await packageBook()
  expect(packaged.changedPages).toEqual([])
  expect(packaged.pages).toEqual(OWNERS)
  expect(Object.keys(packaged.files)).toEqual(["pg001_sec001.html", "pg002_sec001.html"])
  expect([...packaged.files["pg001_sec001.html"].matchAll(/data-id="(pg001_[^"]+)"/g)].map(match => match[1])).toEqual(["pg001_p001", "pg001_p002", "pg001_p003"])
}, 60_000)

it("semantic text, role and prune saves leave the positioned pair and every output untouched; identical saves and a rerun add nothing; restore moves only the selection", async () => {
  const pairs = Object.fromEntries(pageIds.map(pageId => [pageId, renderPair(pageId)]))
  const packagedBefore = await packageBook()

  // Text, through the Storyboard save body Studio sends from the content panel.
  const before = await page("pg001")
  const textTree = structuredClone(before.sectioningTree)
  textTree.sections[0].nodes[1].text = "Rivers carry water to the ocean."
  await ok("PUT", `/books/${label}/pages/pg001/storyboard`, { sectioning: textTree, renderingInSync: false, baseVersion: before.versions.sectioning, renderingBaseVersion: before.versions.rendering })
  // Role, through the Sectioning editor's save.
  const lakes = await page("pg002")
  const roleTree = structuredClone(lakes.sectioningTree)
  roleTree.sections[1].nodes[0].role = "heading"
  await ok("PUT", `/books/${label}/pages/pg002/sectioning`, { ...roleTree, baseVersion: lakes.versions.sectioning })
  // Prune, through the Overview's "Exclude from render" body: once on pg001's
  // non-colliding second section, once on pg002's section whose ID collides
  // with the positioned owner.
  for (const [pageId, sectionId] of [["pg001", "pg001_sec003"], ["pg002", "pg002_sec001"]] as const) {
    const current = await page(pageId)
    const pruned = structuredClone(current.sectioningTree)
    for (const section of pruned.sections) if (section.sectionId === sectionId) section.isPruned = true
    await ok("PUT", `/books/${label}/pages/${pageId}/storyboard`, { sectioning: pruned, baseVersion: current.versions.sectioning, renderingInSync: true })
  }
  expect(sectioningVersions("pg001")).toEqual({ versions: [1, 2, 3], selected: 3 })
  expect(sectioningVersions("pg002")).toEqual({ versions: [1, 2, 3], selected: 3 })
  expect((await page("pg002")).sectioningTree.sections.map(section => [section.sectionId, section.isPruned])).toEqual([["pg002_sec001", true], ["pg002_sec002", false]])

  // The positioned inputs and pair are byte-for-byte unchanged, so no source
  // difference exists, and every output still shows the positioned text.
  for (const pageId of pageIds) expect(renderPair(pageId), pageId).toEqual(pairs[pageId])
  expect(await sourceUpdateStages()).toEqual([])
  expect(await previewEntries()).toEqual(OWNERS)
  const packagedAfter = await packageBook()
  expect(packagedAfter.changedPages).toEqual([])
  expect(packagedAfter.pages).toEqual(packagedBefore.pages)
  expect(packagedAfter.files).toEqual(packagedBefore.files)
  expect(packagedAfter.files["pg001_sec001.html"]).toContain("Rivers carry water to the sea.")
  expect(packagedAfter.files["pg001_sec001.html"]).toContain("Mountains are tall and cold.")

  // Identical saves through both endpoints write no version.
  const same = await page("pg002")
  await ok("PUT", `/books/${label}/pages/pg002/sectioning`, { ...same.sectioningTree, baseVersion: same.versions.sectioning })
  await ok("PUT", `/books/${label}/pages/pg002/storyboard`, { sectioning: same.sectioningTree, renderingInSync: true, baseVersion: same.versions.sectioning })
  expect(sectioningVersions("pg002")).toEqual({ versions: [1, 2, 3], selected: 3 })
  // An ordinary Storyboard rerun has no fixed work: the semantic edits are
  // not "applied", and no version is added anywhere.
  await runStoryboard()
  for (const pageId of pageIds) expect(renderPair(pageId), pageId).toEqual(pairs[pageId])
  expect(sectioningVersions("pg001")).toEqual({ versions: [1, 2, 3], selected: 3 })

  // Restoring a semantic version moves only its selection, both ways.
  await ok("POST", `/books/${label}/versions/page-sectioning/pg001/restore`, { version: 1, baseVersion: 3 })
  expect(sectioningVersions("pg001")).toEqual({ versions: [1, 2, 3], selected: 1 })
  expect((await page("pg001")).sectioningTree.sections[0].nodes[1].text).toBe("Rivers carry water to the sea.")
  await ok("POST", `/books/${label}/versions/page-sectioning/pg001/restore`, { version: 3, baseVersion: 1 })
  expect(sectioningVersions("pg001")).toEqual({ versions: [1, 2, 3], selected: 3 })
  for (const pageId of pageIds) expect(renderPair(pageId), pageId).toEqual(pairs[pageId])
  expect(await previewEntries()).toEqual(OWNERS)
}, 90_000)

it("a positioned input change flags only its page; the actual rerun republishes only that pair and clears the flag", async () => {
  const untouched = { pair: renderPair("pg001"), sectioning: sectioningVersions("pg001") }
  const semanticPg002 = sectioningVersions("pg002")
  // A new positioned-text version, as an extraction repair would write it.
  const changed = fixturePages.pg002.positioned.map(item => item.kind === "paragraph" && item.textId === "pg002_p002"
    ? { ...item, text: "Lakes hold still and deep water.", segments: [{ text: "Lakes hold still and deep water." }] } : item)
  read(storage => storage.putNodeData("positioned-text", "pg002", positionedText(changed)))

  expect(await sourceUpdateStages()).toEqual(["storyboard"])
  expect((await packageBook()).changedPages).toEqual(["pg002"])

  await runStoryboard()
  const pair = renderPair("pg002")
  expect(pair["positioned-text"].rows.map(row => row.version)).toEqual([1, 2])
  expect(pair["fixed-layout-sectioning"]).toMatchObject({ selected: 2 })
  expect(pair["fixed-layout-sectioning"].rows.map(row => row.version)).toEqual([1, 2])
  expect(pair["web-rendering"]).toMatchObject({ selected: 2 })
  expect(pair["web-rendering"].rows.map(row => row.version)).toEqual([1, 2])
  // Same positioned owner and leaf IDs, new text, paired with the new tree.
  expect(renderedOwners("pg002")).toEqual({ renderTreeVersion: 2, sections: [{ sectionId: "pg002_sec001", sectionIndex: 0, dataIds: ["pg002_p001", "pg002_p002"] }] })
  // pg001 and every semantic tree are untouched.
  expect({ pair: renderPair("pg001"), sectioning: sectioningVersions("pg001") }).toEqual(untouched)
  expect(sectioningVersions("pg002")).toEqual(semanticPg002)

  expect(await sourceUpdateStages()).toEqual([])
  const packaged = await packageBook()
  expect(packaged.changedPages).toEqual([])
  expect(packaged.pages).toEqual(OWNERS)
  expect(packaged.files["pg002_sec001.html"]).toContain("Lakes hold still and deep water.")
}, 60_000)
