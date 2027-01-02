// SPEC-0001 #1205 A1 B7 / A6 #131 acceptance: a free Storyboard editor text
// Save marks only the affected downstream owner as needing an update and starts
// no work. The request is the editor's ordinary paired payload for a text-leaf
// edit (`sectioningSaveFromRendering`: back-propagated sectioning,
// `renderingInSync: true`, both base versions and the edited rendering). The
// alternative `sourceTextMirror` command is outside this test. Real Hono
// page/output routes and real book storage in a temp directory; the LLM client
// factory, global fetch and the page routes' task queue are throwing spies, so
// no generation can run. Synthetic one-page book only.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { outputEvidence, reconcileTextCatalog, selectedForGeneration } from "@adt/pipeline"
import { OUTPUT_KIND_TO_STAGE, editLeafText, type OutputIdentity, type PageSectioningOutput, type OutputStatus, type OutputStageSummaryResponse, type OutputSummaries, type TaskKind } from "@adt/types"
import type { TaskExecutor, TaskService } from "../services/task-service.js"

const llm = vi.hoisted(() => ({ created: 0 }))
vi.mock("@adt/llm", async original => {
  const real = await original<typeof import("@adt/llm")>()
  return { ...real, createLLMModel: () => { llm.created++; throw new Error("Save must not create an LLM client") } }
})

const label = "b7book"
const page = "pg001", changed = "pg001_t001", neighbor = "pg001_t002", image = "pg001_im001"
const html = (text: string) => `<section data-section-id="pg001_sec001"><p data-id="${changed}">${text}</p><p data-id="${neighbor}">Neighbor</p><img data-id="${image}" /></section>`
const rendering = (text: string) => ({ sections: [{ sectionIndex: 0, sectionId: "pg001_sec001", sectionType: "text", reasoning: "", html: html(text) }] })
const translation = (id: string): OutputIdentity => ({ kind: "translation", id, language: "fr" })
const caption: OutputIdentity = { kind: "caption", id: image }
const key = (identity: OutputIdentity) => `${identity.kind}:${identity.id}:${identity.language ?? ""}`
/** A translation/fr selection passed to `selectedForGeneration`, the selector the
 * existing Translate generator (`translateCatalog`) applies. Not the Studio's
 * actual stage-run scope, which may leave the selection unset. */
const translateScope = { selection: { kinds: ["translation" as const], languages: ["fr"] } }
const captionScope = { selection: { kinds: ["caption" as const] } }

let root: string
let submitted: Array<{ kind: TaskKind; description: string }>
let fetchSpy: ReturnType<typeof vi.fn>

const storage = () => createBookStorage(label, root)
function read<T>(fn: (db: ReturnType<typeof storage>) => T): T {
  const db = storage()
  try { return fn(db) } finally { db.close() }
}

async function createApp(): Promise<Hono> {
  const [{ createPageRoutes }, { createOutputRoutes }, { createTextCatalogRoutes }, { errorHandler }] = await Promise.all([
    import("./pages.js"), import("./outputs.js"), import("./text-catalog.js"), import("../middleware/error-handler.js")])
  const prompts = path.resolve("prompts")
  const taskService: TaskService = {
    submitTask: (_label: string, kind: TaskKind, description: string, _executor: TaskExecutor) => {
      submitted.push({ kind, description })
      throw new Error("Save must not queue generation")
    },
    getActiveTasks: () => [],
  }
  const app = new Hono()
    .route("/", createOutputRoutes(root, prompts))
    .route("/", createTextCatalogRoutes(root, prompts))
    .route("/", createPageRoutes(root, prompts, path.resolve("assets"), undefined, taskService))
  app.onError(errorHandler)
  return app
}

type OutputsResponse = { outputs: OutputStatus[]; missingStages: string[]; summaries: OutputSummaries }
async function getJson<T>(app: Hono, url: string): Promise<T> {
  const response = await app.request(url)
  expect(response.status, url).toBe(200)
  return await response.json() as T
}
const outputs = (app: Hono) => getJson<OutputsResponse>(app, `/books/${label}/outputs`)
const stageSummary = (app: Hono) => getJson<OutputStageSummaryResponse>(app, `/books/${label}/outputs/summary`)
const find = (items: OutputStatus[], identity: OutputIdentity) => {
  const found = items.find(item => key(item.identity) === key(identity))
  expect(found, key(identity)).toBeDefined()
  return found!
}
const eligible = (items: OutputStatus[], scope: typeof translateScope | typeof captionScope) =>
  items.filter(item => selectedForGeneration(item, undefined, scope)).map(item => key(item.identity)).sort()

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-b7-downstream-save-"))
  submitted = []
  llm.created = 0
  fetchSpy = vi.fn(() => { throw new Error("Save must not call a provider") })
  vi.stubGlobal("fetch", fetchSpy)
  read(db => {
    db.putExtractedPage({ pageId: page, pageNumber: 1, text: "Hello", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, pageImage: { pageId: page, imageId: "pg001_page", buffer: Buffer.from("page"), format: "png", hash: "page", width: 100, height: 100 },
      images: [{ pageId: page, imageId: image, buffer: Buffer.from("image-bytes"), format: "png", hash: "image", width: 20, height: 20 }] })
    db.putNodeData("metadata", "book", { language_code: "en" })
    db.putNodeData("page-sectioning", page, { reasoning: "", sections: [{ sectionId: "pg001_sec001", sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false,
      nodes: [{ nodeId: changed, role: "body_text", text: "Hello", isPruned: false }, { nodeId: neighbor, role: "body_text", text: "Neighbor", isPruned: false }] }] })
    db.putNodeData("web-rendering", page, rendering("Hello"))
    db.putNodeData("image-captioning", page, { captions: [{ imageId: image, caption: "A red apple", reasoning: "", source: "ai" }] })
    db.putNodeData("text-catalog-translation", "fr", { entries: [{ id: changed, text: "Bonjour", source: "ai" }, { id: neighbor, text: "Voisin", source: "ai" }, { id: image, text: "Une pomme rouge", source: "ai" }], generatedAt: "seed" })
    reconcileTextCatalog(db)
    fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), "output_languages: [en, fr]\n")
  })
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

/** Stamp the seeded AI outputs with generation evidence for their actual
 * current inputs, exactly as the caption and translation generators do. */
async function recordGeneratedEvidence(app: Hono) {
  const initial = (await outputs(app)).outputs
  read(db => {
    const captions = db.getLatestNodeData("image-captioning", page)!.data as { captions: Array<{ caption: string } & Record<string, unknown>> }
    const captionStatus = find(initial, caption)
    db.putNodeData("image-captioning", page, { captions: captions.captions.map(entry => ({ ...entry, input: outputEvidence(captionStatus.signature, { caption: entry.caption, decorative: false }) })) })
    const fr = db.getLatestNodeData("text-catalog-translation", "fr")!.data as { entries: Array<{ id: string; text: string } & Record<string, unknown>>; generatedAt: string }
    db.putNodeData("text-catalog-translation", "fr", { ...fr, entries: fr.entries.map(entry => ({ ...entry, input: outputEvidence(find(initial, translation(entry.id)).signature, entry.text) })) })
    for (const step of ["image-captioning", "catalog-translation"] as const) db.markStepCompleted(step)
  })
}

it("B7: a free Storyboard text Save marks only the affected translation as needing its Translate update and starts no work", async () => {
  const app = await createApp()
  await recordGeneratedEvidence(app)

  // Initial evidence: every owner current, nothing for either stage action to do.
  const before = await outputs(app)
  const owners = [translation(changed), translation(neighbor), translation(image), caption]
  for (const identity of owners) {
    expect(find(before.outputs, identity), key(identity)).toMatchObject({ usable: true, current: true, missing: false, updateNeeded: false, protected: false, manual: false })
  }
  expect(eligible(before.outputs, translateScope)).toEqual([])
  expect(eligible(before.outputs, captionScope)).toEqual([])
  const translateStage = OUTPUT_KIND_TO_STAGE.translation, captionStage = OUTPUT_KIND_TO_STAGE.caption
  expect(before.summaries.stages[translateStage]).toMatchObject({ updates: 0, missing: 0, current: true })
  expect(before.summaries.stages[captionStage]).toMatchObject({ updates: 0, missing: 0, current: true })
  const summaryBefore = await stageSummary(app)

  const retained = read(db => ({
    captions: db.getAllNodeVersionsRaw("image-captioning", page),
    translations: db.getAllNodeVersionsRaw("text-catalog-translation", "fr"),
    renderings: db.getAllNodeVersionsRaw("web-rendering", page),
    imageBytes: fs.readFileSync(path.join(db.bookDir!, db.getImageMeta(image)!.relativePath)),
    stepRuns: db.getStepRuns(),
    renderingBase: db.getSelectedNodeVersion("web-rendering", page)!,
    sectionings: db.getAllNodeVersionsRaw("page-sectioning", page),
    sectioning: db.getLatestNodeData("page-sectioning", page)!,
  }))

  // The editor's paired text Save, as `sectioningSaveFromRendering` builds it
  // (no re-render needed): the edited leaf is back-propagated with the same
  // `editLeafText` tree operation; same image identity.
  const { source: _source, ...tree } = retained.sectioning.data as PageSectioningOutput
  const sectioning = { ...tree, sections: tree.sections.map(section => ({ ...section, nodes: editLeafText(section.nodes, changed, "Hello again") })) }
  const saved = await app.request(`/books/${label}/pages/${page}/storyboard`, { method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sectioning, renderingInSync: true, baseVersion: retained.sectioning.version, renderingBaseVersion: retained.renderingBase,
      rendering: { sections: rendering("Hello again").sections } }) })
  expect(saved.status, await saved.clone().text()).toBe(200)
  const result = await saved.json() as { renderingVersion: number; sectioningVersion: number }
  expect(result.renderingVersion).toBeGreaterThan(retained.renderingBase)
  expect(result.sectioningVersion).toBeGreaterThan(retained.sectioning.version)
  // Both persisted source nodes carry the edit.
  read(db => {
    const leaves = (db.getLatestNodeData("page-sectioning", page)!.data as PageSectioningOutput).sections.flatMap(section => section.nodes)
    expect(leaves.find(node => node.nodeId === changed)?.text).toBe("Hello again")
    expect(leaves.find(node => node.nodeId === neighbor)?.text).toBe("Neighbor")
    const html = (db.getLatestNodeData("web-rendering", page)!.data as { sections: Array<{ html: string }> }).sections.map(section => section.html).join("")
    expect(html).toContain(`<p data-id="${changed}">Hello again</p>`)
  })

  const after = await outputs(app)
  // Affected owner: Out of sync (usable, not missing, not protected), text kept.
  expect(find(after.outputs, translation(changed))).toMatchObject({ text: "Bonjour", sourceText: "Hello again", usable: true, current: false, missing: false, protected: false, updateNeeded: true })
  expect(find(after.outputs, translation(changed)).signature).not.toBe(find(before.outputs, translation(changed)).signature)
  // Unaffected owners are byte-for-byte the same read-model rows.
  for (const identity of [translation(neighbor), translation(image), caption]) {
    expect(find(after.outputs, identity), key(identity)).toEqual(find(before.outputs, identity))
  }
  // Existing explicit offer: the Translate generator's selector, given a
  // translation/fr selection, picks exactly the affected identity; with a
  // caption selection it picks nothing.
  expect(eligible(after.outputs, translateScope)).toEqual([key(translation(changed))])
  expect(eligible(after.outputs, captionScope)).toEqual([])
  expect(after.summaries.stages[translateStage]).toMatchObject({ updates: 1, missing: 0, current: false })
  expect(after.summaries.stages[captionStage]).toEqual(before.summaries.stages[captionStage])
  // Section scope: one more update; Missing rows for outputs this fixture never
  // seeded existed before Save and are not relabelled by it.
  const sectionBefore = before.summaries.sections["pg001_sec001"]
  expect(after.summaries.sections["pg001_sec001"]).toEqual({ ...sectionBefore, updates: sectionBefore.updates + 1, current: false })
  const summaryAfter = await stageSummary(app)
  expect(summaryAfter.stages[translateStage]).toMatchObject({ updates: 1, missing: 0 })
  expect(summaryAfter.stages[captionStage]).toEqual(summaryBefore.stages[captionStage])
  expect(summaryAfter.missingStages).toEqual(summaryBefore.missingStages)

  // Retention: no downstream version written or removed; the previous
  // rendering stays restorable; media bytes and attempt history unchanged.
  read(db => {
    expect(db.getAllNodeVersionsRaw("image-captioning", page)).toEqual(retained.captions)
    expect(db.getAllNodeVersionsRaw("text-catalog-translation", "fr")).toEqual(retained.translations)
    // Original source and rendering versions stay restorable; one new each.
    const renderings = db.getAllNodeVersionsRaw("web-rendering", page)
    expect(renderings.length).toBe(retained.renderings.length + 1)
    for (const row of retained.renderings) expect(renderings).toContainEqual(row)
    const sectionings = db.getAllNodeVersionsRaw("page-sectioning", page)
    expect(sectionings.length).toBe(retained.sectionings.length + 1)
    for (const row of retained.sectionings) expect(sectionings).toContainEqual(row)
    expect(fs.readFileSync(path.join(db.bookDir!, db.getImageMeta(image)!.relativePath)).equals(retained.imageBytes)).toBe(true)
    // The fixture's only attempts are Captions and Translate; the paired path
    // keeps them (it may reset source generators, which this fixture has none of).
    expect(db.getStepRuns()).toEqual(retained.stepRuns)
    expect(db.getStepRuns().some(run => ["queued", "running"].includes(run.status))).toBe(false)
  })

  // Zero provider, client and queued generation calls.
  expect(fetchSpy).not.toHaveBeenCalled()
  expect(llm.created).toBe(0)
  expect(submitted).toEqual([])

  // Repeat GET and reopen (fresh routes over the same book) are stable.
  expect(await outputs(app)).toEqual(after)
  const reopened = await createApp()
  expect(await outputs(reopened)).toEqual(after)
  expect(await stageSummary(reopened)).toEqual(summaryAfter)
})
