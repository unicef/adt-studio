// @vitest-environment jsdom
import { renderHook } from "@testing-library/react"
import { expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ runningTasks: [] as Array<{ kind: string; pageId: string }> }))
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }) }))
vi.mock("@/hooks/use-book-tasks", () => ({ useBookTasks: () => state }))
const { useCanvasLock } = await import("./useCanvasLock")

const reason = (kinds: string[] = [], more: { storyboardRunning?: boolean; rebuilding?: boolean } = {}, on = "pg1") => {
  state.runningTasks = kinds.map((kind) => ({ kind, pageId: on }))
  return renderHook(() => useCanvasLock({ label: "raven", pageId: "pg1", storyboardRunning: false, rebuilding: false, ...more })).result.current
}

it("leaves the page open for editing when nothing writes it", () => {
  expect(reason()).toBeNull()
  expect(reason(["package"])).toBeNull()
  expect(reason(["ai-edit"], {}, "pg2")).toBeNull()
})

it("says what the page waits for", () => {
  expect(reason([], { storyboardRunning: true })).toBe("Wait for the storyboard to finish building")
  expect(reason(["generate-activity"])).toBe("Wait for the activity to finish generating")
  expect(reason([], { rebuilding: true })).toBe("Wait for the current operation to finish.")
})

it.each(["ai-edit", "re-render", "layout-mirror", "image-generate"])("waits for %s", (kind) => {
  expect(reason([kind])).toBe("Wait for the current operation to finish.")
})
