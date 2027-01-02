// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NumericInput } from "./NumericInput"

function setup() {
  const onCommit = vi.fn()
  render(<NumericInput value={45} onCommit={onCommit} />)
  const input = screen.getByRole<HTMLInputElement>("textbox")
  act(() => input.focus())
  return { input, onCommit }
}

describe("NumericInput", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("commits the whole signed decimal when Enter is pressed", () => {
    const { input, onCommit } = setup()
    fireEvent.change(input, { target: { value: "-2,5" } })
    fireEvent.keyDown(input, { key: "Enter" })
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(-2.5)
  })

  it.each(["23oops", "2,5.1", "1e", "0x10"])("leaves %s uncommitted and restores the value on blur", (draft) => {
    const { input, onCommit } = setup()
    fireEvent.change(input, { target: { value: draft } })
    act(() => vi.advanceTimersByTime(500))
    expect(input.value).toBe(draft)
    act(() => input.blur())
    expect(onCommit).not.toHaveBeenCalled()
    expect(input.value).toBe("45")
  })

  it("cancels a pending edit on Escape and accepts the next edit", () => {
    const { input, onCommit } = setup()
    fireEvent.change(input, { target: { value: "41.75" } })
    fireEvent.keyDown(input, { key: "Escape" })
    act(() => vi.advanceTimersByTime(500))
    expect(onCommit).not.toHaveBeenCalled()
    expect(input.value).toBe("45")
    act(() => input.focus())
    fireEvent.change(input, { target: { value: "" } })
    act(() => input.blur())
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(0)
  })
})
