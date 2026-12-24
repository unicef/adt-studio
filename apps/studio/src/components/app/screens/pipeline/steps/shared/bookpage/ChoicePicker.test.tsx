// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

vi.mock("../pagebypage/headerFold", () => ({ FOLD: { picker: 1 }, useHeaderFold: () => 0 }))
const { ChoicePicker } = await import("./ChoicePicker")

afterEach(cleanup)

it("moves between the choices with the arrows, and Tab stops once on the picked one", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  render(<ChoicePicker ariaLabel="Type" value="b" onChange={() => {}} choices={["a", "b", "c"].map((value) => ({ value, name: value }))} />)
  fireEvent.click(screen.getByRole("button", { name: "Type" }))
  const options = screen.getAllByRole("option")
  expect(options.map((option) => option.tabIndex)).toEqual([-1, 0, -1])
  options[1].focus()
  const press = (key: string) => {
    fireEvent.keyDown(document.activeElement!, { key })
    return document.activeElement?.textContent
  }
  expect(["ArrowDown", "ArrowDown", "ArrowUp", "Home", "ArrowUp", "End"].map(press)).toEqual(["c", "c", "b", "a", "a", "c"])
})
