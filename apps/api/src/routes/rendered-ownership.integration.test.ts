import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { buildTextCatalogSnapshot, buildImageInventory, buildEasyReadSourceBlocks, resolveReadingOrder, packageAdtWeb, loadBookConfig, renderingOwnershipWarnings, readStoryboardProtection, storyboardSourceWarnings } from "@adt/pipeline"
import { StoryboardSave, WebRenderingOutput, type PageSectioningOutput, type StoryboardConsent } from "@adt/types"
// Test-only: the actual Studio preview back-propagation builds the paired payload.
import { sectioningSaveFromRendering } from "../../../studio/src/components/pipeline/stages/storyboard/lib/back-propagate-text.js"
import { createPageRoutes } from "./pages.js"
import { errorHandler } from "../middleware/error-handler.js"
import { storyboardInputSources } from "../services/storyboard-input-sources.js"
import { createAdtPreviewRoutes } from "./adt-preview.js"
import { createBookTools } from "@adt/agents"
import { createOutputRoutes } from "./outputs.js"
import { JSDOM } from "jsdom"

let root: string
const label = "ownership"
const storage = () => createBookStorage(label, root)
const sections: PageSectioningOutput = { reasoning: "", sections: ["A", "B"].map((id) => ({ sectionId: id, sectionType: "activity_fill_in_the_blank", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [{ nodeId: `text-${id}`, role: "body_text", text: `Question ${id}`, isPruned: false }] })) }
const rendering: WebRenderingOutput = { sections: ["A", "B"].map((id, i) => ({ sectionIndex: i, sectionType: "activity_fill_in_the_blank", reasoning: "", html: `<section data-section-id="${id}"><p data-id="text-${id}">Question ${id}</p><img data-id="image-${id}"/><input data-activity-item="item-1"/></section>`, activityAnswers: { "item-1": i === 0 ? "sun" : "moon" } })) }
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-rendered-ownership-"))
  const db = storage()
  db.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "", pageImage: { imageId: "pg001_page", buffer: Buffer.from("page"), format: "png", hash: "page", width: 100, height: 100 }, images: [] })
  db.putNodeData("metadata", "book", { language_code: "en" })
  db.putNodeData("page-sectioning", "pg001", sections)
  db.putNodeData("web-rendering", "pg001", rendering)
  db.putNodeData("text-catalog-translation", "fr", { entries: [{ id: "A_ans_item-1", text: "Manuel Soleil", source: "manual" }, { id: "B_ans_item-1", text: "Manuel Lune", source: "manual" }], generatedAt: "before" })
  fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), "editing_language: en\noutput_languages: [en, fr]\n")
  db.close()
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })
const answerMap = () => { const db = storage(); try { return Object.fromEntries(buildTextCatalogSnapshot(db, db.getPages()).entries.filter((entry) => entry.id.includes("_ans_")).map((entry) => [entry.id, entry.text])) } finally { db.close() } }

function currentVersion(node = "page-sectioning") {
  const db = storage()
  try { return db.getLatestNodeData(node, "pg001")?.version ?? 0 } finally { db.close() }
}
function editBody(body = {}) { return { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, baseVersion: currentVersion() }) } }

it("AC-4/9 keeps answers, contexts, images and packaged corrections with their owner across source reorder, prune and restore", async () => {
  const app = createPageRoutes(root, path.resolve("prompts"), path.resolve("assets"))
  const before = storage(); const corrections = before.getLatestNodeData("text-catalog-translation", "fr"); const raw = before.getLatestNodeData("web-rendering", "pg001"); before.close()
  const provider = vi.fn(() => { throw new Error("Save must not generate") }); vi.stubGlobal("fetch", provider)
  const reordered = { ...sections, sections: [...sections.sections].reverse() }
  const response = await app.request(`/books/${label}/pages/pg001/sectioning`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...reordered, baseVersion: 1 }) })
  expect(response.status).toBe(200)
  expect(answerMap()).toEqual({ "A_ans_item-1": "sun", "B_ans_item-1": "moon" })
  const db = storage()
  try {
    expect(db.getLatestNodeData("web-rendering", "pg001")).toEqual(raw)
    expect(db.getLatestNodeData("text-catalog-translation", "fr")).toEqual(corrections)
    expect(buildImageInventory(db).map(({ id, sectionIds }) => ({ id, sectionIds }))).toEqual([{ id: "image-A", sectionIds: ["A"] }, { id: "image-B", sectionIds: ["B"] }])
    expect(buildEasyReadSourceBlocks(db, db.getPages()).map((block) => [block.sectionId, block.entries[0].sourceId])).toEqual([["A", "text-A"], ["B", "text-B"]])
    expect(resolveReadingOrder(db).items.map((item) => item.id)).toEqual(["A", "B"])
    await packageAdtWeb(db, { bookDir: db.bookDir!, booksRoot: path.dirname(db.bookDir!), label, language: "en", outputLanguages: ["en", "fr"], title: "Owners", webAssetsDir: path.resolve("assets/adt"), config: loadBookConfig(label, root), promptsDir: path.resolve("prompts"), configDir: path.resolve("config") })
    expect(fs.readFileSync(path.join(db.bookDir!, "adt/A.html"), "utf8")).toContain('"item-1":"sun"')
    expect(fs.readFileSync(path.join(db.bookDir!, "adt/B.html"), "utf8")).toContain('"item-1":"moon"')
    db.putNodeData("page-sectioning", "pg001", { ...reordered, sections: reordered.sections.map((section) => ({ ...section, isPruned: section.sectionId === "A" })) })
    expect(resolveReadingOrder(db).items.map((item) => item.id)).toEqual(["B"])
    expect(buildImageInventory(db).map((item) => item.id)).toEqual(["image-B"])
    expect(buildEasyReadSourceBlocks(db, db.getPages()).map((block) => block.sectionId)).toEqual(["B"])
    expect(buildTextCatalogSnapshot(db, db.getPages()).entries.filter((entry) => entry.id.includes("_ans_")).map((entry) => entry.id)).toEqual(["B_ans_item-1"])
    db.setCurrentNodeVersion("page-sectioning", "pg001", 1)
    expect(resolveReadingOrder(db).items.map((item) => item.id)).toEqual(["A", "B"])
    expect(db.getLatestNodeData("text-catalog-translation", "fr")).toEqual(corrections)
  } finally { db.close() }
  expect(provider).not.toHaveBeenCalled()
})

it.each(["removed", "identityless", "conflicting", "nested"] as const)("AC-4/12 retains and discloses %s owners without assigning another section's answers", async (scenario) => {
  const db = storage()
  const next = structuredClone(rendering)
  if (scenario === "identityless") next.sections[0].html = next.sections[0].html.replace(' data-section-id="A"', "")
  if (scenario === "conflicting") next.sections[0].sectionId = "B"
  if (scenario === "nested") next.sections[0].html += '<section data-section-id="B"></section>'
  db.putNodeData("web-rendering", "pg001", next)
  // Stable leaves can move while an old rendering remains: they do not prove ownership.
  db.putNodeData("page-sectioning", "pg001", { ...sections, sections: [{ ...sections.sections[1], nodes: sections.sections[0].nodes }] })
  const raw = db.getAllNodeVersions("web-rendering", "pg001")
  const corrections = db.getLatestNodeData("text-catalog-translation", "fr")
  expect(buildTextCatalogSnapshot(db, db.getPages()).entries.find((entry) => entry.id === "B_ans_item-1")?.text).toBe("moon")
  expect(resolveReadingOrder(db).items.map((item) => item.id)).toEqual(["B"])
  expect(renderingOwnershipWarnings(db)).toEqual([{ kind: "orphaned-rendering", pageId: "pg001", sectionIndex: 0 }])
  db.close()
  const app = createOutputRoutes(root, path.resolve("prompts"))
  for (const suffix of ["", "/disclosure"]) {
    const response = await app.request(`/books/${label}/outputs${suffix}`)
    expect(response.status).toBe(200)
    expect((await response.json()).ownershipWarnings).toHaveLength(1)
  }
  const reopened = storage()
  expect(reopened.getAllNodeVersions("web-rendering", "pg001")).toEqual(raw)
  expect(reopened.getLatestNodeData("text-catalog-translation", "fr")).toEqual(corrections)
  reopened.close()
})


it("uses reader section order for legacy duplicate text and Easy Read context without rewriting rendering history", () => {
  const db = storage()
  try {
    const reversed = { sections: [...rendering.sections].reverse().map(section => ({ ...section, html: section.html.replace(/text-[AB]/, "shared") })) }
    db.putNodeData("web-rendering", "pg001", reversed)
    const raw = db.getAllNodeVersions("web-rendering", "pg001")
    expect(resolveReadingOrder(db).items.map(item => item.id)).toEqual(["A", "B"])
    const catalog = buildTextCatalogSnapshot(db, db.getPages())
    expect(catalog.entries.find(entry => entry.id === "shared")).toMatchObject({ text: "Question A", locations: [{ pageId: "pg001", sectionId: "A", role: "p" }, { pageId: "pg001", sectionId: "B", role: "p" }] })
    expect(catalog.conflicts?.find(conflict => conflict.id === "shared")?.texts).toEqual(["Question A", "Question B"])
    const easyRead = buildEasyReadSourceBlocks(db, db.getPages())
    expect(easyRead.map(block => block.sectionId)).toEqual(["A", "B"])
    expect(db.getAllNodeVersions("web-rendering", "pg001")).toEqual(raw)
    db.putNodeData("web-rendering", "pg001", { sections: [...reversed.sections].reverse() })
    expect(buildTextCatalogSnapshot(db, db.getPages()).entries).toEqual(catalog.entries)
    expect(buildEasyReadSourceBlocks(db, db.getPages())).toEqual(easyRead)
  } finally { db.close() }
})

it.each(["identityless", "conflicting", "ambiguous", "removed"] as const)("omitted %s content cannot supply live text, image consumers or a legacy baseline", async scenario => {
  const db = storage()
  const orphan = { ...rendering.sections[0], html: '<section><p data-id="shared">Unowned retained text</p><p data-id="ghost">Retained orphan</p><img data-id="orphan-image"/><img data-id="shared-image"/></section>' }
  if (scenario === "conflicting") {
    orphan.sectionId = "B"
    orphan.html = orphan.html.replace("<section>", '<section data-section-id="A">')
  }
  if (scenario === "removed") orphan.sectionId = "removed"
  const live = { ...rendering.sections[1], sectionId: "B", html: '<section data-section-id="B"><p data-id="shared">Visible live text</p><img data-id="shared-image"/></section>' }
  const source = { ...sections, sections: [sections.sections[1]] }
  if (scenario === "ambiguous") source.sections.push(...["C", "D"].map(sectionId => ({ ...sections.sections[0], sectionId, nodes: [{ nodeId: "ghost", role: "body_text", text: "Retained orphan", isPruned: false }] })))
  db.putNodeData("page-sectioning", "pg001", source)
  db.putNodeData("web-rendering", "pg001", { sections: [orphan, live] })
  db.putNodeData("text-catalog-translation", "fr", { entries: [{ id: "shared", text: "Texte manuel", source: "manual" }, { id: "ghost", text: "Orphelin manuel", source: "manual" }], generatedAt: "before" })
  db.putNodeData("image-captioning", "pg001", { captions: [{ imageId: "orphan-image", caption: "Retained orphan caption", reasoning: "", source: "manual" }] })
  const raw = db.getAllNodeVersions("web-rendering", "pg001")
  const translations = db.getLatestNodeData("text-catalog-translation", "fr")!
  const captions = db.getLatestNodeData("image-captioning", "pg001")
  expect(buildTextCatalogSnapshot(db, db.getPages()).entries.map(({ id, text }) => ({ id, text }))).toEqual([
    { id: "shared", text: "Visible live text" }, { id: "B_ans_item-1", text: "moon" },
  ])
  expect(buildImageInventory(db).map(({ id, sectionIds }) => ({ id, sectionIds }))).toEqual([{ id: "shared-image", sectionIds: ["B"] }])
  expect(buildEasyReadSourceBlocks(db, db.getPages()).flatMap(block => block.entries).map(entry => entry.sourceId)).toEqual(["shared"])
  expect(resolveReadingOrder(db).items.map(item => item.id)).toEqual(["B"])
  db.close()

  const outputs = createOutputRoutes(root, path.resolve("prompts"))
  expect((await outputs.request(`/books/${label}/outputs/summary`)).status).toBe(200)
  const disclosure = await (await outputs.request(`/books/${label}/outputs/disclosure`)).json()
  expect(disclosure.ownershipWarnings).toHaveLength(1)
  expect(disclosure.outputs.filter((output: { identity: { id: string }; included: boolean }) => ["ghost", "orphan-image"].includes(output.identity.id) && output.included)).toEqual([])
  const reopened = storage()
  try {
    const current = reopened.getLatestNodeData("text-catalog-translation", "fr")!.data as { entries: Array<{ id: string; review?: unknown }> }
    expect(current.entries.find(entry => entry.id === "ghost")).toEqual({ id: "ghost", text: "Orphelin manuel", source: "manual" })
    expect(current.entries.find(entry => entry.id === "shared")?.review).toBeDefined()
    expect(reopened.getLatestNodeData("image-captioning", "pg001")).toEqual(captions)
    await packageAdtWeb(reopened, { bookDir: reopened.bookDir!, booksRoot: path.dirname(reopened.bookDir!), label, language: "en", outputLanguages: ["en", "fr"], title: "Owners", webAssetsDir: path.resolve("assets/adt"), config: loadBookConfig(label, root), promptsDir: path.resolve("prompts"), configDir: path.resolve("config") })
    const dictionary = JSON.parse(fs.readFileSync(path.join(reopened.bookDir!, "adt/content/i18n/en/texts.json"), "utf8"))
    expect(dictionary.shared).toBe("Visible live text")
    expect(dictionary).not.toHaveProperty("ghost")
    expect(dictionary).not.toHaveProperty("orphan-image")
    expect(JSON.parse(fs.readFileSync(path.join(reopened.bookDir!, "adt/content/i18n/fr/texts.json"), "utf8"))).toMatchObject({ shared: "Texte manuel" })
    expect(reopened.getAllNodeVersions("web-rendering", "pg001")).toEqual(raw)
    expect(reopened.getAllNodeVersions("text-catalog-translation", "fr").find(row => row.version === translations.version)).toEqual(translations)
    // Restoring the known owner reactivates its contributions, never the orphan's.
    reopened.putNodeData("page-sectioning", "pg001", { ...source, sections: source.sections.map(section => ({ ...section, isPruned: true })) })
    expect(buildImageInventory(reopened)).toEqual([])
    expect(buildTextCatalogSnapshot(reopened, reopened.getPages()).entries).toEqual([])
    reopened.setCurrentNodeVersion("page-sectioning", "pg001", 2)
    expect(buildTextCatalogSnapshot(reopened, reopened.getPages()).entries.find(entry => entry.id === "shared")?.text).toBe("Visible live text")
  } finally { reopened.close() }
  const preview = createAdtPreviewRoutes(root, path.resolve("assets/adt"))
  const previewTexts = await (await preview.request(`/books/${label}/adt-preview/content/i18n/en/texts.json`)).json()
  expect(previewTexts.shared).toBe("Visible live text")
  expect(previewTexts).not.toHaveProperty("ghost")
})

it.each(["fixed-layout-sectioning", "page-sectioning"])("keeps legacy fixed-layout content stored in %s available without regenerating or rewriting it", async (node) => {
  const db = storage()
  const id = "pg001_sec001"
  db.putNodeData(node, "pg001", { ...sections, sections: [{ ...sections.sections[0], sectionId: id, sectionType: "fixed-layout-page", viewport: { width: 100, height: 100 }, placement: {} }] })
  db.putNodeData("web-rendering", "pg001", { sections: [{ sectionIndex: 0, sectionType: "fixed-layout-page", reasoning: "develop", html: '<div id="content" style="position:relative;width:100px;height:100px"><p data-id="pg001_tx001">Retained manual page</p></div>' }] })
  const history = db.getAllNodeVersions("web-rendering", "pg001")
  expect(resolveReadingOrder(db).items.map((item) => item.id)).toEqual([id])
  expect(buildEasyReadSourceBlocks(db, db.getPages())[0].entries[0].originalText).toBe("Retained manual page")
  expect(buildTextCatalogSnapshot(db, db.getPages()).entries[0].locations?.[0].sectionId).toBe(id)
  expect(renderingOwnershipWarnings(db)).toEqual([])
  await packageAdtWeb(db, { bookDir: db.bookDir!, booksRoot: path.dirname(db.bookDir!), label, language: "en", outputLanguages: ["en"], title: "Fixed", webAssetsDir: path.resolve("assets/adt"), config: loadBookConfig(label, root), promptsDir: path.resolve("prompts"), configDir: path.resolve("config") })
  const exported = fs.readFileSync(path.join(db.bookDir!, `adt/${id}.html`), "utf8")
  expect(exported).toContain("Retained manual page")
  expect(exported).toContain(`data-section-id="${id}"`)
  expect(db.getAllNodeVersions("web-rendering", "pg001")).toEqual(history)
  db.close()
  const preview = createAdtPreviewRoutes(root, path.resolve("assets/adt"))
  const response = await preview.request(`/books/${label}/adt-preview/${id}.html`)
  expect(response.status).toBe(200)
  expect(await response.text()).toContain("Retained manual page")
})

it("Preview uses the rendering's owner after sectioning restore rather than its old index", async () => {
  const db = storage()
  db.putNodeData("page-sectioning", "pg001", { ...sections, sections: [{ ...sections.sections[1], sectionId: "pg001_sec002" }] })
  db.putNodeData("web-rendering", "pg001", { sections: rendering.sections.map((entry, i) => ({ ...entry, sectionId: `pg001_sec00${i + 1}`, html: `<section data-section-id="pg001_sec00${i + 1}"><p>Question ${i === 0 ? "A" : "B"}</p></section>` })) })
  db.close()
  const response = await createAdtPreviewRoutes(root, path.resolve("assets/adt")).request(`/books/${label}/adt-preview/pg001_sec002.html`)
  expect(response.status).toBe(200)
  const html = await response.text()
  expect(html).toContain("Question B")
  expect(html).not.toContain("Question A")
  expect(html).toContain('"item-1":"moon"')
})

it("restoring sectioning freezes the pre-edit legacy owner atomically, retaining corrections and history", async () => {
  const node = "page-sectioning"
  const db = storage()
  const source = (sectionId: string) => ({ reasoning: "", sections: [{ ...sections.sections[0], sectionId, sectionType: "activity_custom", nodes: [{ nodeId: "question", role: "text", text: "Current question", isPruned: false }] }] })
  const first = db.putNodeData(node, "pg001", source("A"))
  const second = db.putNodeData(node, "pg001", source("B"))
  db.putNodeData("web-rendering", "pg001", { sections: [{ sectionIndex: 0, sectionType: "activity_custom", reasoning: "legacy", html: '<section><p data-id="question">Current question</p></section>', activityAnswers: { answer: "Current answer for B" } }] })
  db.putNodeData("text-catalog-translation", "fr", { entries: [{ id: "A_ans_answer", text: "Ancienne réponse de A", source: "manual" }, { id: "B_ans_answer", text: "Réponse corrigée de B", source: "manual" }], generatedAt: "before" })
  const raw = db.getAllNodeVersions("web-rendering", "pg001")
  const corrections = db.getLatestNodeData("text-catalog-translation", "fr")
  const before = db.getNodeVersionFingerprint()
  expect(resolveReadingOrder(db).items.map(item => item.id)).toEqual(["B"])
  db.close()
  const app = createPageRoutes(root, path.resolve("prompts"), path.resolve("assets"))
  const restore = (version: number) => app.request(`/books/${label}/versions/${node}/pg001/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version, baseVersion: currentVersion(node) }) })
  expect((await restore(999)).status).toBe(404)
  const failed = storage()
  expect(failed.getNodeVersionFingerprint()).toEqual(before)
  failed.close()
  expect((await restore(first)).status).toBe(200)
  const changed = storage()
  expect(resolveReadingOrder(changed).items).toEqual([])
  expect(buildTextCatalogSnapshot(changed, changed.getPages()).entries).toEqual([])
  expect(renderingOwnershipWarnings(changed)).toHaveLength(1)
  expect((changed.getLatestNodeData("web-rendering", "pg001")!.data as WebRenderingOutput).sections[0].sectionId).toBe("B")
  expect(changed.getLatestNodeData("text-catalog-translation", "fr")).toEqual(corrections)
  for (const row of raw) expect(changed.getAllNodeVersions("web-rendering", "pg001")).toContainEqual(row)
  changed.close()
  expect((await restore(second)).status).toBe(200)
  const restored = storage()
  expect(resolveReadingOrder(restored).items.map(item => item.id)).toEqual(["B"])
  expect(buildTextCatalogSnapshot(restored, restored.getPages()).entries.find(entry => entry.id === "B_ans_answer")?.text).toBe("Current answer for B")
  expect(restored.getLatestNodeData("text-catalog-translation", "fr")).toEqual(corrections)
  restored.close()
})

it("new assistant custom activities and their updates have stable owners in Preview and export", async () => {
  const db = storage()
  const { tools } = createBookTools({ storage: db, bookLabel: label, booksDir: root, promptsDir: path.resolve("prompts"), credentials: {}, activityMode: "custom" })
  const created = await tools.createCustomSection!.execute!({ pageId: "pg001", sectionType: "activity_custom_test", reasoning: "test", html: '<section data-id="activity-root"><p data-id="custom-question">Custom question</p><script>window.adtRegisterCustomActivity(document.currentScript.closest("section"),{validate:()=>true});</script></section>', activityAnswers: { answer: "Custom answer" } }, {} as never) as { sectionId: string; sectionIndex: number }
  expect(created).toMatchObject({ ok: true })
  expect(resolveReadingOrder(db).items.map((item) => item.id)).toContain(created.sectionId)
  await tools.updateSection!.execute!({ pageId: "pg001", sectionIndex: created.sectionIndex, reasoning: "edited", html: '<section><p data-id="custom-question">Edited custom question</p></section>', activityAnswers: { answer: "Edited answer" } }, {} as never)
  expect(buildTextCatalogSnapshot(db, db.getPages()).entries.find((entry) => entry.id === `${created.sectionId}_ans_answer`)?.text).toBe("Edited answer")
  await packageAdtWeb(db, { bookDir: db.bookDir!, booksRoot: path.dirname(db.bookDir!), label, language: "en", outputLanguages: ["en"], title: "Custom", webAssetsDir: path.resolve("assets/adt"), config: loadBookConfig(label, root), promptsDir: path.resolve("prompts"), configDir: path.resolve("config") })
  expect(fs.readFileSync(path.join(db.bookDir!, `adt/${created.sectionId}.html`), "utf8")).toContain("Edited custom question")
  db.close()
  const response = await createAdtPreviewRoutes(root, path.resolve("assets/adt")).request(`/books/${label}/adt-preview/${created.sectionId}.html`)
  expect(response.status).toBe(200)
  expect(await response.text()).toContain("Edited custom question")
})


it("retains retired Easy Read history without exposing it in Preview or export", async () => {
  const db = storage()
  fs.appendFileSync(path.join(db.bookDir!, "config.yaml"), "easy_read:\n  enabled: true\n")
  const source = { ...sections.sections[0], sectionId: "pg001_sec001", sectionType: "text", nodes: [] }
  db.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [source] })
  const rendered = { sectionId: source.sectionId, sectionIndex: 0, sectionType: "text", reasoning: "", html: '<section data-section-id="pg001_sec001"><p data-id="retired">Retired phrase</p></section>' }
  db.putNodeData("web-rendering", "pg001", { sections: [rendered] })
  const blocks = buildEasyReadSourceBlocks(db, db.getPages())
  blocks[0].entries[0].text = "Retained manual Easy Read"
  blocks[0].entries[0].source = "manual"
  db.putNodeData("easy-read", "book", { blocks, generatedAt: "before" })
  const retained = db.getAllNodeVersions("easy-read", "book")
  db.putNodeData("web-rendering", "pg001", { sections: [{ ...rendered, html: '<section data-section-id="pg001_sec001"><h1 data-id="current">Current heading</h1></section>' }] })
  expect(buildEasyReadSourceBlocks(db, db.getPages()).flatMap((block) => block.entries)).toEqual([])
  await packageAdtWeb(db, { bookDir: db.bookDir!, booksRoot: path.dirname(db.bookDir!), label, language: "en", outputLanguages: ["en"], title: "Retired", webAssetsDir: path.resolve("assets/adt"), config: loadBookConfig(label, root), promptsDir: path.resolve("prompts"), configDir: path.resolve("config") })
  const config = JSON.parse(fs.readFileSync(path.join(db.bookDir!, "adt/assets/config.json"), "utf8"))
  const texts = JSON.parse(fs.readFileSync(path.join(db.bookDir!, "adt/content/i18n/en/texts.json"), "utf8"))
  expect(config.features.easyRead).toBe(false)
  expect(texts).not.toHaveProperty("retired_easy_read")
  expect(db.getAllNodeVersions("easy-read", "book")).toEqual(retained)
  db.close()
  const preview = createAdtPreviewRoutes(root, path.resolve("assets/adt"))
  const previewConfig = await (await preview.request(`/books/${label}/adt-preview/assets/config.json`)).json()
  const previewTexts = await (await preview.request(`/books/${label}/adt-preview/content/i18n/en/texts.json`)).json()
  expect(previewConfig.features.easyRead).toBe(false)
  expect(previewTexts).not.toHaveProperty("retired_easy_read")
})


it("legacy custom activity leaf identities preserve answers, scripts, Preview/export and page editing", async () => {
  const db = storage()
  const id = "pg001_s0"
  const script = `window.adtRegisterCustomActivity(document.querySelector('[data-id="${id}"]'),{validate:()=>true});`
  const source = { ...sections.sections[0], sectionId: id, sectionType: "activity_custom_test", nodes: [{ nodeId: "question", role: "body_text", text: "Legacy custom question", isPruned: false }] }
  const old = { sectionIndex: 0, sectionType: source.sectionType, reasoning: "legacy", html: `<section data-id="${id}" data-section-type="activity_custom_test"><p data-id="question">Legacy custom question</p><script>${script}</script></section>`, activityAnswers: { answer: "Manual answer" } }
  db.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [source] })
  const version = db.putNodeData("web-rendering", "pg001", { sections: [old] })
  expect(renderingOwnershipWarnings(db)).toEqual([])
  expect(buildTextCatalogSnapshot(db, db.getPages()).entries.find(entry => entry.id === `${id}_ans_answer`)?.text).toBe("Manual answer")
  await packageAdtWeb(db, { bookDir: db.bookDir!, booksRoot: path.dirname(db.bookDir!), label, language: "en", outputLanguages: ["en"], title: "Legacy activity", webAssetsDir: path.resolve("assets/adt"), config: loadBookConfig(label, root), promptsDir: path.resolve("prompts"), configDir: path.resolve("config") })
  expect(fs.readFileSync(path.join(db.bookDir!, `adt/${id}.html`), "utf8")).toContain(script)
  db.close()
  const preview = await createAdtPreviewRoutes(root, path.resolve("assets/adt")).request(`/books/${label}/adt-preview/${id}.html`)
  expect(preview.status).toBe(200)
  expect(await preview.text()).toContain(script)
  const clone = await createPageRoutes(root, path.resolve("prompts"), path.resolve("assets")).request(`/books/${label}/pages/pg001/sections/0/clone`, { method: "POST", ...editBody() })
  expect(clone.status).toBe(200)
  const updated = storage()
  try {
    expect(resolveReadingOrder(updated).items.filter(item => item.kind === "section")).toHaveLength(2)
    expect(updated.getAllNodeVersions("web-rendering", "pg001").find(row => row.version === version)?.data).toEqual({ sections: [old] })
    expect((updated.getLatestNodeData("web-rendering", "pg001")?.data as WebRenderingOutput).sections[0].html).toContain(script)
    for (const entry of (updated.getLatestNodeData("web-rendering", "pg001")?.data as WebRenderingOutput).sections) {
      let registered: HTMLElement | null = null
      const dom = new JSDOM(entry.html, { runScripts: "dangerously", beforeParse(window) {
        window.adtRegisterCustomActivity = (section: HTMLElement) => { registered = section }
      } })
      expect(registered).not.toBeNull()
      dom.window.close()
    }
  } finally { updated.close() }
})

it.each(["clone", "split", "merge", "delete"])("legacy custom content no longer locks neighboring %s operations", async operation => {
  const db = storage()
  const id = "pg001_s0"
  const old = { sectionIndex: 0, sectionType: "activity_custom_test", reasoning: "", html: `<section data-id="${id}" data-section-type="activity_custom_test"><p data-id="activity-text">Retained custom activity</p><script>window.preserved=true</script></section>`, activityAnswers: { answer: "Retained answer" } }
  db.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [
    { ...sections.sections[0], sectionId: id, sectionType: old.sectionType, nodes: [{ nodeId: "activity-text", role: "body_text", text: "Retained custom activity", isPruned: false }] },
    { ...sections.sections[0], sectionId: "pg001_sec002", nodes: [0, 1].map(i => ({ nodeId: `neighbor-${i}`, role: "body_text", text: `Neighbor ${i}`, isPruned: false })) },
    { ...sections.sections[1], sectionId: "pg001_sec003" },
  ] })
  const version = db.putNodeData("web-rendering", "pg001", { sections: [old,
    { ...rendering.sections[0], sectionIndex: 1, sectionId: "pg001_sec002", html: '<section data-section-id="pg001_sec002"><p data-id="neighbor-0">Neighbor 0</p><p data-id="neighbor-1">Neighbor 1</p></section>' },
    { ...rendering.sections[1], sectionIndex: 2, sectionId: "pg001_sec003", html: '<section data-section-id="pg001_sec003"><p data-id="text-B">Question B</p></section>' },
  ] })
  const before = { source: db.getAllNodeVersions("page-sectioning", "pg001"), rendering: db.getAllNodeVersions("web-rendering", "pg001") }
  let storyboardConsent: StoryboardConsent | undefined
  if (operation === "merge") {
    const snapshot = readStoryboardProtection(db, label, root, undefined, storyboardInputSources(path.resolve("prompts"), undefined, root, label))
    storyboardConsent = { action: "merge", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => page.pageId === "pg001"), sectionIds: ["pg001_sec002", "pg001_sec003"] }
  }
  db.close()
  const provider = vi.fn(() => { throw new Error("Structural edits must not generate") }); vi.stubGlobal("fetch", provider)
  const app = createPageRoutes(root, path.resolve("prompts"), path.resolve("assets"))
  if (operation === "merge") {
    const denied = await app.request(`/books/${label}/pages/pg001/sections/1/merge`, { method: "POST", ...editBody() })
    expect(denied.status).toBe(400)
    expect(await denied.text()).toContain("storyboardConsent")
    const unchanged = storage()
    try {
      expect(unchanged.getAllNodeVersions("page-sectioning", "pg001")).toEqual(before.source)
      expect(unchanged.getAllNodeVersions("web-rendering", "pg001")).toEqual(before.rendering)
    } finally { unchanged.close() }
  }
  const response = await app.request(`/books/${label}/pages/pg001/sections/1${operation === "delete" ? "" : `/${operation}`}`, {
    method: operation === "delete" ? "DELETE" : "POST", headers: { "Content-Type": "application/json" }, ...editBody(operation === "split" ? { beforeNodeIndex: 1 } : operation === "merge" ? { storyboardConsent } : {}),
  })
  expect(response.status, await response.clone().text()).toBe(200)
  const updated = storage()
  try {
    expect(resolveReadingOrder(updated).items.map(item => item.id)).toContain(id)
    expect(buildTextCatalogSnapshot(updated, updated.getPages()).entries.find(entry => entry.id === `${id}_ans_answer`)?.text).toBe("Retained answer")
    expect((updated.getLatestNodeData("web-rendering", "pg001")?.data as WebRenderingOutput).sections[0].html).toContain("window.preserved=true")
    expect((updated.getAllNodeVersions("web-rendering", "pg001").find(row => row.version === version)?.data as WebRenderingOutput).sections[0]).toEqual(old)
    if (operation === "merge") {
      const merged = updated.getLatestNodeData("page-sectioning", "pg001")!.data as PageSectioningOutput
      expect(merged.sections.map(section => section.sectionId)).toEqual([id, "pg001_sec002"])
      expect(merged.sections[1].nodes.map(node => node.nodeId)).toEqual(["neighbor-0", "neighbor-1", "text-B"])
    }
  } finally { updated.close() }
  expect(provider).not.toHaveBeenCalled()
})

it.each(["editor", "assistant"])("leaf-only activity reads preserve versions; %s edits retain manual answer translations", async mode => {
  const owner = "pg001_sec001"
  const db = storage()
  const old = { ...rendering.sections[0], sectionType: "activity_custom_test", html: '<section data-id="unrelated-root"><p data-id="text-A">Question A</p><script>window.custom=true</script></section>' }
  db.putNodeData("page-sectioning", "pg001", { ...sections, sections: [{ ...sections.sections[0], sectionId: owner, sectionType: old.sectionType }, sections.sections[1]] })
  db.putNodeData("web-rendering", "pg001", { sections: [old, rendering.sections[1]] })
  db.putNodeData("text-catalog-translation", "fr", { entries: [{ id: `${owner}_ans_item-1`, text: "Manuel Soleil", source: "manual" }], generatedAt: "before" })
  const versions = db.getNodeVersionFingerprint()
  const translations = db.getLatestNodeData("text-catalog-translation", "fr")
  const historical = db.getAllNodeVersions("web-rendering", "pg001")
  db.close()
  const provider = vi.fn(() => { throw new Error("Ownership must not generate") }); vi.stubGlobal("fetch", provider)
  const app = createPageRoutes(root, path.resolve("prompts"), path.resolve("assets"))
  const response = await app.request(`/books/${label}/pages/pg001`)
  expect(response.status).toBe(200)
  const detail = await response.json()
  expect(detail.rendering.sections[0]).toEqual({ ...old, sectionId: owner })
  const read = storage()
  expect(read.getNodeVersionFingerprint()).toEqual(versions)
  expect(buildImageInventory(read).find(item => item.id === "image-B")?.sectionIds).toEqual(["B"])
  expect(buildEasyReadSourceBlocks(read, read.getPages()).some(block => block.sectionId === owner)).toBe(true)
  read.close()
  if (mode === "editor") {
  const save = await app.request(`/books/${label}/pages/pg001/rendering`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...detail.rendering, baseVersion: detail.versions.rendering }) })
  expect(save.status).toBe(200)
  }
  const updated = storage()
  try {
    const { tools } = createBookTools({ storage: updated, bookLabel: label, booksDir: root, promptsDir: path.resolve("prompts"), credentials: {} })
    const edited = await tools.updateSection!.execute!({ pageId: "pg001", sectionIndex: 0, html: old.html.replace("Question A", "Edited A"), reasoning: "edit", activityAnswers: null }, {} as never)
    expect(edited).toMatchObject({ ok: true })
    const entry = (updated.getLatestNodeData("web-rendering", "pg001")?.data as WebRenderingOutput).sections[0]
    expect(entry.sectionId).toBe(owner)
    expect(entry.html).toContain(`data-section-id="${owner}"`)
    expect(entry.html).toContain("window.custom=true")
    expect(entry.activityAnswers).toEqual(old.activityAnswers)
    expect(updated.getLatestNodeData("text-catalog-translation", "fr")).toEqual(translations)
    for (const row of historical) expect(updated.getAllNodeVersions("web-rendering", "pg001")).toContainEqual(row)
    await packageAdtWeb(updated, { bookDir: updated.bookDir!, booksRoot: path.dirname(updated.bookDir!), label, language: "en", outputLanguages: ["en", "fr"], title: "Legacy", webAssetsDir: path.resolve("assets/adt"), config: loadBookConfig(label, root), promptsDir: path.resolve("prompts"), configDir: path.resolve("config") })
    const fr = JSON.parse(fs.readFileSync(path.join(updated.bookDir!, "adt/content/i18n/fr/texts.json"), "utf8"))
    expect(fr[`${owner}_ans_item-1`]).toBe("Manuel Soleil")
  } finally { updated.close() }
  const preview = await createAdtPreviewRoutes(root, path.resolve("assets/adt")).request(`/books/${label}/adt-preview/${owner}.html`)
  expect(preview.status).toBe(200)
  expect(await preview.text()).toContain('"item-1":"sun"')
  expect(provider).not.toHaveBeenCalled()
})

it.each(["clone", "delete"])("resolves leaf ownership before %s after ordinary source reorder", async operation => {
  const db = storage()
  const unowned = { sections: rendering.sections.map(entry => ({ ...entry, html: entry.html.replace(/ data-section-id="[AB]"/, "") })) }
  db.putNodeData("web-rendering", "pg001", unowned)
  // Simulate an older already-reordered book: no pre-edit materialization existed.
  db.putNodeData("page-sectioning", "pg001", { ...sections, sections: [...sections.sections].reverse() })
  const translations = db.getLatestNodeData("text-catalog-translation", "fr")
  const history = db.getAllNodeVersions("web-rendering", "pg001")
  db.close()
  const app = createPageRoutes(root, path.resolve("prompts"), path.resolve("assets"))
  const beforeEdit = await app.request(`/books/${label}/pages/pg001`)
  const detail = await beforeEdit.json()
  expect(detail.rendering.sections.find((entry: WebRenderingOutput["sections"][number]) => entry.sectionIndex === 0).sectionId).toBe("B")
  const response = await app.request(`/books/${label}/pages/pg001/sections/0${operation === "clone" ? "/clone" : ""}`, { method: operation === "clone" ? "POST" : "DELETE", ...editBody() })
  expect(response.status).toBe(200)
  const changed = storage()
  try {
    expect(answerMap()["A_ans_item-1"]).toBe("sun")
    const entries = (changed.getLatestNodeData("web-rendering", "pg001")?.data as WebRenderingOutput).sections
    expect(entries.find(entry => entry.sectionId === "A")?.activityAnswers).toEqual({ "item-1": "sun" })
    expect(changed.getLatestNodeData("text-catalog-translation", "fr")).toEqual(translations)
    for (const row of history) expect(changed.getAllNodeVersions("web-rendering", "pg001")).toContainEqual(row)
    if (operation === "clone") expect(entries.find(entry => entry.sectionId !== "A" && entry.sectionId !== "B")?.activityAnswers).toEqual({ "item-1": "moon" })
    else expect(entries.some(entry => entry.sectionId === "B")).toBe(false)
  } finally { changed.close() }
})

it.each([
  ["rendering", "text"], ["rendering", "style"],
  ["storyboard", "text"], ["storyboard", "style"],
] as const)("SB-AC-1 %s meaningful %s editor save stamps manual after a true no-op", async (endpoint, edit) => {
  const db = storage()
  db.putNodeData("web-rendering", "pg001", { ...rendering, source: "ai" })
  const selected = db.getLatestNodeData("web-rendering", "pg001")!
  const sourceVersion = db.getLatestNodeData("page-sectioning", "pg001")!.version
  const history = db.getAllNodeVersions("web-rendering", "pg001")
  db.close()
  const app = createPageRoutes(root, path.resolve("prompts"), path.resolve("assets"))
  const detailResponse = await app.request(`/books/${label}/pages/pg001`)
  expect(detailResponse.status).toBe(200)
  const detail = await detailResponse.json()
  const save = (output: WebRenderingOutput, base: number) => app.request(`/books/${label}/pages/pg001/${endpoint}`, {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(endpoint === "rendering" ? { sections: output.sections, baseVersion: base } : {
      sectioning: sections, rendering: { sections: output.sections },
      baseVersion: sourceVersion, renderingBaseVersion: base, renderingInSync: true,
    }),
  })
  const noop = await save(detail.rendering, selected.version)
  expect(noop.status, await noop.clone().text()).toBe(200)
  const unchanged = storage()
  try { expect(unchanged.getLatestNodeData("web-rendering", "pg001")).toEqual(selected) } finally { unchanged.close() }
  const changed: WebRenderingOutput = { sections: detail.rendering.sections.map((section: WebRenderingOutput["sections"][number], index: number) => index !== 0 ? section : {
    ...section, html: edit === "text" ? section.html.replace("Question A", "Edited A") : section.html.replace('<p ', '<p style="color: red" '),
  }) }
  const response = await save(changed, selected.version)
  expect(response.status, await response.clone().text()).toBe(200)
  const after = storage()
  try {
    const saved = after.getLatestNodeData("web-rendering", "pg001")!
    expect(saved.version).toBe(selected.version + 1)
    expect((saved.data as WebRenderingOutput).sections).toMatchObject(changed.sections)
    expect((saved.data as WebRenderingOutput).source).toBe("manual")
    for (const row of history) expect(after.getAllNodeVersions("web-rendering", "pg001")).toContainEqual(row)
  } finally { after.close() }
})

// The real API error transport, so typed codes are asserted as clients see them.
const storyboardPut = (body: unknown) => createPageRoutes(root, path.resolve("prompts"), path.resolve("assets")).onError(errorHandler).request(`/books/${label}/pages/pg001/storyboard`, {
  method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
})
/** Independent browser reference for an editor serialization. */
function browserEdit(markup: string, edit: (doc: Document) => void) {
  const browser = new JSDOM("")
  try {
    const doc = new browser.window.DOMParser().parseFromString(markup, "text/html")
    edit(doc)
    return doc.body.innerHTML
  } finally { browser.window.close() }
}
const setLeaf = (id: string, text: string) => (doc: Document) => { doc.querySelector(`[data-id="${id}"]`)!.textContent = text }
function seedMirror(source?: "ai" | "manual", firstHtml?: string, pageSource: PageSectioningOutput = sections) {
  const db = storage()
  try {
    if (pageSource !== sections) db.putNodeData("page-sectioning", "pg001", pageSource)
    const baseline: WebRenderingOutput = { ...(source && { source }), sections: rendering.sections.map((section, index) => ({ ...section, sectionId: index ? "B" : "A", ...(index === 0 && firstHtml && { html: firstHtml }) })) }
    db.putNodeData("web-rendering", "pg001", baseline)
    return {
      baseline, history: db.getAllNodeVersions("web-rendering", "pg001"), fingerprint: db.getNodeVersionFingerprint(),
      baseVersion: db.getSelectedNodeVersion("page-sectioning", "pg001")!, renderingBaseVersion: db.getSelectedNodeVersion("web-rendering", "pg001")!,
    }
  } finally { db.close() }
}
const mirroredTree = (from: PageSectioningOutput = sections, text = "Mirrored A") => { const next = structuredClone(from); next.sections[0].nodes[0].text = text; return next }
const fingerprint = () => { const db = storage(); try { return db.getNodeVersionFingerprint() } finally { db.close() } }
/** Versions, both histories and source freshness, compared before/after a refusal. */
const pageState = () => {
  const db = storage()
  try {
    return { fingerprint: db.getNodeVersionFingerprint(), warnings: storyboardSourceWarnings(db),
      source: db.getAllNodeVersions("page-sectioning", "pg001"), rendering: db.getAllNodeVersions("web-rendering", "pg001") }
  } finally { db.close() }
}

it.each(["ai", "manual", undefined] as const)("SB-AC-2 sourceTextMirror command retains selected %s classification without generation", async source => {
  const seeded = seedMirror(source)
  const provider = vi.fn(() => { throw new Error("Mirror must not generate") }); vi.stubGlobal("fetch", provider)
  const next = mirroredTree()
  const response = await storyboardPut({ sectioning: next, baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, sourceTextMirror: true })
  expect(response.status, await response.clone().text()).toBe(200)
  const body = await response.json()
  const after = storage()
  try {
    const saved = after.getLatestNodeData("web-rendering", "pg001")!
    const data = saved.data as WebRenderingOutput
    expect(saved.version).toBe(seeded.renderingBaseVersion + 1)
    expect(data.source).toBe(source)
    expect(data.sections[0]).toMatchObject({ sectionId: "A", activityAnswers: { "item-1": "sun" }, html: browserEdit(seeded.baseline.sections[0].html, setLeaf("text-A", "Mirrored A")) })
    expect(data.sections[1]).toEqual(seeded.baseline.sections[1])
    expect(after.getLatestNodeData("page-sectioning", "pg001")!.data).toMatchObject({ sections: next.sections })
    expect(body).toMatchObject({ renderingVersion: saved.version, rendering: data })
    for (const row of seeded.history) expect(after.getAllNodeVersions("web-rendering", "pg001")).toContainEqual(row)
  } finally { after.close() }
  expect(provider).not.toHaveBeenCalled()
})

it.each(["direct-preview", "old-inference", "mixed-style", "mixed-font", "mixed-script"] as const)("SB-AC-2 a submitted rendering is an authored edit even when paired and in sync: %s", async mode => {
  const seeded = seedMirror("ai")
  const savedHtml = seeded.baseline.sections[0].html
  const editedHtml = browserEdit(savedHtml, doc => {
    setLeaf("text-A", "Mirrored A")(doc)
    const leaf = doc.querySelector('[data-id="text-A"]')!
    if (mode === "mixed-style") leaf.setAttribute("style", "color: red")
    if (mode === "mixed-font") leaf.setAttribute("style", "font-family: Lexend")
    if (mode === "mixed-script") { const script = doc.createElement("script"); script.textContent = "window.userEdited=true"; doc.body.firstElementChild!.append(script) }
  })
  const output = { sections: seeded.baseline.sections.map((section, index) => index ? section : { ...section, html: editedHtml }) }
  // The old route accepted exactly this source-tree body as a carryover.
  let paired: object = { sectioning: mirroredTree(), renderingInSync: true }
  if (mode === "direct-preview") {
    // The actual Studio preview back-propagation produces the same pair.
    const { window } = new JSDOM("")
    vi.stubGlobal("DOMParser", window.DOMParser); vi.stubGlobal("Node", window.Node)
    try { paired = sectioningSaveFromRendering(sections, null, 0, editedHtml, savedHtml, false) } finally { window.close() }
    expect(paired).toMatchObject({ renderingInSync: true, sectioning: { sections: mirroredTree().sections } })
  }
  const response = await storyboardPut({ ...paired, rendering: output, baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion })
  expect(response.status, await response.clone().text()).toBe(200)
  const after = storage()
  try {
    const saved = after.getLatestNodeData("web-rendering", "pg001")!
    expect(saved.version).toBe(seeded.renderingBaseVersion + 1)
    expect((saved.data as WebRenderingOutput).sections).toEqual(output.sections)
    expect((saved.data as WebRenderingOutput).source).toBe("manual")
    for (const row of seeded.history) expect(after.getAllNodeVersions("web-rendering", "pg001")).toContainEqual(row)
  } finally { after.close() }
})

it.each(["with-rendering", "without-rendering-base", "without-sectioning"] as const)("SB-AC-2 shared schema refuses sourceTextMirror %s with zero writes", async mode => {
  const seeded = seedMirror("ai")
  const body: Record<string, unknown> = { sectioning: mirroredTree(), baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, sourceTextMirror: true }
  if (mode === "with-rendering") body.rendering = { sections: seeded.baseline.sections }
  if (mode === "without-rendering-base") delete body.renderingBaseVersion
  if (mode === "without-sectioning") { delete body.sectioning; delete body.baseVersion }
  expect(StoryboardSave.safeParse(body).success).toBe(false)
  const response = await storyboardPut(body)
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({ code: "STORYBOARD_REQUEST_INVALID" })
  expect(fingerprint()).toEqual(seeded.fingerprint)
})

it.each(["sectioning", "rendering"] as const)("SB-AC-2 a stale %s base refuses the mirror command with zero writes", async stale => {
  const seeded = seedMirror("ai")
  const db = storage()
  if (stale === "sectioning") db.putNodeData("page-sectioning", "pg001", sections)
  else db.putNodeData("web-rendering", "pg001", seeded.baseline)
  db.close()
  const before = pageState()
  const response = await storyboardPut({ sectioning: mirroredTree(), baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, sourceTextMirror: true })
  expect(response.status).toBe(409)
  // A stale original stays a version conflict, distinct from an unsupported mirror.
  expect(await response.json()).toMatchObject({ code: "VERSION_CONFLICT" })
  expect(pageState()).toEqual(before)
})

it("SB-AC-2 an exact no-op mirror keeps both versions, history and freshness", async () => {
  const seeded = seedMirror("ai")
  const response = await storyboardPut({ sectioning: sections, baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, sourceTextMirror: true })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(await response.json()).toMatchObject({ sectioningVersion: seeded.baseVersion, renderingVersion: seeded.renderingBaseVersion })
  expect(fingerprint()).toEqual(seeded.fingerprint)
})

it.each(["structure", "interactive-leaf", "diverged-text", "duplicate-leaf", "nested-image-id", "nested-plain-img", "nested-owned-leaf"] as const)("SB-AC-2 unsupported mirror %s refuses with its typed code and zero writes", async mode => {
  const firstHtml = mode === "interactive-leaf" ? '<section data-section-id="A"><p data-id="text-A">Question A<input data-activity-item="item-1"/></p></section>'
    : mode === "diverged-text" ? '<section data-section-id="A"><p data-id="text-A">Rendered A</p></section>'
    : mode === "duplicate-leaf" ? '<section data-section-id="A"><p data-id="text-A">Question A</p><p data-id="text-A">Question A</p></section>'
    // Nested targets: old textContent still equals the unchanged source text.
    : mode === "nested-image-id" ? '<section data-section-id="A"><p data-id="text-A">Question A<img data-id="image-A"/></p></section>'
    : mode === "nested-plain-img" ? '<section data-section-id="A"><p data-id="text-A">Question A<img alt=""/></p></section>'
    : mode === "nested-owned-leaf" ? '<section data-section-id="A"><p data-id="text-A">Question <span data-id="text-A-inner">A</span></p></section>'
    : undefined
  const pageSource = structuredClone(sections)
  if (mode === "nested-owned-leaf") pageSource.sections[0].nodes.push({ nodeId: "text-A-inner", role: "body_text", text: "A", isPruned: false })
  const seeded = seedMirror("ai", firstHtml, mode === "nested-owned-leaf" ? pageSource : sections)
  const next = mirroredTree(mode === "nested-owned-leaf" ? pageSource : sections)
  if (mode === "structure") next.sections[0].backgroundColor = "red"
  const before = pageState()
  const provider = vi.fn(() => { throw new Error("A refused mirror must not generate") }); vi.stubGlobal("fetch", provider)
  const response = await storyboardPut({ sectioning: next, baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, sourceTextMirror: true })
  expect(response.status).toBe(409)
  const refusal = await response.json()
  expect(refusal.code).toBe("STORYBOARD_TEXT_MIRROR_UNSUPPORTED")
  expect(refusal.error).toBe("STORYBOARD_TEXT_MIRROR_UNSUPPORTED: This source text change cannot be mirrored exactly into the selected Storyboard. Nothing was saved.")
  expect(pageState()).toEqual(before)
  expect(provider).not.toHaveBeenCalled()
  if (!mode.startsWith("nested-")) return
  // The API never retries or falls back. A NEXT explicit ordinary Save that
  // keeps the nested content is a separate authored operation.
  const authoredHtml = firstHtml!.replace("Question ", "Mirrored ")
  const output = { sections: seeded.baseline.sections.map((section, index) => index ? section : { ...section, html: authoredHtml }) }
  const authored = await storyboardPut({ rendering: output, renderingBaseVersion: seeded.renderingBaseVersion })
  expect(authored.status, await authored.clone().text()).toBe(200)
  const after = storage()
  try {
    const saved = after.getLatestNodeData("web-rendering", "pg001")!
    expect(saved.version).toBe(seeded.renderingBaseVersion + 1)
    expect((saved.data as WebRenderingOutput).source).toBe("manual")
    expect((saved.data as WebRenderingOutput).sections[0].html).toBe(authoredHtml)
    expect(after.getAllNodeVersions("page-sectioning", "pg001")).toEqual(before.source)
    for (const row of before.rendering) expect(after.getAllNodeVersions("web-rendering", "pg001")).toContainEqual(row)
  } finally { after.close() }
})

it("SB-AC-2 an unreadable selected rendering refuses sourceTextMirror with its typed code and zero writes", async () => {
  const { baseVersion } = seedMirror("ai")
  // Valid JSON that is not a WebRenderingOutput, selected over readable history:
  // the selected row cannot supply mirror originals.
  const unreadable = { sections: "unreadable" }
  const db = storage()
  const renderingBaseVersion = (() => { try { return db.putNodeData("web-rendering", "pg001", unreadable) } finally { db.close() } })()
  expect(WebRenderingOutput.safeParse(unreadable).success).toBe(false)
  const before = pageState()
  const provider = vi.fn(() => { throw new Error("A refused mirror must not generate") }); vi.stubGlobal("fetch", provider)
  const response = await storyboardPut({ sectioning: mirroredTree(), baseVersion, renderingBaseVersion, sourceTextMirror: true })
  expect(response.status).toBe(409)
  expect(await response.json()).toEqual({
    code: "STORYBOARD_TEXT_MIRROR_UNSUPPORTED",
    error: "STORYBOARD_TEXT_MIRROR_UNSUPPORTED: This source text change cannot be mirrored exactly into the selected Storyboard. Nothing was saved.",
  })
  expect(pageState()).toEqual(before)
  expect(provider).not.toHaveBeenCalled()
  const after = storage()
  try {
    expect(after.getSelectedNodeVersion("web-rendering", "pg001")).toBe(renderingBaseVersion)
    expect(after.getLatestNodeData("web-rendering", "pg001")).toEqual({ version: renderingBaseVersion, data: unreadable })
  } finally { after.close() }
})

const modernFixedHtml = '<div id="content" data-section-id="A" style="position:relative;width:10px;height:20px"><p data-id="text-A" style="position:absolute;left:0px;top:0px">Question A</p></div>'
/** A current-format fixed book: logical semantic sectioning, a separate selected
 * positioned tree, and a selected fixed rendering bound to that exact tree. */
function seedModernFixed() {
  const db = storage()
  try {
    fs.appendFileSync(path.join(db.bookDir!, "config.yaml"), "page_sectioning:\n  mode: page\ndefault_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
    const logical: PageSectioningOutput = { reasoning: "", sections: [{ ...sections.sections[0], sectionType: "text_only" }] }
    db.putNodeData("page-sectioning", "pg001", logical)
    const treeVersion = db.putNodeData("fixed-layout-sectioning", "pg001", { reasoning: "fixed", sections: [{ ...logical.sections[0], sectionType: "fixed-layout-page", viewport: { width: 10, height: 20 }, placement: {} }] })
    const baseline: WebRenderingOutput = { source: "ai", renderTreeVersion: treeVersion, sections: [{ sectionId: "A", sectionIndex: 0, sectionType: "fixed-layout-page", reasoning: "seed", html: modernFixedHtml }] }
    db.putNodeData("web-rendering", "pg001", baseline)
    return { logical, baseline, treeVersion, baseVersion: db.getSelectedNodeVersion("page-sectioning", "pg001")!, renderingBaseVersion: db.getSelectedNodeVersion("web-rendering", "pg001")! }
  } finally { db.close() }
}
const fixedState = () => {
  const db = storage()
  try { return { ...pageState(), tree: db.getAllNodeVersions("fixed-layout-sectioning", "pg001"), selectedTree: db.getSelectedNodeVersion("fixed-layout-sectioning", "pg001") } } finally { db.close() }
}

it.each(["command", "stale-source", "stale-rendering"] as const)("SB-AC-2 a current-format selected fixed pair refuses sourceTextMirror (%s) with zero writes", async mode => {
  const seeded = seedModernFixed()
  expect(seeded.baseline.renderTreeVersion).toBe(seeded.treeVersion)
  if (mode !== "command") {
    const db = storage()
    try {
      if (mode === "stale-source") db.putNodeData("page-sectioning", "pg001", seeded.logical)
      else db.putNodeData("web-rendering", "pg001", seeded.baseline)
    } finally { db.close() }
  }
  const before = fixedState()
  const provider = vi.fn(() => { throw new Error("A refused mirror must not generate") }); vi.stubGlobal("fetch", provider)
  const response = await storyboardPut({ sectioning: mirroredTree(seeded.logical), baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, sourceTextMirror: true })
  expect(response.status).toBe(409)
  // A stale original is reported before any unsupported classification.
  expect((await response.json()).code).toBe(mode === "command" ? "STORYBOARD_TEXT_MIRROR_UNSUPPORTED" : "VERSION_CONFLICT")
  expect(fixedState()).toEqual(before)
  expect(provider).not.toHaveBeenCalled()
  if (mode !== "command") return
  // Ordinary explicit manual behavior is unchanged: a separate authored save keeps the tree binding.
  const authoredHtml = modernFixedHtml.replace(">Question A<", ">Edited A<")
  const authored = await storyboardPut({ rendering: { sections: [{ ...seeded.baseline.sections[0], html: authoredHtml }] }, renderingBaseVersion: seeded.renderingBaseVersion })
  expect(authored.status, await authored.clone().text()).toBe(200)
  const after = storage()
  try {
    const saved = after.getLatestNodeData("web-rendering", "pg001")!
    expect(saved.version).toBe(seeded.renderingBaseVersion + 1)
    expect(saved.data).toMatchObject({ source: "manual", renderTreeVersion: seeded.treeVersion, sections: [{ sectionType: "fixed-layout-page", html: authoredHtml }] })
    expect(after.getAllNodeVersions("page-sectioning", "pg001")).toEqual(before.source)
    expect(after.getAllNodeVersions("fixed-layout-sectioning", "pg001")).toEqual(before.tree)
    expect(after.getSelectedNodeVersion("fixed-layout-sectioning", "pg001")).toBe(before.selectedTree)
  } finally { after.close() }
})

it("SB-AC-2 sourceTextMirror nested markup and entities match the browser mirror", async () => {
  const source = mirroredTree(sections, 'Question A & "quotes"')
  const firstHtml = `<section data-section-id='A'><p data-id='text-A' title='a &quot;b&quot;'>Question <em>A</em> &amp; &quot;quotes&quot;</p><input data-activity-item='item-1'/></section>`
  const seeded = seedMirror("ai", firstHtml, source)
  const text = 'Mirrored <A> & "new quotes"'
  const response = await storyboardPut({ sectioning: mirroredTree(source, text), baseVersion: seeded.baseVersion, renderingBaseVersion: seeded.renderingBaseVersion, sourceTextMirror: true })
  expect(response.status, await response.clone().text()).toBe(200)
  const after = storage()
  try {
    const saved = after.getLatestNodeData("web-rendering", "pg001")!.data as WebRenderingOutput
    expect(saved.sections[0].html).toBe(browserEdit(firstHtml, setLeaf("text-A", text)))
    expect(saved.sections[0].html).toContain('<p data-id="text-A" title="a &quot;b&quot;">Mirrored &lt;A&gt; &amp; "new quotes"</p>')
    expect(saved.source).toBe("ai")
  } finally { after.close() }
})

it.each(["ai", "manual", undefined] as const)("structural clone retains selected %s classification instead of treating carryover as an editor change", async source => {
  const db = storage()
  db.putNodeData("web-rendering", "pg001", { ...rendering, ...(source && { source }) })
  const history = db.getAllNodeVersions("web-rendering", "pg001")
  db.close()
  const response = await createPageRoutes(root, path.resolve("prompts"), path.resolve("assets")).request(`/books/${label}/pages/pg001/sections/0/clone`, { method: "POST", ...editBody() })
  expect(response.status, await response.clone().text()).toBe(200)
  const after = storage()
  try {
    const saved = after.getLatestNodeData("web-rendering", "pg001")!.data as WebRenderingOutput
    expect(saved.sections).toHaveLength(3)
    expect(saved.source).toBe(source)
    for (const row of history) expect(after.getAllNodeVersions("web-rendering", "pg001")).toContainEqual(row)
  } finally { after.close() }
})
