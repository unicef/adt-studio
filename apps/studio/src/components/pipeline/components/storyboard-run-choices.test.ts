import { expect, it } from "vitest"
import type { StoryboardPageProtection, StoryboardProtectionSnapshot } from "@adt/types"
import { compactPageRanges, storyboardChoiceGroups, storyboardChoiceWorkCount } from "./storyboard-run-choices"

const page = (pageId: string, classification: StoryboardPageProtection["classification"], legacyBlank: StoryboardPageProtection["legacyBlank"] = "none"): StoryboardPageProtection => ({
  pageId, pageNumber: Number(pageId.slice(1)), exists: true, classification, legacyBlank,
  renderingVersion: 1, sourceVersion: 1, treeVersion: 0, activityVersion: 0,
  sectionIds: [], receipt: "a".repeat(64), contentReceipt: "b".repeat(64),
})
const snapshot = (): StoryboardProtectionSnapshot => ({
  targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64),
  pages: [page("p1", "manual"), page("p2", "unknown"), page("p3", "unknown", "no-content")], workCount: 1,
  workProjection: {
    work: [{ pageId: "p4" }], manual: [page("p1", "manual")], unknown: [page("p2", "unknown")], workCount: 1,
    replacementWork: { manual: [{ pageId: "p1", sectionIds: ["a"] }, { pageId: "p1", sectionIds: ["b"] }], unknown: [{ pageId: "p2" }] },
  },
})

it("SB-AC-4: compact ranges preserve every page number while deduplicating and sorting", () => {
  const numbers = [...Array.from({ length: 55 }, (_, i) => i + 1), 60, 62, 61, 3, 60]
  expect(compactPageRanges(numbers)).toBe("1–55, 60–62")
  expect(compactPageRanges([12, 3, 4, 9, 11])).toBe("3–4, 9, 11–12")
  expect(compactPageRanges([])).toBe("")
})

it("SB-AC-4; SB-AC-9: actual work counts stable pages once and excludes no-content from either group", () => {
  const state = snapshot()
  expect(storyboardChoiceGroups(state).unknown.map(p => p.pageId)).toEqual(["p2"])
  expect(storyboardChoiceWorkCount(state, false, false)).toBe(1)
  expect(storyboardChoiceWorkCount(state, true, false)).toBe(2)
  expect(storyboardChoiceWorkCount(state, true, true)).toBe(3)
  state.workProjection!.work = []
  state.workProjection!.workCount = 0
  expect(storyboardChoiceWorkCount(state, false, false)).toBe(0)
  state.layoutSwitch = true
  expect(storyboardChoiceWorkCount(state, true, true)).toBe(0)
})

it("SB-AC-9: older compatible snapshots still omit no-content pages from protection groups", () => {
  const state = snapshot()
  delete state.workProjection
  expect(storyboardChoiceGroups(state).unknown.map(p => p.pageId)).toEqual(["p2"])
  expect(storyboardChoiceWorkCount(state, true, true)).toBe(3)
})
