// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useAutoSaveDraft } from "./useAutoSaveDraft"

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function Box({ value }: { value: string }) {
  return <textarea {...useAutoSaveDraft(value, () => {}).box} />
}
const box = () => screen.getByRole<HTMLTextAreaElement>("textbox")
function type(text: string) {
  act(() => box().focus())
  fireEvent.change(box(), { target: { value: text } })
  act(() => box().blur())
}

it("keeps the typed text on screen until the saved one arrives, a moment after leaving the box", () => {
  const { rerender } = render(<Box value="old" />)
  type("new")
  expect(box().value).toBe("new")
  rerender(<Box value="new" />)
  expect(box().value).toBe("new")
  rerender(<Box value="undone" />)
  expect(box().value).toBe("undone")
})

it("goes back to the saved text when the typed one was not taken", () => {
  render(<Box value="old" />)
  type("new")
  act(() => void vi.runAllTimers())
  expect(box().value).toBe("old")
})
