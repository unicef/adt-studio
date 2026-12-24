import { describe, expect, it } from "vitest"
import { RenderingSave, StoryboardSave, type WebRenderingOutput, type StoryboardMergeState } from "@adt/types"
import { classifyStoryboardRendering, markStoryboardMerge, protectImportedStoryboard, stampStoryboardRendering, storyboardContentEqual } from "../storyboard-preservation.js"

const page = (html = "<p>Hello world</p>"): WebRenderingOutput => ({ sections: [{ sectionId: "pg001_sec001", sectionIndex: 0, sectionType: "content", html, reasoning: "generated" }] })
const merge: StoryboardMergeState = { operationId: "99bec1b9-9598-4f6a-8e29-46a7fbf67773", pageIds: ["pg001", "pg002"], scope: "page", sectionIds: [] }

describe("server Storyboard provenance", () => {
  it("SB-AC-3; SB-AC-9: protects unknown, malformed, intentional empty and imported AI output", () => {
    for (const data of [page(), { sections: [] }, { sections: "damaged", source: "ai" }, { ...page(), imported: true, source: "ai" }]) {
      expect(classifyStoryboardRendering(data, "pg001")).toBe("unknown")
    }
    expect(classifyStoryboardRendering({ ...page(), source: "manual" })).toBe("manual")
    expect(classifyStoryboardRendering({ ...page(), source: "ai" })).toBe("ai")
  })

  it("SB-AC-3; SB-AC-5: does not let import claims or edited request metadata supply authority", () => {
    const imported = protectImportedStoryboard({ ...page(), source: "ai", mergeState: merge, renderTreeVersion: 37 })
    expect(imported).toEqual({ ...page(), imported: true })
    expect(classifyStoryboardRendering(imported)).toBe("unknown")
    const request = { ...page(), source: "ai", imported: true, mergeState: merge, baseVersion: 1 }
    expect(RenderingSave.parse(request)).toEqual({ ...page(), baseVersion: 1 })
    expect(StoryboardSave.parse({ rendering: request, renderingBaseVersion: 1 }).rendering).toEqual(page())
  })

  it("SB-AC-1: changes effective element style/font/script/answer edits, not diagnostics", () => {
    const before = { ...page(), source: "ai" as const }
    const font = page('<p style="font-family:serif">Hello world</p>')
    expect(stampStoryboardRendering(before, font, { kind: "editor", scope: "page" }).source).toBe("manual")
    expect(storyboardContentEqual(page("<p>a b</p>"), page("<p>ab</p>"))).toBe(false)
    expect(storyboardContentEqual(before, { ...before, sections: before.sections.map(s => ({ ...s, reasoning: "new log" })) })).toBe(true)
    expect(storyboardContentEqual(before, { ...before, sections: before.sections.map(s => ({ ...s, activityAnswers: { a: "changed" } })) })).toBe(false)
  })

  it("SB-AC-1; SB-AC-6.3: does not relabel a no-op Save, but identical instructed rendering is manual", () => {
    const before = page()
    expect(stampStoryboardRendering(before, { ...before, source: "ai" }, { kind: "editor", scope: "page" })).toEqual(before)
    expect(stampStoryboardRendering(before, page(), { kind: "assistant", scope: "section" })).toEqual(before)
    expect(stampStoryboardRendering(before, page(), { kind: "section-rerender", scope: "section", userInstruction: "keep this" }).source).toBe("manual")
    expect(stampStoryboardRendering(before, page(), { kind: "section-rerender", scope: "section", userInstruction: "  " })).toEqual(before)
  })

  it("SB-AC-1; SB-AC-6.2: retains protection through automatic carry-over, typography and unprune", () => {
    for (const before of [page(), { sections: [] }, { ...page(), source: "manual" as const }, { source: "manual" as const, sections: [] }, protectImportedStoryboard(page())]) {
      for (const kind of ["automatic", "unprune", "section-rerender"] as const) {
        const after = stampStoryboardRendering(before, { ...page("updated"), source: "ai" }, { kind, scope: "section" })
        expect(classifyStoryboardRendering(after)).toBe(classifyStoryboardRendering(before))
      }
    }
  })

  it("SB-AC-9: distinguishes genuine versioned merge emptiness from arbitrary blanks", () => {
    const before = { ...page(), source: "manual" as const }
    const snapshot = JSON.stringify(before)
    const invalidated = markStoryboardMerge(before, merge)
    expect(classifyStoryboardRendering(invalidated, "pg001")).toBe("merge-invalidated")
    expect(classifyStoryboardRendering(invalidated, "pg099")).toBe("unknown")
    expect(classifyStoryboardRendering({ ...invalidated, imported: true }, "pg001")).toBe("unknown")
    expect(classifyStoryboardRendering({ ...invalidated, sections: page().sections }, "pg001")).toBe("unknown")
    expect(JSON.stringify(before)).toBe(snapshot)
    const generated = stampStoryboardRendering(invalidated, page(), { kind: "merge-render", scope: "page" })
    expect(generated.source).toBe("ai")
    expect(generated.mergeState).toBeUndefined()
    const intentional = stampStoryboardRendering(page(), { sections: [] }, { kind: "editor", scope: "page" })
    expect(classifyStoryboardRendering(intentional)).toBe("manual")
  })

  it("SB-AC-8.6: same-page merge and partial continuation keep the badge and consume only operation evidence", () => {
    const before = markStoryboardMerge({ ...page(), source: "manual" }, { ...merge, scope: "section", pageIds: ["pg001"], sectionIds: ["pg001_sec001"] })
    expect(classifyStoryboardRendering(before)).toBe("manual")
    const after = stampStoryboardRendering(before, page("combined"), { kind: "merge-render", scope: "section" })
    expect(after.source).toBe("manual")
    expect(after.mergeState).toBeUndefined()
  })
})

import type { StoryboardPageProtection, StoryboardProtectionSnapshot, StoryboardConsent } from "@adt/types"
import { assertStoryboardSnapshotConsent, planStoryboardWork, projectStoryboardWork } from "../storyboard-preservation.js"

const receipt = "a".repeat(64)
const protectedPage = (pageId: string, classification: StoryboardPageProtection["classification"], exists = true): StoryboardPageProtection => ({ pageId, pageNumber: Number(pageId.slice(2)), exists, classification, sourceVersion: 1, renderingVersion: exists ? 1 : 0, treeVersion: 0, activityVersion: 0, sectionIds: [`${pageId}_sec001`], receipt, contentReceipt: receipt })
const snapshot = (): StoryboardProtectionSnapshot => ({ inputReceipt: receipt, configurationReceipt: receipt, targetLayout: "reflowable", layoutSwitch: false, workCount: 3, pages: [protectedPage("pg001", "manual"), protectedPage("pg002", "unknown"), protectedPage("pg003", "ai"), protectedPage("pg004", "merge-invalidated"), protectedPage("pg005", "unknown", false)] })
const consent = (state: StoryboardProtectionSnapshot, pages = state.pages.slice(0, 1)): StoryboardConsent => ({ action: "stage", inputReceipt: state.inputReceipt, pages, sectionIds: [] })

describe("one protection and work-count projection", () => {
  it("SB-AC-3; SB-AC-4; SB-AC-9: keeps independent protection groups and includes proven merge invalidation as work", () => {
    const state = snapshot()
    const ordinary = planStoryboardWork(state)
    expect(ordinary.manual.map(p => p.pageId)).toEqual(["pg001"])
    expect(ordinary.unknown.map(p => p.pageId)).toEqual(["pg002"])
    expect(ordinary.work.map(p => p.pageId)).toEqual(["pg003", "pg004", "pg005"])
    expect(ordinary.workCount).toBe(ordinary.work.length)
    expect(planStoryboardWork(state, consent(state)).work.map(p => p.pageId)).toEqual(["pg001", "pg003", "pg004", "pg005"])
    expect(planStoryboardWork(state, consent(state, [state.pages[1]])).work.map(p => p.pageId)).toEqual(["pg002", "pg003", "pg004", "pg005"])
  })

  it("SB-AC-3: lets the future recipe predicate narrow only AI and updates that same count", () => {
    const state = snapshot()
    const seen: string[] = []
    const plan = planStoryboardWork(state, undefined, p => { seen.push(p.pageId); return false })
    expect(seen).toEqual(["pg003"])
    expect(plan.work.map(p => p.pageId)).toEqual(["pg004", "pg005"])
    expect(plan.workCount).toBe(2)
    expect(planStoryboardWork({ ...state, pages: state.pages.slice(0, 2) }).workCount).toBe(0)
    expect(planStoryboardWork(state, undefined, p => p.sectionIds).work[0]).toEqual({ pageId: "pg003", sectionIds: ["pg003_sec001"] })
    expect(() => planStoryboardWork(state, undefined, () => ["pg001_sec001"])).toThrow("STORYBOARD_INPUT_CHANGED")
  })

  it("SB-AC-10.3: does not let recipe selection suppress or narrow the atomic layout window", () => {
    const state = { ...snapshot(), layoutSwitch: true }
    const choices = { ...consent(state, state.pages), action: "layout-switch" as const }
    expect(planStoryboardWork(state, choices, () => false).workCount).toBe(5)
    expect(() => planStoryboardWork(state, { ...choices, pages: choices.pages.slice(1) })).toThrow("STORYBOARD_INPUT_CHANGED")
    expect(() => planStoryboardWork(state, consent(state))).toThrow("STORYBOARD_INPUT_CHANGED")
  })

  it("SB-AC-5: rejects stale, foreign, replayed, duplicate and broadened receipts without modifying snapshots", () => {
    const state = snapshot()
    const frozen = JSON.stringify(state)
    const approved = consent(state)
    for (const invalid of [
      { ...approved, inputReceipt: "b".repeat(64) },
      { ...approved, pages: [protectedPage("pg099", "manual")] },
      { ...approved, pages: [approved.pages[0], approved.pages[0]] },
      { ...approved, pages: [{ ...approved.pages[0], sourceVersion: 2 }] },
      { ...approved, sectionIds: ["pg002_sec001"] },
      { ...approved, action: "section" as const },
    ]) expect(() => assertStoryboardSnapshotConsent(state, invalid, "stage")).toThrow("STORYBOARD_INPUT_CHANGED")
    const successor = { ...state, pages: state.pages.map(p => p.pageId === "pg001" ? { ...p, renderingVersion: 2 } : p) }
    expect(() => assertStoryboardSnapshotConsent(successor, approved, "stage")).toThrow("STORYBOARD_INPUT_CHANGED")
    expect(JSON.stringify(state)).toBe(frozen)
  })
})


it("SB-AC-6.6; SB-AC-9: initializes admitted missing section output as AI without weakening typed edits or scope", () => {
  for (const before of [null, undefined]) {
    for (const kind of ["automatic", "unprune", "section-rerender", "activity-regenerate"] as const) {
      const result = stampStoryboardRendering(before, page(), { kind, scope: "section" })
      expect(result).toEqual({ ...page(), source: "ai" })
    }
    for (const kind of ["section-rerender", "activity-regenerate"] as const) {
      expect(stampStoryboardRendering(before, page(), { kind, scope: "section", userInstruction: "My deliberate edit" }).source).toBe("manual")
    }
  }
})


it("layout count includes every admitted page before consent even when AI recipe work is false", () => {
  expect(projectStoryboardWork({ ...snapshot(), layoutSwitch: true }, () => false).workCount).toBe(5)
})
it("missing no-content pages enter neither ordinary nor layout work counts", () => {
  const state = snapshot()
  state.pages.push({ ...protectedPage("pg006", "unknown", false), legacyBlank: "no-content" })
  const ordinary = projectStoryboardWork(state)
  expect(ordinary.work.map(page => page.pageId)).toEqual(["pg003", "pg004", "pg005"])
  expect(ordinary.replacementWork.unknown).toEqual([{ pageId: "pg002" }])
  const layout = projectStoryboardWork({ ...state, layoutSwitch: true }, () => false)
  expect(layout.workCount).toBe(5)
  expect(layout.work.some(page => page.pageId === "pg006")).toBe(false)
})
it("publisher-proven missing legacy blank permits automatic section AI authorship", () => {
  expect(stampStoryboardRendering({ sections: [] }, page(), { kind: "automatic", scope: "section" }, true).source).toBe("ai")
})
