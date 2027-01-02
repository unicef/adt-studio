// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { i18n } from "@lingui/core"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ editing: {} as Record<string, unknown>, tools: {} as Record<string, unknown>, session: null as unknown, page: {} as unknown }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: strings }, ...values) }),
}))
vi.mock("@/components/app/screens/pipeline/canvas/editing/CanvasEditing", () => ({ useCanvasEditing: () => state.editing }))
vi.mock("@/components/app/screens/pipeline/canvas/tools/StoryboardToolsContext", () => ({ useStoryboardTools: () => state.tools }))
vi.mock("@/components/app/screens/pipeline/canvas/activity/ActivitySession", () => ({ useActivitySession: () => state.session }))
vi.mock("./activity/ActivityPanel", () => ({ EDIT_ACTIVITY_ID: "edit-activity" }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => ({ data: undefined }) }))
vi.mock("@/hooks/use-pages", () => ({ usePage: () => ({ data: state.page }) }))
const openStep = vi.hoisted(() => vi.fn())
vi.mock("@/components/app/screens/pipeline/shared/usePipelineNavigation", () => ({ usePipelineNavigation: () => ({ openStep }) }))
const { SectionPanel, typeGroups } = await import("./SectionPanel")

i18n.loadAndActivate({ locale: "en", messages: {} })

const tree = (type: string) => ({ sections: [{ sectionType: type, backgroundColor: "#ffffff", textColor: "#111827", nodes: [] }] })
const setup = (saved: string, now: string, built: string) => {
  const current = { sectionId: "s0", sectionIndex: 0, sectionType: saved, isActivity: false, isPruned: false, textPreview: "" }
  state.page = { sectioningTree: tree(saved), rendering: { sections: [{ sectionIndex: 0, sectionType: built, html: "<p/>" }] } }
  state.editing = { enabled: true, sectionTree: tree(now), lockReason: null, saving: false }
  state.tools = { page: { pageId: "pg1" }, current, sections: [current], sectionRebuildBlocked: null, sectionRebuildOpen: false, sectionTakesInstruction: true, openSectionRebuild: vi.fn(), closeSectionRebuild: vi.fn(), rebuildSection: vi.fn(), view: vi.fn() }
}
const show = () => render(<SectionPanel label="book" fallback={<p>empty</p>} />)
beforeEach(() => setup("text_only", "text_only", "text_only"))
afterEach(cleanup)

it("says the page shows the old type until the section is rebuilt", () => {
  show()
  expect(screen.queryByText(/still shows the old type/)).toBeNull()
  cleanup()
  setup("text_only", "boxed_text", "text_only")
  show()
  expect(screen.getByText(/Save, then rebuild this section/)).toBeTruthy()
  cleanup()
  setup("boxed_text", "boxed_text", "text_only")
  show()
  expect(screen.getByText(/old type. Rebuild this section to see/)).toBeTruthy()
  cleanup()
  setup("text_only", "text_only", "fixed-layout-page")
  show()
  expect(screen.queryByText(/still shows the old type/)).toBeNull()
})

it("sends a page drawn from the PDF to Sectioning for its sections", () => {
  state.editing = { ...state.editing, sectionTree: null, drawnFromPdf: true }
  show()
  expect(screen.queryByText("Type")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: /in Sectioning/ }))
  expect(openStep).toHaveBeenCalledWith("sectioning")
})

it("rebuilds the section with what was typed", () => {
  state.tools.sectionRebuildOpen = true
  show()
  fireEvent.change(screen.getByRole("textbox"), { target: { value: " more room " } })
  fireEvent.click(screen.getByRole("button", { name: "Rebuild" }))
  expect(state.tools.rebuildSection).toHaveBeenCalledWith("more room")
})

it("shows the empty panel on a page with no section", () => {
  state.tools.current = null
  show()
  expect(screen.getByText("empty")).toBeTruthy()
})

it("offers the book's types, without the ones turned off, and always the current one", () => {
  const groups = typeGroups({ text_only: "", boxed_text: "", activity_matching: "", activity_new: "", own_kind: "" }, ["boxed_text"], "credits")
  expect(groups).toEqual([
    { id: "content", types: ["text_only"] },
    { id: "activities", types: ["activity_matching", "activity_new"] },
    { id: "structure", types: ["credits"] },
    { id: "other", types: ["own_kind"] },
  ])
})

it("opens an activity to change or to try it, unless another one has unsaved steps", () => {
  const show2 = vi.fn()
  state.session = { draft: null, show: show2 }
  show()
  expect(screen.queryByText("This section is an activity")).toBeNull()
  cleanup()
  setup("activity_matching", "activity_matching", "activity_matching")
  show()
  fireEvent.click(screen.getByRole("button", { name: "Edit activity" }))
  fireEvent.click(screen.getByRole("button", { name: "Try it" }))
  expect(show2.mock.calls).toEqual([[0, "edit"], [0, "try"]])
  cleanup()
  state.session = { draft: { sectionIndex: 1 }, show: show2 }
  show()
  expect((screen.getByRole("button", { name: "Edit activity" }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText(/activity in section 2 first/)).toBeTruthy()
  state.session = null
})

it("says why the AI built the section this way, and folds it", () => {
  show()
  expect(screen.queryByText("Why the AI built it this way")).toBeNull()
  cleanup()
  ;(state.page as { rendering: { sections: Record<string, unknown>[] } }).rendering.sections[0].reasoning = "One question with six boxes."
  show()
  const fold = screen.getByRole("button", { name: "Why the AI built it this way" })
  expect(screen.getByText("One question with six boxes.").closest("[hidden]")).toBeNull()
  fireEvent.click(fold)
  expect(fold.getAttribute("aria-expanded")).toBe("false")
  expect(screen.getByText("One question with six boxes.").closest("[hidden]")).toBeTruthy()
})
