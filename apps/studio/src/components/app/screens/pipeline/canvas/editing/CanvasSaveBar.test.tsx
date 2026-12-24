// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"

const { state, openHuman } = vi.hoisted(() => ({ state: { session: null as unknown }, openHuman: vi.fn() }))
vi.mock("@lingui/core/macro", () => ({ plural: () => "" }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: parts }, ...values) }),
}))
vi.mock("./CanvasEditing", () => ({ useCanvasEditing: () => ({ dirty: false, saving: false, lockReason: null, keptPages: [], selection: null, sectionTree: null }) }))
vi.mock("../activity/ActivitySession", () => ({ useActivitySession: () => state.session }))
vi.mock("../tools/StoryboardToolsContext", () => ({ useStoryboardTools: () => null }))
vi.mock("@/components/app/screens/pipeline/shared/panelFit", () => ({ useRightPanelOpen: () => [false, () => {}] }))
vi.mock("@/components/app/screens/pipeline/shared/rightPanelTab", () => ({ useRightPanelTab: () => ["edit", () => {}], useOpenHumanPanel: () => openHuman }))
const { CanvasSaveBar } = await import("./CanvasSaveBar")
afterEach(cleanup)

it("saves the steps from the bar, and opens their panel when someone else saved them first", () => {
  const save = vi.fn()
  const show = vi.fn()
  const session = (conflict: boolean) => ({ open: null, show, stepper: () => undefined, draft: { pageId: "p1", sectionIndex: 2, saving: false, conflict, save, discard: vi.fn() } })
  state.session = session(false)
  const view = render(<CanvasSaveBar />)
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  expect(save).toHaveBeenCalledTimes(1)
  expect(show).not.toHaveBeenCalled()

  state.session = session(true)
  view.rerender(<CanvasSaveBar />)
  expect(show).toHaveBeenCalledExactlyOnceWith(2, "edit")
  expect(openHuman).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  expect(save).toHaveBeenCalledTimes(1)
  expect(show).toHaveBeenCalledTimes(2)
})
