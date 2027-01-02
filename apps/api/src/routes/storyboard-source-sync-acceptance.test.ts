// Route-level acceptance of saved Storyboard source divergence and single-save
// versioning. The suite uses actual Hono routes, book storage and writer
// admission; its rendering cases also exercise the LLM client, renderer and
// page publication. Only the provider backend is replaced in-process, and
// screenshots are stubbed. No network or paid model is used. Page routes are
// mounted without a TaskService, so re-render requests run inline and return
// their outcome; the app queues them as tasks instead (see the unprune case).
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import type { Storage } from "@adt/storage"
import type { StructuredTextRequest } from "@adt/llm"
import { PIPELINE, StoryboardProtectionSnapshot, type StoryboardConsent } from "@adt/types"

const provider = vi.hoisted(() => ({ calls: [] as string[], fail: false }))
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  const registry = real.createProviderRegistry().register({
    manifest: { id: "ollama", displayName: "source sync fixture", modalities: ["structured-text"], credentialFields: [], defaultModels: { "structured-text": "render" },
      capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } } },
    credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "source-sync-fixture", configurableOrigin: true }),
    createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
      const text = (content: unknown): string => typeof content === "string" ? content : Array.isArray(content)
        ? content.map(part => (part as { type: string }).type === "text" ? (part as { text: string }).text : "").join("") : ""
      const sent = [request.system ?? "", ...request.messages.map(message => text(message.content))].join("\n")
      provider.calls.push(sent)
      if (provider.fail) throw new Error("fixture provider failure")
      const target = /target=\[([^|\]]*)\|([^|\]]*)\|([^\]]*)\]/.exec(sent)
      if (!target) throw new Error("Expected the rendered prompt context")
      const leaves = target[3].split(";").filter(Boolean).map(leaf => leaf.split("~"))
      return { object: { reasoning: "generated", content: `<div id="content"><section data-section-type="${target[1]}" data-section-id="${target[2]}">${leaves.map(([id, type, value]) => type === "heading" ? `<h2 class="adt-h2" data-id="${id}">${value}</h2>` : `<p data-id="${id}">${value}</p>`).join("")}</section></div>` } as T,
        usage: { inputTokens: 1, outputTokens: 1 } }
    } }),
  }).freeze()
  return { ...real, createLLMModel: (options: Parameters<typeof real.createLLMModel>[0]) => real.createLLMModel({ ...options, registry }) }
})
vi.mock("@adt/pipeline", async original => ({
  ...await original<typeof import("@adt/pipeline")>(),
  createScreenshotRenderer: async () => ({ screenshot: async () => "c2NyZWVuc2hvdA==", close: async () => {} }),
}))

type Tree = { reasoning: string; sections: Array<{ sectionId: string; isPruned: boolean; nodes: Array<Record<string, unknown>> } & Record<string, unknown>> }
const label = "book"
let root: string, configPath: string, prompts: string, app: Hono
const cleanup: string[] = []
let storageModule: typeof import("@adt/storage")

const leaf = (page: number, index: number) => `p${page}_text${index}`
const section = (page: number, index: number, isPruned = false) => ({ sectionId: `p${page}_sec00${index}`, sectionType: "text", pageNumber: page,
  isPruned, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: leaf(page, index), role: "text", text: `Words ${page}.${index}`, isPruned: false }] })
const legacyHtml = (page: number, index: number) => `<section data-section-id="p${page}_sec00${index}"><p data-id="${leaf(page, index)}">Words ${page}.${index}</p></section>`

/** Older-book fixture: Sectioning and rendering exist, but no source evidence
 * was ever recorded. `missing` pages keep a pruned section without HTML. */
function seed({ prunedWithoutHtml = false } = {}) {
  read(storage => {
    for (const n of [1, 2]) {
      const pageId = `p${n}`
      storage.putExtractedPage({ pageId, pageNumber: n, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [],
        pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from(`pixels ${n}`), hash: `fixture-${n}`, width: 10, height: 20, format: "png" } })
      const pruned = prunedWithoutHtml && n === 1
      storage.putNodeData("page-sectioning", pageId, { reasoning: "fixture", sections: [section(n, 1), section(n, 2, pruned)] })
      storage.putNodeData("web-rendering", pageId, { sections: [1, 2].filter(index => !(pruned && index === 2)).map((index, sectionIndex) => ({
        sectionId: `p${n}_sec00${index}`, sectionIndex, sectionType: "text", reasoning: "retained", html: legacyHtml(n, index) })) })
      storage.putNodeData("image-filtering", pageId, { images: [] })
    }
    for (const stage of PIPELINE) for (const step of stage.steps) storage.markStepCompleted(step.name)
  })
  storageModule.writeSectioningLifecycle(path.join(root, label), "page", true)
}

async function createApp() {
  storageModule = await import("@adt/storage")
  const [{ createBookRoutes }, { createPageRoutes }, { createPackageRoutes }, { createStageRoutes }, { createStageRunner }, { createStageService }, { createBookEventBus }, { createPageErrorDecisions }, { errorHandler }] = await Promise.all([
    import("./books.js"), import("./pages.js"), import("./package.js"), import("./stages.js"), import("../services/stage-runner.js"),
    import("../services/stage-service.js"), import("../services/book-event-bus.js"), import("../services/page-error-decisions.js"), import("../middleware/error-handler.js")])
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus), service = createStageService(createStageRunner(), bus, decisions)
  return new Hono().onError(errorHandler)
    .route("/", createBookRoutes(root, undefined, configPath, undefined, undefined, prompts))
    .route("/", createStageRoutes(service, bus, decisions, root, prompts, "", configPath))
    .route("/", createPackageRoutes(root, path.resolve("assets/adt"), configPath))
    .route("/", createPageRoutes(root, prompts, "", configPath))
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "source-sync-acceptance-")); configPath = path.join(root, "config.yaml"); prompts = path.join(root, "prompts")
  fs.mkdirSync(prompts)
  fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\ndefault_model: ollama:render\ndefault_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      max_retries: 0\n")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), '{% chat role: "system" %}RENDER target=[{{ section_type }}|{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text_type }}~{{ leaf.text }};{% endfor %}]{% endchat %}')
  provider.calls = []; provider.fail = false
})
afterEach(() => { vi.restoreAllMocks(); for (const dir of [root, ...cleanup.splice(0)]) fs.rmSync(dir, { recursive: true, force: true }) })

function read<T>(fn: (storage: Storage) => T): T {
  const storage = storageModule.createBookStorage(label, root)
  try { return fn(storage) } finally { storage.close() }
}
async function call(method: string, url: string, body?: unknown) {
  const response = await app.request(url, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  return { status: response.status, body: await response.json() as Record<string, unknown> & { code?: string } }
}
async function ok<T = Record<string, unknown>>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await call(method, url, body)
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body as unknown as T
}
/** Only the response fields these assertions read. */
type RenderedSection = { sectionId: string; html: string } & Record<string, unknown>
type PageResponse = { sectioningTree: Tree; versions: { sectioning: number; rendering: number }; rendering: { sections: RenderedSection[] } & Record<string, unknown> }
type StatusResponse = { sourceUpdateStages: string[]; storyboardSourceDifferences: Array<{ pageId: string; sectionId: string; layout: string }>; coverage: { complete: boolean; missingSections: unknown[] }; storyboardProtection?: unknown }
const page = (pageId: string) => ok<PageResponse>("GET", `/books/${label}/pages/${pageId}`)
const status = () => ok<StatusResponse>("GET", `/books/${label}/step-status`)
const stageFlagged = async () => (await status()).sourceUpdateStages.includes("storyboard")
/** #1206: the exact stable owners step-status names, in page and rendering order. */
const owners = async () => (await status()).storyboardSourceDifferences.map(owner => `${owner.pageId}:${owner.sectionId}:${owner.layout}`)
/** Exact page identities from the live warning list (the package route reads it even on a cache hit). */
async function flaggedPages() {
  const packaged = await ok<{ warnings: Array<{ kind: string; pageId: string }> }>("POST", `/books/${label}/package-adt`)
  return packaged.warnings.filter(warning => warning.kind === "storyboard-source-changed").map(warning => warning.pageId).sort()
}
async function expectFlagged(pages: string[]) {
  expect(await flaggedPages()).toEqual(pages)
  expect(await stageFlagged()).toBe(pages.length > 0)
  // The owner projection and the page warning come from the same facts.
  expect([...new Set((await owners()).map(owner => owner.split(":")[0]))].sort()).toEqual(pages)
}

const versions = (pageId: string) => read(storage => ({
  sectioning: storage.getAllNodeVersions("page-sectioning", pageId).length, rendering: storage.getAllNodeVersions("web-rendering", pageId).length,
  selectedSectioning: storage.getSelectedNodeVersion("page-sectioning", pageId), selectedRendering: storage.getSelectedNodeVersion("web-rendering", pageId),
}))
function expectVersionDelta(before: ReturnType<typeof versions>, after: ReturnType<typeof versions>, sectioning: number, rendering: number) {
  expect({ sectioning: after.sectioning - before.sectioning, rendering: after.rendering - before.rendering }).toEqual({ sectioning, rendering })
  if (!sectioning) expect(after.selectedSectioning).toBe(before.selectedSectioning)
  if (!rendering) expect(after.selectedRendering).toBe(before.selectedRendering)
}
/** Full history, selected pointers and source evidence of one page, plus every stored image byte. */
const untouched = (pageId: string) => read(storage => {
  const nodes = ["page-sectioning", "web-rendering", "fixed-layout-sectioning", "image-filtering"]
  const evidence = storage.getNodeItemIds("source-generation-state").filter(key => key.includes(`"${pageId}"`))
  const images = path.join(root, label, "images")
  return {
    history: Object.fromEntries(nodes.map(node => [node, { rows: storage.getAllNodeVersions(node, pageId), selected: storage.getSelectedNodeVersion(node, pageId) }])),
    evidence: Object.fromEntries(evidence.map(key => [key, storage.getAllNodeVersions("source-generation-state", key)])),
    media: fs.readdirSync(images).sort().map(name => [name, createHash("sha256").update(fs.readFileSync(path.join(images, name))).digest("hex")]),
  }
})
const evidenceKeys = (pageId: string) => read(storage => storage.getNodeItemIds("source-generation-state").filter(key => key.includes(`"${pageId}"`)))

async function editSectioning(pageId: string, edit: (tree: Tree) => void) {
  const current = await page(pageId), tree = structuredClone(current.sectioningTree)
  edit(tree)
  return ok("PUT", `/books/${label}/pages/${pageId}/sectioning`, { ...tree, baseVersion: current.versions.sectioning })
}
async function saveStoryboard(pageId: string, body: (tree: Tree, current: PageResponse) => Record<string, unknown>) {
  const current = await page(pageId), tree = structuredClone(current.sectioningTree)
  return call("PUT", `/books/${label}/pages/${pageId}/storyboard`, { baseVersion: current.versions.sectioning, renderingBaseVersion: current.versions.rendering, ...body(tree, current) })
}
async function consent(action: "section" | "restore", pageId: string, sectionIds: string[]): Promise<StoryboardConsent> {
  const snapshot = StoryboardProtectionSnapshot.parse((await ok<StatusResponse>("GET", `/books/${label}/step-status?storyboardProtection=true`)).storyboardProtection)
  return { action, inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(entry => entry.pageId === pageId), sectionIds }
}
/** The request body Studio's Sectioning overview sends after saving an unpruned
 * section that has no HTML: an unprune origin and the stable owner, without
 * consent. Here it runs inline; the app submits it as a queued task. */
const unpruneSection = (pageId: string, sectionIndex: number) => call("POST", `/books/${label}/pages/${pageId}/re-render?sectionIndex=${sectionIndex}`, {
  origin: { kind: "unprune", scope: "section" }, targetSectionId: `${pageId}_sec00${sectionIndex + 1}` })
async function rerenderSection(pageId: string, sectionIndex: number) {
  const targetSectionId = `${pageId}_sec00${sectionIndex + 1}`
  return call("POST", `/books/${label}/pages/${pageId}/re-render?sectionIndex=${sectionIndex}`, {
    origin: { kind: "section-rerender", scope: "section" }, targetSectionId, consent: await consent("section", pageId, [targetSectionId]) })
}

/** One save changes both p1 sections; another changes only a p2 role. Role
 * edits are not text mirrors, so the saved source stays visibly unrendered. */
async function editBothPages() {
  await editSectioning("p1", tree => { tree.sections[0].nodes[0].role = "heading"; tree.sections[1].nodes[0].role = "heading" })
  await editSectioning("p2", tree => { tree.sections[1].nodes[0].role = "heading" })
}
/** Attempt records neither create nor clear the source difference. */
async function expectAttemptIndependence(expected: boolean) {
  const named = await owners()
  read(storage => storage.recordStepError("web-rendering", "fixture failure"))
  expect(await stageFlagged()).toBe(expected)
  expect(await owners()).toEqual(named)
  read(storage => storage.clearStepRuns(["web-rendering"]))
  expect(await stageFlagged()).toBe(expected)
  expect(await owners()).toEqual(named)
  read(storage => storage.markStepCompleted("web-rendering"))
  expect(await stageFlagged()).toBe(expected)
  expect(await owners()).toEqual(named)
}

it("legacy output is observed before a source edit, and attempt records neither create nor clear the difference", async () => {
  app = await createApp()
  seed()
  // An older book with no recorded source evidence is not reported as changed.
  expect(evidenceKeys("p1")).toEqual([])
  expect(await stageFlagged()).toBe(false)
  expect(await owners()).toEqual([])
  await expectAttemptIndependence(false)
  const legacyRendering = versions("p1")

  // Each save first observes the legacy output and never rewrites it.
  await editBothPages()
  expect(evidenceKeys("p1")).toEqual([JSON.stringify(["web-rendering", "p1", legacyRendering.selectedRendering])])
  expectVersionDelta(legacyRendering, versions("p1"), 1, 0)
  await expectFlagged(["p1", "p2"])
  expect(await owners()).toEqual(["p1:p1_sec001:reflowable", "p1:p1_sec002:reflowable", "p2:p2_sec002:reflowable"])
  expect((await status()).coverage.complete).toBe(true)
  await expectAttemptIndependence(true)
  expect(provider.calls).toEqual([])
})

it("updating stable owners clears only their own difference, and the last one clears the book", async () => {
  app = await createApp()
  seed()
  await editBothPages()
  expect(await owners()).toEqual(["p1:p1_sec001:reflowable", "p1:p1_sec002:reflowable", "p2:p2_sec002:reflowable"])

  // Updating p2's changed owner clears only p2; p1 and its evidence are untouched.
  const p1 = untouched("p1")
  expect((await rerenderSection("p2", 1)).status).toBe(200)
  expect(provider.calls).toHaveLength(1)
  expect(provider.calls[0]).toContain("p2_text2~heading~Words 2.2")
  await expectFlagged(["p1"])
  expect(await owners()).toEqual(["p1:p1_sec001:reflowable", "p1:p1_sec002:reflowable"])
  expect(untouched("p1")).toEqual(p1)

  // Updating one of p1's two changed owners keeps the page reported and names
  // exactly the remaining owner.
  const p2 = untouched("p2")
  expect((await rerenderSection("p1", 0)).status).toBe(200)
  expect(provider.calls[1]).toContain("p1_text1~heading~Words 1.1")
  expect(await stageFlagged()).toBe(true)
  expect(await owners()).toEqual(["p1:p1_sec002:reflowable"])
  expect(untouched("p2")).toEqual(p2)
  // Updating the last changed owner clears the notice for the whole book.
  expect((await rerenderSection("p1", 1)).status).toBe(200)
  expect(await stageFlagged()).toBe(false)
  expect(await owners()).toEqual([])
  expect(untouched("p2")).toEqual(p2)
  expect(provider.calls).toHaveLength(3)
})

it("selecting the old rendering reintroduces the difference, and a reopened book derives it again", async () => {
  app = await createApp()
  seed()
  const legacyRendering = versions("p1")
  await editSectioning("p1", tree => { tree.sections[0].nodes[0].role = "heading" })
  expect(await stageFlagged()).toBe(true)
  expect((await rerenderSection("p1", 0)).status).toBe(200)
  expect(await stageFlagged()).toBe(false)

  // Selecting the old legacy rendering again reports its difference again,
  // moving only the pointer: no rendering, source or evidence copy is written.
  const beforeRestore = untouched("p1"), p2Current = untouched("p2")
  const restore = await call("POST", `/books/${label}/versions/web-rendering/p1/restore`, {
    version: legacyRendering.selectedRendering, baseVersion: beforeRestore.history["web-rendering"].selected, storyboardConsent: await consent("restore", "p1", []) })
  expect(restore.status, JSON.stringify(restore.body)).toBe(200)
  const restored = untouched("p1")
  expect(restored.history["web-rendering"]).toEqual({ ...beforeRestore.history["web-rendering"], selected: legacyRendering.selectedRendering })
  expect({ ...restored.history, "web-rendering": null }).toEqual({ ...beforeRestore.history, "web-rendering": null })
  expect(restored.evidence).toEqual(beforeRestore.evidence)
  expect(restored.media).toEqual(beforeRestore.media)
  await expectFlagged(["p1"])
  expect(await owners()).toEqual(["p1:p1_sec001:reflowable"])
  expect(untouched("p2")).toEqual(p2Current)

  // Reopen the persisted book directory (writer lock artifacts excluded) under
  // a new books root with new route/service instances. Read-model memos are
  // keyed by book directory, so this read is cold: the saved difference is
  // derived from the book again. A cold Library listing only peeks (documented
  // limit) and reports verification pending until the book itself is read.
  const reopened = fs.mkdtempSync(path.join(os.tmpdir(), "source-sync-reopen-"))
  fs.cpSync(path.join(root, label), path.join(reopened, label), { recursive: true, filter: source => !/\.lock(\.|$)/.test(path.basename(source)) })
  cleanup.push(root)
  root = reopened
  app = await createApp()
  const card = async () => (await ok<Array<Record<string, unknown>>>("GET", "/books")).find(book => book.label === label)!
  const cold = await card()
  expect(cold.storyboardNeedsReview).toBeUndefined()
  expect(cold.storyboardVerificationPending).toBe(true)
  expect(await ok("GET", `/books/${label}`)).toMatchObject({ storyboardNeedsReview: true })
  expect(await card()).toMatchObject({ storyboardNeedsReview: true })
  await expectFlagged(["p1"])
  expect(await owners()).toEqual(["p1:p1_sec001:reflowable"])
  expect(untouched("p1")).toEqual(restored)
  expect(provider.calls).toHaveLength(1)
})

it("each effective Storyboard save writes only the versions it changes and the flag alone never certifies source", async () => {
  app = await createApp()
  seed()
  const p2 = untouched("p2")
  const mirrored = (text: string) => (tree: Tree) => { tree.sections[0].nodes[0].text = text; return { sectioning: tree, sourceTextMirror: true } }

  // Server-built text mirror: one source and one rendering version, no warning.
  let before = versions("p1")
  expect((await saveStoryboard("p1", mirrored("Mirrored"))).status).toBe(200)
  expectVersionDelta(before, versions("p1"), 1, 1)
  expect((await page("p1")).rendering.sections[0].html).toContain(">Mirrored</p>")
  expect(await stageFlagged()).toBe(false)

  // Repeating the same effective save, or pairing the selected HTML with the
  // unchanged tree, writes nothing.
  before = versions("p1")
  expect((await saveStoryboard("p1", mirrored("Mirrored"))).status).toBe(200)
  expect((await saveStoryboard("p1", (tree, current) => ({ sectioning: tree, rendering: current.rendering, renderingInSync: true }))).status).toBe(200)
  expectVersionDelta(before, versions("p1"), 0, 0)

  // A paired edit whose HTML carries the same leaf text is synchronized.
  before = versions("p1")
  expect((await saveStoryboard("p1", (tree, current) => {
    tree.sections[1].nodes[0].text = "Paired"
    const rendering = structuredClone(current.rendering)
    rendering.sections[1].html = rendering.sections[1].html.replace("Words 1.2", "Paired")
    return { sectioning: tree, rendering, renderingInSync: true }
  })).status).toBe(200)
  expectVersionDelta(before, versions("p1"), 1, 1)
  expect(await stageFlagged()).toBe(false)

  // Prune and unprune of a section whose HTML is retained change only Sectioning.
  for (const isPruned of [true, false]) {
    before = versions("p1")
    expect((await saveStoryboard("p1", tree => { tree.sections[1].isPruned = isPruned; return { sectioning: tree, renderingInSync: true } })).status).toBe(200)
    expectVersionDelta(before, versions("p1"), 1, 0)
    const current = await status()
    expect(current.sourceUpdateStages).not.toContain("storyboard")
    expect(current.coverage.complete).toBe(true)
  }

  // renderingInSync is a client claim. Unchanged HTML paired with a source text
  // change keeps the rendering version and reports the difference.
  before = versions("p1")
  expect((await saveStoryboard("p1", (tree, current) => {
    tree.sections[0].nodes[0].text = "Not in HTML"
    return { sectioning: tree, rendering: current.rendering, renderingInSync: true }
  })).status).toBe(200)
  expectVersionDelta(before, versions("p1"), 1, 0)
  // p2 is unchanged and was never flagged, so the stage flag can only come from p1.
  expect(await stageFlagged()).toBe(true)
  expect(untouched("p2")).toEqual(p2)

  // A structural source edit saves Sectioning alone and is reported as a difference.
  before = versions("p2")
  expect((await saveStoryboard("p2", tree => {
    tree.sections[1].nodes.push({ nodeId: "p2_text3", role: "text", text: "Added", isPruned: false })
    return { sectioning: tree, renderingInSync: false }
  })).status).toBe(200)
  expectVersionDelta(before, versions("p2"), 1, 0)
  await expectFlagged(["p1", "p2"])
  expect(provider.calls).toEqual([])
})

it("unpruning a section without HTML: a failed render and its fallback save add no versions; coverage, not source, reports it", async () => {
  app = await createApp()
  seed({ prunedWithoutHtml: true })
  const p2 = untouched("p2")
  expect((await status()).coverage.complete).toBe(true)

  // The editor's unprune save, then its render request for the one section.
  // Right after the save, only missing coverage is asserted; the absence of a
  // source report is asserted after the failed render below.
  let before = versions("p1")
  expect((await saveStoryboard("p1", tree => { tree.sections[1].isPruned = false; return { sectioning: tree, renderingInSync: true } })).status).toBe(200)
  expectVersionDelta(before, versions("p1"), 1, 0)
  const missing = async () => (await status()).coverage
  expect(await missing()).toMatchObject({ complete: false })
  expect(JSON.stringify((await missing()).missingSections)).toContain("p1_sec002")

  provider.fail = true
  before = versions("p1")
  const failed = await unpruneSection("p1", 1)
  expect(failed.status, JSON.stringify(failed.body)).toBe(500)
  expect(provider.calls).toHaveLength(1)
  expect(provider.calls[0]).toContain("p1_text2~text~Words 1.2")
  // Inline route validation, not the queued app workflow: with a TaskService the
  // submission succeeds and the provider failure fails the task afterwards.
  // Studio re-saves the identical tree with renderingInSync false only when the
  // submission itself is rejected; this save stands in for that fallback payload.
  expect((await saveStoryboard("p1", tree => ({ sectioning: tree, renderingInSync: false }))).status).toBe(200)
  expectVersionDelta(before, versions("p1"), 0, 0)
  expect((await missing()).complete).toBe(false)
  expect(await stageFlagged()).toBe(false)

  provider.fail = false
  const rendered = await unpruneSection("p1", 1)
  expect(rendered.status, JSON.stringify(rendered.body)).toBe(200)
  expect(provider.calls).toHaveLength(2)
  expectVersionDelta(before, versions("p1"), 0, 1)
  expect((await page("p1")).rendering.sections.map(entry => entry.sectionId)).toEqual(["p1_sec001", "p1_sec002"])
  expect((await missing()).complete).toBe(true)
  expect(await stageFlagged()).toBe(false)
  expect(untouched("p2")).toEqual(p2)
})

it("#1206: step-status names only owners in the active part window, and reading them writes nothing", async () => {
  app = await createApp()
  seed()
  await editBothPages()
  const before = { p1: untouched("p1"), p2: untouched("p2") }
  fs.writeFileSync(path.join(root, label, "part.json"), JSON.stringify({ adtPart: 1, sourceLabel: label, title: null, range: { startPage: 2, endPage: 2 }, pageCount: 2,
    fingerprint: {}, identityHash: "id", semanticsHash: "sem", createdAt: "test", partLabelSuggestion: "part" }))
  expect(await owners()).toEqual(["p2:p2_sec002:reflowable"])
  expect(await stageFlagged()).toBe(true)
  fs.rmSync(path.join(root, label, "part.json"))
  expect(await owners()).toEqual(["p1:p1_sec001:reflowable", "p1:p1_sec002:reflowable", "p2:p2_sec002:reflowable"])
  expect({ p1: untouched("p1"), p2: untouched("p2") }).toEqual(before)
  expect(provider.calls).toEqual([])
})

/** The selected stored rendering of one page, exactly as persisted. */
const storedRendering = (pageId: string) => read(storage => storage.getLatestNodeData("web-rendering", pageId)?.data as { source?: string; sections: RenderedSection[] })

it("#1206: a Sectioning text save mirrors into the selected Storyboard, an exact repeat writes nothing, and the old rendering stays restorable", async () => {
  app = await createApp()
  seed()
  const before = versions("p1"), p2 = untouched("p2"), legacy = storedRendering("p1")
  await editSectioning("p1", tree => { tree.sections[0].nodes[0].text = "Edited 1.1" })

  // One new version of each entity; the visible HTML carries the saved text,
  // the untouched sibling and the retained classification stay verbatim.
  expectVersionDelta(before, versions("p1"), 1, 1)
  const saved = await page("p1"), mirrored = storedRendering("p1")
  expect(saved.sectioningTree.sections[0].nodes[0].text).toBe("Edited 1.1")
  expect(saved.rendering.sections[0].html).toContain(">Edited 1.1</p>")
  expect(saved.rendering.sections[0].html).not.toContain("Words 1.1")
  expect(mirrored.sections[1]).toEqual(legacy.sections[1])
  expect({ ...mirrored.sections[0], html: null }).toEqual({ ...legacy.sections[0], html: null })
  expect(mirrored.source).toBe(legacy.source)
  await expectFlagged([])
  expect(await owners()).toEqual([])
  expect(untouched("p2")).toEqual(p2)

  // Saving the same tree again is an exact no-op for both entities.
  const mirroredVersions = versions("p1"), settled = untouched("p1")
  await editSectioning("p1", () => {})
  expectVersionDelta(mirroredVersions, versions("p1"), 0, 0)
  expect(untouched("p1")).toEqual(settled)

  // The previous rendering is retained history: selecting it moves only the
  // pointer, shows the old text again and truthfully reports the difference.
  const restore = await call("POST", `/books/${label}/versions/web-rendering/p1/restore`, {
    version: before.selectedRendering, baseVersion: mirroredVersions.selectedRendering, storyboardConsent: await consent("restore", "p1", []) })
  expect(restore.status, JSON.stringify(restore.body)).toBe(200)
  expect(versions("p1").rendering).toBe(mirroredVersions.rendering)
  expect(storedRendering("p1")).toEqual(legacy)
  await expectFlagged(["p1"])
  expect(await owners()).toEqual(["p1:p1_sec001:reflowable"])
  expect(provider.calls).toEqual([])
})

it("#1206: a manual rendering stays manual, and leaf text the rendering no longer shows is never overwritten", async () => {
  app = await createApp()
  seed()
  // An authored page whose second section's visible text was changed
  // independently of its source.
  read(storage => storage.putNodeData("web-rendering", "p1", { ...storedRendering("p1"), source: "manual", sections: storedRendering("p1").sections.map((entry, index) =>
    index === 1 ? { ...entry, html: entry.html.replace("Words 1.2", "Authored 1.2") } : entry) }))
  const manual = storedRendering("p1"), before = versions("p1")

  await editSectioning("p1", tree => { tree.sections[0].nodes[0].text = "Edited 1.1" })
  expectVersionDelta(before, versions("p1"), 1, 1)
  const mirrored = storedRendering("p1")
  expect(mirrored.source).toBe("manual")
  expect(mirrored.sections[0].html).toContain(">Edited 1.1</p>")
  expect(mirrored.sections[1]).toEqual(manual.sections[1])

  // The source's old text no longer matches what the rendering shows, so the
  // mirror cannot prove equivalence: the source alone is saved and reported.
  const afterMirror = versions("p1")
  await editSectioning("p1", tree => { tree.sections[1].nodes[0].text = "Edited 1.2" })
  expectVersionDelta(afterMirror, versions("p1"), 1, 0)
  expect(storedRendering("p1")).toEqual(mirrored)
  expect((await page("p1")).sectioningTree.sections[1].nodes[0].text).toBe("Edited 1.2")
  expect(await owners()).toEqual(["p1:p1_sec002:reflowable"])
  expect(provider.calls).toEqual([])
})

it("#1206: text saved with an unsupported change falls back to the source alone, and a stale or running save writes nothing", async () => {
  app = await createApp()
  seed()
  const legacy = storedRendering("p1"), before = versions("p1")
  // A role change cannot be mirrored, so none of the same save's text is.
  await editSectioning("p1", tree => { tree.sections[0].nodes[0].text = "Edited 1.1"; tree.sections[1].nodes[0].role = "heading" })
  expectVersionDelta(before, versions("p1"), 1, 0)
  expect(storedRendering("p1")).toEqual(legacy)
  await expectFlagged(["p1"])
  expect(await owners()).toEqual(["p1:p1_sec001:reflowable", "p1:p1_sec002:reflowable"])

  // A stale base version and an active pipeline run refuse with nothing written.
  const current = await page("p1"), settled = untouched("p1")
  const edited = structuredClone(current.sectioningTree)
  edited.sections[0].nodes[0].text = "Edited again"
  const stale = await call("PUT", `/books/${label}/pages/p1/sectioning`, { ...edited, baseVersion: current.versions.sectioning - 1 })
  expect(stale.status).toBe(409)
  expect(untouched("p1")).toEqual(settled)
  read(storage => storage.markStepStarted("web-rendering"))
  const running = await call("PUT", `/books/${label}/pages/p1/sectioning`, { ...edited, baseVersion: current.versions.sectioning })
  expect(running.status).toBe(409)
  expect(untouched("p1")).toEqual(settled)
  expect(provider.calls).toEqual([])
})

it("#1206: a failure after the mirrored rendering is written rolls back both entities, their history and evidence", async () => {
  app = await createApp()
  seed()
  read(storage => storage.putNodeData("web-rendering", "p1", { ...storedRendering("p1"), source: "manual" }))
  const before = { p1: untouched("p1"), p2: untouched("p2") }, selected = versions("p1"), attempts = read(storage => storage.getStepRuns())
  // Fault the Sectioning write only once this save's mirrored rendering row
  // exists, so the 500 itself shows the failure came after the rendering write.
  const sql = storageModule.openBookDb(path.join(root, label, `${label}.db`))
  sql.exec(`CREATE TRIGGER reject_mirrored_source BEFORE INSERT ON node_data WHEN NEW.node = 'page-sectioning' AND NEW.item_id = 'p1'
    AND EXISTS (SELECT 1 FROM node_data WHERE node = 'web-rendering' AND item_id = 'p1' AND version > ${selected.selectedRendering}) BEGIN SELECT RAISE(ABORT, 'forced source failure'); END`)
  sql.close()
  const current = await page("p1"), tree = structuredClone(current.sectioningTree)
  tree.sections[0].nodes[0].text = "Edited 1.1"
  const response = await call("PUT", `/books/${label}/pages/p1/sectioning`, { ...tree, baseVersion: current.versions.sectioning })
  expect(response.status).toBe(500)
  expect({ p1: untouched("p1"), p2: untouched("p2") }).toEqual(before)
  expect(versions("p1")).toEqual(selected)
  expect(storedRendering("p1").source).toBe("manual")
  expect(storedRendering("p1").sections[0].html).toBe(legacyHtml(1, 1))
  expect(read(storage => storage.getStepRuns())).toEqual(attempts)
  expect(provider.calls).toEqual([])
})
