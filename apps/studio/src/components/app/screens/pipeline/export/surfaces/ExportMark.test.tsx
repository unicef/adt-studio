// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { ExportWatcherValue } from "@/hooks/use-export-watcher"

const idle = { isPreparing: false, preparingFormat: null, error: null, saved: null } as const
const state = vi.hoisted(() => ({ watcher: {} as Partial<ExportWatcherValue>, retry: vi.fn() }))
vi.mock("@lingui/react/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiMock)
vi.mock("@lingui/core/macro", async () => ({ ...(await import("@/components/parts/testing/linguiMock")).linguiCoreMock, plural: () => "" }))
vi.mock("@/hooks/use-export-watcher", () => ({ useExportWatcher: () => ({ ...state.watcher, retry: state.retry }), exportFileExtension: () => ".zip" }))
vi.mock("@/hooks/use-parts", () => ({ usePartInfo: () => ({ data: null }) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (slug: string) => ({ speech: "Read aloud", quizzes: "Quizzes" })[slug] ?? slug }))
vi.mock("@/components/pipeline/stages/export/ExportDialog", () => ({ useExportLanguages: () => [] }))
vi.mock("@/components/pipeline/stages/export/export-formats", () => ({ buildExportFormatConfig: () => ({ adt: { label: "Web Export" } }) }))
const { ExportMark } = await import("./ExportMark")
const { useExportPopoverOpen } = await import("./exportPopover")

function Bar() {
  const [open] = useExportPopoverOpen("raven")
  return (
    <>
      <ExportMark label="raven" />
      <button data-export-button="">Export{open ? " open" : ""}</button>
    </>
  )
}
const pill = () => screen.queryByRole("button", { name: /Web Export/ })
const said = (role: "status" | "alert") => screen.getByRole(role).textContent

beforeEach(() => {
  state.watcher = { ...idle }
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  state.retry.mockReset()
})

it("says it is preparing, with no percentage and nothing to cancel, and opens Export", () => {
  state.watcher = { ...idle, isPreparing: true, preparingFormat: "adt" }
  render(<Bar />)
  expect(said("status")).toBe("Preparing Web Export")
  fireEvent.click(pill()!)
  const panel = screen.getByRole("dialog")
  expect(panel.textContent).toContain("The download starts when it's ready.")
  expect(panel.textContent).not.toMatch(/%|Cancel/)
  fireEvent.click(screen.getByRole("button", { name: "Open Export" }))
  expect(screen.getByText("Export open")).toBeTruthy()
})

it("says ready for a moment once the file is saved", () => {
  const { rerender } = render(<Bar />)
  state.watcher = { ...idle, saved: { format: "adt" } }
  rerender(<Bar />)
  expect(said("status")).toBe("Web Export ready")
  act(() => void vi.advanceTimersByTime(3100))
  expect(said("status")).toBe("")
})

it("never says ready when the save was cancelled, and gives the focus back to Export", async () => {
  state.watcher = { ...idle, isPreparing: true, preparingFormat: "adt" }
  const { rerender } = render(<Bar />)
  pill()!.focus()
  state.watcher = { ...idle }
  rerender(<Bar />)
  await act(async () => {})
  expect(pill()).toBeNull()
  expect(said("status")).toBe("")
  expect(document.activeElement?.hasAttribute("data-export-button")).toBe(true)
})

it("stays after a failure with the reason, in the steps' own names, and tries again", () => {
  state.watcher = { ...idle, error: { format: "adt", message: "Regenerate these imported features before exporting: Speech, Quizzes. Their exported runtime data cannot be edited safely as pipeline entities." } }
  const { rerender } = render(<Bar />)
  expect(said("alert")).toContain("Web Export failed")
  expect(said("alert")).toContain("Read aloud, Quizzes")
  expect(said("alert")).not.toContain("Speech")
  fireEvent.click(pill()!)
  fireEvent.click(screen.getByRole("button", { name: "Try again" }))
  expect(state.retry).toHaveBeenCalled()
  state.watcher = { ...idle, isPreparing: true, preparingFormat: "adt" }
  rerender(<Bar />)
  expect(document.activeElement).toBe(screen.getByRole("dialog"))
})
