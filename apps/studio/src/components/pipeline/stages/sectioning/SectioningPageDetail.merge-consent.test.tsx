// @vitest-environment jsdom
import React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { PageSectioningSection, StoryboardProtectionSnapshot } from "@adt/types"
import type { PageDetail } from "@/api/client"
let header: HTMLDivElement
const state = vi.hoisted(() => ({ status: vi.fn(), page: vi.fn(), merge: vi.fn(), cross: vi.fn(), render: vi.fn(), invalidate: vi.fn(), clone: vi.fn(), remove: vi.fn(), split: vi.fn(), save: vi.fn(), dirty: false,
  saveAction: null as null | (() => void), discardAction: null as null | (() => void),
  edit: null as null | ((next: PageSectioningSection) => void) }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({children}: {children: React.ReactNode}) => <>{children}</>, useLingui: () => ({ t: (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, p, i) => a + p + (v[i] ?? ""), "") }) }))
vi.mock("@/api/client", async original => ({ ...await original<typeof import("@/api/client")>(), api: { getStepStatus: state.status, getPage: state.page, mergeSection: state.merge, mergeSectionCrossPage: state.cross, cloneSection: state.clone, deleteSection: state.remove, splitSection: state.split, updateSectioning: state.save, reRenderPage: state.render, reRenderPages: state.render, getActiveConfig: async () => ({ merged: {} }) } }))
vi.mock("@/hooks/use-pages", () => ({ usePageImage: () => ({}) }))
vi.mock("@/hooks/use-page-mutations", () => ({ invalidateStoryboardDependents: state.invalidate }))
vi.mock("@/hooks/use-downstream-with-output", () => ({ useDownstreamWithOutput: () => ["storyboard"] }))
vi.mock("@/lib/section-constants", () => ({ getSectionTypeLabel: () => "Text", getSectionTypeDescription: () => "" }))
vi.mock("../../components/StepViewRouter", () => ({ useStepHeader: () => ({ headerSlotEl: header }) }))
vi.mock("../../components/change-summary", () => ({ usePendingChanges: () => ({ label: null }) }))
vi.mock("../../components/floating-save", () => ({ useFloatingSave: ({dirty, onSave, onDiscard}: {dirty: boolean; onSave?: () => void; onDiscard?: () => void}) => { state.dirty = dirty; state.saveAction = onSave ?? null; state.discardAction = onDiscard ?? null } }))
vi.mock("../../pipeline-i18n", () => ({ getStageLabelI18n: (stage: string) => stage }))
vi.mock("./RevertSectioningEdits", () => ({ RevertSectioningEdits: () => null }))
vi.mock("@/components/section-tree-editor/SectionTreeEditor", () => ({ SectionTreeEditor: ({ section, onChange, disabled, onSplitBefore, splitDisabledReason }: {section: PageSectioningSection; onChange: (next: PageSectioningSection) => void; disabled?: boolean; onSplitBefore?: (index: number) => void; splitDisabledReason?: string}) => {
  if (section.sectionId === "p1_s1") state.edit = onChange
  return <><button disabled={disabled || !!splitDisabledReason} onClick={() => onSplitBefore?.(1)}>Split {section.sectionId}</button><textarea aria-label={`Text ${section.sectionId}`} disabled={disabled} value={section.nodes[0].text} onChange={event => onChange({ ...section, nodes: [{ ...section.nodes[0], text: event.target.value }] })} /></>
} }))
vi.mock("@/components/pipeline/stages/storyboard/components/SectionActionsDropdown", () => ({ SectionActionsDropdown: ({ sectionIndex, onMerge, onMergeCrossPage, onConfirmMerge, onClone, onDelete, disabled }: {onClone: () => void; onDelete: () => void; sectionIndex: number; onMerge: (direction: "next") => void; onMergeCrossPage: (direction: "next") => void; onConfirmMerge: (label: string, action: () => void) => void; disabled?: boolean}) => <>
  <button disabled={disabled} onClick={onClone}>Duplicate {sectionIndex}</button>
  <button disabled={disabled} onClick={onDelete}>Delete {sectionIndex}</button>
  <button disabled={disabled} onClick={() => onConfirmMerge("merge with next section", () => onMerge("next"))}>Merge same {sectionIndex}</button>
  <button disabled={disabled} onClick={() => onConfirmMerge("merge with next page", () => onMergeCrossPage("next"))}>Merge cross {sectionIndex}</button>
</> }))
import { SectioningPageDetail } from "./SectioningPageDetail"
const section = (id: string, text: string, pageNumber = 1): PageSectioningSection => ({ sectionId: id, sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber, isPruned: false, nodes: [{ nodeId: `${id}_text`, role: "text", text, isPruned: false }] })
const source = (): PageDetail => ({ pageId: "p1", pageNumber: 1, versions: { imageClassification: null, imageCropping: null, imageCaptioning: null, sectioning: 3, rendering: 4 }, sectioningTree: { reasoning: "fixture", sections: [section("p1_s1", "Saved first"), section("p1_s2", "Saved second")] }, rendering: { sections: [0, 1].map(index => ({ sectionId: `p1_s${index + 1}`, sectionIndex: index, sectionType: "text", reasoning: "saved", html: `<section data-section-id="p1_s${index + 1}">Retained</section>` })) } } as PageDetail)
const neighbor = (): PageDetail => ({ ...source(), pageId: "p2", pageNumber: 2, versions: { ...source().versions, sectioning: 5, rendering: 6 }, sectioningTree: { reasoning: "neighbor", sections: [section("p2_s1", "Saved neighbor", 2)] }, rendering: { sections: [{ sectionId: "p2_s1", sectionIndex: 0, sectionType: "text", reasoning: "neighbor", html: '<section data-section-id="p2_s1">Neighbor</section>' }] } } as PageDetail)
const protection = (): StoryboardProtectionSnapshot => ({ targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "a".repeat(64), configurationReceipt: "b".repeat(64), pages: [source(), neighbor()].map(page => ({ pageId: page.pageId, pageNumber: page.pageNumber, exists: true, classification: "manual", sourceVersion: page.versions.sectioning!, renderingVersion: page.versions.rendering!, treeVersion: 0, activityVersion: 0, sectionIds: page.sectioningTree!.sections.map(s => s.sectionId), receipt: "c".repeat(64), contentReceipt: "d".repeat(64) })), workCount: 0 })
let client: QueryClient
beforeEach(() => {
  vi.clearAllMocks(); state.dirty = false
  header = document.createElement("div"); document.body.append(header)
  state.clone.mockResolvedValue({ version: 4 }); state.remove.mockResolvedValue({ version: 4 }); state.split.mockResolvedValue({ version: 4 }); state.save.mockResolvedValue({ version: 4 })
  state.status.mockResolvedValue({ storyboardProtection: protection() }); state.page.mockResolvedValue(neighbor())
  state.merge.mockResolvedValue({ mergedSectionIndex: 0, sectioningVersion: 4, renderingVersion: 5, continuations: [] })
  state.cross.mockResolvedValue({ sourcePageId: "p1", targetPageId: "p2", targetSectionIndex: 0, sourceSectioningVersion: 4, targetSectioningVersion: 6, sourceRenderingVersion: 5, targetRenderingVersion: 7, continuations: [] })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})
afterEach(() => { cleanup(); client.clear(); header.remove() })
function mount(initialPage = source()) {
  const tree = (book = "book", page = initialPage) => <QueryClientProvider client={client}><SectioningPageDetail bookLabel={book} pageId={page.pageId} page={page} hasNextPage navigationExtra={null} navigationArrows={null} /></QueryClientProvider>
  const view = render(tree())
  return (book = "book", page = source()) => view.rerender(tree(book, page))
}
const start = (cross: boolean) => fireEvent.click(screen.getByRole("button", { name: cross ? "Merge cross 0" : "Merge same 0" }))
const submit = async () => fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Continue" }))
const edit = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "Text p1_s1" }), { target: { value } })
function deferred<T>() { let resolve!: (value: T) => void, reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
it.each([false, true])("sends exact original Sectioning merge consent through one confirmation and no render; cross=%s", async cross => {
  const invalidations = vi.spyOn(client, "invalidateQueries")
  mount(); start(cross)
  const dialog = await screen.findByRole("dialog")
  expect(screen.getAllByRole("dialog")).toHaveLength(1)
  expect(dialog.textContent).toContain(cross ? "Page 1 has manual edits. They will be lost." : "Page 1 has manual edits. Edits in the sections being merged will be lost.")
  expect(state.status).toHaveBeenCalledWith("book", expect.any(AbortSignal), true)
  expect(state.merge).not.toHaveBeenCalled(); expect(state.cross).not.toHaveBeenCalled()
  await submit()
  const consent = { action: "merge", inputReceipt: protection().inputReceipt, pages: cross ? protection().pages : [protection().pages[0]], sectionIds: cross ? ["p1_s1", "p2_s1"] : ["p1_s1", "p1_s2"] }
  await waitFor(() => expect(cross ? state.cross : state.merge).toHaveBeenCalledTimes(1))
  if (cross) expect(state.cross).toHaveBeenCalledWith("book", "p1", 0, "next", 3, 5, consent)
  else expect(state.merge).toHaveBeenCalledWith("book", "p1", 0, "next", false, 3, consent)
  await waitFor(() => expect(state.invalidate).toHaveBeenCalledWith(client, "book"))
  const keys = invalidations.mock.calls.map(([options]) => options?.queryKey)
  expect(keys).toContainEqual(["books", "book", "pages", "p1"])
  expect(keys).toContainEqual(["editable-activities", "book", "p1"])
  expect(keys).toContainEqual(["books", "book", "pages"])
  if (cross) { expect(keys).toContainEqual(["books", "book", "pages", "p2"]); expect(keys).toContainEqual(["editable-activities", "book", "p2"]) }
  expect(state.render).not.toHaveBeenCalled()
})
it.each([false, true])("cancels the sole confirmation without a mutation; cross=%s", async cross => {
  mount(); start(cross)
  const dialog = await screen.findByRole("dialog")
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
  expect(state.merge).not.toHaveBeenCalled(); expect(state.cross).not.toHaveBeenCalled(); expect(state.render).not.toHaveBeenCalled()
})
it.each([false, true])("shows a current preparation refusal without a merge; cross=%s", async cross => {
  state.status.mockRejectedValue(new Error("STORYBOARD_INPUT_CHANGED: changed"))
  mount(); start(cross)
  await screen.findByText("STORYBOARD_INPUT_CHANGED: changed")
  expect(screen.queryByRole("dialog")).toBeNull(); expect(state.merge).not.toHaveBeenCalled(); expect(state.cross).not.toHaveBeenCalled()
})
it("refuses mismatched displayed source versions without using fresh status as replacement authority", async () => {
  const stateNow = protection(); stateNow.pages[0].sourceVersion = 4; state.status.mockResolvedValue({ storyboardProtection: stateNow })
  mount(); start(false)
  await screen.findByText("Saved content could not be verified. Try again.")
  expect(state.merge).not.toHaveBeenCalled(); expect(screen.queryByRole("dialog")).toBeNull()
})
it.each([false, true])("preserves a newer source draft made while merge preparation is pending; cross=%s", async cross => {
  const pending = deferred<unknown>()
  if (cross) state.page.mockReturnValue(pending.promise)
  else state.status.mockReturnValue(pending.promise)
  mount(); start(cross)
  await waitFor(() => expect(cross ? state.page : state.status).toHaveBeenCalledTimes(1))
  edit("New draft during preparation")
  await act(async () => pending.resolve(cross ? neighbor() : { storyboardProtection: protection() }))
  expect((screen.getByRole("textbox", { name: "Text p1_s1" }) as HTMLTextAreaElement).value).toBe("New draft during preparation")
  expect(state.dirty).toBe(true); expect(screen.queryByRole("dialog")).toBeNull()
  expect(state.merge).not.toHaveBeenCalled(); expect(state.cross).not.toHaveBeenCalled()
})
it.each([[false, "accepted"], [true, "accepted"], [false, "refused"], [true, "refused"]] as const)("retains a successor draft after pending merge; cross=%s, outcome=%s", async (cross, outcome) => {
  const pending = deferred<unknown>(); (cross ? state.cross : state.merge).mockReturnValue(pending.promise)
  mount(); start(cross); await submit()
  await waitFor(() => expect(cross ? state.cross : state.merge).toHaveBeenCalledTimes(1))
  // A retained editor event may arrive after submit but before the disabled UI commits.
  act(() => state.edit!({ ...source().sectioningTree!.sections[0], nodes: [{ ...source().sectioningTree!.sections[0].nodes[0], text: "Successor accepted-operation draft" }] }))
  await act(async () => outcome === "accepted" ? pending.resolve(cross ? { targetPageId: "p2" } : {}) : pending.reject(new Error("Obsolete mutation failure")))
  if (outcome === "accepted") await waitFor(() => expect(state.invalidate).toHaveBeenCalled())
  expect(screen.queryByText("Obsolete mutation failure")).toBeNull()
  expect((screen.getByRole("textbox", { name: "Text p1_s1" }) as HTMLTextAreaElement).value).toBe("Successor accepted-operation draft")
  expect(state.dirty).toBe(true); expect(state.render).not.toHaveBeenCalled()
})
it("does not apply an accepted old response to a reopened book A-B-A editor", async () => {
  const pending = deferred<unknown>(); state.merge.mockReturnValue(pending.promise)
  const show = mount(); start(false); await submit()
  await waitFor(() => expect(state.merge).toHaveBeenCalledTimes(1))
  show("other"); show("book")
  edit("Reopened draft")
  await act(async () => pending.resolve({}))
  expect((screen.getByRole("textbox", { name: "Text p1_s1" }) as HTMLTextAreaElement).value).toBe("Reopened draft")
  expect(state.dirty).toBe(true)
})
it("does not submit dirty source and still reports a current mutation failure", async () => {
  mount(); edit("Existing unsaved draft"); start(false)
  expect(state.status).not.toHaveBeenCalled(); expect(state.merge).not.toHaveBeenCalled()
  cleanup(); state.dirty = false; state.merge.mockRejectedValue(new Error("Current merge failed"))
  mount(); start(false); await submit()
  await screen.findByText("Current merge failed")
  expect(state.render).not.toHaveBeenCalled()
})
it("does not confirm a preparation after the displayed source version changes", async () => {
  const pending = deferred<unknown>(); state.status.mockReturnValue(pending.promise)
  const show = mount(); start(false)
  await waitFor(() => expect(state.status).toHaveBeenCalledTimes(1))
  show("book", { ...source(), versions: { ...source().versions, sectioning: 4, rendering: 4 } })
  await act(async () => pending.resolve({ storyboardProtection: protection() }))
  expect(screen.queryByRole("dialog")).toBeNull(); expect(state.merge).not.toHaveBeenCalled()
})
it.each([false, true])("does not execute a confirmation overtaken by a queued source edit; cross=%s", async cross => {
  mount(); start(cross)
  await screen.findByRole("dialog")
  // A source event queued before the modal became active must still retain ownership.
  act(() => state.edit!({ ...source().sectioningTree!.sections[0], nodes: [{ ...source().sectioningTree!.sections[0].nodes[0], text: "Draft after confirmation opened" }] }))
  await submit()
  expect(state.merge).not.toHaveBeenCalled(); expect(state.cross).not.toHaveBeenCalled()
  expect((screen.getByRole("textbox", { name: "Text p1_s1" }) as HTMLTextAreaElement).value).toBe("Draft after confirmation opened")
  expect(state.dirty).toBe(true)
})
it.each([["Duplicate", false], ["Duplicate", true], ["Delete", false], ["Delete", true], ["Split", false], ["Split", true]] as const)("does not replace or reopen a newer %s confirmation after late merge preparation; cancelled=%s", async (action, cancelled) => {
  const pending = deferred<unknown>(); state.status.mockReturnValue(pending.promise)
  const page = source()
  page.sectioningTree!.sections[0].nodes.push({ ...page.sectioningTree!.sections[0].nodes[0], nodeId: "p1_second_text", text: "Second split node" })
  mount(page); start(false)
  await waitFor(() => expect(state.status).toHaveBeenCalledTimes(1))
  fireEvent.click(screen.getByRole("button", { name: action === "Split" ? "Split p1_s1" : `${action} 0` }))
  const title = `${action} section`
  const successor = await screen.findByRole("dialog", { name: title })
  if (cancelled) fireEvent.click(within(successor).getByRole("button", { name: "Cancel" }))
  await act(async () => pending.resolve({ storyboardProtection: protection() }))
  if (cancelled) expect(screen.queryByRole("dialog")).toBeNull()
  else {
    const stillSuccessor = screen.getByRole("dialog", { name: title })
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    fireEvent.click(within(stillSuccessor).getByRole("button", { name: action }))
    await waitFor(() => expect(action === "Duplicate" ? state.clone : action === "Delete" ? state.remove : state.split).toHaveBeenCalledTimes(1))
  }
  expect(state.merge).not.toHaveBeenCalled(); expect(state.cross).not.toHaveBeenCalled(); expect(state.render).not.toHaveBeenCalled()
})
it("does not reopen merge approval after a newer Save confirmation is cancelled and its draft discarded", async () => {
  const pending = deferred<unknown>(); state.status.mockReturnValue(pending.promise)
  mount(); start(false)
  await waitFor(() => expect(state.status).toHaveBeenCalledTimes(1))
  edit("New source change")
  act(() => state.saveAction?.())
  const successor = await screen.findByRole("dialog", { name: "Save section changes?" })
  fireEvent.click(within(successor).getByRole("button", { name: "Cancel" }))
  act(() => state.discardAction?.())
  expect(state.dirty).toBe(false)
  await act(async () => pending.resolve({ storyboardProtection: protection() }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(state.save).not.toHaveBeenCalled(); expect(state.merge).not.toHaveBeenCalled()
})
it.each([false, true])("obsolete merge read failure does not overwrite a newer Duplicate action; cancelled=%s", async cancelled => {
  const pending = deferred<unknown>(); state.status.mockReturnValue(pending.promise)
  mount(); start(false)
  await waitFor(() => expect(state.status).toHaveBeenCalledTimes(1))
  fireEvent.click(screen.getByRole("button", { name: "Duplicate 0" }))
  const successor = await screen.findByRole("dialog", { name: "Duplicate section" })
  if (cancelled) fireEvent.click(within(successor).getByRole("button", { name: "Cancel" }))
  await act(async () => pending.reject(new Error("Obsolete Sectioning merge read failed")))
  expect(screen.queryByText("Obsolete Sectioning merge read failed")).toBeNull()
  if (!cancelled) expect(screen.getByRole("dialog", { name: "Duplicate section" })).toBeTruthy()
  expect(state.merge).not.toHaveBeenCalled(); expect(state.clone).not.toHaveBeenCalled()
})
