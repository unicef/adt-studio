// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"

const state = vi.hoisted(() => ({ editing: {} as Record<string, unknown>, renderType: "llm" }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: () => "" }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: () => {} }) }))
vi.mock("../editing/CanvasEditing", () => ({ useCanvasEditing: () => state.editing }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({}), useBookAgentAvailability: () => true }))
vi.mock("@/hooks/use-book-tasks", () => ({ useBookTasks: () => ({ tasks: [] }), bookTasksKey: () => [] }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => ({ data: { merged: { default_render_strategy: "own", render_strategies: { own: { render_type: state.renderType } } } } }) }))
vi.mock("@/components/pipeline/stages/storyboard/components/GenerateActivityDialog", () => ({ GenerateActivityDialog: () => null }))
const { StoryboardToolsProvider } = await import("./StoryboardToolsContext")
const { StoryboardTools } = await import("./StoryboardTools")

beforeEach(() => {
  state.editing = { dirty: false, saving: false, sectionHtml: () => "<p/>", focusSection: () => {} }
  state.renderType = "llm"
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(cleanup)

const open = (page: Partial<PipelinePage> = {}, disabledReason: string | null = null) => {
  const rebuild = vi.fn()
  const section = { sectionId: "s", sectionIndex: 0, sectionType: "text", isActivity: false, isPruned: false, textPreview: "" }
  const all = { pageId: "pg002", pageNumber: 2, hasRendering: true, isDiscarded: false, sections: [section], ...page } as PipelinePage
  render(
    <TooltipProvider>
      <StoryboardToolsProvider label="book" page={all} storyboardRunning={false} rebuild={{ rebuild, rebuilding: new Set(), canRebuild: !disabledReason, disabledReason }}>
        <StoryboardTools />
      </StoryboardToolsProvider>
    </TooltipProvider>,
  )
  fireEvent.keyDown(screen.getByRole("button", { name: "More storyboard tools" }), { key: "Enter" })
  return rebuild
}
const item = () => screen.getByRole("menuitem", { name: /Rebuild this page/ })

it("lists what exists, with Rebuild this page", () => {
  open()
  expect(screen.getAllByRole("menuitem").map((entry) => entry.querySelector("span span")?.textContent)).toEqual(["HTML source", "Rebuild this page…", "Generate an activity…"])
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
