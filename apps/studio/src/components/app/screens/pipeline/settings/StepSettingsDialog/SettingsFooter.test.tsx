// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

const footer = vi.hoisted(() => ({ dirty: false, saving: false, save: vi.fn(), discard: vi.fn(), saveDisabledReason: undefined as string | undefined }))
vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
vi.mock("@/components/pipeline/components/floating-save", () => ({ useFloatingSaveFooter: () => ({ ...footer }) }))

const { SettingsFooter } = await import("./SettingsFooter")
const request = vi.fn()
const rerun = { label: "Re-run", saveLabel: "Save & Re-run", again: false, canRun: true, disabledReason: null as string | null, isRunning: false, request, dialogs: null }
const show = (extra: Partial<typeof rerun> = {}, props = {}) => <SettingsFooter restore={null} onCancel={() => {}} rerun={{ ...rerun, ...extra }} {...props} />
const button = (name: string) => screen.queryByRole("button", { name }) as HTMLButtonElement | null

beforeEach(() => {
  Object.assign(footer, { dirty: false, saving: false })
  footer.save.mockReset().mockResolvedValue(undefined)
  request.mockReset()
})
afterEach(cleanup)

it("runs again as things are, or saves first when something changed", () => {
  const { rerender } = render(show())
  expect(button("Save")?.disabled).toBe(true)
  fireEvent.click(button("Re-run")!)
  expect(request).toHaveBeenLastCalledWith(null)
  footer.dirty = true
  rerender(show())
  expect(screen.getByRole("status").textContent).toBe("Unsaved changes")
  fireEvent.click(button("Save & Re-run")!)
  expect(request).toHaveBeenLastCalledWith(expect.any(Function))
  expect(footer.save).not.toHaveBeenCalled()
})

it("offers only Close while the step runs", () => {
  render(show({ isRunning: true, canRun: false }))
  expect(button("Close")).not.toBeNull()
  for (const name of ["Save", "Cancel", "Re-run"]) expect(button(name)).toBeNull()
  expect(button("Restore defaults")?.disabled).toBe(true)
})

it("says why it can't run, unless the tab on screen says it", () => {
  const { rerender } = render(show({ canRun: false, disabledReason: "No AI access" }))
  expect(button("Re-run")?.disabled).toBe(true)
  expect(screen.getByRole("status").textContent).toBe("No AI access")
  rerender(show({ canRun: false, disabledReason: "No AI access" }, { quietReason: true }))
  expect(screen.getByRole("status").textContent).toBe("")
})

it("says Saved although a tab still counts as unsaved for a moment", async () => {
  footer.dirty = true
  const { rerender } = render(show())
  fireEvent.click(button("Save")!)
  await waitFor(() => expect(footer.save).toHaveBeenCalled())
  await Promise.resolve()
  footer.dirty = false
  rerender(show())
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved"))
  footer.dirty = true
  rerender(show())
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Unsaved changes"))
})
