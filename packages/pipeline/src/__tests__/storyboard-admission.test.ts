import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"
import { createBookStorage } from "@adt/storage"
import { protectedAuthoredRecords, resetSectioningStoryboard } from "../authored-output.js"
import { readStoryboardProtection, assertStoryboardConsent, selectStoryboardPages } from "../storyboard-admission.js"

let root: string
let config: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-admission-"))
  config = path.join(root, "global.yaml")
  fs.writeFileSync(config, "structure_types: {}\nrole_types: {}\n")
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))
function seed(label: string) {
  const s = createBookStorage(label, root)
  for (let n = 1; n <= 4; n++) {
    s.putExtractedPage({ pageId: `p${n}`, pageNumber: n, text: "source", images: [], pageImage: { imageId: `p${n}_page`, buffer: Buffer.from("fixture"), hash: "fixture", width: 1, height: 1, format: "png" } })
    s.putNodeData("page-sectioning", `p${n}`, { reasoning: "", sections: [{ sectionId: `p${n}_sec001`, sectionType: "text", pageNumber: n, isPruned: false, nodes: [], backgroundColor: "white", textColor: "black" }] })
  }
  s.putNodeData("web-rendering", "p1", { source: "manual", sections: [] })
  s.putNodeData("web-rendering", "p2", { source: "ai", imported: true, sections: [] })
  s.putNodeData("web-rendering", "p3", { source: "ai", sections: [] })
  return s
}
it("SB-AC-3; SB-AC-9: protects intentional blanks/imported AI, counts generated/missing, and leaves history untouched", () => {
  const s = seed("book")
  try {
    const before = s.getAllNodeVersions("web-rendering", "p1")
    const state = readStoryboardProtection(s, "book", root, config)
    expect(state.pages.map(p => [p.classification, p.exists])).toEqual([["manual", true], ["unknown", true], ["ai", true], ["unknown", false]])
    expect(state.workCount).toBe(2)
    expect(selectStoryboardPages(state)).toEqual(["p3", "p4"])
    expect(s.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  } finally { s.close() }
})
it("AC-22a: AC-22b: AC-22e: SB-AC-5: rejects consent after book, selected activity, prompts, or window changes", () => {
  const s = seed("book"), other = seed("other")
  try {
    const snapshot = readStoryboardProtection(s, "book", root, config)
    const consent = { action: "stage" as const, inputReceipt: snapshot.inputReceipt, pages: [snapshot.pages[0]], sectionIds: [] }
    expect(() => assertStoryboardConsent(s, "book", root, consent, "stage", config)).not.toThrow()
    expect(() => assertStoryboardConsent(other, "other", root, consent, "stage", config)).toThrow(/INPUT_CHANGED/)
    s.putNodeData("editable-activity", "p1", { activities: {} })
    expect(() => assertStoryboardConsent(s, "book", root, consent, "stage", config)).toThrow(/INPUT_CHANGED/)
    const second = readStoryboardProtection(s, "book", root, config)
    const fresh = { ...consent, inputReceipt: second.inputReceipt, pages: [second.pages[0]] }
    fs.mkdirSync(path.join(root, "book", "prompts"))
    fs.writeFileSync(path.join(root, "book", "prompts", "render.liquid"), "changed")
    expect(() => assertStoryboardConsent(s, "book", root, fresh, "stage", config)).toThrow(/INPUT_CHANGED/)
    const third = readStoryboardProtection(s, "book", root, config)
    fs.appendFileSync(config, "start_page: 2\n")
    expect(() => assertStoryboardConsent(s, "book", root, { ...consent, inputReceipt: third.inputReceipt, pages: [third.pages[0]] }, "stage", config)).toThrow(/INPUT_CHANGED/)
  } finally { s.close(); other.close() }
})

it("SB-AC-9: fills historical and current selected nulls without reset evidence, retaining non-null blanks and all history", () => {
  const s = seed("book")
  try {
    s.putNodeData("web-rendering", "p2", null)
    const before = s.getAllNodeVersions("web-rendering", "p1")
    resetSectioningStoryboard(s, { fromStage: "sectioning", toStage: "sectioning", replaceManual: true,
      protectedReplacements: protectedAuthoredRecords(s, "receipt").filter(p => p.itemId === "p1") }, "receipt")
    const state = readStoryboardProtection(s, "book", root, config)
    expect(state.pages[0].exists).toBe(false)
    expect(state.pages[1].exists).toBe(false)
    expect(selectStoryboardPages(state)).toEqual(["p1", "p2", "p3", "p4"])
    expect(s.getAllNodeVersions("web-rendering", "p1").slice(0, -1)).toEqual(before)
    const resetVersion = s.getSelectedNodeVersion("web-rendering", "p1")!
    for (const blank of [{ source: "manual", sections: [] }, { sections: [] }, { source: "ai", imported: true, sections: [] }]) {
      s.putNodeData("web-rendering", "p1", blank)
      expect(selectStoryboardPages(readStoryboardProtection(s, "book", root, config))).not.toContain("p1")
    }
    // Selection of an earlier reset null stays missing without rewriting history.
    const retained = s.getAllNodeVersions("web-rendering", "p1")
    s.setCurrentNodeVersion("web-rendering", "p1", resetVersion)
    expect(selectStoryboardPages(readStoryboardProtection(s, "book", root, config))).toContain("p1")
    expect(s.getAllNodeVersions("web-rendering", "p1")).toEqual(retained)
  } finally { s.close() }
})

it("SB-AC-6.6; SB-AC-6.7; SB-AC-6.8: fills a genuinely missing stable owner without replacing siblings or intentional blanks", async () => {
  const { assertStoryboardRenderRequest } = await import("../storyboard-admission.js")
  const s = seed("book")
  try {
    const source = s.getLatestNodeData("page-sectioning", "p1")!.data as { sections: Array<Record<string, unknown>> }
    s.putNodeData("page-sectioning", "p1", { ...source, sections: [...source.sections, { ...source.sections[0], sectionId: "p1_sec002" }] })
    const sibling = { sectionIndex: 0, sectionType: "text", html: '<section data-section-id="p1_sec001"><p>Retained</p></section>', reasoning: "" }
    // Use another page because p1 intentionally contained a blank earlier.
    s.putNodeData("web-rendering", "p4", { source: "manual", sections: [{ ...sibling, html: '<section data-section-id="p4_sec002"><p>Retained</p></section>' }] })
    const state = readStoryboardProtection(s, "book", root, config)
    const page = state.pages.find(p => p.pageId === "p4")!
    const request = { pageId: "p4", origin: { kind: "unprune" as const, scope: "section" as const }, sectionIds: ["p4_sec001"], consent: { action: "unprune" as const, inputReceipt: state.inputReceipt, pages: [page], sectionIds: ["p4_sec001"] } }
    expect(() => assertStoryboardRenderRequest(s, state, request)).not.toThrow()
    s.putNodeData("web-rendering", "p4", { source: "manual", sections: [{ ...sibling, sectionId: "p4_sec001", html: "" }] })
    const latest = readStoryboardProtection(s, "book", root, config)
    expect(() => assertStoryboardRenderRequest(s, latest, request)).toThrow(/INPUT_CHANGED/)
    const current = latest.pages.find(p => p.pageId === "p4")!
    expect(() => assertStoryboardRenderRequest(s, latest, { ...request, consent: { ...request.consent, pages: [current] } })).toThrow(/INPUT_CHANGED/)
    expect(s.getAllNodeVersions("web-rendering", "p4")).toHaveLength(2)
  } finally { s.close() }
})
