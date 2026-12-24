// @vitest-environment jsdom
import React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, expect, it, vi } from "vitest"
import type { StoryboardProtectionSnapshot } from "@adt/types"
import type { PageDetail, PageSummaryItem } from "@/api/client"
const calls = vi.hoisted(() => ({ page: vi.fn(), save: vi.fn(), render: vi.fn(), protection: vi.fn(), merge: vi.fn(), cross: vi.fn(), remove: vi.fn(), error: vi.fn(), realActions: false }))
vi.mock("@/components/ui/sonner", () => ({ toast: { error: calls.error, info: vi.fn() } }))
vi.mock("@/api/client", () => ({ BASE_URL: "/api", api: { getPage: calls.page, saveStoryboard: calls.save, reRenderPage: calls.render, getActiveConfig: async () => ({}), getStepStatus: calls.protection, mergeSection: calls.merge, mergeSectionCrossPage: calls.cross, deleteSection: calls.remove } }))
vi.mock("@lingui/react/macro", () => ({ Plural: ({ value, one, other }: { value: number; one: string; other: string }) => <>{(value === 1 ? one : other).replace("#", String(value))}</>, Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, x, i) => a + x + (v[i] ?? ""), "") }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({}), useBookStructuredTextAvailability: () => true }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: () => "done" }) }))
vi.mock("@/hooks/use-page-mutations", () => ({ invalidateStoryboardDependents: vi.fn() }))
vi.mock("./SectionActionsDropdown", async original => {
  const actual = await original<typeof import("./SectionActionsDropdown")>()
  return { SectionActionsDropdown: (p: React.ComponentProps<typeof actual.SectionActionsDropdown>) => calls.realActions ? <actual.SectionActionsDropdown {...p} /> : <><button onClick={p.onDelete}>Delete {p.sectionIndex}</button><button onClick={p.onTogglePrune}>Unprune {p.sectionIndex}</button><button onClick={() => p.onMerge("next")}>Merge {p.sectionIndex}</button><button onClick={() => p.onMergeCrossPage?.("next")}>Cross {p.sectionIndex}</button></> }
})
vi.mock("./ImageCropDialog", () => ({ ImageCropDialog: () => null, pageBoundsToCropRect: vi.fn() }))
vi.mock("./AiImageDialog", () => ({ AiImageDialog: () => null }))
import { SectioningOverview } from "./SectioningOverview"
afterEach(() => { cleanup(); vi.resetAllMocks(); calls.realActions = false })
let protectionValue: { storyboardProtection: StoryboardProtectionSnapshot }
function mount(html: string | undefined, activity?: { page: "p1" | "p2"; index: number; type: string; renderingType?: string }, targetLayout: StoryboardProtectionSnapshot["targetLayout"] = "reflowable") {
  const sections = [1, 2].map(n => ({ sectionId: `p1_sec00${n}`, sectionType: "text_only", isPruned: n === 1, pageNumber: 1, nodes: [], backgroundColor: "white", textColor: "black" }))
  if (targetLayout === "fixed") sections.push({ ...sections[1], sectionId: "p1_sec003" })
  const page = { pageId: "p1", pageNumber: 1, versions: { sectioning: 1, rendering: 1 }, sectioningTree: { source: "manual", sections }, rendering: { source: "manual", sections: html === undefined ? [] : [{ sectionId: "p1_sec001", sectionIndex: 99, sectionType: "text_only", html, reasoning: "" }] } } as PageDetail
  if (targetLayout === "fixed") page.rendering = { sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "fixed-layout-page", reasoning: "", html: "Fixed page" }] }
  const neighbor = { ...page, pageId: "p2", pageNumber: 2, sectioningTree: { ...page.sectioningTree!, sections: [1, 2].map(n => ({ ...sections[0], sectionId: `p2_sec00${n}`, isPruned: false })) }, rendering: { sections: [] } } as PageDetail
  if (activity) (activity.page === "p1" ? page : neighbor).sectioningTree!.sections[activity.index].sectionType = activity.type
  if (activity?.renderingType) page.rendering!.sections.push({ sectionId: sections[activity.index].sectionId, sectionIndex: activity.index, sectionType: activity.renderingType, html: "retained custom", reasoning: "" })
  calls.page.mockImplementation(async (_book, id) => id === "p1" ? page : neighbor); calls.save.mockResolvedValue({ sectioningVersion: 2 }); calls.render.mockResolvedValue({ taskId: "fill" }); calls.merge.mockResolvedValue({}); calls.cross.mockResolvedValue({ sourcePageId: "p1", targetPageId: "p2" })
  protectionValue = { storyboardProtection: { inputReceipt: "a".repeat(64), configurationReceipt: "b".repeat(64), targetLayout, layoutSwitch: false, workCount: 0, pages: [{ pageId: "p1", pageNumber: 1, exists: true, classification: "manual", sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, receipt: "c".repeat(64), contentReceipt: "d".repeat(64), sectionIds: sections.map(s => s.sectionId) }, { pageId: "p2", pageNumber: 2, exists: true, classification: "unknown", sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, receipt: "e".repeat(64), contentReceipt: "f".repeat(64), sectionIds: ["p2_sec001", "p2_sec002"] }] } }
  calls.protection.mockResolvedValue(protectionValue)
  calls.remove.mockResolvedValue({})
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><SectioningOverview bookLabel="book" pages={[{ pageId: "p1", pageNumber: 1, sectionCount: 2 }, { pageId: "p2", pageNumber: 2, sectionCount: 0 }] as PageSummaryItem[]} /></QueryClientProvider>)
  return client
}
it("SB-AC-6.5: unprune reuses retained HTML by stable owner even when its historical index differs", async () => {
  const client = mount("<section>Retained</section>")
  try {
    fireEvent.click(await screen.findByText("Unprune 0"))
    await waitFor(() => expect(calls.save).toHaveBeenCalled())
    expect(calls.save.mock.calls[0][2].renderingInSync).toBe(true)
    expect(calls.render).not.toHaveBeenCalled()
  } finally { client.clear() }
})
it("SB-AC-6.6: missing-only unprune submits the exact stable owner without replacement consent", async () => {
  const client = mount(undefined)
  try {
    fireEvent.click(await screen.findByText("Unprune 0"))
    await waitFor(() => expect(calls.render).toHaveBeenCalledWith("book", "p1", undefined, 0, undefined, { origin: { kind: "unprune", scope: "section" }, targetSectionId: "p1_sec001" }))
    expect(screen.queryByText("Continue")).toBeNull()
  } finally { client.clear() }
})
it.each([false, true])("SB-AC-8.1; SB-AC-8.6; SB-AC-8.8: Overview existing confirmation guards both merge scopes (cross=%s)", async cross => {
  const client = mount("retained")
  try {
    fireEvent.click(await screen.findByText(cross ? "Cross 1" : "Merge 0"))
    const button = await screen.findByText("Continue")
    expect(screen.getByText(/Page 1 has manual edits/).textContent).toContain(cross ? "Page 2 may have manual edits. They will be lost." : "Edits in the sections being merged will be lost.")
    expect(calls.merge).not.toHaveBeenCalled(); expect(calls.cross).not.toHaveBeenCalled()
    fireEvent.click(button)
    await waitFor(() => expect(cross ? calls.cross : calls.merge).toHaveBeenCalled())
    expect((cross ? calls.cross : calls.merge).mock.calls[0].at(-1)).toMatchObject({ action: "merge", sectionIds: cross ? ["p1_sec002", "p2_sec001"] : ["p1_sec001", "p1_sec002"] })
  } finally { client.clear() }
})


it("SB-AC-8.8: a cancelled Overview merge read emits no false global error", async () => {
  const client = mount("retained")
  let resolve!: (value: unknown) => void
  calls.protection.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  try {
    fireEvent.click(await screen.findByText("Merge 0"))
    await waitFor(() => expect(calls.protection).toHaveBeenCalled())
    cleanup()
    await act(async () => { resolve({ storyboardProtection: { pages: [] } }); await Promise.resolve() })
    expect(calls.error).not.toHaveBeenCalled(); expect(calls.merge).not.toHaveBeenCalled()
  } finally { client.clear() }
})

it("SB-AC-6.10: a rejected missing-only fill retains the committed unprune and marks rendering incomplete", async () => {
  const client = mount(undefined)
  calls.render.mockRejectedValueOnce(new Error("Rendering unavailable"))
  try {
    fireEvent.click(await screen.findByText("Unprune 0"))
    await waitFor(() => expect(calls.save).toHaveBeenCalledTimes(2))
    const admitted = calls.save.mock.calls[0][2]
    const recovered = calls.save.mock.calls[1][2]
    expect(admitted.sectioning.sections[0].isPruned).toBe(false)
    expect(recovered).toMatchObject({ sectioning: admitted.sectioning, renderingInSync: false, baseVersion: 2 })
    expect(recovered).not.toHaveProperty("rendering")
    expect(calls.render).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(calls.error).toHaveBeenCalledWith(expect.stringContaining("Reload the page to review")))
  } finally { client.clear() }
})

it.each(["p1", "p2"] as const)("SB-AC-8.1: Overview warns about a custom sibling on %s before cross-page merge", async page => {
  const client = mount("retained", { page, index: page === "p1" ? 0 : 1, type: "activity_custom" })
  try {
    fireEvent.click(await screen.findByText("Cross 1"))
    await screen.findByText("Continue")
    expect(screen.getByText(/Page 1 has manual edits/).textContent).toContain("will discard custom activities' interactive grading scripts")
    expect(calls.cross).not.toHaveBeenCalled()
  } finally { client.clear() }
})
it.each(["activity_multiple_choice", "activity_custom"])("SB-AC-8.6: Overview warns only for supported same-page activity replacement (%s)", async type => {
  const client = mount("retained", { page: "p1", index: 1, type })
  try {
    fireEvent.click(await screen.findByText("Merge 0"))
    await screen.findByText("Continue")
    expect(screen.getByText(/Page 1 has manual edits/).textContent?.includes("activity's layout and answer key")).toBe(type === "activity_multiple_choice")
    expect(calls.merge).not.toHaveBeenCalled()
  } finally { client.clear() }
})

it("SB-AC-8.7: Overview formerly-custom output warns about loss without an unsupported recovery contradiction", async () => {
  const client = mount("retained", { page: "p1", index: 1, type: "text_only", renderingType: "activity_custom" })
  try {
    fireEvent.click(await screen.findByText("Merge 0"))
    await screen.findByText("Continue")
    const copy = screen.getByText(/Page 1 has manual edits/).textContent
    expect(copy).toContain("will discard the custom activity's interactive grading script")
    expect(copy).not.toContain("Re-render is unavailable")
    expect(copy).toContain("Once an AI provider is set up, use Re-render")
  } finally { client.clear() }
})

it("SB-AC-6.9; SB-AC-8.7: Overview fixed merge of later semantic owners gives available history guidance", async () => {
  const client = mount("retained", undefined, "fixed")
  try {
    fireEvent.click(await screen.findByText("Merge 1"))
    await screen.findByText("Continue")
    const copy = screen.getByText(/Page 1 has manual edits/).textContent
    expect(copy).toContain("Section Re-render is unavailable for this content. Review saved versions in version history.")
    expect(copy).not.toContain("use Re-render on the combined section")
    expect(copy).not.toContain("choose to regenerate")
  } finally { client.clear() }
})

it("the real section-actions menu prepares protection before the one existing merge confirmation", async () => {
  calls.realActions = true
  const client = mount("retained")
  try {
    const trigger = (await screen.findAllByRole("button", { name: "Section actions" }))[0]
    fireEvent.keyDown(trigger, { key: "Enter" })
    fireEvent.click(await screen.findByRole("menuitem", { name: "Merge with next" }))
    await screen.findByText(/Page 1 has manual edits/)
    expect(calls.protection).toHaveBeenCalledTimes(1)
    expect(calls.merge).not.toHaveBeenCalled()
    expect(screen.getAllByRole("button", { name: "Continue" })).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(calls.merge).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Continue" })).toBeNull())
  } finally { client.clear() }
})
it.each([false, true])("late merge preparation cannot replace or reopen a newer Overview Delete confirmation (cancelled=%s)", async cancelled => {
  const client = mount("retained")
  let finish!: (value: typeof protectionValue) => void
  calls.protection.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  try {
    fireEvent.click(await screen.findByText("Merge 0"))
    await waitFor(() => expect(calls.protection).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByText("Delete 0"))
    await screen.findByText("Are you sure you want to delete this section? This action cannot be undone.")
    if (cancelled) fireEvent.click(screen.getByText("Cancel"))
    await act(async () => finish(protectionValue))
    if (cancelled) expect(screen.queryByText("Continue")).toBeNull()
    else {
      expect(screen.getByText("Are you sure you want to delete this section? This action cannot be undone.")).toBeTruthy()
      fireEvent.click(screen.getByText("Continue"))
      await waitFor(() => expect(calls.remove).toHaveBeenCalledWith("book", "p1", 0, 1))
    }
    expect(calls.merge).not.toHaveBeenCalled(); expect(calls.cross).not.toHaveBeenCalled(); expect(calls.render).not.toHaveBeenCalled()
  } finally { client.clear() }
})
it.each([false, true])("obsolete Overview merge failure does not overwrite a newer Delete action (cancelled=%s)", async cancelled => {
  const client = mount("retained")
  let fail!: (error: Error) => void
  calls.protection.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject }))
  try {
    fireEvent.click(await screen.findByText("Merge 0"))
    await waitFor(() => expect(calls.protection).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByText("Delete 0"))
    await screen.findByText("Are you sure you want to delete this section? This action cannot be undone.")
    if (cancelled) fireEvent.click(screen.getByText("Cancel"))
    await act(async () => fail(new Error("Obsolete Overview merge read failed")))
    expect(calls.error).not.toHaveBeenCalled()
    if (!cancelled) expect(screen.getByText("Are you sure you want to delete this section? This action cannot be undone.")).toBeTruthy()
    expect(calls.merge).not.toHaveBeenCalled(); expect(calls.remove).not.toHaveBeenCalled()
  } finally { client.clear() }
})
it("still reports a current Overview merge mutation failure", async () => {
  const client = mount("retained")
  calls.merge.mockRejectedValueOnce(new Error("Current Overview merge failed"))
  try {
    fireEvent.click(await screen.findByText("Merge 0"))
    fireEvent.click(await screen.findByText("Continue"))
    await waitFor(() => expect(calls.error).toHaveBeenCalledWith("Current Overview merge failed"))
    expect(calls.merge).toHaveBeenCalledTimes(1)
    expect(calls.render).not.toHaveBeenCalled()
  } finally { client.clear() }
})
