// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
const { Toaster, toast } = await import("sonner")
vi.mock("@/components/ui/sonner", async () => ({ toast: (await import("sonner")).toast }))
const { useDeferredRemove } = await import("./useDeferredRemove")

const remove = vi.fn()
function Step() {
  const { hidden, request } = useDeferredRemove(remove)
  return (
    <button type="button" onClick={() => request("v1", "x.mp4")}>
      {hidden.has("v1") ? "gone" : "Remove"}
    </button>
  )
}
const app = (step = true) => (
  <>
    <Toaster />
    {step && <Step />}
  </>
)
const undo = () => screen.queryByRole("button", { name: "Undo" })
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))

beforeEach(() => {
  vi.useFakeTimers()
  remove.mockReset()
})
afterEach(() => {
  toast.dismiss()
  cleanup()
  vi.useRealTimers()
})
const start = () => {
  const view = render(app())
  fireEvent.click(screen.getByRole("button", { name: "Remove" }))
  wait(50)
  expect(undo()).toBeTruthy()
  return view
}

it("deletes the video once the message is gone", () => {
  start()
  wait(5000)
  expect(remove).not.toHaveBeenCalled()
  wait(2000)
  expect(undo()).toBeNull()
  expect(remove).toHaveBeenCalledOnce()
})

it("keeps the video while the pointer rests on the message, however long, and Undo brings it back", () => {
  start()
  fireEvent.mouseEnter(document.querySelector("[data-sonner-toaster]")!)
  wait(30000)
  expect(remove).not.toHaveBeenCalled()
  fireEvent.click(undo()!)
  wait(10000)
  expect(remove).not.toHaveBeenCalled()
  expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy()
})

it("still undoes while the message fades", () => {
  start()
  wait(6000)
  const fading = undo()
  if (fading) fireEvent.click(fading)
  wait(2000)
  expect(fading).toBeTruthy()
  expect(remove).not.toHaveBeenCalled()
})

it("takes the message away with the video when the step is left", () => {
  const { rerender } = start()
  rerender(app(false))
  expect(remove).toHaveBeenCalledOnce()
  wait(1000)
  expect(undo()).toBeNull()
  expect(remove).toHaveBeenCalledOnce()
})

it("brings the card back when the delete fails", () => {
  start()
  wait(7000)
  act(() => remove.mock.calls[0][1]())
  expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy()
})
