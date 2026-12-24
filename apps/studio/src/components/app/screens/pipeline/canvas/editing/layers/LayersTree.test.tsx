// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { PageSummarySection } from "@/api/client"

const state = vi.hoisted(() => ({ editing: {} as Record<string, unknown>, page: {} as Record<string, unknown> }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: () => "" }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => children,
  useLingui: () => ({ t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: parts }, ...values), i18n: { _: (message: { id: string }) => message.id } }),
}))
vi.mock("@/hooks/use-pages", () => ({ usePage: () => ({ data: state.page }) }))
vi.mock("../CanvasEditing", () => ({ useCanvasEditing: () => state.editing }))
vi.mock("./AddElementsPanel", () => ({ AddElementsPanel: () => null }))
const { LayersTree } = await import("./LayersTree")

const hideLeaves = vi.fn()
const togglePruned = vi.fn()
const leaf = (nodeId: string, isPruned: boolean) => ({ nodeId, role: "paragraph", text: nodeId, isPruned })
const show = (more: Record<string, unknown> = {}) => {
  state.page = { rendering: { sections: [{ sectionIndex: 0, html: '<div><p data-id="a">One</p><p data-id="b">Two</p><p data-id="extra">Not in the sections</p></div>' }] } }
  state.editing = { selection: null, select: vi.fn(), locked: false, saving: false, hideLeaves, togglePruned, sectionTree: { sections: [{ isPruned: false, nodes: [leaf("a", false), leaf("b", true)] }] }, ...more }
  render(<LayersTree label="raven" pageId="pg1" sections={[{ sectionId: "s", sectionIndex: 0, sectionType: "content", isPruned: false } as PageSummarySection]} />)
}
const eye = (text: string) => within(screen.getByText(text).closest("li")!).queryByRole("button", { name: /(Hide|Show) layer/ })

beforeEach(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it("hides and shows the piece itself, not only its row", () => {
  show()
  fireEvent.click(eye("One")!)
  expect(hideLeaves).toHaveBeenLastCalledWith(0, new Set(["a"]), true)
  expect(eye("Two")!.getAttribute("aria-label")).toBe("Show layer")
  fireEvent.click(eye("Two")!)
  expect(hideLeaves).toHaveBeenLastCalledWith(0, new Set(["b"]), false)
})

it("hides the whole section from its own row", () => {
  show()
  fireEvent.click(screen.getAllByRole("button", { name: "Hide layer" })[0])
  expect(togglePruned).toHaveBeenCalledWith(0)
  expect(hideLeaves).not.toHaveBeenCalled()
})

it("has no eye for what the sections don't hold, and waits while the page is written", () => {
  show({ locked: true })
  expect(eye("Not in the sections")).toBeNull()
  expect((eye("One") as HTMLButtonElement).disabled).toBe(true)
})

it("lets the keyboard reach the eye of the row it is on", () => {
  show()
  const row = screen.getByText("One").closest("li")!
  expect(eye("One")!.tabIndex).toBe(-1)
  fireEvent.focus(row)
  expect(eye("One")!.tabIndex).toBe(0)
  fireEvent.keyDown(eye("One")!, { key: "Enter" })
  expect((state.editing.select as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled()
  fireEvent.blur(row, { relatedTarget: document.body })
  expect(eye("One")!.tabIndex).toBe(-1)
})
