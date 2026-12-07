// @vitest-environment jsdom
import { renderHook, cleanup } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { StoryboardProtectionSnapshot } from "@adt/types"
const { read } = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock("./use-storyboard-protection", () => ({ useStoryboardProtection: () => read }))
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (parts: TemplateStringsArray, ...values: unknown[]) => parts.map((part, i) => part + (values[i] ?? "")).join("") }) }))
import { useStoryboardMergeConsent } from "./use-storyboard-merge-consent"
let snapshot: StoryboardProtectionSnapshot
beforeEach(() => {
  snapshot = { inputReceipt: "a".repeat(64), configurationReceipt: "b".repeat(64), targetLayout: "reflowable", layoutSwitch: false, workCount: 0,
    pages: [1, 2].map(n => ({ pageId: `p${n}`, pageNumber: n * 10, classification: n === 1 ? "manual" : "unknown", exists: true, renderingVersion: 4, sourceVersion: 3, treeVersion: 0, activityVersion: 0, sectionIds: [`p${n}_sec001`, `p${n}_sec002`], receipt: "c".repeat(64), contentReceipt: "d".repeat(64) })) }
  read.mockReset().mockResolvedValue(snapshot)
})
afterEach(cleanup)
it("SB-AC-8.1: both cross-page warnings disclose the independently read manual and unknown neighbor", async () => {
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  const result = await hook.result.current("p1", 1, "next", true, 3)
  expect(result.disclosure).toBe("Page 10 has manual edits. They will be lost. Page 20 may have manual edits. They will be lost. Previous versions stay in history.")
  expect(result.consent.pages).toEqual(snapshot.pages)
  expect(result.consent.sectionIds).toEqual(["p1_sec002", "p2_sec001"])
  expect(result.targetBaseVersion).toBe(3)
})
it("SB-AC-8.6: same-page warning limits replacement to merged sections and promises retained siblings", async () => {
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  const result = await hook.result.current("p1", 0, "next", false, 3)
  expect(result.disclosure).toBe("Page 10 has manual edits. Edits in the sections being merged will be lost. Other sections keep their edits. Previous versions stay in history.")
  expect(result.consent.pages).toEqual([snapshot.pages[0]])
})
it.each(["read", "neighbor"])("SB-AC-8.2: unavailable %s protection rejects merge preparation", async failure => {
  if (failure === "read") read.mockRejectedValue(new Error("offline"))
  if (failure === "neighbor") snapshot.pages.pop()
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  await expect(hook.result.current("p1", 1, "next", true, 3)).rejects.toThrow()
})

it("SB-AC-8.1: a stale source version rejects merge preparation", async () => {
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  await expect(hook.result.current("p1", 1, "next", true, 2)).rejects.toThrow()
})
