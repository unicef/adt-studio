// @vitest-environment jsdom
import { renderHook, cleanup } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { PageDetail } from "@/api/client"
import type { StoryboardProtectionSnapshot } from "@adt/types"
const { read, getPage } = vi.hoisted(() => ({ read: vi.fn(), getPage: vi.fn() }))
vi.mock("@/api/client", () => ({ api: { getPage } }))
vi.mock("./use-storyboard-protection", () => ({ useStoryboardProtection: () => read }))
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (parts: TemplateStringsArray, ...values: unknown[]) => parts.map((part, i) => part + (values[i] ?? "")).join("") }) }))
import { useStoryboardMergeConsent } from "./use-storyboard-merge-consent"
let snapshot: StoryboardProtectionSnapshot
function detail(id = "p1"): PageDetail {
  const page = snapshot.pages.find(page => page.pageId === id)!
  return { pageId: id, versions: { sectioning: page.sourceVersion, rendering: page.renderingVersion }, sectioningTree: { sections: page.sectionIds.map(sectionId => ({ sectionId, sectionType: "text_only" })) }, rendering: { sections: [] } } as unknown as PageDetail
}
beforeEach(() => {
  snapshot = { inputReceipt: "a".repeat(64), configurationReceipt: "b".repeat(64), targetLayout: "reflowable", layoutSwitch: false, workCount: 0,
    pages: [1, 2].map(n => ({ pageId: `p${n}`, pageNumber: n * 10, classification: n === 1 ? "manual" : "unknown", exists: true, renderingVersion: 4, sourceVersion: 3, treeVersion: 0, activityVersion: 0, sectionIds: [`p${n}_sec001`, `p${n}_sec002`], receipt: "c".repeat(64), contentReceipt: "d".repeat(64) })) }
  read.mockReset().mockResolvedValue(snapshot)
  getPage.mockReset().mockImplementation(async (_book, id) => detail(id))
})
afterEach(cleanup)
it("SB-AC-8.1: both cross-page warnings disclose the independently read manual and unknown neighbor", async () => {
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  const result = await hook.result.current("p1", 1, "next", true, detail())
  expect(result.disclosure).toBe("Page 10 has manual edits. They will be lost. Page 20 may have manual edits. They will be lost. Previous versions stay in history.")
  expect(result.consent.pages).toEqual(snapshot.pages)
  expect(result.consent.sectionIds).toEqual(["p1_sec002", "p2_sec001"])
  expect(result.targetBaseVersion).toBe(3)
})
it("SB-AC-8.6: same-page warning limits replacement to merged sections and promises retained siblings", async () => {
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  const result = await hook.result.current("p1", 0, "next", false, detail())
  expect(result.disclosure).toBe("Page 10 has manual edits. Edits in the sections being merged will be lost. Other sections keep their edits. Previous versions stay in history.")
  expect(result.consent.pages).toEqual([snapshot.pages[0]])
})
it.each(["read", "neighbor"])("SB-AC-8.2: unavailable %s protection rejects merge preparation", async failure => {
  if (failure === "read") read.mockRejectedValue(new Error("offline"))
  if (failure === "neighbor") snapshot.pages.pop()
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  await expect(hook.result.current("p1", 1, "next", true, detail())).rejects.toThrow()
})

it("SB-AC-8.1: a stale source version rejects merge preparation", async () => {
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  await expect(hook.result.current("p1", 1, "next", true, { ...detail(), versions: { ...detail().versions, sectioning: 2 } })).rejects.toThrow("Saved content could not be verified. Try again.")
})

it.each(["p1", "p2"])("SB-AC-8.1: cross-page merge discloses custom activity in a non-merged sibling on %s", async id => {
  const own = detail(), other = detail("p2")
  const affected = id === "p1" ? own : other
  affected.sectioningTree!.sections[id === "p1" ? 0 : 1].sectionType = "activity_custom"
  getPage.mockResolvedValue(other)
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  const result = await hook.result.current("p1", 1, "next", true, own)
  expect(result.disclosure).toContain("will discard custom activities' interactive grading scripts")
  expect(result.disclosure).toContain("Page 20 may have manual edits")
})
it.each(["activity_multiple_choice", "activity_custom", "fixed-layout-page"])("SB-AC-8.6: same-page %s warning reflects supported replacement", async type => {
  const own = detail()
  own.sectioningTree!.sections[1].sectionType = type
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  const result = await hook.result.current("p1", 0, "next", false, own)
  expect(result.disclosure.includes("activity's layout and answer key")).toBe(type === "activity_multiple_choice")
  expect(result.disclosure).not.toContain("grading scripts")
  expect(getPage).not.toHaveBeenCalled()
})
it.each(["source", "rendering", "owner", "unavailable"])("SB-AC-8.2: cross-page activity inspection refuses %s mismatch", async kind => {
  const other = detail("p2")
  if (kind === "source") other.versions.sectioning!++
  if (kind === "rendering") other.versions.rendering!++
  if (kind === "owner") other.sectioningTree!.sections[0].sectionId = "foreign"
  getPage.mockResolvedValue(other)
  if (kind === "unavailable") getPage.mockRejectedValue(new Error("offline"))
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  await expect(hook.result.current("p1", 1, "next", true, detail())).rejects.toThrow("Saved content could not be verified. Try again.")
})
it("SB-AC-8.8: a late neighbor read after unmount is cancelled", async () => {
  let finish!: (page: PageDetail) => void
  getPage.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  const pending = hook.result.current("p1", 1, "next", true, detail()).catch(error => error)
  await Promise.resolve()
  hook.unmount()
  finish(detail("p2"))
  expect(await pending).toMatchObject({ name: "AbortError" })
})

it("SB-AC-8.6: a formerly custom rendering still warns when current ordinary source permits replacement", async () => {
  const own = detail()
  own.rendering!.sections = [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "activity_custom", html: "<script>grading()</script>", reasoning: "" }]
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  const result = await hook.result.current("p1", 0, "next", false, own)
  expect(result.disclosure).toContain("will discard the custom activity's interactive grading script")
})

it("SB-AC-8.1: ordinary activity sibling on the target page discloses both-page layout/answer loss", async () => {
  const other = detail("p2")
  other.sectioningTree!.sections[1].sectionType = "activity_multiple_choice"
  getPage.mockResolvedValue(other)
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  const result = await hook.result.current("p1", 1, "next", true, detail())
  expect(result.disclosure).toContain("Re-rendering both pages may change the activities' layouts and answer keys.")
})
it.each(["activity_custom", "activity_multiple_choice"])("SB-AC-8.6: same-page warning excludes unmerged %s sibling", async type => {
  snapshot.pages[0].sectionIds.push("p1_sec003")
  const own = detail()
  own.sectioningTree!.sections[2].sectionType = type
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  const result = await hook.result.current("p1", 0, "next", false, own)
  expect(result.disclosure).not.toContain("grading script")
  expect(result.disclosure).not.toContain("answer key")
})
it("SB-AC-6.9; SB-AC-8.6: fixed target layout never advertises a section activity rerender", async () => {
  snapshot.targetLayout = "fixed"
  const own = detail()
  own.sectioningTree!.sections[1].sectionType = "activity_multiple_choice"
  const hook = renderHook(() => useStoryboardMergeConsent("book"))
  const result = await hook.result.current("p1", 0, "next", false, own)
  expect(result.disclosure).not.toContain("answer key")
})
it.each(["book", "newer request"])("SB-AC-8.8: late neighbor response after %s cannot open old confirmation", async change => {
  let finish!: (page: PageDetail) => void
  getPage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const hook = renderHook(({ book }) => useStoryboardMergeConsent(book), { initialProps: { book: "first" } })
  const old = hook.result.current("p1", 1, "next", true, detail()).catch(error => error)
  await Promise.resolve()
  if (change === "book") hook.rerender({ book: "second" })
  else await hook.result.current("p1", 0, "next", false, detail())
  finish(detail("p2"))
  expect(await old).toMatchObject({ name: "AbortError" })
})
