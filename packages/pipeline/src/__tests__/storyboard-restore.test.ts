import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"
import { createBookStorage, type Storage } from "@adt/storage"
import { protectImportedStoryboard } from "../storyboard-preservation.js"
import { assertStoryboardRestorable, storyboardGeneratedRevert } from "../storyboard-restore.js"
let root: string, s: Storage
const source = (id: string, text: string) => ({ reasoning: "", sections: [{ sectionId: id, sectionType: "text", pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "leaf", role: "text", text, isPruned: false }] }] })
const rendering = (id: string, origin: "ai" | "manual" = "ai") => ({ source: origin, sections: [{ sectionId: id, sectionIndex: 0, sectionType: "text", html: "<p>old text</p>", reasoning: "" }] })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-restore-"))
  s = createBookStorage("book", root)
  s.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "source", images: [], pageImage: { imageId: "p1_page", buffer: Buffer.from("fixture"), hash: "fixture", width: 1, height: 1, format: "png" } })
  s.putNodeData("page-sectioning", "p1", source("p1_sec001", "old text"))
})
afterEach(() => { s.close(); fs.rmSync(root, { recursive: true, force: true }) })
it("SB-AC-7: restores the newest earlier generated baseline even when its source text is stale", () => {
  s.putNodeData("web-rendering", "p1", rendering("p1_sec001"))
  const baseline = s.putNodeData("web-rendering", "p1", rendering("p1_sec001"))
  const current = s.putNodeData("web-rendering", "p1", rendering("p1_sec001", "manual"))
  s.putNodeData("web-rendering", "p1", rendering("p1_sec001"))
  s.setCurrentNodeVersion("web-rendering", "p1", current)
  s.putNodeData("page-sectioning", "p1", source("p1_sec001", "new source text"))
  expect(storyboardGeneratedRevert(s, "p1", "reflowable")).toEqual({ generatedVersion: baseline, unavailable: null })
  expect(() => assertStoryboardRestorable(s, "p1", baseline, "reflowable")).not.toThrow()
  expect(s.getAllNodeVersions("web-rendering", "p1")).toHaveLength(4)
})
it("SB-AC-7: does not turn a replacement owner into an old generated baseline", () => {
  s.putNodeData("web-rendering", "p1", rendering("p1_sec001"))
  s.putNodeData("page-sectioning", "p1", source("p1_sec002", "split"))
  s.putNodeData("web-rendering", "p1", rendering("p1_sec002", "manual"))
  expect(storyboardGeneratedRevert(s, "p1", "reflowable")).toEqual({ generatedVersion: null, unavailable: "unsafe" })
  expect(() => assertStoryboardRestorable(s, "p1", 1, "reflowable")).toThrow(/RESTORE_UNSAFE/)
})
it("SB-AC-7: distinguishes absent generated history from imported claims and cleared merge placeholders", () => {
  s.putNodeData("web-rendering", "p1", { ...rendering("p1_sec001"), imported: true })
  s.putNodeData("web-rendering", "p1", { source: "ai", sections: [], mergeState: { operationId: "99bec1b9-9598-4f6a-8e29-46a7fbf67773", pageIds: ["p1", "p2"], scope: "page", sectionIds: [] } })
  s.putNodeData("web-rendering", "p1", rendering("p1_sec001", "manual"))
  expect(storyboardGeneratedRevert(s, "p1", "reflowable")).toEqual({ generatedVersion: null, unavailable: "none" })
})

it("SB-AC-7: restores only a generated fixed rendering's exact compatible tree pair", () => {
  const tree = { reasoning: "fixed", sections: [{ sectionId: "p1_sec001", sectionType: "fixed-layout-page", pageNumber: 1, isPruned: false, nodes: [], backgroundColor: "white", textColor: "black", viewport: { width: 10, height: 20 }, placement: {} }] }
  const treeVersion = s.putNodeData("fixed-layout-sectioning", "p1", tree)
  const fixed = { ...rendering("p1_sec001"), renderTreeVersion: treeVersion, sections: [{ ...rendering("p1_sec001").sections[0], sectionType: "fixed-layout-page" }] }
  const baseline = s.putNodeData("web-rendering", "p1", fixed)
  s.putNodeData("fixed-layout-sectioning", "p1", { ...tree, reasoning: "later positioned source" })
  s.putNodeData("web-rendering", "p1", { ...fixed, source: "manual" })
  expect(storyboardGeneratedRevert(s, "p1", "fixed")).toEqual({ generatedVersion: baseline, unavailable: null })
  expect(storyboardGeneratedRevert(s, "p1", "reflowable")).toEqual({ generatedVersion: null, unavailable: "unsafe" })
  expect(() => assertStoryboardRestorable(s, "p1", baseline, "reflowable")).toThrow(/RESTORE_UNSAFE/)
  expect(assertStoryboardRestorable(s, "p1", baseline, "fixed")).toEqual({ treeVersion })
  const unpaired = s.putNodeData("web-rendering", "p1", { ...fixed, renderTreeVersion: undefined })
  expect(() => assertStoryboardRestorable(s, "p1", unpaired, "fixed")).toThrow(/RESTORE_UNSAFE/)
  s.putNodeData("fixed-layout-sectioning", "p1", { ...tree, sections: [{ ...tree.sections[0], sectionId: "p1_sec002" }] })
  expect(() => assertStoryboardRestorable(s, "p1", baseline, "fixed")).toThrow(/RESTORE_UNSAFE/)
})

it("SB-AC-7; SB-AC-11: never selects a foreign fixed tree version after intentional page import", () => {
  const tree = { reasoning: "target", sections: [{ sectionId: "p1_sec001", sectionType: "fixed-layout-page", pageNumber: 1, isPruned: false, nodes: [], backgroundColor: "white", textColor: "black", viewport: { width: 10, height: 20 }, placement: {} }] }
  const targetTree = s.putNodeData("fixed-layout-sectioning", "p1", tree)
  const imported = protectImportedStoryboard({ ...rendering("p1_sec001"), renderTreeVersion: targetTree, sections: [{ ...rendering("p1_sec001").sections[0], sectionType: "fixed-layout-page" }] })
  const version = s.putNodeData("web-rendering", "p1", imported)
  const before = s.getAllNodeVersions("fixed-layout-sectioning", "p1")
  expect(imported.renderTreeVersion).toBeUndefined()
  expect(() => assertStoryboardRestorable(s, "p1", version, "fixed")).toThrow(/RESTORE_UNSAFE/)
  expect(s.getSelectedNodeVersion("fixed-layout-sectioning", "p1")).toBe(targetTree)
  expect(s.getAllNodeVersions("fixed-layout-sectioning", "p1")).toEqual(before)
})
