// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"

const state = vi.hoisted(() => ({ editing: {} as Record<string, unknown> }))
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: parts }, ...values) }) }))
vi.mock("./editing/CanvasEditing", () => ({ useCanvasEditing: () => state.editing }))
vi.mock("@/hooks/use-pages", () => ({ usePage: () => ({ data: undefined }) }))
vi.mock("@/components/pipeline/components/VersionPicker", () => ({ VersionPicker: () => <div data-testid="versions" /> }))
vi.mock("@/components/pipeline/stages/storyboard/components/BookPreviewFrame", () => ({ BookPreviewFrame: () => null }))
vi.mock("@/components/pipeline/components/LazyThumb", () => ({ ReadyOnMount: () => null }))
const { StoryboardVersionPicker } = await import("./StoryboardVersionPicker")
afterEach(cleanup)

const show = (more: Record<string, unknown> = {}) => {
  state.editing = { lockReason: null, dirty: false, saving: false, ...more }
  render(<StoryboardVersionPicker label="raven" page={{ pageId: "pg1", renderingVersion: 3, sections: [] } as unknown as PipelinePage} viewport="desktop" />)
}

it("lists the versions of a page at rest", () => {
  show()
  expect(screen.getByTestId("versions")).toBeTruthy()
})

it.each([
  [{ lockReason: "Wait for the storyboard to finish building" }, "Wait for the storyboard to finish building"],
  [{ dirty: true }, "Save or discard your changes first"],
])("stays closed and says why", (more, reason) => {
  show(more)
  expect(screen.queryByTestId("versions")).toBeNull()
  const button = screen.getByRole("button", { name: new RegExp(reason) })
  expect(button.getAttribute("aria-disabled")).toBe("true")
  expect(button.title).toBe(reason)
})
