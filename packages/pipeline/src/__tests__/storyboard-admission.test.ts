import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"
import { createBookStorage } from "@adt/storage"
import { protectedAuthoredRecords, resetSectioningStoryboard } from "../authored-output.js"
import { readStoryboardProtection, observeStoryboardProtection, assertStoryboardConsent, selectStoryboardPages } from "../storyboard-admission.js"
import { admitStoryboardInputs, recheckAdmittedStoryboardProtection } from "../storyboard-admission.js"
import { createStoryboardPromptEngine } from "../storyboard-captured-inputs.js"
import { WebRenderingOutput, PageSectioningOutput } from "@adt/types"
import { classifyStoryboardLegacyBlank } from "../storyboard-legacy-blank.js"
import { captureStoryboardInputs } from "../storyboard-captured-inputs.js"
import { assertStoryboardRenderRequest } from "../storyboard-admission.js"
import { loadBookConfig } from "../config.js"

const noGuide = { resolveStyleguide: () => undefined }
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
    s.putExtractedPage({ pageId: `p${n}`, pageNumber: n, text: "source", images: [], positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, pageImage: { pageId: `p${n}`, imageId: `p${n}_page`, buffer: Buffer.from("fixture"), hash: "fixture", width: 1, height: 1, format: "png" } })
    s.putNodeData("page-sectioning", `p${n}`, { reasoning: "", sections: [{ sectionId: `p${n}_sec001`, sectionType: "text", pageNumber: n, isPruned: false, nodes: [], backgroundColor: "white", textColor: "black" }] })
  }
  s.putNodeData("web-rendering", "p1", { source: "manual", sections: [] })
  s.putNodeData("web-rendering", "p2", { source: "ai", imported: true, sections: [] })
  s.putNodeData("web-rendering", "p3", { source: "ai", sections: [] })
  return s
}

it("keeps the original captured prompt/styleguide basis while fresh observation sees saves, but still rechecks live config and page sources", async () => {
  const promptsDir = path.join(root, "prompts")
  fs.mkdirSync(promptsDir)
  fs.writeFileSync(config, "structure_types: {}\nrole_types: {}\ndefault_model: openai:gpt-4o\nstyleguide: selected\ndefault_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: main\n")
  fs.writeFileSync(path.join(promptsDir, "main.liquid"), '{% chat role: "user" %}First{% endchat %}')
  let guide = "First guide"
  const sources = { promptsDir, resolveStyleguide: () => guide }
  const storage = seed("book")
  try {
    const pair = admitStoryboardInputs(storage, "book", root, config, sources, loadBookConfig("book", root, config))
    const original = JSON.stringify(pair.snapshot)
    const history = storage.getAllNodeVersions("web-rendering", "p1")
    expect(Object.isFrozen(pair.captured)).toBe(true)
    fs.writeFileSync(path.join(promptsDir, "main.liquid"), '{% chat role: "user" %}Second{% endchat %}')
    guide = "Second guide"
    expect(await createStoryboardPromptEngine(pair.captured).renderPrompt("main", {})).toEqual([{ role: "user", content: [{ type: "text", text: "First" }] }])
    expect(pair.captured.styleguide.content).toBe("First guide")
    expect(readStoryboardProtection(storage, "book", root, config, sources).inputReceipt).not.toBe(pair.snapshot.inputReceipt)
    expect(recheckAdmittedStoryboardProtection(storage, "book", root, config, ["p3"], pair.captured).inputReceipt).toBe(pair.snapshot.inputReceipt)
    expect(JSON.stringify(pair.snapshot)).toBe(original)
    expect(storage.getAllNodeVersions("web-rendering", "p1")).toEqual(history)
    storage.putNodeData("page-sectioning", "p3", { reasoning: "changed", sections: [] })
    expect(recheckAdmittedStoryboardProtection(storage, "book", root, config, ["p3"], pair.captured).pages[0].contentReceipt)
      .not.toBe(pair.snapshot.pages.find(page => page.pageId === "p3")!.contentReceipt)
    fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace("prompt: main", "prompt: other"))
    expect(recheckAdmittedStoryboardProtection(storage, "book", root, config, ["p3"], pair.captured).configurationReceipt)
      .not.toBe(pair.snapshot.configurationReceipt)
  } finally { storage.close() }
})
it("SB-AC-3; SB-AC-9: protects intentional blanks/imported AI, counts generated/missing, and leaves history untouched", () => {
  const s = seed("book")
  try {
    const before = s.getAllNodeVersions("web-rendering", "p1")
    const state = readStoryboardProtection(s, "book", root, config, noGuide)
    expect(state.pages.map(p => [p.classification, p.exists])).toEqual([["manual", true], ["unknown", true], ["ai", true], ["unknown", false]])
    expect(state.workCount).toBe(2)
    expect(selectStoryboardPages(state)).toEqual(["p3", "p4"])
    expect(s.getAllNodeVersions("web-rendering", "p1")).toEqual(before)
  } finally { s.close() }
})
it("SB-AC-5: rejects consent after book, selected activity, prompts, or window changes", () => {
  const s = seed("book"), other = seed("other")
  try {
    const snapshot = readStoryboardProtection(s, "book", root, config, noGuide)
    const consent = { action: "stage" as const, inputReceipt: snapshot.inputReceipt, pages: [snapshot.pages[0]], sectionIds: [] }
    expect(() => assertStoryboardConsent(s, "book", root, consent, "stage", config, noGuide)).not.toThrow()
    expect(() => assertStoryboardConsent(other, "other", root, consent, "stage", config, noGuide)).toThrow(/INPUT_CHANGED/)
    s.putNodeData("editable-activity", "p1", { activities: {} })
    expect(() => assertStoryboardConsent(s, "book", root, consent, "stage", config, noGuide)).toThrow(/INPUT_CHANGED/)
    const second = readStoryboardProtection(s, "book", root, config, noGuide)
    const fresh = { ...consent, inputReceipt: second.inputReceipt, pages: [second.pages[0]] }
    fs.mkdirSync(path.join(root, "book", "prompts"))
    // Another stage's prompt, and a prompt no strategy renders, are not
    // Storyboard inputs: the reviewed consent stays valid.
    fs.writeFileSync(path.join(root, "book", "prompts", "image_captioning.liquid"), "changed")
    fs.writeFileSync(path.join(root, "book", "prompts", "render.liquid"), "changed")
    expect(() => assertStoryboardConsent(s, "book", root, fresh, "stage", config, noGuide)).not.toThrow()
    // The prompt this configuration renders with, and what it includes, are.
    fs.writeFileSync(path.join(root, "book", "prompts", "web_generation_html.liquid"), "render {% include '_rules' %}")
    expect(() => assertStoryboardConsent(s, "book", root, fresh, "stage", config, noGuide)).toThrow(/INPUT_CHANGED/)
    const withPrompt = readStoryboardProtection(s, "book", root, config, noGuide)
    const reviewed = { ...consent, inputReceipt: withPrompt.inputReceipt, pages: [withPrompt.pages[0]] }
    fs.writeFileSync(path.join(root, "book", "prompts", "_rules.liquid"), "rules")
    expect(() => assertStoryboardConsent(s, "book", root, reviewed, "stage", config, noGuide)).toThrow(/INPUT_CHANGED/)
    const third = readStoryboardProtection(s, "book", root, config, noGuide)
    fs.appendFileSync(config, "start_page: 2\n")
    expect(() => assertStoryboardConsent(s, "book", root, { ...consent, inputReceipt: third.inputReceipt, pages: [third.pages[0]] }, "stage", config, noGuide)).toThrow(/INPUT_CHANGED/)
  } finally { s.close(); other.close() }
})

it("SB-AC-9: fills historical and current selected nulls without reset evidence, retaining non-null blanks and all history", () => {
  const s = seed("book")
  try {
    s.putNodeData("web-rendering", "p2", null)
    const before = s.getAllNodeVersions("web-rendering", "p1")
    resetSectioningStoryboard(s, { fromStage: "sectioning", toStage: "sectioning", replaceManual: true,
      protectedReplacements: protectedAuthoredRecords(s, "receipt").filter(p => p.itemId === "p1") }, "receipt")
    const state = readStoryboardProtection(s, "book", root, config, noGuide)
    expect(state.pages[0].exists).toBe(false)
    expect(state.pages[1].exists).toBe(false)
    expect(selectStoryboardPages(state)).toEqual(["p1", "p2", "p3", "p4"])
    expect(s.getAllNodeVersions("web-rendering", "p1").slice(0, -1)).toEqual(before)
    const resetVersion = s.getSelectedNodeVersion("web-rendering", "p1")!
    for (const blank of [{ source: "manual", sections: [] }, { sections: [] }, { source: "ai", imported: true, sections: [] }]) {
      s.putNodeData("web-rendering", "p1", blank)
      expect(selectStoryboardPages(readStoryboardProtection(s, "book", root, config, noGuide))).not.toContain("p1")
    }
    // Selection of an earlier reset null stays missing without rewriting history.
    const retained = s.getAllNodeVersions("web-rendering", "p1")
    s.setCurrentNodeVersion("web-rendering", "p1", resetVersion)
    expect(selectStoryboardPages(readStoryboardProtection(s, "book", root, config, noGuide))).toContain("p1")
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
    const state = readStoryboardProtection(s, "book", root, config, noGuide)
    const page = state.pages.find(p => p.pageId === "p4")!
    const request = { pageId: "p4", origin: { kind: "unprune" as const, scope: "section" as const }, sectionIds: ["p4_sec001"], consent: { action: "unprune" as const, inputReceipt: state.inputReceipt, pages: [page], sectionIds: ["p4_sec001"] } }
    expect(() => assertStoryboardRenderRequest(s, state, request)).not.toThrow()
    s.putNodeData("web-rendering", "p4", { source: "manual", sections: [{ ...sibling, sectionId: "p4_sec001", html: "" }] })
    const latest = readStoryboardProtection(s, "book", root, config, noGuide)
    expect(() => assertStoryboardRenderRequest(s, latest, request)).toThrow(/INPUT_CHANGED/)
    const current = latest.pages.find(p => p.pageId === "p4")!
    expect(() => assertStoryboardRenderRequest(s, latest, { ...request, consent: { ...request.consent, pages: [current] } })).toThrow(/INPUT_CHANGED/)
    expect(s.getAllNodeVersions("web-rendering", "p4")).toHaveLength(2)
  } finally { s.close() }
})

const words = (n: number) => PageSectioningOutput.parse({ reasoning: "", sections: [{ sectionId: `p${n}_sec001`, sectionType: "text", pageNumber: n, isPruned: false, nodes: [{ nodeId: `p${n}_n1`, role: "text", text: "Words", isPruned: false }], backgroundColor: "white", textColor: "black" }] })
it("distinguishes fillable from no-content and preserves valid legacy HTML", () => {
  const s = seed("book")
  try {
    s.putNodeData("page-sectioning", "p4", words(4))
    s.putNodeData("web-rendering", "p4", { sections: [] })
    s.putNodeData("web-rendering", "p2", { sections: [] })
    const state = readStoryboardProtection(s, "book", root, config, noGuide)
    expect(state.pages.map(p => [p.pageId, p.legacyBlank, p.exists])).toEqual([["p1", "none", true], ["p2", "no-content", true], ["p3", "none", true], ["p4", "fillable", false]])
    expect(selectStoryboardPages(state)).toEqual(["p3", "p4"])
    const legacy = WebRenderingOutput.parse({ sections: [{ sectionIndex: 0, sectionType: "text", html: '<section data-section-id="p4_sec001"><p>Kept</p></section>', reasoning: "" }] })
    expect(classifyStoryboardLegacyBlank(legacy, words(4))).toBe("none")
    s.putNodeData("web-rendering", "p4", legacy)
    const kept = readStoryboardProtection(s, "book", root, config, noGuide)
    expect(kept.pages[3]).toMatchObject({ classification: "unknown", legacyBlank: "none", exists: true })
    expect(selectStoryboardPages(kept)).not.toContain("p4")
  } finally { s.close() }
})
it("refuses section replacement of no-content while allowing the positive page", () => {
  const s = seed("book")
  try {
    s.putNodeData("web-rendering", "p2", { sections: [] })
    const state = readStoryboardProtection(s, "book", root, config, noGuide)
    const request = (pageId: string) => ({ pageId, origin: { kind: "section-rerender" as const, scope: "section" as const }, sectionIds: [`${pageId}_sec001`], consent: { action: "section" as const, inputReceipt: state.inputReceipt, pages: [state.pages.find(p => p.pageId === pageId)!], sectionIds: [`${pageId}_sec001`] } })
    expect(() => assertStoryboardRenderRequest(s, state, request("p3"))).not.toThrow()
    expect(() => assertStoryboardRenderRequest(s, state, request("p2"))).toThrow("STORYBOARD_INPUT_CHANGED")
  } finally { s.close() }
})
it("binds an isolated guide edit and records legitimate unresolved absence", () => {
  const s = seed("book")
  try {
    fs.appendFileSync(config, "styleguide: selected\n")
    let guide: string | undefined = "First guide"
    const sources = { resolveStyleguide: () => guide }
    const first = readStoryboardProtection(s, "book", root, config, sources)
    guide = "Second guide"
    const second = readStoryboardProtection(s, "book", root, config, sources)
    expect(second.inputReceipt).not.toBe(first.inputReceipt)
    guide = undefined
    expect(readStoryboardProtection(s, "book", root, config, sources).inputReceipt).not.toBe(second.inputReceipt)
    const cfg = loadBookConfig("book", root, config)
    expect(() => captureStoryboardInputs(path.join(root, "book"), cfg, {} as never)).toThrow("resolver is required")
    expect(() => captureStoryboardInputs(path.join(root, "book"), cfg, { resolveStyleguide: 1 } as never)).toThrow("resolver is required")
  } finally { s.close() }
})
it("binds configured shared sibling templates and book override precedence without reading unused guides", () => {
  const s = seed("book")
  try {
    fs.appendFileSync(config, "styleguide: unused\ndefault_render_strategy: two_column\nrender_strategies:\n  two_column:\n    render_type: template\n    config:\n      template: two_column_render\n")
    const promptsDir = path.join(root, "prompts"), shared = path.join(root, "templates"), book = path.join(root, "book", "templates")
    fs.mkdirSync(promptsDir); fs.mkdirSync(shared); fs.mkdirSync(book)
    const name = "two_column_render.liquid"
    fs.writeFileSync(path.join(shared, name), "shared one")
    const sources = { promptsDir, resolveStyleguide: () => { throw new Error("unused guide read") } }
    const first = readStoryboardProtection(s, "book", root, config, sources)
    fs.writeFileSync(path.join(shared, name), "shared two")
    const second = readStoryboardProtection(s, "book", root, config, sources)
    expect(second.inputReceipt).not.toBe(first.inputReceipt)
    fs.writeFileSync(path.join(book, name), "book one")
    const override = readStoryboardProtection(s, "book", root, config, sources)
    expect(override.inputReceipt).not.toBe(second.inputReceipt)
    fs.writeFileSync(path.join(shared, name), "shared three")
    expect(readStoryboardProtection(s, "book", root, config, sources).inputReceipt).toBe(override.inputReceipt)
    fs.writeFileSync(path.join(book, name), "book two")
    expect(readStoryboardProtection(s, "book", root, config, sources).inputReceipt).not.toBe(override.inputReceipt)
  } finally { s.close() }
})
// Type-only contract checks: never execute invalid calls or counterfeit absence.
function invalidSourceContracts() {
  // @ts-expect-error a bare path cannot resolve a selected guide
  captureStoryboardInputs("book", {} as never, "prompts")
  // @ts-expect-error explicit resolver is required
  captureStoryboardInputs("book", {} as never, {})
  // @ts-expect-error a bare path cannot resolve a selected guide
  observeStoryboardProtection({} as never, "book", "books", undefined, "prompts")
  // @ts-expect-error admission requires a source resolver
  admitStoryboardInputs({} as never, "book", "books", undefined, {}, {} as never)
  // @ts-expect-error consent assertion requires explicit sources
  assertStoryboardConsent({} as never, "book", "books", {} as never, "stage", undefined)
  // @ts-expect-error missing explicit source argument
  readStoryboardProtection({} as never, "book", "books", undefined)
}
void invalidSourceContracts

it("does not invoke guide capability for fixed or no-guide rendering", () => {
  const s = seed("book")
  try {
    const sources = { resolveStyleguide: () => { throw new Error("unexpected guide consumption") } }
    expect(() => readStoryboardProtection(s, "book", root, config, sources)).not.toThrow()
    fs.appendFileSync(config, "styleguide: unused\ndefault_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n")
    expect(() => readStoryboardProtection(s, "book", root, config, sources)).not.toThrow()
  } finally { s.close() }
})
