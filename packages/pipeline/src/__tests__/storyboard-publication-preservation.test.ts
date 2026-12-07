import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"
import { createBookStorage, writeSectioningLifecycle, type Storage } from "@adt/storage"
import { type WebRenderingOutput, type StoryboardConsent, type StoryboardRenderRequest } from "@adt/types"
import { createStoryboardPublication } from "../storyboard-publication.js"
import { readStoryboardProtection } from "../storyboard-admission.js"

let root: string, config: string, s: Storage
const page = (html = "<p>Hello</p>"): WebRenderingOutput => ({ source: "ai", sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text", html, reasoning: "" }, { sectionId: "p1_sec002", sectionIndex: 1, sectionType: "text", html: "<p>Sibling</p>", reasoning: "" }] })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-publication-preservation-"))
  config = path.join(root, "config.yaml")
  fs.writeFileSync(config, "structure_types: {}\nrole_types: {}\npage_sectioning:\n  mode: page\n")
  s = createBookStorage("book", root)
  for (let n = 1; n <= 2; n++) {
    s.putExtractedPage({ pageId: `p${n}`, pageNumber: n, text: "source", images: [], pageImage: { imageId: `p${n}_page`, buffer: Buffer.from("fixture"), hash: "fixture", width: 1, height: 1, format: "png" } })
    s.putNodeData("page-sectioning", `p${n}`, { reasoning: "", sections: [1, 2].map(i => ({ sectionId: `p${n}_sec00${i}`, sectionType: "text", pageNumber: n, isPruned: false, nodes: [], backgroundColor: "white", textColor: "black" })) })
  }
  writeSectioningLifecycle(path.join(root, "book"), "page", true)
  s.putNodeData("web-rendering", "p1", page())
  s.putNodeData("web-rendering", "p2", { source: "manual", sections: [] })
})
afterEach(() => { s.close(); fs.rmSync(root, { recursive: true, force: true }) })
function consent(action: StoryboardConsent["action"], pageId = "p1", sectionIds: string[] = []): StoryboardConsent {
  const state = readStoryboardProtection(s, "book", root, config)
  return { action, pages: state.pages.filter(p => p.pageId === pageId), inputReceipt: state.inputReceipt, sectionIds }
}
it("SB-AC-3; SB-AC-10.8: never exposes manual output to an ordinary generator, and stamps successful generated publication", () => {
  const before = s.getAllNodeVersions("web-rendering", "p2")
  const pub = createStoryboardPublication(s, "book", root, config)
  expect(pub.storage.getPages().map(p => p.pageId)).toEqual(["p1"])
  expect(() => pub.storage.putNodeData("web-rendering", "p2", page())).toThrow(/scope/)
  pub.storage.putNodeData("web-rendering", "p1", page("<p>New</p>"))
  pub.publishPage("p1")
  expect(s.getLatestNodeData("web-rendering", "p1")?.data).toMatchObject({ source: "ai" })
  expect(s.getAllNodeVersions("web-rendering", "p2")).toEqual(before)
})
it("AC-22b: AC-22c: SB-AC-5: binds explicit replacement to the selected versions at publication", () => {
  const pub = createStoryboardPublication(s, "book", root, config, { consent: consent("stage", "p2") })
  pub.storage.putNodeData("web-rendering", "p2", { sections: [] })
  const v = s.putNodeData("editable-activity", "p2", { activities: {} })
  expect(() => pub.publishPage("p2")).toThrow(/INPUT_CHANGED/)
  expect(s.getSelectedNodeVersion("editable-activity", "p2")).toBe(v)
  expect(s.getAllNodeVersions("web-rendering", "p2")).toHaveLength(1)
})
it("SB-AC-1; SB-AC-6.3: versions a first identical instructed classification transition, but deduplicates the repeated manual result", () => {
  const render = () => {
    const request: StoryboardRenderRequest = { pageId: "p1", origin: { kind: "section-rerender", scope: "section", userInstruction: "keep this exact wording" }, sectionIds: ["p1_sec001"], consent: consent("section", "p1", ["p1_sec001"]) }
    const pub = createStoryboardPublication(s, "book", root, config, { requests: [request] })
    pub.storage.putNodeData("web-rendering", "p1", page())
    pub.publishPage("p1", request.sectionIds)
  }
  render()
  expect(s.getLatestNodeData("web-rendering", "p1")?.data).toMatchObject({ source: "manual" })
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(2)
  render()
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(2)
})
it("AC-20c: SB-AC-6.2; SB-AC-6.10; SB-AC-10.2: refuses sibling replacement and rolls back accepted evidence with failed publication", () => {
  const request: StoryboardRenderRequest = { pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["p1_sec001"], consent: consent("section", "p1", ["p1_sec001"]) }
  const pub = createStoryboardPublication(s, "book", root, config, { requests: [request] })
  const changed = page("new")
  changed.sections[1].html = "lost sibling"
  pub.storage.putNodeData("web-rendering", "p1", changed)
  expect(() => pub.publishPage("p1")).toThrow(/sibling/)
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(1)
  const atomic = createStoryboardPublication(s, "book", root, config, { accept(storage, accepted) { storage.putNodeData("test-accepted-evidence", "p1", accepted); throw new Error("evidence failed") } })
  atomic.storage.putNodeData("web-rendering", "p1", page("changed"))
  expect(() => atomic.publishPage("p1")).toThrow("evidence failed")
  expect(s.getLatestNodeData("test-accepted-evidence", "p1")).toBeNull()
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(1)
})

it("SB-AC-6.2: enforces a consumer's owner subset at publication rather than trusting its renderer", () => {
  const pub = createStoryboardPublication(s, "book", root, config, { eligibleAi: () => ["p1_sec001"] })
  expect(pub.work).toEqual([{ pageId: "p1", sectionIds: ["p1_sec001"] }])
  const wrong = page("target")
  wrong.sections[1].html = "accidentally rendered sibling"
  pub.storage.putNodeData("web-rendering", "p1", wrong)
  expect(() => pub.publishPage("p1")).toThrow(/sibling/)
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(1)
})


it("SB-AC-6.8; SB-AC-9: fills historical null despite consumer AI reuse, but refuses content appearing before publication", () => {
  s.putNodeData("web-rendering", "p1", null)
  const prior = s.getAllNodeVersions("web-rendering", "p1")
  const pub = createStoryboardPublication(s, "book", root, config, { eligibleAi: () => false })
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
  const pub = createStoryboardPublication(s, "book", root, config)
  expect(pub.work).toEqual([])
  expect(pub.storage.getPages()).toEqual([])
  expect(() => pub.storage.putNodeData("web-rendering", "p1", page("replacement"))).toThrow(/scope/)
  expect(s.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
})
