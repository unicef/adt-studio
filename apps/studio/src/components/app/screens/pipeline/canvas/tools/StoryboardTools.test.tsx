// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { AddImageWindowProps } from "./AddImageWindow"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"

const state = vi.hoisted(() => ({ editing: {} as Record<string, unknown>, prepareMerge: null as unknown as ReturnType<typeof vi.fn>, renderType: "llm", canRender: true, answer: undefined as string | null | undefined, api: {} as Record<string, ReturnType<typeof vi.fn>> }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: () => "" }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: () => Promise.resolve() }) }))
vi.mock("../editing/CanvasEditing", () => ({ useCanvasEditing: () => state.editing }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({}), useBookAgentAvailability: () => true, useBookStructuredTextAvailability: () => state.canRender }))
vi.mock("@/hooks/use-book-tasks", () => ({ useBookTasks: () => ({ tasks: [] }), bookTasksKey: () => [] }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => ({ data: { merged: { default_render_strategy: "own", render_strategies: { own: { render_type: state.renderType } } } } }) }))
vi.mock("@/components/pipeline/stages/storyboard/components/GenerateActivityDialog", () => ({ GenerateActivityDialog: () => null }))
vi.mock("./AddImageWindow", () => ({
  AddImageWindow: ({ onPick, onUpload, excludeImageIds }: AddImageWindowProps) => (
    <div role="dialog">
      {[...excludeImageIds].join()}
      <button onClick={() => onPick([{ imageId: "im2", width: 4, height: 3 }, { imageId: "im3" }])}>pick</button>
      <button onClick={() => void onUpload(new File([], "a.png")).then((reason) => (state.answer = reason))}>upload</button>
    </div>
  ),
}))
vi.mock("./showInFrame", () => ({ showInFrame: () => () => {} }))
vi.mock("@/hooks/use-pages", () => ({ usePage: () => ({ data: { versions: { sectioning: 7 } } }) }))
vi.mock("@/hooks/use-storyboard-merge-consent", () => ({ useStoryboardMergeConsent: () => state.prepareMerge }))
vi.mock("@/hooks/use-page-mutations", () => ({ invalidateStoryboardDependents: () => {} }))
vi.mock("@/api/client", () => ({ api: state.api }))
const { StoryboardToolsProvider, useStoryboardTools } = await import("./StoryboardToolsContext")
const { StoryboardTools } = await import("./StoryboardTools")

const agreedTo = (more = {}) => ({ consent: { action: "merge", pages: [{ pageId: "pg002", sourceVersion: 7, classification: "ai" }] }, targetLayout: "reflowable", targetBaseVersion: 4, warnings: [] as string[], ...more })

beforeEach(() => {
  state.editing = { keptPages: [], dirty: false, saving: false, sectionHtml: () => "<p/>", focusSection: vi.fn(), holdForRestore: vi.fn(() => true) }
  state.prepareMerge = vi.fn(async () => agreedTo())
  state.renderType = "llm"
  state.canRender = true
  for (const key of Object.keys(state.api)) delete state.api[key]
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(cleanup)

const Said = () => <p data-testid="said">{useStoryboardTools().error}</p>

const open = (page: Partial<PipelinePage> = {}, disabledReason: string | null = null, others: PipelinePage[] = []) => {
  const rebuild = Object.assign(vi.fn(), { send: vi.fn(async (): Promise<void> => {}) })
  const section = { sectionId: "s", sectionIndex: 0, sectionType: "text", isActivity: false, isPruned: false, textPreview: "" }
  const all = { pageId: "pg002", pageNumber: 2, hasRendering: true, isDiscarded: false, sections: [section], ...page } as PipelinePage
  render(
    <TooltipProvider>
      <StoryboardToolsProvider label="book" page={all} pages={[all, ...others]} storyboardRunning={false} rebuild={{ rebuild, send: rebuild.send, rebuilding: new Set(), canRebuild: !disabledReason, disabledReason }}>
        <StoryboardTools />
        <Said />
      </StoryboardToolsProvider>
    </TooltipProvider>,
  )
  fireEvent.keyDown(screen.getByRole("button", { name: "More storyboard tools" }), { key: "Enter" })
  return rebuild
}
const item = () => screen.getByRole("menuitem", { name: /Rebuild this page/ })

it("lists what exists, with Rebuild this page", () => {
  open()
  expect(screen.getAllByRole("menuitem").map((entry) => entry.querySelector("span span")?.textContent)).toEqual(["Rebuild this page…", "Rebuild this section…", "HTML source", "Duplicate", "Delete section…", "An image…", "An activity…"])
})

it("rebuilds the page with an optional instruction", () => {
  const rebuild = open()
  fireEvent.click(item())
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "  bigger picture " } })
  fireEvent.click(screen.getByRole("button", { name: "Rebuild page" }))
  expect(rebuild).toHaveBeenCalledWith(["pg002"], "bigger picture")
  expect(screen.queryByRole("dialog")).toBeNull()
})

it.each(["fixed_layout", "template"])("asks for no instruction where it would do nothing: %s", (renderType) => {
  state.renderType = renderType
  const rebuild = open()
  fireEvent.click(item())
  expect(screen.queryByRole("textbox")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Rebuild page" }))
  expect(rebuild).toHaveBeenCalledWith(["pg002"], undefined)
})

it.each<[string, Partial<PipelinePage>, string | null, boolean]>([
  ["Available once this page is built", { hasRendering: false }, null, false],
  ["It is left out of the book.", { isDiscarded: true }, null, false],
  ["Wait for the storyboard to finish building", {}, "Wait for the storyboard to finish building", false],
  ["Save or discard your changes first", {}, null, true],
  ["This page has a custom activity", { sections: [{ sectionId: "s", sectionIndex: 0, sectionType: "activity_custom", isActivity: true, isPruned: false, textPreview: "" }] }, null, false],
])("can't rebuild: %s", (reason, page, disabledReason, dirty) => {
  state.editing.dirty = dirty
  open(page, disabledReason)
  expect(item().getAttribute("aria-disabled")).toBe("true")
  expect(item().textContent).toContain(reason)
})

const part = (sectionIndex: number, sectionType = "text_only") => ({ sectionId: `s${sectionIndex}`, sectionIndex, sectionType, isActivity: sectionType.startsWith("activity_"), isPruned: false, textPreview: "" })
const pick = (name: string | RegExp) => fireEvent.click(screen.getByRole("menuitem", { name }))
const names = () => screen.getAllByRole("menuitem").map((entry) => entry.textContent)

it("merges with the section beside it, then rebuilds only what they became, as the server handed it back", async () => {
  state.editing.focusedSection = 1
  const continuations = [{ pageId: "pg002", origin: { kind: "merge-render", scope: "section" }, sectionIds: ["s1"] }]
  state.api.mergeSection = vi.fn(async () => ({ mergedSectionIndex: 1, continuations }))
  const agreed = agreedTo({ warnings: ["Page 2 has manual edits. Edits in the sections being merged will be lost."] })
  state.prepareMerge.mockResolvedValue(agreed)
  const rebuild = open({ sections: [part(0), part(1, "activity_matching"), part(2)] })
  pick("Merge with next")
  const said = (await screen.findByRole("dialog")).textContent
  expect(said).toContain("Merge section 2 with section 3?")
  expect(said).toContain("Page 2 has manual edits. Edits in the sections being merged will be lost.")
  expect(said).not.toContain("cannot be undone")
  expect(state.api.mergeSection).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Merge sections" }))
  await waitFor(() => expect(rebuild.send).toHaveBeenCalledWith(continuations, 1))
  expect(state.api.mergeSection).toHaveBeenCalledWith("book", "pg002", 1, "next", true, 7, agreed.consent)
  expect(state.editing.holdForRestore).toHaveBeenLastCalledWith(false)
})

it("at the edge of the page, joins the page beside it and rebuilds both", async () => {
  const continuations = ["pg002", "pg003"].map((pageId) => ({ pageId, origin: { kind: "merge-render", scope: "page" }, sectionIds: [] }))
  state.api.mergeSectionCrossPage = vi.fn(async () => ({ continuations }))
  const next = { pageId: "pg003", pageNumber: 3, hasRendering: true, sections: [part(0, "activity_custom_1")] } as unknown as PipelinePage
  const rebuild = open({ sections: [part(0)] }, null, [next])
  expect(names().some((name) => name?.includes("Merge with previous"))).toBe(false)
  pick(/Merge with first section of page 3/)
  fireEvent.click(await screen.findByRole("button", { name: "Merge sections" }))
  await waitFor(() => expect(rebuild.send).toHaveBeenCalledWith(continuations, undefined))
  expect(state.api.mergeSectionCrossPage).toHaveBeenCalledWith("book", "pg002", 0, "next", 7, 4, expect.objectContaining({ action: "merge" }))
})

it("offers nothing that changes the sections of a page drawn from the PDF, only its rebuild", () => {
  state.editing.drawnFromPdf = true
  open({ sections: [part(0)] })
  expect(item().getAttribute("aria-disabled")).toBeNull()
  for (const name of [/Rebuild this section/, /^Duplicate/, /Delete section/, /An image/]) expect(screen.getByRole("menuitem", { name }).getAttribute("aria-disabled")).toBe("true")
  expect(screen.getByText(/uses a fixed layout drawn from the PDF/)).toBeTruthy()
})

it("doesn't join a section to a page drawn from the PDF", () => {
  const next = { pageId: "pg003", pageNumber: 3, hasRendering: true, sections: [part(0)], renderOwners: { status: "positioned", version: 1, sections: [part(0)] } } as unknown as PipelinePage
  open({ sections: [part(0)] }, null, [next])
  const join = screen.getByRole("menuitem", { name: /Merge with first section of page 3/ })
  expect(join.getAttribute("aria-disabled")).toBe("true")
  expect(join.textContent).toContain("Page 3 is drawn from the PDF")
})

it("says the merge was saved when only its rebuild couldn't start", async () => {
  state.api.mergeSection = vi.fn(async () => ({ mergedSectionIndex: 0, continuations: [{ pageId: "pg002" }] }))
  const rebuild = open({ sections: [part(0), part(1)] })
  rebuild.send.mockRejectedValueOnce(new Error("no"))
  pick("Merge with next")
  fireEvent.click(await screen.findByRole("button", { name: "Merge sections" }))
  await waitFor(() => expect(screen.getByTestId("said").textContent).toMatch(/^The merge was saved, but rendering could not start/))
})

it.each([["a fixed layout", "text_only", "fixed"], ["a custom activity", "activity_custom_1", "reflowable"]])("joins %s without rebuilding it", async (_what, type, targetLayout) => {
  state.prepareMerge.mockResolvedValue(agreedTo({ targetLayout }))
  state.api.mergeSection = vi.fn(async () => ({ mergedSectionIndex: 0, continuations: [{ pageId: "pg002" }] }))
  const rebuild = open({ sections: [part(0), part(1, type)] })
  pick("Merge with next")
  expect((await screen.findByRole("dialog")).textContent).toContain("with both contents as they are")
  fireEvent.click(screen.getByRole("button", { name: "Merge sections" }))
  await waitFor(() => expect(state.editing.focusSection).toHaveBeenCalledWith(0))
  expect(state.api.mergeSection).toHaveBeenCalledWith("book", "pg002", 0, "next", false, 7, expect.anything())
  expect(rebuild.send).not.toHaveBeenCalled()
})

it("asks nothing when what is saved can't be read, and says so", async () => {
  state.prepareMerge.mockRejectedValueOnce(new Error("x"))
  open({ sections: [part(0), part(1)] })
  pick("Merge with next")
  await waitFor(() => expect(screen.getByTestId("said").textContent).toBe("Saved content could not be verified. Try again."))
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("doesn't join a page that keeps changes that couldn't be saved, and says why", () => {
  state.editing.keptPages = [{ pageId: "pg003", pageNumber: 3 }]
  const next = { pageId: "pg003", pageNumber: 3, hasRendering: true, sections: [part(0)] } as unknown as PipelinePage
  open({ sections: [part(0), part(1)] }, null, [next])
  expect(screen.getByRole("menuitem", { name: "Merge with next" }).getAttribute("aria-disabled")).toBeNull()
  cleanup()
  open({ sections: [part(0)] }, null, [next])
  const merge = screen.getByRole("menuitem", { name: /Merge with first section of page 3/ })
  expect(merge.getAttribute("aria-disabled")).toBe("true")
  expect(merge.textContent).toContain("Page 3 has changes that couldn't be saved. Open it to save or discard them first.")
  fireEvent.click(merge)
  expect(screen.queryByRole("dialog")).toBeNull()
  // This page's own actions go on.
  expect(screen.getByRole("menuitem", { name: "Duplicate" }).getAttribute("aria-disabled")).toBeNull()
})

it("says when joined content leaves the book, comes back, or leaves its page empty", async () => {
  const out = (index: number) => ({ ...part(index), isPruned: true })
  const asked = async (sections: ReturnType<typeof part>[], choice: string | RegExp, next?: Partial<PipelinePage>) => {
    open({ sections }, null, next ? [{ pageId: "pg003", pageNumber: 3, hasRendering: true, ...next } as PipelinePage] : [])
    pick(choice)
    const said = (await screen.findByRole("dialog")).textContent ?? ""
    cleanup()
    return said
  }
  expect(await asked([part(0), out(1)], "Merge with next")).toContain("Section 2 is left out of the book. In section 1, its content goes back in.")
  state.editing.focusedSection = 1
  expect(await asked([out(0), part(1)], "Merge with previous")).toContain("Section 1 is left out of the book, so the content of section 2 leaves the book too.")
  expect(await asked([part(0), part(1)], "Merge with previous")).not.toContain("left out")
  state.editing.focusedSection = 0
  const onto = await asked([part(0)], /first section of page 3/, { isDiscarded: true, sections: [out(0)] })
  expect(onto).toContain("That section of page 3 is left out of the book, so this section's content leaves the book too.")
  expect(onto).toContain("Page 2 has nothing else in the book")
})

it("without an AI provider a merge writes and starts nothing", async () => {
  state.canRender = false
  state.api.mergeSection = vi.fn(async () => ({ mergedSectionIndex: 0, continuations: [{ pageId: "pg002" }] }))
  const rebuild = open({ sections: [part(0), part(1)] })
  pick("Merge with next")
  fireEvent.click(await screen.findByRole("button", { name: "Merge sections" }))
  await waitFor(() => expect(state.editing.focusSection).toHaveBeenCalledWith(0))
  expect(state.api.mergeSection).toHaveBeenCalledWith("book", "pg002", 0, "next", false, 7, expect.anything())
  expect(rebuild.send).not.toHaveBeenCalled()
})

it("deletes only after the question, and duplicates at once", async () => {
  state.api.deleteSection = vi.fn(async () => ({ remainingSections: 1 }))
  state.editing.focusedSection = 1
  open({ sections: [part(0), part(1)] })
  pick("Delete section…")
  fireEvent.click(screen.getByRole("button", { name: "Delete" }))
  await waitFor(() => expect(state.editing.focusSection).toHaveBeenCalledWith(0))
  expect(state.api.deleteSection).toHaveBeenCalledWith("book", "pg002", 1, 7)
  cleanup()
  state.api.cloneSection = vi.fn(async () => ({ clonedSectionIndex: 2 }))
  open({ sections: [part(0), part(1)] })
  pick("Duplicate")
  await waitFor(() => expect(state.editing.focusSection).toHaveBeenCalledWith(2))
})

it("merge, duplicate and delete wait for unsaved changes, and say why once", () => {
  state.editing.dirty = true
  open({ sections: [part(0), part(1)] })
  for (const name of ["Merge with next", "Duplicate", "Delete section…"]) expect(screen.getByRole("menuitem", { name }).getAttribute("aria-disabled")).toBe("true")
})

const tree = () => ({ sections: [{ sectionType: "text_only", nodes: [{ nodeId: "im1", role: "image", isPruned: false }] }] })
const withPage = () => {
  let sections: unknown = tree()
  Object.assign(state.editing, {
    sectionTree: tree(),
    sectionHtml: () => '<section><p>a</p></section>',
    updateSectioning: vi.fn((updater: (value: unknown) => unknown) => (sections = updater(sections))),
    recordEdit: vi.fn(),
    select: vi.fn(),
  })
  return () => (sections as ReturnType<typeof tree>).sections[0].nodes.map((node) => node.nodeId)
}

it("puts the picked images at the end of the section, as unsaved changes, and picks the first", () => {
  const nodes = withPage()
  open()
  pick(/An image/)
  expect(screen.getByRole("dialog").textContent).toContain("im1")
  fireEvent.click(screen.getByRole("button", { name: "pick" }))
  expect(nodes()).toEqual(["im1", "im2", "im3"])
  expect(state.editing.recordEdit).toHaveBeenCalledOnce()
  expect(state.editing.recordEdit).toHaveBeenCalledWith(
    0,
    '<section><p>a</p><img data-id="im2" src="/api/books/book/images/im2" width="4" height="3" alt="im2" class="w-full" /><img data-id="im3" src="/api/books/book/images/im3" alt="im3" class="w-full" /></section>',
    { reload: true },
  )
  expect(state.editing.select).toHaveBeenCalledWith({ sectionIndex: 0, dataId: "im2", tagName: "img" })
})

it("an upload that fails says why and changes nothing", async () => {
  withPage()
  state.answer = undefined
  state.api.uploadNewImage = vi.fn(async () => Promise.reject(new Error("no")))
  open()
  pick(/An image/)
  fireEvent.click(screen.getByRole("button", { name: "upload" }))
  await waitFor(() => expect(state.answer).toBe("Image upload failed"))
  expect(state.editing.recordEdit).not.toHaveBeenCalled()
})

it("adds an image beside other unsaved changes, but not to a section that isn't built", () => {
  withPage()
  state.editing.dirty = true
  open()
  expect(screen.getByRole("menuitem", { name: /An image/ }).getAttribute("aria-disabled")).toBeNull()
  cleanup()
  state.editing.sectionHtml = () => undefined
  open()
  expect(screen.getByRole("menuitem", { name: /An image/ }).textContent).toContain("This section has no rendered HTML yet")
})
