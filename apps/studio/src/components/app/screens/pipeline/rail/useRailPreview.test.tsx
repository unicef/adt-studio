// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useRailPreview, type RailPreviewTiming } from "./useRailPreview"

const TIMING: RailPreviewTiming = { openMs: 400, closeMs: 100, swap: true, onFocus: true }

function row(focusVisible = true): HTMLElement {
  const node = document.createElement("button")
  const matches = node.matches.bind(node)
  node.matches = (selector: string) => (selector === ":focus-visible" ? focusVisible : matches(selector))
  document.body.append(node)
  return node
}
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const setup = (off = false) => renderHook(({ off }) => useRailPreview(TIMING, off), { initialProps: { off } })

describe("useRailPreview", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.advanceTimersByTime(1000)
  })
  afterEach(() => {
    cleanup()
    document.body.replaceChildren()
    vi.useRealTimers()
  })

  it("opens after the rest, not before, and takes the next row at once", () => {
    const { result } = setup()
    act(() => result.current.hover("a", row()))
    wait(399)
    expect(result.current.preview).toBeNull()
    wait(1)
    expect(result.current.preview?.key).toBe("a")
    act(() => result.current.hover("b", row()))
    expect(result.current.preview?.key).toBe("b")
  })

  it("closes 100 ms after the pointer leaves, unless it went onto the card", () => {
    const { result } = setup()
    act(() => result.current.hover("a", row()))
    wait(400)
    act(() => result.current.hover(null, null))
    wait(60)
    act(() => result.current.enterCard())
    wait(500)
    expect(result.current.preview?.leaving).toBe(false)
    act(() => result.current.leaveCard())
    wait(100)
    expect(result.current.preview?.leaving).toBe(true)
    wait(140)
    expect(result.current.preview).toBeNull()
  })

  it("opens for keyboard focus, not for the focus of a click", () => {
    const { result } = setup()
    act(() => result.current.focus("a", row(false)))
    wait(400)
    expect(result.current.preview).toBeNull()
    act(() => result.current.focus("a", row(true)))
    wait(400)
    expect(result.current.preview?.key).toBe("a")
  })

  it("the keys scroll the list to a row and its card stays; another scroll closes it", () => {
    const { result } = setup()
    act(() => result.current.focus("a", row()))
    act(() => result.current.scrolled())
    wait(400)
    expect(result.current.preview?.key).toBe("a")
    act(() => result.current.focus("b", row()))
    act(() => result.current.scrolled())
    expect(result.current.preview).toMatchObject({ key: "b", leaving: false })
    wait(400)
    act(() => result.current.scrolled())
    expect(result.current.preview?.leaving).toBe(true)
  })

  it("Escape closes it wherever the focus is, and nothing else hears that Escape", () => {
    const { result } = setup()
    const heard = vi.fn()
    document.addEventListener("keydown", heard)
    act(() => result.current.hover("a", row()))
    wait(400)
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(result.current.preview).toBeNull()
    expect(heard).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(heard).toHaveBeenCalledTimes(1)
    document.removeEventListener("keydown", heard)
  })

  it("never opens while it is off, and closes when it is turned off", () => {
    const { result, rerender } = setup()
    act(() => result.current.hover("a", row()))
    wait(400)
    rerender({ off: true })
    expect(result.current.preview).toBeNull()
    act(() => result.current.hover("a", row()))
    act(() => result.current.focus("a", row()))
    act(() => result.current.toggle("a", row()))
    wait(1000)
    expect(result.current.preview).toBeNull()
  })

  it("a press cancels a card that was about to open", () => {
    const { result } = setup()
    act(() => result.current.hover("a", row()))
    wait(200)
    act(() => result.current.dismiss())
    wait(1000)
    expect(result.current.preview).toBeNull()
  })
})
