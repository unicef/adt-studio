// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { Face } from "./face"
import { onWizardActivation } from "./loop"
import { StillBuddy } from "./StillBuddy"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("AC-9: settles a reused chat avatar until a new message or control activation", () => {
  vi.useFakeTimers()
  vi.stubGlobal("matchMedia", () => ({ matches: false }))
  const blink = vi.spyOn(Face.prototype, "blink")
  const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
  const chat = (talking: boolean) => (
    <div onClickCapture={onWizardActivation}>
      <StillBuddy id="classic" head talking={talking} />
      <button type="button"><span>Choose</span></button>
      <input />
    </div>
  )
  const view = render(chat(false))
  advance(5000)
  expect(blink).toHaveBeenCalledTimes(1)
  fireEvent.input(view.getByRole("textbox"), { target: { value: "Title" } })
  fireEvent.scroll(view.container)
  fireEvent.pointerMove(view.container)
  advance(15000)
  expect(blink).toHaveBeenCalledTimes(1)

  view.rerender(chat(true))
  advance(900)
  view.rerender(chat(false))
  advance(12000)
  expect(blink).toHaveBeenCalledTimes(2)
  fireEvent.click(view.getByText("Choose"))
  advance(12000)
  expect(blink).toHaveBeenCalledTimes(3)
})
