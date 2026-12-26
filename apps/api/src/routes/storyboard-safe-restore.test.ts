// Real mounted routes, SQLite history and source receipts; no provider or authority mock.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, writeSectioningLifecycle, openBookDb } from "@adt/storage"
import { PageSectioningOutput, WebRenderingOutput, StoryboardRevertStatus, type StoryboardConsent } from "@adt/types"
import { readStoryboardProtection } from "@adt/pipeline"
import { createPageRoutes } from "./pages.js"
import { createDebugRoutes } from "./debug.js"
import { errorHandler } from "../middleware/error-handler.js"
import { storyboardInputSources } from "../services/storyboard-input-sources.js"
let root: string, config: string, prompts: string, app: Hono
let storage: ReturnType<typeof createBookStorage>
const pageId = "p1", owner = "p1_sec001"
const source = (text = "Current words") => PageSectioningOutput.parse({ reasoning: "source", sections: [{ sectionId: owner, sectionType: "text", pageNumber: 1, backgroundColor: "white", textColor: "black", isPruned: false, nodes: [{ nodeId: "p1_text", role: "text", text, isPruned: false }] }] })
const html = (source: "ai" | "manual", sectionId = owner) => WebRenderingOutput.parse({ source, sections: [{ sectionIndex: 0, sectionId, sectionType: "text", reasoning: "saved", html: `<section data-section-id="${sectionId}"><p data-id="p1_text">Saved words</p></section>` }] })
const history = () => ["page-sectioning", "web-rendering", "fixed-layout-sectioning"].map(node => storage.getAllNodeVersionsRaw(node, pageId))
const consent = (): StoryboardConsent => { const state = readStoryboardProtection(storage, "book", root, config, storyboardInputSources(prompts, config, root, "book")); return { action: "restore", inputReceipt: state.inputReceipt, pages: state.pages.filter(p => p.pageId === pageId), sectionIds: [] } }
const restore = (version: number, proof = consent(), baseVersion = storage.getSelectedNodeVersion("web-rendering", pageId)) => app.request(`/books/book/versions/web-rendering/${pageId}/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version, baseVersion, storyboardConsent: proof }) })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "safe-storyboard-restore-")); prompts = path.join(root, "prompts"); fs.mkdirSync(prompts)
  config = path.join(root, "config.yaml"); fs.writeFileSync(config, "role_types: {}\nstructure_types: {}\ndefault_model: ollama:fixture\npage_sectioning:\n  mode: page\ndefault_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: render\n")
  fs.writeFileSync(path.join(prompts, "render.liquid"), '{% chat role: "system" %}Render{% endchat %}')
  storage = createBookStorage("book", root)
  storage.putExtractedPage({ pageId, pageNumber: 1, text: "Current words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId, imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "pixels", width: 10, height: 20, format: "png" } })
  storage.putNodeData("page-sectioning", pageId, source()); storage.putNodeData("web-rendering", pageId, html("ai")); storage.putNodeData("web-rendering", pageId, html("manual"))
  writeSectioningLifecycle(path.join(root, "book"), "page", true)
  app = new Hono().onError(errorHandler).route("/", createPageRoutes(root, prompts, path.resolve("assets/adt"), config))
})
afterEach(() => { vi.restoreAllMocks(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })
it("restores the exact supported generated history version while historical source text stays stale", async () => {
  storage.putNodeData("page-sectioning", pageId, source("Newer source text"))
  const before = history(), sourceBefore = storage.getLatestNodeData("page-sectioning", pageId)
  const response = await restore(1)
  expect(response.status, await response.clone().text()).toBe(200)
  expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(1)
  expect(storage.getLatestNodeData("web-rendering", pageId)?.data).toEqual(html("ai"))
  expect(storage.getLatestNodeData("page-sectioning", pageId)).toEqual(sourceBefore)
  expect(history()).toEqual(before)
})
it("refuses a historical rendering with a contradictory stable owner without moving either selected pair", async () => {
  const bad = storage.putNodeData("web-rendering", pageId, html("ai", "retired_foreign_owner")); storage.putNodeData("web-rendering", pageId, html("manual"))
  const before = history(), selected = storage.getSelectedNodeVersion("web-rendering", pageId)
  const response = await restore(bad)
  expect(response.status, await response.clone().text()).toBe(409)
  expect(await response.json()).toMatchObject({ code: "STORYBOARD_RESTORE_UNSAFE" })
  expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(selected)
  expect(history()).toEqual(before)
})
it("selects the requested fixed rendering and its exact positive retained tree together", async () => {
  fs.writeFileSync(config, "role_types: {}\nstructure_types: {}\npage_sectioning:\n  mode: page\ndefault_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  const tree = (width: number) => PageSectioningOutput.parse({ reasoning: "fixed", sections: [{ ...source().sections[0], sectionType: "fixed-layout-page", viewport: { width, height: 20 }, placement: {} }] })
  const firstTree = storage.putNodeData("fixed-layout-sectioning", pageId, tree(10))
  const fixed = (source: "ai" | "manual", renderTreeVersion: number) => WebRenderingOutput.parse({ source, renderTreeVersion, sections: [{ ...html(source).sections[0], sectionType: "fixed-layout-page" }] })
  const target = storage.putNodeData("web-rendering", pageId, fixed("ai", firstTree))
  const secondTree = storage.putNodeData("fixed-layout-sectioning", pageId, tree(11))
  storage.putNodeData("web-rendering", pageId, fixed("manual", secondTree))
  const before = history(), sourceBefore = storage.getLatestNodeData("page-sectioning", pageId)
  const response = await restore(target)
  expect(response.status, await response.clone().text()).toBe(200)
  expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(target)
  expect(storage.getSelectedNodeVersion("fixed-layout-sectioning", pageId)).toBe(firstTree)
  expect(storage.getLatestNodeData("page-sectioning", pageId)).toEqual(sourceBefore)
  expect(history()).toEqual(before)
})
const status = async (flag = false) => {
  const response = await app.request(`/books/book/pages/${pageId}/storyboard-revert${flag ? "?storyboardProtection=true" : ""}`)
  expect(response.status, await response.clone().text()).toBe(200)
  return StoryboardRevertStatus.parse(await response.json())
}
it("default availability is inert and resource-free while the explicit flag obtains the actual singleton receipt", async () => {
  const before = history(), selected = storage.getSelectedNodeVersion("web-rendering", pageId), expectedReceipt = consent().inputReceipt
  const reads: string[] = [], promptRoots = [path.resolve(prompts), fs.realpathSync(prompts)]
  const readFile = fs.readFileSync, open = fs.openSync, list = fs.readdirSync
  const record = (file: unknown) => { if (typeof file === "string" && promptRoots.some(root => path.resolve(file) === root || path.resolve(file).startsWith(root + path.sep))) reads.push(file) }
  vi.spyOn(fs, "readFileSync").mockImplementation((...args) => { record(args[0]); return Reflect.apply(readFile, fs, args) })
  vi.spyOn(fs, "openSync").mockImplementation((...args) => { record(args[0]); return Reflect.apply(open, fs, args) })
  vi.spyOn(fs, "readdirSync").mockImplementation((...args) => { record(args[0].toString()); return Reflect.apply(list, fs, args) })
  const fetch = vi.spyOn(globalThis, "fetch")
  expect(await status()).toEqual({ generatedVersion: 1, unavailable: null })
  expect(reads).toEqual([])
  const flagged = await status(true)
  expect(flagged.protection?.pages.map(page => page.pageId)).toEqual([pageId])
  expect(flagged.protection?.inputReceipt).toBe(expectedReceipt)
  expect(reads.length).toBeGreaterThan(0)
  expect(fetch).not.toHaveBeenCalled()
  expect(history()).toEqual(before)
  expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(selected)
})
it("baseline availability ignores later generated rows and POST restores exactly the requested older safe row", async () => {
  const newer = storage.putNodeData("web-rendering", pageId, { ...html("ai"), sections: [{ ...html("ai").sections[0], html: html("ai").sections[0].html + " newer" }] })
  storage.putNodeData("web-rendering", pageId, html("manual"))
  expect((await status()).generatedVersion).toBe(newer)
  const before = history(), response = await restore(1)
  expect(response.status).toBe(200)
  expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(1)
  expect(await status()).toEqual({ generatedVersion: null, unavailable: "none" })
  expect(history()).toEqual(before)
})
it.each(["manual", "unknown"] as const)("safe explicit %s history keeps that version's classification", async kind => {
  const { source: _source, ...unknown } = html("manual")
  const target = storage.putNodeData("web-rendering", pageId, kind === "manual" ? html("manual") : unknown)
  storage.putNodeData("web-rendering", pageId, html("ai"))
  const before = history(), response = await restore(target)
  expect(response.status).toBe(200)
  expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(target)
  const state = readStoryboardProtection(storage, "book", root, config, storyboardInputSources(prompts, config, root, "book"))
  expect(state.pages[0].classification).toBe(kind)
  expect(history()).toEqual(before)
})
it("skips unrelated malformed history, labels each saved row independently, and refuses the malformed requested row", async () => {
  const bad = storage.putNodeData("web-rendering", pageId, html("manual"))
  const imported = storage.putNodeData("web-rendering", pageId, { ...html("ai"), imported: true })
  const merge = storage.putNodeData("web-rendering", pageId, { source: "ai", sections: [], mergeState: { operationId: "00000000-0000-4000-8000-000000000001", pageIds: [pageId, "p2"], scope: "page", sectionIds: [] } })
  storage.putNodeData("web-rendering", pageId, html("manual"))
  const db = openBookDb(path.join(root, "book", "book.db"))
  try { db.run("UPDATE node_data SET data=? WHERE node=? AND item_id=? AND version=?", ["{", "web-rendering", pageId, bad]) } finally { db.close() }
  expect(() => storage.getAllNodeVersions("web-rendering", pageId)).toThrow("HISTORY_REPAIR_REQUIRED")
  const before = history(), selected = storage.getSelectedNodeVersion("web-rendering", pageId)
  expect(await status()).toEqual({ generatedVersion: 1, unavailable: null })
  const debug = new Hono().onError(errorHandler).route("/", createDebugRoutes(root, prompts))
  for (const include of [false, true]) {
    const response = await debug.request(`/books/book/debug/versions/web-rendering/${pageId}${include ? "?includeData=true" : ""}`)
    expect(response.status).toBe(200)
    const rows = (await response.json() as { versions: Array<{ version: number; storyboardClassification: string; data?: unknown }> }).versions
    expect(rows.find(row => row.version === 1)?.storyboardClassification).toBe("ai")
    expect(rows.find(row => row.version === 2)?.storyboardClassification).toBe("manual")
    expect(rows.find(row => row.version === bad)?.storyboardClassification).toBe("unknown")
    expect(rows.find(row => row.version === imported)?.storyboardClassification).toBe("unknown")
    expect(rows.find(row => row.version === merge)?.storyboardClassification).toBe("merge-invalidated")
    if (include) expect(rows.find(row => row.version === bad)?.data).toBe("{")
    else expect(rows.every(row => !("data" in row))).toBe(true)
  }
  const refused = await restore(bad)
  expect(refused.status).toBe(409)
  expect(await refused.json()).toMatchObject({ code: "STORYBOARD_RESTORE_UNSAFE" })
  expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(selected)
  expect(history()).toEqual(before)
})
it("distinguishes no earlier generated baseline from an existing unsafe generated baseline", async () => {
  storage.setCurrentNodeVersion("web-rendering", pageId, 1)
  expect(await status()).toEqual({ generatedVersion: null, unavailable: "none" })
  const bad = storage.putNodeData("web-rendering", pageId, html("ai", "incompatible_owner"))
  storage.putNodeData("web-rendering", pageId, html("manual"))
  // Make the earlier safe generated row current-incompatible too, using a real
  // source edit. The retained AI rows remain immutable, merely unsafe now.
  const changed = source(); changed.sections[0].sectionId = "new_owner"
  storage.putNodeData("page-sectioning", pageId, changed)
  expect((await status())).toEqual({ generatedVersion: null, unavailable: "unsafe" })
  expect(bad).toBeGreaterThan(1)
})
it.each(["missing", "stale-source", "stale-output", "stale-base"] as const)("refuses %s current restore authority with no selection or history write", async mode => {
  const proof = consent(), base = storage.getSelectedNodeVersion("web-rendering", pageId)!
  if (mode === "stale-source") storage.putNodeData("page-sectioning", pageId, source("Changed after receipt"))
  if (mode === "stale-output" || mode === "stale-base") storage.putNodeData("web-rendering", pageId, html("manual"))
  const before = history(), selected = storage.getSelectedNodeVersion("web-rendering", pageId)
  const body = { version: 1, baseVersion: mode === "stale-base" ? base : selected, ...(mode === "missing" ? {} : { storyboardConsent: mode === "stale-base" ? consent() : proof }) }
  const response = await app.request(`/books/book/versions/web-rendering/${pageId}/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  expect(response.status).toBe(409)
  expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(selected)
  expect(history()).toEqual(before)
})
it.each(["json", "sql"] as const)("explicit valid %s null reset history remains restorable missing work, never a generated baseline", async kind => {
  const reset = storage.putNodeData("web-rendering", pageId, null)
  if (kind === "sql") {
    const db = openBookDb(path.join(root, "book", "book.db"))
    try { db.run("UPDATE node_data SET data=NULL WHERE node=? AND item_id=? AND version=?", ["web-rendering", pageId, reset]) } finally { db.close() }
  }
  storage.putNodeData("web-rendering", pageId, html("manual"))
  const before = history(), response = await restore(reset)
  expect(response.status, await response.clone().text()).toBe(200)
  expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(reset)
  const state = readStoryboardProtection(storage, "book", root, config, storyboardInputSources(prompts, config, root, "book"))
  expect(state.pages[0].exists).toBe(false)
  expect(state.workCount).toBe(1)
  expect(history()).toEqual(before)
})
it("refuses a genuine different-page restore receipt rather than borrowing its matching version counters", async () => {
  const other = "p2"
  storage.putExtractedPage({ pageId: other, pageNumber: 2, text: "Other", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: other, imageId: "p2_page", buffer: Buffer.from("pixels"), hash: "other", width: 10, height: 20, format: "png" } })
  const tree = source(); tree.sections[0].sectionId = "p2_sec001"; tree.sections[0].pageNumber = 2; tree.sections[0].nodes[0].nodeId = "p2_text"
  storage.putNodeData("page-sectioning", other, tree)
  const otherOutput = (origin: "ai" | "manual") => { const output = html(origin, "p2_sec001"); output.sections[0].html = output.sections[0].html.replace('data-id="p1_text"', 'data-id="p2_text"'); return output }
  storage.putNodeData("web-rendering", other, otherOutput("ai")); storage.putNodeData("web-rendering", other, otherOutput("manual"))
  const current = readStoryboardProtection(storage, "book", root, config, storyboardInputSources(prompts, config, root, "book"))
  const foreign: StoryboardConsent = { action: "restore", inputReceipt: current.inputReceipt, pages: current.pages.filter(page => page.pageId === other), sectionIds: [] }
  const before = history(), selected = storage.getSelectedNodeVersion("web-rendering", pageId)
  const response = await restore(1, foreign)
  expect(response.status).toBe(409)
  expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(selected)
  expect(history()).toEqual(before)
  const positive = await app.request(`/books/book/versions/web-rendering/${other}/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: 1, baseVersion: 2, storyboardConsent: foreign }) })
  expect(positive.status, await positive.clone().text()).toBe(200)
  expect(storage.getSelectedNodeVersion("web-rendering", other)).toBe(1)
})
function fixedHistory() {
  fs.writeFileSync(config, "role_types: {}\nstructure_types: {}\npage_sectioning:\n  mode: page\ndefault_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  const tree = (width: number) => PageSectioningOutput.parse({ reasoning: "fixed", sections: [{ ...source().sections[0], sectionType: "fixed-layout-page", viewport: { width, height: 20 }, placement: {} }] })
  const firstTree = storage.putNodeData("fixed-layout-sectioning", pageId, tree(10))
  const fixed = (source: "ai" | "manual", renderTreeVersion?: number) => WebRenderingOutput.parse({ source, ...(renderTreeVersion ? { renderTreeVersion } : {}), sections: [{ ...html(source).sections[0], sectionType: "fixed-layout-page" }] })
  const target = storage.putNodeData("web-rendering", pageId, fixed("ai", firstTree))
  const secondTree = storage.putNodeData("fixed-layout-sectioning", pageId, tree(11))
  const current = storage.putNodeData("web-rendering", pageId, fixed("manual", secondTree))
  return { tree, fixed, firstTree, secondTree, target, current }
}
it.each(["unpaired", "missing-tree", "malformed-tree", "wrong-tree-owner", "duplicate-tree-owner", "wrong-tree-kind", "wrong-layout"] as const)("refuses %s fixed history without changing the selected pair or immutable bytes", async mode => {
  const fixture = fixedHistory()
  let target = fixture.target
  if (mode === "unpaired" || mode === "missing-tree") {
    target = storage.putNodeData("web-rendering", pageId, fixture.fixed("ai", mode === "missing-tree" ? 999 : undefined))
    storage.setCurrentNodeVersion("web-rendering", pageId, fixture.current)
  } else if (mode === "wrong-layout") target = 1 // Valid reflowable history cannot switch the current fixed page.
  else {
    const db = openBookDb(path.join(root, "book", "book.db"))
    const changed = fixture.tree(10)
    if (mode === "duplicate-tree-owner") changed.sections.push({ ...changed.sections[0] })
    else if (mode === "wrong-tree-kind") changed.sections[0].sectionType = "text"
    else changed.sections[0].sectionId = "foreign_owner"
    try { db.run("UPDATE node_data SET data=? WHERE node=? AND item_id=? AND version=?", [mode === "malformed-tree" ? "{" : JSON.stringify(changed), "fixed-layout-sectioning", pageId, fixture.firstTree]) } finally { db.close() }
  }
  const before = history(), selected = [storage.getSelectedNodeVersion("web-rendering", pageId), storage.getSelectedNodeVersion("fixed-layout-sectioning", pageId)]
  const response = await restore(target)
  expect(response.status, await response.clone().text()).toBe(409)
  expect(await response.json()).toMatchObject({ code: "STORYBOARD_RESTORE_UNSAFE" })
  expect([storage.getSelectedNodeVersion("web-rendering", pageId), storage.getSelectedNodeVersion("fixed-layout-sectioning", pageId)]).toEqual(selected)
  expect(history()).toEqual(before)
})
it("rolls back the exact fixed tree selection when the rendering pointer write fails", async () => {
  const fixture = fixedHistory(), before = history(), proof = consent()
  const db = openBookDb(path.join(root, "book", "book.db"))
  db.exec("CREATE TRIGGER refuse_restore_html BEFORE UPDATE ON node_current WHEN NEW.node='web-rendering' AND NEW.item_id='p1' BEGIN SELECT RAISE(ABORT, 'injected restore pointer failure'); END")
  try {
    const response = await restore(fixture.target, proof)
    expect(response.status).toBe(500)
    expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(fixture.current)
    expect(storage.getSelectedNodeVersion("fixed-layout-sectioning", pageId)).toBe(fixture.secondTree)
    expect(history()).toEqual(before)
  } finally { db.exec("DROP TRIGGER refuse_restore_html"); db.close() }
  const positive = await restore(fixture.target, proof)
  expect(positive.status).toBe(200)
  expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(fixture.target)
  expect(storage.getSelectedNodeVersion("fixed-layout-sectioning", pageId)).toBe(fixture.firstTree)
})
it("preserves referenced media and all immutable history through a safe restore after disposable cache removal", async () => {
  const book = path.join(root, "book"), cache = path.join(book, ".cache")
  fs.mkdirSync(cache); fs.writeFileSync(path.join(cache, "disposable.json"), "discard me")
  const retainedImage = storage.getPageImages(pageId)[0]
  const beforeBytes = storage.getImageBase64(retainedImage.imageId), before = history()
  fs.rmSync(cache, { recursive: true })
  expect((await restore(1)).status).toBe(200)
  expect(storage.getImageBase64(retainedImage.imageId)).toEqual(beforeBytes)
  expect(storage.getPageImages(pageId)).toContainEqual(retainedImage)
  expect(history()).toEqual(before)
})
it.each(["relevant", "other-owner", "other-page"] as const)("restore isolates current owner ambiguity to the historical target (%s)", async mode => {
  const ambiguous = source()
  if (mode !== "relevant") ambiguous.sections[0].sectionId = "unrelated_owner"
  ambiguous.sections.push({ ...ambiguous.sections[0], nodes: [{ nodeId: "p1_other", role: "text", text: "Different current section", isPruned: false }] })
  if (mode === "other-page") {
    storage.putExtractedPage({ pageId: "p2", pageNumber: 2, text: "Other", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: "p2", imageId: "p2_page", buffer: Buffer.from("pixels"), hash: "other", width: 10, height: 20, format: "png" } })
    storage.putNodeData("page-sectioning", "p2", ambiguous)
  } else storage.putNodeData("page-sectioning", pageId, mode === "relevant" ? ambiguous : { ...source(), sections: [...source().sections, ...ambiguous.sections] })
  const before = history(), selected = storage.getSelectedNodeVersion("web-rendering", pageId), unrelated = storage.getAllNodeVersionsRaw("page-sectioning", "p2")
  const response = await restore(1)
  expect(response.status, await response.clone().text()).toBe(mode === "relevant" ? 409 : 200)
  expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(mode === "relevant" ? selected : 1)
  expect(history()).toEqual(before)
  expect(storage.getAllNodeVersionsRaw("page-sectioning", "p2")).toEqual(unrelated)
})
it.each(["retired", "foreign"] as const)("historical owner projection permits only nonconflicting retirement (%s)", async kind => {
  const past = source(), extraOwner = "retired_or_foreign"
  past.sections.push({ ...past.sections[0], sectionId: extraOwner, nodes: [{ nodeId: "past_extra", role: "text", text: "Past content", isPruned: false }] })
  storage.putNodeData("page-sectioning", pageId, past)
  const extra = html("ai", extraOwner).sections[0]
  extra.html = extra.html.replace('data-id="p1_text"', 'data-id="past_extra"').replace("Saved words", "Past content")
  const candidate = storage.putNodeData("web-rendering", pageId, { ...html("ai"), sections: [...html("ai").sections, { ...extra, sectionIndex: 1 }] })
  storage.putNodeData("page-sectioning", pageId, source())
  storage.putNodeData("web-rendering", pageId, html("manual"))
  if (kind === "foreign") {
    storage.putExtractedPage({ pageId: "p2", pageNumber: 2, text: "Other", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: "p2", imageId: "p2_page", buffer: Buffer.from("pixels"), hash: "other", width: 10, height: 20, format: "png" } })
    storage.putNodeData("page-sectioning", "p2", { ...past, sections: [{ ...past.sections[1], pageNumber: 2 }] })
  }
  const before = history(), selected = storage.getSelectedNodeVersion("web-rendering", pageId), response = await restore(candidate)
  expect(response.status, await response.clone().text()).toBe(kind === "foreign" ? 409 : 200)
  expect(storage.getSelectedNodeVersion("web-rendering", pageId)).toBe(kind === "foreign" ? selected : candidate)
  expect(history()).toEqual(before)
})
