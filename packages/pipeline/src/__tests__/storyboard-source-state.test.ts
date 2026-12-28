import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createBookStorage, openBookDb } from "@adt/storage"
import { PageSectioningOutput, type WebRenderingOutput } from "@adt/types"
import { putSourceNodeData, withSourceGenerationTracking } from "../source-generation-state.js"
import { JSDOM } from "jsdom"
import { captureStoryboardSource, inheritStoryboardSource, publishStoryboardSource, storyboardSourceDifferences, storyboardSourceWarnings, constructStoryboardSourceTextMirror } from "../storyboard-source-state.js"
import { inputSignature } from "../output-freshness.js"
import { getRenderSectioning } from "../render-sectioning.js"
import { SOURCE_GENERATION_STATE_NODE, sourceGenerationBasis } from "../source-generation-state.js"
import { storyboardCoverage } from "../storyboard-coverage.js"

let root: string, storage: ReturnType<typeof createBookStorage>
const tree = (text = "Original") => PageSectioningOutput.parse({ reasoning: "", sections: [1, 2].map(n => ({ sectionId: `p1_sec00${n}`, sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [{ nodeId: `p1_t${n}`, role: "text", text: text + n, isPruned: false }] })) })
const html = () => ({ sections: [1, 2].map((n, sectionIndex) => ({ sectionId: `p1_sec00${n}`, sectionIndex, sectionType: "text", reasoning: "", html: `<section data-section-id="p1_sec00${n}"><p data-id="p1_t${n}">Original${n}</p></section>` })) })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-source-"))
  storage = createBookStorage("book", root)
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Original", positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 }, pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("retained image"), hash: "image", width: 100, height: 100, format: "png" }, images: [] })
  storage.putNodeData("page-sectioning", "p1", tree())
  storage.putNodeData("web-rendering", "p1", html())
})
afterEach(() => { storage.close(); fs.rmSync(root, { recursive: true, force: true }) })

it("keeps unknown legacy output usable, then records an observed source edit independently of attempts", () => {
  const before = storage.getNodeVersionFingerprint()
  expect(storyboardSourceWarnings(storage)).toEqual([])
  expect(storage.getNodeVersionFingerprint()).toEqual(before)
  const oldHtml = storage.getAllNodeVersions("web-rendering", "p1")
  putSourceNodeData(storage, "page-sectioning", "p1", tree("Changed"))
  storage.clearStepRuns(["web-rendering"])
  expect(storyboardCoverage(storage).complete).toBe(true)
  expect(storyboardSourceWarnings(storage)).toEqual([{ kind: "storyboard-source-changed", pageId: "p1" }])
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(oldHtml)
  storage.close(); storage = createBookStorage("book", root)
  expect(storyboardSourceWarnings(storage)).toHaveLength(1)
  const cosmetic = html(); cosmetic.sections[0].html = cosmetic.sections[0].html.replace("<p ", '<p style="color:red" ')
  putSourceNodeData(storage, "web-rendering", "p1", cosmetic)
  expect(storyboardSourceWarnings(storage)).toHaveLength(1)
  storage.markStepCompleted("web-rendering")
  expect(storyboardSourceWarnings(storage)).toHaveLength(1)
})

it("targeted publication only accepts the rendered owners; old HTML restore keeps old evidence", () => {
  putSourceNodeData(storage, "page-sectioning", "p1", tree("Changed"))
  const prior = captureStoryboardSource(storage, "p1")
  storage.transaction(() => {
    storage.putNodeData("web-rendering", "p1", html())
    publishStoryboardSource(storage, "p1", prior, ["p1_sec001"])
  })
  expect(storyboardSourceWarnings(storage)).toHaveLength(1)
  storage.transaction(() => {
    const before = captureStoryboardSource(storage, "p1")
    storage.putNodeData("web-rendering", "p1", html())
    publishStoryboardSource(storage, "p1", before, ["p1_sec002"])
  })
  expect(storyboardSourceWarnings(storage)).toEqual([])
  withSourceGenerationTracking(storage, () => storage.setCurrentNodeVersion("web-rendering", "p1", 1))
  expect(storyboardSourceWarnings(storage)).toHaveLength(1)
  withSourceGenerationTracking(storage, () => storage.setCurrentNodeVersion("page-sectioning", "p1", 1))
  expect(storyboardSourceWarnings(storage)).toEqual([])
})

it("no-op and cosmetic source saves do not manufacture source changes", () => {
  const baseline = captureStoryboardSource(storage, "p1")
  publishStoryboardSource(storage, "p1", baseline)
  putSourceNodeData(storage, "page-sectioning", "p1", tree())
  const cosmetic = tree(); cosmetic.sections[0].backgroundColor = "red"
  putSourceNodeData(storage, "page-sectioning", "p1", cosmetic)
  expect(storyboardSourceWarnings(storage)).toEqual([])
})

it("a rolled-back source edit preserves state and never changes output", () => {
  const before = storage.getNodeVersionFingerprint()
  expect(() => withSourceGenerationTracking(storage, () => {
    putSourceNodeData(storage, "page-sectioning", "p1", tree("Rolled back"))
    throw new Error("cancel")
  })).toThrow("cancel")
  expect(storage.getNodeVersionFingerprint()).toEqual(before)
  expect(storyboardSourceWarnings(storage)).toEqual([])
})

it.each(["__proto__", "constructor", "toString"])("tracks a valid public identity named %s without object-property aliasing", id => {
  const source = tree(); source.sections[0].sectionId = id
  const output = html(); output.sections[0].sectionId = id; output.sections[0].html = output.sections[0].html.replaceAll("p1_sec001", id)
  storage.putNodeData("page-sectioning", "p1", source)
  storage.putNodeData("web-rendering", "p1", output)
  const changed = structuredClone(source); changed.sections[0].nodes[0].text = "Changed"
  putSourceNodeData(storage, "page-sectioning", "p1", changed)
  expect(storyboardSourceWarnings(storage)).toEqual([{ kind: "storyboard-source-changed", pageId: "p1" }])
})


it("ownership stamping preserves source evidence when legacy HTML has no explicit section owner", () => {
  const legacy = html()
  for (const entry of legacy.sections) {
    delete (entry as Partial<typeof entry>).sectionId
    entry.html = entry.html.replace(/ data-section-id="[^"]+"/, "")
  }
  storage.putNodeData("web-rendering", "p1", legacy)
  putSourceNodeData(storage, "page-sectioning", "p1", tree("Changed"))
  expect(storyboardSourceWarnings(storage)).toEqual([{ kind: "storyboard-source-changed", pageId: "p1" }])
  expect(storyboardCoverage(storage).complete).toBe(true)
})


/** Independent browser reference: the source-tree editor's textContent mirror. */
function browserMirror(markup: string, id: string, text: string) {
  const browser = new JSDOM("")
  try {
    const doc = new browser.window.DOMParser().parseFromString(markup, "text/html")
    doc.querySelector(`[data-id="${id}"]`)!.textContent = text
    return doc.body.innerHTML
  } finally { browser.window.close() }
}

it("constructs the source-text mirror server-side, retaining classification, metadata, answers and siblings", () => {
  const after = tree(); after.sections[0].nodes[0].text = "Changed1"
  const oldHtml = { ...html(), source: "ai" as const, renderTreeVersion: 3 }
  Object.assign(oldHtml.sections[0], { activityAnswers: { one: "kept" } })
  const result = constructStoryboardSourceTextMirror(tree(), after, oldHtml)
  expect(result).toEqual({ ok: true, changed: true, rendering: {
    ...oldHtml,
    sections: [{ ...oldHtml.sections[0], html: browserMirror(oldHtml.sections[0].html, "p1_t1", "Changed1") }, oldHtml.sections[1]],
  } })
})

it("an unchanged source tree is an exact no-op mirror", () => {
  const oldHtml = html()
  expect(constructStoryboardSourceTextMirror(tree(), tree(), oldHtml)).toEqual({ ok: true, changed: false, rendering: oldHtml })
})

it("nested markup and entities follow browser textContent parity", () => {
  const before = tree(); before.sections[0].nodes[0].text = 'Question A & "quotes"'
  const after = structuredClone(before); after.sections[0].nodes[0].text = 'Mirrored <A> & "new"'
  const oldHtml = html()
  oldHtml.sections[0].html = `<section data-section-id='p1_sec001'><p data-id='p1_t1' title='a &quot;b&quot;'>Question <em>A</em> &amp; &quot;quotes&quot;</p></section>`
  const result = constructStoryboardSourceTextMirror(before, after, oldHtml)
  expect(result.ok && result.rendering.sections[0].html).toBe(browserMirror(oldHtml.sections[0].html, "p1_t1", after.sections[0].nodes[0].text!))
  expect(result.ok && result.rendering.sections[0].html).toContain('<p data-id="p1_t1" title="a &quot;b&quot;">Mirrored &lt;A&gt; &amp; "new"</p>')
})

it.each(["source-role", "source-color", "owner", "duplicate-leaf", "cross-section-leaf", "interactive", "diverged-text", "missing-leaf", "hoisted-style", "fixed-layout"] as const)("unsupported source-text mirror refuses without fallback: %s", mode => {
  const before = tree(), after = tree()
  after.sections[0].nodes[0].text = "Changed1"
  const oldHtml = html()
  if (mode === "source-role") after.sections[0].nodes[0].role = "heading"
  if (mode === "source-color") after.sections[0].backgroundColor = "red"
  if (mode === "owner") { oldHtml.sections[1].sectionId = "p1_sec001"; oldHtml.sections[1].html = oldHtml.sections[1].html.replace("p1_sec002", "p1_sec001") }
  if (mode === "duplicate-leaf") oldHtml.sections[0].html += '<p data-id="p1_t1">Original1</p>'
  if (mode === "cross-section-leaf") oldHtml.sections[1].html += '<p data-id="p1_t1">Original1</p>'
  if (mode === "interactive") oldHtml.sections[0].html = oldHtml.sections[0].html.replace("Original1", 'Original1<input data-activity-item="one">')
  if (mode === "diverged-text") oldHtml.sections[0].html = oldHtml.sections[0].html.replace("Original1", "Rendered differently")
  if (mode === "missing-leaf") oldHtml.sections[0].html = oldHtml.sections[0].html.replace(' data-id="p1_t1"', "")
  if (mode === "hoisted-style") oldHtml.sections[0].html = "<style>p{color:red}</style>" + oldHtml.sections[0].html
  if (mode === "fixed-layout") { before.sections[0].sectionType = after.sections[0].sectionType = "fixed-layout-page" }
  const result = constructStoryboardSourceTextMirror(before, after, oldHtml)
  expect(result.ok).toBe(false)
})

it.each(["modern-pair", "fixed-entry-only"] as const)("a selected fixed rendering over logical sectioning refuses the mirror: %s", mode => {
  // Modern fixed books keep logical semantic sectioning; the positioned tree is
  // separate, so only the selected rendering itself shows that it is fixed.
  const before = tree(), after = tree()
  after.sections[0].nodes[0].text = "Changed1"
  const oldHtml: WebRenderingOutput = html()
  oldHtml.sections[0].sectionType = "fixed-layout-page"
  oldHtml.sections[0].html = '<div id="content" data-section-id="p1_sec001" style="position:relative;width:10px;height:20px"><p data-id="p1_t1" style="position:absolute;left:0px;top:0px">Original1</p></div>'
  // The modern pair is bound to its separate positioned tree.
  if (mode === "modern-pair") oldHtml.renderTreeVersion = 1
  expect(before.sections[0].sectionType).toBe("text")
  expect(constructStoryboardSourceTextMirror(before, after, oldHtml)).toEqual({ ok: false, reason: "owner" })
})

it.each(["nested-image-id", "nested-plain-img", "nested-owned-leaf"] as const)("a target containing owned or image content refuses before textContent can erase it: %s", mode => {
  const before = tree()
  if (mode === "nested-owned-leaf") before.sections[0].nodes.push({ nodeId: "p1_t1_inner", role: "text", text: "1", isPruned: false })
  const after = structuredClone(before)
  after.sections[0].nodes[0].text = "Changed1"
  const oldHtml = html()
  // Each target's old textContent still equals its unchanged source text.
  const inner = mode === "nested-image-id" ? 'Original1<img data-id="p1_img1">'
    : mode === "nested-plain-img" ? 'Original1<img alt="">'
    : 'Original<span data-id="p1_t1_inner">1</span>'
  oldHtml.sections[0].html = oldHtml.sections[0].html.replace("Original1", inner)
  expect(constructStoryboardSourceTextMirror(before, after, oldHtml)).toEqual({ ok: false, reason: "leaf" })
})

// R2 / AC-26: repeated equal source evidence writes nothing; damaged evidence
// is replaced by a fresh receipt; only JSON corruption is treated as damage.
const receiptKey = (version: number) => JSON.stringify(["web-rendering", "p1", version])
const receiptVersions = (version = 1) => storage.getAllNodeVersions("source-generation-state", receiptKey(version))

it("R2: repeating an equal accepted source receipt appends no receipt version", () => {
  publishStoryboardSource(storage, "p1", captureStoryboardSource(storage, "p1"))
  const first = receiptVersions()
  expect(first).toHaveLength(1)
  publishStoryboardSource(storage, "p1", captureStoryboardSource(storage, "p1"))
  storage.transaction(() => publishStoryboardSource(storage, "p1", captureStoryboardSource(storage, "p1")))
  expect(receiptVersions()).toEqual(first)
  // Changed proof is still recorded and refreshes the live warning.
  putSourceNodeData(storage, "page-sectioning", "p1", tree("Changed"))
  expect(storyboardSourceWarnings(storage)).toHaveLength(1)
  publishStoryboardSource(storage, "p1", captureStoryboardSource(storage, "p1"))
  expect(receiptVersions()).toHaveLength(2)
  expect(storyboardSourceWarnings(storage)).toEqual([])
  // An equal manual-save inheritance into an existing equal key writes nothing.
  inheritStoryboardSource(storage, "p1", 1, 1)
  expect(receiptVersions()).toHaveLength(2)
})

it.each(["schema-invalid", "unreadable-json"] as const)("R2: a %s selected receipt is recovered by a fresh valid receipt", kind => {
  publishStoryboardSource(storage, "p1", captureStoryboardSource(storage, "p1"))
  const valid = receiptVersions()[0].data
  if (kind === "schema-invalid") storage.putNodeData("source-generation-state", receiptKey(1), { version: 1, sections: "damaged" })
  else {
    storage.close()
    const db = openBookDb(path.join(root, "book", "book.db"))
    try {
      db.run("INSERT INTO node_data (node, item_id, version, data) VALUES (?, ?, ?, ?)", ["source-generation-state", receiptKey(1), 2, "{damaged"])
      db.run("UPDATE node_current SET version = 2 WHERE node = ? AND item_id = ?", ["source-generation-state", receiptKey(1)])
    } finally { db.close() }
    storage = createBookStorage("book", root)
  }
  if (kind === "unreadable-json") expect(() => storage.getLatestNodeData("source-generation-state", receiptKey(1))).toThrow(SyntaxError)
  else expect(storage.getLatestNodeData("source-generation-state", receiptKey(1))?.version).toBe(2)
  publishStoryboardSource(storage, "p1", captureStoryboardSource(storage, "p1"))
  expect(storage.getLatestNodeData("source-generation-state", receiptKey(1))).toEqual({ version: 3, data: valid })
  publishStoryboardSource(storage, "p1", captureStoryboardSource(storage, "p1"))
  expect(storage.getLatestNodeData("source-generation-state", receiptKey(1))?.version).toBe(3)
})

it("R2: an operational error reading the existing receipt propagates without writing", () => {
  publishStoryboardSource(storage, "p1", captureStoryboardSource(storage, "p1"))
  const failure = new Error("disk read failed")
  const failing = { ...storage, getLatestNodeData: (node: string, itemId: string) => {
    if (node === "source-generation-state" && itemId === receiptKey(2)) throw failure
    return storage.getLatestNodeData(node, itemId)
  } }
  const fingerprint = storage.getNodeVersionFingerprint()
  expect(() => inheritStoryboardSource(failing, "p1", 1, 2)).toThrow(failure)
  expect(storage.getNodeVersionFingerprint()).toEqual(fingerprint)
})

// #1206: the exact stable owners behind each page warning.
describe("storyboardSourceDifferences", () => {
  const owners = () => storyboardSourceDifferences(storage).map(({ pageId, sectionId, layout }) => `${pageId}:${sectionId}:${layout}`)
  const addPage2 = () => {
    storage.putExtractedPage({ pageId: "p2", pageNumber: 2, text: "Two", positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 }, pageImage: { pageId: "p2", imageId: "p2_page", buffer: Buffer.from("two"), hash: "two", width: 100, height: 100, format: "png" }, images: [] })
    const two = tree(); for (const section of two.sections) { section.sectionId = section.sectionId.replace("p1", "p2"); section.nodes[0].nodeId = section.nodes[0].nodeId.replace("p1", "p2") }
    const out = html(); for (const entry of out.sections) { entry.sectionId = entry.sectionId!.replace("p1", "p2"); entry.html = entry.html.replaceAll("p1_", "p2_") }
    storage.putNodeData("page-sectioning", "p2", two); storage.putNodeData("web-rendering", "p2", out)
    return two
  }

  it("names each changed owner once per page, clears them individually and reintroduces them on restore", () => {
    const two = addPage2()
    expect(owners()).toEqual([]) // legacy: no recorded baseline is unknown, never changed
    const changed = tree("Changed")
    putSourceNodeData(storage, "page-sectioning", "p1", changed)
    two.sections[1].nodes[0].role = "heading"
    putSourceNodeData(storage, "page-sectioning", "p2", two)
    expect(owners()).toEqual(["p1:p1_sec001:reflowable", "p1:p1_sec002:reflowable", "p2:p2_sec002:reflowable"])
    // The compatible page warning is derived: one entry per page, page order.
    expect(storyboardSourceWarnings(storage)).toEqual([{ kind: "storyboard-source-changed", pageId: "p1" }, { kind: "storyboard-source-changed", pageId: "p2" }])
    expect(storyboardSourceDifferences(storage, ["p2"])).toEqual([{ pageId: "p2", sectionId: "p2_sec002", layout: "reflowable" }])
    // Partial: a targeted publication clears only its own owner.
    storage.transaction(() => {
      const prior = captureStoryboardSource(storage, "p1")
      storage.putNodeData("web-rendering", "p1", html())
      publishStoryboardSource(storage, "p1", prior, ["p1_sec001"])
    })
    expect(owners()).toEqual(["p1:p1_sec002:reflowable", "p2:p2_sec002:reflowable"])
    for (const pageId of ["p1", "p2"]) storage.transaction(() => {
      const prior = captureStoryboardSource(storage, pageId)
      storage.putNodeData("web-rendering", pageId, storage.getLatestNodeData("web-rendering", pageId)!.data)
      publishStoryboardSource(storage, pageId, prior)
    })
    expect(owners()).toEqual([])
    expect(storyboardSourceWarnings(storage)).toEqual([])
    // Restoring the old p1 rendering restores its old baseline and both owners.
    withSourceGenerationTracking(storage, () => storage.setCurrentNodeVersion("web-rendering", "p1", 1))
    expect(owners()).toEqual(["p1:p1_sec001:reflowable", "p1:p1_sec002:reflowable"])
  })

  it("reports a recorded layout change even when the signature is equal, and never names pruned or unrendered owners", () => {
    const observed = captureStoryboardSource(storage, "p1")!
    const sections = [...observed.sections.values()].map(section => section.sectionId === "p1_sec002" ? { ...section, layout: "fixed" as const } : section)
    storage.putNodeData(SOURCE_GENERATION_STATE_NODE, JSON.stringify(["web-rendering", "p1", observed.version]), { version: 1, sections })
    expect(owners()).toEqual(["p1:p1_sec002:reflowable"])
    const pruned = tree(); pruned.sections[1].isPruned = true
    putSourceNodeData(storage, "page-sectioning", "p1", pruned)
    expect(owners()).toEqual([])
  })

  it("keeps the legacy fixed-proof qualification: an old whole-inventory signature is not a difference until inputs change", () => {
    const fixedTree = { reasoning: "fixed", sections: [{ ...tree().sections[0], sectionType: "fixed-layout-page", viewport: { width: 10, height: 20 }, placement: {} }] }
    const version = storage.putNodeData("fixed-layout-sectioning", "p1", fixedTree)
    storage.putNodeData("positioned-text", "p1", { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 })
    const rendered = storage.putNodeData("web-rendering", "p1", { renderTreeVersion: version, sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "fixed-layout-page", reasoning: "", html: "Retained fixed" }] })
    const legacy = inputSignature({ tree: sourceGenerationBasis("fixed-layout-sectioning", getRenderSectioning(storage, "p1")), positioned: storage.getLatestNodeData("positioned-text", "p1")?.data,
      filtering: storage.getLatestNodeData("image-filtering", "p1")?.data, images: storage.getPageImages("p1", true).map(({ storedAsset: _asset, ...image }) => image) })
    storage.putNodeData(SOURCE_GENERATION_STATE_NODE, JSON.stringify(["web-rendering", "p1", rendered]), { version: 1, sections: [{ sectionId: "p1_sec001", layout: "fixed", signature: legacy }] })
    expect(captureStoryboardSource(storage, "p1")!.sections.get("p1_sec001")?.layout).toBe("fixed")
    expect(owners()).toEqual([])
    storage.putNodeData("positioned-text", "p1", { drawItems: [], pageWidth: 11, pageHeight: 20, renderWidth: 11, renderHeight: 20 })
    expect(owners()).toEqual(["p1:p1_sec001:fixed"])
    expect(storyboardSourceWarnings(storage)).toEqual([{ kind: "storyboard-source-changed", pageId: "p1" }])
  })
})
