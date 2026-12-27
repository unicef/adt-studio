import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, writeSectioningLifecycle, openBookDb, resolveBookPaths, type Storage } from "@adt/storage"
import { PageSectioningOutput, WebRenderingOutput, type StoryboardConsent, type StoryboardRenderRequest, type StoryboardPublicationAcceptance, type StoryboardPageProtection } from "@adt/types"
import { createProtectedStoryboardPublication } from "../storyboard-protected-publication.js"
import { createStoryboardPromptEngine } from "../storyboard-captured-inputs.js"
import { readStoryboardProtection } from "../storyboard-admission.js"

const sources = { resolveStyleguide: () => undefined }
let root: string, config: string, s: Storage
const page = (html = "<p>Hello</p>"): WebRenderingOutput => WebRenderingOutput.parse({ source: "ai", sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text", html, reasoning: "" }, { sectionId: "p1_sec002", sectionIndex: 1, sectionType: "text", html: "<p>Sibling</p>", reasoning: "" }] })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-publication-preservation-"))
  config = path.join(root, "config.yaml")
  fs.writeFileSync(config, "structure_types: {}\nrole_types: {}\npage_sectioning:\n  mode: page\n")
  s = createBookStorage("book", root)
  for (let n = 1; n <= 2; n++) {
    s.putExtractedPage({ pageId: `p${n}`, pageNumber: n, text: "source", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [], pageImage: { pageId: `p${n}`, imageId: `p${n}_page`, buffer: Buffer.from("fixture"), hash: "fixture", width: 1, height: 1, format: "png" } })
    s.putNodeData("page-sectioning", `p${n}`, { reasoning: "", sections: [1, 2].map(i => ({ sectionId: `p${n}_sec00${i}`, sectionType: "text", pageNumber: n, isPruned: false, nodes: [], backgroundColor: "white", textColor: "black" })) })
  }
  writeSectioningLifecycle(path.join(root, "book"), "page", true)
  s.putNodeData("web-rendering", "p1", page())
  s.putNodeData("web-rendering", "p2", { source: "manual", sections: [] })
  for (const id of ["p1", "p2"]) PageSectioningOutput.parse(s.getLatestNodeData("page-sectioning", id)!.data)
})
afterEach(() => { vi.restoreAllMocks(); s.close(); fs.rmSync(root, { recursive: true, force: true }) })
function consent(action: StoryboardConsent["action"], pageId = "p1", sectionIds: string[] = []): StoryboardConsent {
  const state = readStoryboardProtection(s, "book", root, config, sources)
  return { action, pages: state.pages.filter(p => p.pageId === pageId), inputReceipt: state.inputReceipt, sectionIds }
}
it("SB-AC-3; SB-AC-10.8: never exposes manual output to an ordinary generator, and stamps successful generated publication", () => {
  const before = s.getAllNodeVersions("web-rendering", "p2")
  const pub = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources })
  expect(pub.storage.getPages().map(p => p.pageId)).toEqual(["p1"])
  expect(() => pub.storage.putNodeData("web-rendering", "p2", page())).toThrow(/scope/)
  pub.storage.putNodeData("web-rendering", "p1", page("<p>New</p>"))
  pub.publishPage("p1")
  expect(s.getLatestNodeData("web-rendering", "p1")?.data).toMatchObject({ source: "ai" })
  expect(s.getAllNodeVersions("web-rendering", "p2")).toEqual(before)
})
it("SB-AC-5: binds explicit replacement to the selected versions at publication", () => {
  const pub = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources, consent: consent("stage", "p2") })
  pub.storage.putNodeData("web-rendering", "p2", { sections: [] })
  const v = s.putNodeData("editable-activity", "p2", { activities: {} })
  expect(() => pub.publishPage("p2")).toThrow(/INPUT_CHANGED/)
  expect(s.getSelectedNodeVersion("editable-activity", "p2")).toBe(v)
  expect(s.getAllNodeVersions("web-rendering", "p2")).toHaveLength(1)
})
it("SB-AC-1; SB-AC-6.3: versions a first identical instructed classification transition, but deduplicates the repeated manual result", () => {
  const render = () => {
    const request: StoryboardRenderRequest = { pageId: "p1", origin: { kind: "section-rerender", scope: "section", userInstruction: "keep this exact wording" }, sectionIds: ["p1_sec001"], consent: consent("section", "p1", ["p1_sec001"]) }
    const pub = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources, requests: [request] })
    pub.storage.putNodeData("web-rendering", "p1", page())
    pub.publishPage("p1", request.sectionIds)
  }
  render()
  expect(s.getLatestNodeData("web-rendering", "p1")?.data).toMatchObject({ source: "manual" })
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(2)
  render()
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(2)
})
it("SB-AC-6.2; SB-AC-6.10; SB-AC-10.2: refuses sibling replacement and rolls back accepted evidence with failed publication", () => {
  const request: StoryboardRenderRequest = { pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["p1_sec001"], consent: consent("section", "p1", ["p1_sec001"]) }
  const pub = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources, requests: [request] })
  const changed = page("new")
  changed.sections[1].html = "lost sibling"
  pub.storage.putNodeData("web-rendering", "p1", changed)
  expect(() => pub.publishPage("p1")).toThrow(/sibling/)
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(1)
  const atomic = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources, accept(storage, accepted) { storage.putNodeData("test-accepted-evidence", "p1", accepted); throw new Error("evidence failed") } })
  atomic.storage.putNodeData("web-rendering", "p1", page("changed"))
  expect(() => atomic.publishPage("p1")).toThrow("evidence failed")
  expect(s.getLatestNodeData("test-accepted-evidence", "p1")).toBeNull()
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(1)
})

it("SB-AC-6.2: enforces a consumer's owner subset at publication rather than trusting its renderer", () => {
  const pub = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources, eligibleAi: () => ["p1_sec001"] })
  expect(pub.work).toEqual([{ pageId: "p1", sectionIds: ["p1_sec001"] }])
  const wrong = page("target")
  wrong.sections[1].html = "accidentally rendered sibling"
  pub.storage.putNodeData("web-rendering", "p1", wrong)
  expect(() => pub.publishPage("p1")).toThrow(/sibling/)
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(1)
})


it("SB-AC-6.8; SB-AC-9: fills historical null despite consumer AI reuse, but refuses content appearing before publication", () => {
  s.putNodeData("web-rendering", "p1", null)
  const first = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources, eligibleAi: () => false })
  expect(first.layoutSwitch).toBe(false)
  first.storage.putNodeData("web-rendering", "p1", page("first missing-output generation"))
  first.publishPage("p1")
  expect(s.getLatestNodeData("web-rendering", "p1")!.data).toMatchObject({ source: "ai" })
  s.putNodeData("web-rendering", "p1", null)
  const prior = s.getAllNodeVersions("web-rendering", "p1")
  const pub = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources, eligibleAi: () => false })
  expect(pub.work).toEqual([{ pageId: "p1" }])
  pub.storage.putNodeData("web-rendering", "p1", page("new generated output"))
  const concurrent = s.putNodeData("web-rendering", "p1", { source: "manual", sections: [] })
  expect(() => pub.publishPage("p1")).toThrow(/INPUT_CHANGED/)
  expect(s.getSelectedNodeVersion("web-rendering", "p1")).toBe(concurrent)
  expect(s.getAllNodeVersions("web-rendering", "p1").slice(0, -1)).toEqual(prior)
  expect(s.getLatestNodeData("web-rendering", "p1")?.data).toEqual({ source: "manual", sections: [] })
})


it("SB-AC-3: admitted ordinary publication excludes an imported page despite an incoming AI claim", () => {
  s.putNodeData("web-rendering", "p1", { ...page(), source: "ai", imported: true })
  const before = s.getAllNodeVersions("web-rendering", "p1")
  const pub = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources })
  expect(pub.work).toEqual([])
  expect(pub.storage.getPages()).toEqual([])
  expect(() => pub.storage.putNodeData("web-rendering", "p1", page("replacement"))).toThrow(/scope/)
  expect(s.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})

it.each(["scope", "publish"])("SB-AC-10.4: a targeted request cannot narrow the layout switch's required window (%s)", boundary => {
  fs.appendFileSync(config, "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
  const snapshot = readStoryboardProtection(s, "book", root, config, sources)
  expect(snapshot.layoutSwitch).toBe(true)
  const before = [s.getAllNodeVersions("web-rendering", "p1"), s.getAllNodeVersions("web-rendering", "p2")]
  const consent: StoryboardConsent = { action: "layout-switch", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages, sectionIds: [] }
  const pub = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources, requests: [{ pageId: "p1", origin: { kind: "stage", scope: "page" }, sectionIds: [], consent }] })
  if (boundary === "scope") expect(() => pub.assertScope(["p1"])).toThrow(/PUBLICATION_INCOMPLETE: p2/)
  else {
    pub.storage.putNodeData("web-rendering", "p1", page("replacement"))
    expect(() => pub.publish()).toThrow(/PUBLICATION_INCOMPLETE: p2/)
  }
  expect([s.getAllNodeVersions("web-rendering", "p1"), s.getAllNodeVersions("web-rendering", "p2")]).toEqual(before)
})


it("passes exact selected-version acceptance to a synchronous callback inside publication", () => {
  const accept = vi.fn((storage: Storage, accepted: { pageId: string; renderingVersion: number; sectionIds: string[]; contentChanged: boolean }) => {
    expect(storage).toBe(s)
    expect(storage.getSelectedNodeVersion("web-rendering", accepted.pageId)).toBe(accepted.renderingVersion)
    storage.putNodeData("test-accepted-evidence", accepted.pageId, accepted)
    return undefined
  })
  const pub = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources, accept })
  pub.storage.putNodeData("web-rendering", "p1", page("new accepted body"))
  pub.publishPage("p1")
  expect(accept).toHaveBeenCalledOnce()
  expect(s.getLatestNodeData("test-accepted-evidence", "p1")!.data).toEqual({ pageId: "p1", renderingVersion: 2,
    sectionIds: ["p1_sec001", "p1_sec002"], contentChanged: true })
})

it.each(["native", "custom"])("refuses %s asynchronous acceptance and rolls back all staged output and evidence", async kind => {
  const before = s.getAllNodeVersions("web-rendering", "p1")
  const observed = vi.fn()
  const accept = (storage: Storage, accepted: unknown) => {
    storage.putNodeData("test-accepted-evidence", "p1", accepted)
    return kind === "native" ? Promise.reject(new Error("invalid asynchronous acceptance")) : {
      then(_resolve: unknown, reject: (error: Error) => void) { observed(); reject(new Error("invalid custom acceptance")) },
    }
  }
  const pub = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources,
    accept: accept as unknown as NonNullable<Parameters<typeof createProtectedStoryboardPublication>[4]["accept"]> })
  pub.storage.putNodeData("web-rendering", "p1", page("must roll back"))
  expect(() => pub.publishPage("p1")).toThrow("acceptance callback must be synchronous and return undefined")
  await new Promise(resolve => setImmediate(resolve))
  if (kind === "custom") expect(observed).toHaveBeenCalledOnce()
  expect(s.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  expect(s.getLatestNodeData("test-accepted-evidence", "p1")).toBeNull()
})


it.each([{ value: true, work: [{ pageId: "p1" }] }, { value: false, work: [] },
  { value: ["p1_sec001"], work: [{ pageId: "p1", sectionIds: ["p1_sec001"] }] }, { value: [], work: [] }])(
  "respects synchronous known-AI eligibility $value", ({ value, work }) => {
    const eligibleAi = vi.fn(() => value)
    const pub = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources, eligibleAi })
    expect(eligibleAi.mock.calls).toHaveLength(1)
    expect(pub.work).toEqual(work)
    expect(pub.storage.getPages().map(page => page.pageId)).toEqual(work.map(page => page.pageId))
  })

it.each(["native", "custom", "undefined", "object", "non-string-array"])("refuses invalid synchronous eligibility %s", async kind => {
  const observed = vi.fn()
  const value = kind === "native" ? Promise.reject(new Error("invalid async eligibility")) : kind === "custom" ? {
    then(_resolve: unknown, reject: (error: Error) => void) { observed(); reject(new Error("invalid thenable eligibility")) },
  } : kind === "undefined" ? undefined : kind === "object" ? {} : [42]
  const before = s.getAllNodeVersions("web-rendering", "p1")
  expect(() => createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources,
    eligibleAi: (() => value) as unknown as NonNullable<Parameters<typeof createProtectedStoryboardPublication>[4]["eligibleAi"]> }))
    .toThrow("eligibility callback must synchronously return a boolean or string array")
  await new Promise(resolve => setImmediate(resolve))
  if (kind === "custom") expect(observed).toHaveBeenCalledOnce()
  expect(s.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})


const protectedPublication = (options: Omit<Parameters<typeof createProtectedStoryboardPublication>[4], "promptsDir"> = {}) =>
  createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: sources, ...options })
const history = () => ["p1", "p2"].map(id => [s.getAllNodeVersions("web-rendering", id), s.getAllNodeVersions("fixed-layout-sectioning", id)])
const fixedTree = (id: string) => PageSectioningOutput.parse({ reasoning: "fixed", sections: [{ sectionId: `${id}_sec001`, sectionType: "fixed-layout-page",
  pageNumber: 1, isPruned: false, nodes: [], backgroundColor: "white", textColor: "black", viewport: { width: 10, height: 20 }, placement: {} }] })
function switchConsent() {
  const state = readStoryboardProtection(s, "book", root, config, sources)
  expect(state.layoutSwitch).toBe(true)
  return { action: "layout-switch" as const, inputReceipt: state.inputReceipt, pages: state.pages, sectionIds: [] }
}
function targetFixed() { fs.appendFileSync(config, "default_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n") }

it("keeps no-work empty without history assertions, transactions, acceptance or metadata churn", () => {
  const before = history()
  s.putNodeData("accessibility-assessment", "p1", { keep: true })
  s.putNodeData("image-captioning", "p1", { keep: "caption" })
  const accept = vi.fn(() => undefined), assertHistory = vi.spyOn(s, "assertHistoryEvidence")
  const transaction = vi.spyOn(s, "transaction")
  const pub = protectedPublication({ eligibleAi: () => false, accept })
  expect(pub.work).toEqual([])
  expect(pub.storage.getPages()).toEqual([])
  expect(assertHistory).not.toHaveBeenCalled()
  transaction.mockClear()
  pub.publish()
  expect(transaction).not.toHaveBeenCalled()
  expect(accept).not.toHaveBeenCalled()
  expect(history()).toEqual(before)
  expect(s.getLatestNodeData("accessibility-assessment", "p1")!.data).toEqual({ keep: true })
  expect(s.getLatestNodeData("image-captioning", "p1")!.data).toEqual({ keep: "caption" })
})

it("stages owned copies only for work pages and paired output nodes", () => {
  const pub = protectedPublication(), before = history(), value = page("owned candidate")
  pub.storage.putNodeData("web-rendering", "p1", value)
  value.sections[0].html = "caller alias changed"
  expect(pub.storage.getLatestNodeData("web-rendering", "p1")!.data).toMatchObject({ sections: [{ html: "owned candidate" }, {}] })
  expect(history()).toEqual(before)
  for (const [node, id] of [["font-registry", "p1"], ["web-rendering", "outside"], ["web-rendering", "p2"]])
    expect(() => pub.storage.putNodeData(node, id, value)).toThrow("publication scope")
  pub.publishPage("p1")
  expect(s.getLatestNodeData("web-rendering", "p1")!.data).toMatchObject({ sections: [{ html: "owned candidate" }, {}] })
  const current = protectedPublication({ eligibleAi: () => false })
  expect(() => current.storage.putNodeData("web-rendering", "p1", page())).toThrow("publication scope")
})

it.each(["page-sectioning", "positioned-text", "image-filtering", "web-rendering", "fixed-layout-sectioning"])("refuses changed selected %s before guarded publication", node => {
  const pub = protectedPublication(), before = s.getAllNodeVersions("web-rendering", "p1")
  pub.assertPageAdmission(["p1"])
  expect(() => pub.assertPageAdmission(["outside"])).toThrow("publication scope")
  pub.storage.putNodeData("web-rendering", "p1", page("must stay staged"))
  const selected = s.putNodeData(node, "p1", { changed: true })
  expect(() => pub.assertPageAdmission(["p1"])).toThrow("STORYBOARD_INPUT_CHANGED")
  expect(() => pub.publishPage("p1")).toThrow("STORYBOARD_INPUT_CHANGED")
  expect(s.getSelectedNodeVersion(node, "p1")).toBe(selected)
  expect(s.getAllNodeVersions("web-rendering", "p1")).toEqual(node === "web-rendering" ? [...before, expect.objectContaining({ data: { changed: true } })] : before)
})

it("publishes ordinary pages incrementally and does not guard an unrelated protected neighbor's local inputs", () => {
  const before = s.getAllNodeVersions("web-rendering", "p2"), pub = protectedPublication()
  pub.storage.putNodeData("web-rendering", "p1", page("durably visible first page"))
  s.putNodeData("positioned-text", "p2", { neighborOnly: true })
  pub.publishPage("p1")
  expect(s.getLatestNodeData("web-rendering", "p1")!.data).toMatchObject({ sections: [{ html: "durably visible first page" }, {}] })
  expect(s.getAllNodeVersions("web-rendering", "p2")).toEqual(before)
  pub.discardPage("p2")
  pub.publish()
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(2)
})

it.each([false, true])("commits a complete layout window atomically and rolls back second-page acceptance failure (%s)", fails => {
  targetFixed()
  const before = history(), accepted: string[] = []
  const pub = protectedPublication({ consent: switchConsent(), accept(storage, value) {
    storage.putNodeData("test-accepted-evidence", value.pageId, value)
    if (fails && value.pageId === "p2") throw new Error("second page refused")
    accepted.push(value.pageId)
    return undefined
  } })
  pub.assertScope(["p1", "p2"])
  expect(() => pub.assertScope(["p1", "p1"])).toThrow("PUBLICATION_INCOMPLETE")
  for (const id of ["p1", "p2"]) {
    // Deliberately stage HTML first; publication must still persist its tree first.
    pub.storage.putNodeData("web-rendering", id, { source: "ai", sections: [{ ...page().sections[0], sectionId: `${id}_sec001`, sectionType: "fixed-layout-page" }] })
    pub.storage.putNodeData("fixed-layout-sectioning", id, fixedTree(id))
    pub.publishPage(id)
    expect(history()).toEqual(before)
  }
  if (fails) {
    expect(() => pub.publish()).toThrow("second page refused")
    expect(history()).toEqual(before)
    for (const id of ["p1", "p2"]) expect(s.getLatestNodeData("test-accepted-evidence", id)).toBeNull()
  } else {
    pub.publish()
    expect(accepted).toEqual(["p1", "p2"])
    for (const id of ["p1", "p2"]) expect(s.getLatestNodeData("web-rendering", id)!.data).toMatchObject({ renderTreeVersion: s.getSelectedNodeVersion("fixed-layout-sectioning", id) })
  }
})

it.each(["fixed", "reflowable"])("keeps no-content %s switch members unwritten but live guarded", target => {
  s.putNodeData("web-rendering", "p2", WebRenderingOutput.parse({ sections: [] }))
  s.putNodeData("page-sectioning", "p2", PageSectioningOutput.parse({ reasoning: "blank", sections: [] }))
  s.putNodeData("fixed-layout-sectioning", "p2", fixedTree("p2"))
  if (target === "fixed") targetFixed()
  else s.putNodeData("fixed-layout-sectioning", "p1", fixedTree("p1"))
  const kept = history()[1], pub = protectedPublication({ consent: switchConsent() })
  expect(pub.work).toEqual([{ pageId: "p1" }])
  pub.assertScope(["p1"])
  pub.storage.putNodeData("web-rendering", "p1", page("complete included page"))
  if (target === "fixed") pub.storage.putNodeData("fixed-layout-sectioning", "p1", fixedTree("p1"))
  pub.publish()
  expect(history()[1]).toEqual(kept)
  const tree = s.getLatestNodeData("fixed-layout-sectioning", "p1")!
  expect(target === "fixed" ? tree.data !== null : tree.data === null).toBe(true)
  s.putNodeData("fixed-layout-sectioning", "p1", target === "fixed" ? null : fixedTree("p1"))
  const next = protectedPublication({ consent: switchConsent() }), before = history()[0]
  next.storage.putNodeData("web-rendering", "p1", page("must remain staged"))
  s.putNodeData("page-sectioning", "p2", PageSectioningOutput.parse({ reasoning: "source appeared", sections: [{ ...fixedTree("p2").sections[0], sectionType: "text", nodes: [{ nodeId: "new", role: "text", text: "new content", isPruned: false }] }] }))
  expect(() => next.publish()).toThrow("STORYBOARD_INPUT_CHANGED")
  expect(history()[0]).toEqual(before)
})


it.each([false, true])("versions an unchanged result only when the synchronous version hook requests it (%s)", required => {
  const requiresOutputVersion = vi.fn(() => required), accepted = vi.fn((_storage: Storage, _accepted: StoryboardPublicationAcceptance) => undefined)
  const pub = protectedPublication({ requiresOutputVersion, accept: accepted })
  pub.storage.putNodeData("web-rendering", "p1", page())
  pub.publishPage("p1")
  expect(requiresOutputVersion).toHaveBeenCalledExactlyOnceWith("p1")
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(required ? 2 : 1)
  expect(accepted.mock.calls[0][1]).toMatchObject({ renderingVersion: required ? 2 : 1, contentChanged: false })
})

it("does not invoke a version hook when changed content already requires a real version", () => {
  const requiresOutputVersion = vi.fn(() => { throw new Error("must remain short circuited") })
  const pub = protectedPublication({ requiresOutputVersion })
  pub.storage.putNodeData("web-rendering", "p1", page("actually changed"))
  pub.publishPage("p1")
  expect(requiresOutputVersion).not.toHaveBeenCalled()
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(2)
})

it.each(["native", "custom", "undefined", "object"])("refuses invalid version decision %s without publication or acceptance", async kind => {
  const observed = vi.fn(), accept = vi.fn(() => undefined), before = history()
  const value = kind === "native" ? Promise.reject(new Error("invalid version promise")) : kind === "custom" ? {
    then(_resolve: unknown, reject: (error: Error) => void) { observed(); reject(new Error("invalid version thenable")) },
  } : kind === "undefined" ? undefined : {}
  const pub = protectedPublication({ accept, requiresOutputVersion: (() => value) as unknown as (pageId: string) => boolean })
  pub.storage.putNodeData("web-rendering", "p1", page())
  expect(() => pub.publishPage("p1")).toThrow("version callback must synchronously return a boolean")
  await new Promise(resolve => setImmediate(resolve))
  if (kind === "custom") expect(observed).toHaveBeenCalledOnce()
  expect(accept).not.toHaveBeenCalled()
  expect(history()).toEqual(before)
})


it("keeps editable prompt and selected guide bytes held while a fresh factory rejects old consent", async () => {
  const prompts = path.join(root, "book", "prompts"), guide = path.join(root, "house.md")
  fs.mkdirSync(prompts, { recursive: true })
  const prompt = path.join(prompts, "web_generation_html.liquid")
  fs.writeFileSync(prompt, "ORIGINAL PROMPT {{ styleguide }}")
  fs.writeFileSync(guide, "ORIGINAL GUIDE")
  fs.appendFileSync(config, "styleguide: house\n")
  const effective = { resolveStyleguide: () => fs.readFileSync(guide, "utf8") }
  const snapshot = readStoryboardProtection(s, "book", root, config, effective)
  const originalConsent = { action: "stage" as const, inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => page.pageId === "p2"), sectionIds: [] }
  const pub = createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: effective, consent: originalConsent })
  fs.writeFileSync(prompt, "CHANGED PROMPT {{ styleguide }}")
  fs.writeFileSync(guide, "CHANGED GUIDE")
  const read = fs.readFileSync, reads = vi.fn()
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof read>) => {
    if ([prompt, guide].includes(String(args[0]))) reads(String(args[0]))
    return read(...args)
  }) as typeof read)
  fs.readFileSync(prompt)
  expect(reads).toHaveBeenCalledOnce()
  reads.mockClear()
  expect(await createStoryboardPromptEngine(pub.captured).renderText("web_generation_html", { styleguide: pub.captured.styleguide.content }))
    .toBe("ORIGINAL PROMPT ORIGINAL GUIDE")
  pub.storage.putNodeData("web-rendering", "p2", { sections: [] })
  pub.publishPage("p2")
  expect(reads).not.toHaveBeenCalled()
  expect(() => createProtectedStoryboardPublication(s, "book", root, config, { promptsDir: effective, consent: originalConsent })).toThrow("STORYBOARD_INPUT_CHANGED")
  expect(reads).toHaveBeenCalled()
})

it.each(["configuration", "window", "typography", "image-metadata"])("guards live shared or image input %s without publishing staged output", kind => {
  const pub = protectedPublication(), before = history()
  pub.storage.putNodeData("web-rendering", "p1", page("must remain staged"))
  if (kind === "configuration") fs.appendFileSync(config, "editing_language: ar\n")
  if (kind === "window") fs.appendFileSync(config, "start_page: 2\n")
  if (kind === "typography") s.putNodeData("typography", "book", { changed: true })
  if (kind === "image-metadata") s.putCroppedImage({ imageId: "new", pageId: "p1", version: 1, buffer: Buffer.from("new pixels"), width: 2, height: 3 })
  expect(() => pub.publishPage("p1")).toThrow("STORYBOARD_INPUT_CHANGED")
  expect(history()).toEqual(before)
})

it("refuses actual damaged history evidence while ordinary selected output remains readable", () => {
  const version = s.getSelectedNodeVersion("web-rendering", "p1"), db = openBookDb(resolveBookPaths("book", root).dbPath)
  try { db.exec("DROP TABLE history_witnesses") } finally { db.close() }
  expect(() => protectedPublication()).toThrow("HISTORY_REPAIR_REQUIRED")
  expect(s.getSelectedNodeVersion("web-rendering", "p1")).toBe(version)
  expect(s.getLatestNodeData("web-rendering", "p1")!.data).toEqual(page())
})

it("keeps mandatory missing and merge work while eligibility narrows known AI and protects imported/manual pages", () => {
  for (const n of [3, 4, 5]) {
    s.putExtractedPage({ pageId: `p${n}`, pageNumber: n, text: "source", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [],
      pageImage: { pageId: `p${n}`, imageId: `p${n}_page`, buffer: Buffer.from("pixels"), hash: "fixture", width: 1, height: 1, format: "png" } })
    s.putNodeData("page-sectioning", `p${n}`, PageSectioningOutput.parse({ reasoning: "", sections: [{ ...fixedTree(`p${n}`).sections[0], sectionType: "text" }] }))
  }
  s.putNodeData("web-rendering", "p4", WebRenderingOutput.parse({ source: "ai", sections: [], mergeState: {
    operationId: "99bec1b9-9598-4f6a-8e29-46a7fbf67773", pageIds: ["p3", "p4"], scope: "page", sectionIds: [] } }))
  s.putNodeData("web-rendering", "p5", WebRenderingOutput.parse({ ...page(), imported: true }))
  const eligibleAi = vi.fn((_page: StoryboardPageProtection) => false), pub = protectedPublication({ eligibleAi })
  expect(eligibleAi.mock.calls.map(call => call[0].pageId)).toEqual(["p1"])
  expect(pub.work).toEqual([{ pageId: "p3" }, { pageId: "p4" }])
  expect(pub.storage.getPages().map(page => page.pageId)).toEqual(["p3", "p4"])
  expect(() => pub.assertPageAdmission(["p1"])).not.toThrow()
  expect(() => pub.storage.putNodeData("web-rendering", "p1", page())).toThrow("publication scope")
})

it("narrows ordinary requests but retains explicit validated replacement work", () => {
  const ordinary = { pageId: "p1", origin: { kind: "stage" as const, scope: "page" as const }, sectionIds: [] }
  const narrowed = protectedPublication({ requests: [ordinary], eligibleAi: () => false })
  expect(narrowed.work).toEqual([])
  const replacement = { pageId: "p2", origin: ordinary.origin, sectionIds: [], consent: consent("stage", "p2") }
  expect(protectedPublication({ requests: [replacement], eligibleAi: () => false }).work).toEqual([{ pageId: "p2" }])
  expect(() => protectedPublication({ requests: [ordinary, ordinary] })).toThrow("Duplicate rendering scope")
})

it("retries the same staged candidate after transaction failure without duplicating accepted output or unrelated cleanup", () => {
  s.putNodeData("accessibility-assessment", "p1", { keep: "until success" })
  s.putNodeData("image-captioning", "p1", { keep: "always" })
  const before = history(), accept = vi.fn((storage: Storage, value: unknown) => {
    storage.putNodeData("test-accepted-evidence", "p1", value)
    if (accept.mock.calls.length === 1) throw new Error("retryable acceptance failure")
    return undefined
  })
  const pub = protectedPublication({ accept })
  pub.storage.putNodeData("web-rendering", "p1", page("retry succeeds once"))
  expect(() => pub.publishPage("p1")).toThrow("retryable acceptance failure")
  expect(history()).toEqual(before)
  expect(s.getLatestNodeData("accessibility-assessment", "p1")!.data).toEqual({ keep: "until success" })
  expect(s.getLatestNodeData("test-accepted-evidence", "p1")).toBeNull()
  expect(s.getLatestNodeData("source-generation-state", JSON.stringify(["web-rendering", "p1", 2]))).toBeNull()
  pub.publishPage("p1")
  pub.publish()
  expect(pub.storage.getLatestNodeData("web-rendering", "p1")!.version).toBe(s.getSelectedNodeVersion("web-rendering", "p1"))
  expect(accept).toHaveBeenCalledTimes(2)
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(2)
  expect(s.getLatestNodeData("accessibility-assessment", "p1")).toBeNull()
  expect(s.getLatestNodeData("image-captioning", "p1")!.data).toEqual({ keep: "always" })
  expect(s.getLatestNodeData("source-generation-state", JSON.stringify(["web-rendering", "p1", 2]))!.data).toMatchObject({ version: 1, sections: [{ sectionId: "p1_sec001" }, { sectionId: "p1_sec002" }] })
})


it("writes the fixed partner before HTML and does not version an equal selected tree again", () => {
  targetFixed()
  const writes = vi.spyOn(s, "putNodeData"), pub = protectedPublication({ consent: switchConsent() })
  for (const id of ["p1", "p2"]) {
    pub.storage.putNodeData("web-rendering", id, { source: "ai", sections: [{ ...page().sections[0], sectionId: `${id}_sec001`, sectionType: "fixed-layout-page" }] })
    pub.storage.putNodeData("fixed-layout-sectioning", id, fixedTree(id))
  }
  pub.publish()
  const firstTree = writes.mock.calls.findIndex(call => call[0] === "fixed-layout-sectioning" && call[1] === "p1")
  const firstHtml = writes.mock.calls.findIndex(call => call[0] === "web-rendering" && call[1] === "p1")
  expect(firstTree).toBeGreaterThanOrEqual(0)
  expect(firstHtml).toBeGreaterThan(firstTree)
  const selected = s.getSelectedNodeVersion("fixed-layout-sectioning", "p1"), next = protectedPublication()
  next.storage.putNodeData("web-rendering", "p1", s.getLatestNodeData("web-rendering", "p1")!.data)
  next.storage.putNodeData("fixed-layout-sectioning", "p1", fixedTree("p1"))
  next.publishPage("p1")
  expect(s.getSelectedNodeVersion("fixed-layout-sectioning", "p1")).toBe(selected)
  expect(s.getLatestNodeData("web-rendering", "p1")!.data).toMatchObject({ renderTreeVersion: selected })
})

it("does not call a version hook for an honest metadata-only manual transition", () => {
  const requiresOutputVersion = vi.fn(() => { throw new Error("metadata must short circuit") })
  const pub = protectedPublication({ requiresOutputVersion, requests: [{ pageId: "p1", origin: { kind: "section-rerender", scope: "section", userInstruction: "exact wording" },
    sectionIds: ["p1_sec001"], consent: consent("section", "p1", ["p1_sec001"]) }] })
  pub.storage.putNodeData("web-rendering", "p1", page())
  pub.publishPage("p1")
  expect(requiresOutputVersion).not.toHaveBeenCalled()
  expect(s.getLatestNodeData("web-rendering", "p1")!.data).toMatchObject({ source: "manual" })
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(2)
})

it.each(["p1_sec001", "p1_sec002"])("only consumes a matching pending section merge when rendering %s", sectionId => {
  const mergeState = { operationId: "99bec1b9-9598-4f6a-8e29-46a7fbf67773", pageIds: ["p1"], scope: "section" as const, sectionIds: ["p1_sec001"] }
  s.putNodeData("web-rendering", "p1", WebRenderingOutput.parse({ ...page(), mergeState }))
  const pub = protectedPublication({ requests: [{ pageId: "p1", origin: { kind: "automatic", scope: "section" }, sectionIds: [sectionId], consent: consent("section", "p1", [sectionId]) }] })
  pub.storage.putNodeData("web-rendering", "p1", page())
  pub.publishPage("p1")
  const result = WebRenderingOutput.parse(s.getLatestNodeData("web-rendering", "p1")!.data)
  expect(result.mergeState).toEqual(sectionId === "p1_sec001" ? undefined : mergeState)
})

it("rolls back earlier positioned-tree deactivation when the no-op version hook throws", () => {
  s.putNodeData("fixed-layout-sectioning", "p1", fixedTree("p1"))
  const before = history(), reason = new Error("version decision failed")
  const pub = protectedPublication({ consent: switchConsent(), requiresOutputVersion() { throw reason } })
  pub.storage.putNodeData("web-rendering", "p1", page())
  pub.storage.putNodeData("web-rendering", "p2", { sections: [] })
  expect(() => pub.publish()).toThrow(reason)
  expect(history()).toEqual(before)
})


it("retains the complete old layout window when one staged member is discarded", () => {
  targetFixed()
  const before = history(), pub = protectedPublication({ consent: switchConsent() })
  for (const id of ["p1", "p2"]) pub.storage.putNodeData("web-rendering", id, page("staged only"))
  pub.discardPage("p2")
  expect(() => pub.publish()).toThrow("PUBLICATION_INCOMPLETE: p2")
  expect(history()).toEqual(before)
})

it("keeps an all-no-content book as no-switch no-work even with retained positioned history", () => {
  targetFixed()
  for (const id of ["p1", "p2"]) {
    s.putNodeData("page-sectioning", id, PageSectioningOutput.parse({ reasoning: "blank", sections: [] }))
    s.putNodeData("web-rendering", id, WebRenderingOutput.parse({ sections: [] }))
    s.putNodeData("fixed-layout-sectioning", id, fixedTree(id))
  }
  const before = history(), pub = protectedPublication()
  expect(pub.layoutSwitch).toBe(false)
  expect(pub.work).toEqual([])
  pub.publish()
  expect(history()).toEqual(before)
})
