// @vitest-environment jsdom
import type { ReactNode } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getAssistantPrefs, setAssistantPrefs } from "@/hooks/use-assistant-prefs"

// The macros aren't compiled under vitest: a message is its own text.
const i18n = { _: (d: { id: string }) => d.id }
const t = (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((out, part, k) => out + part + (k < v.length ? String(v[k]) : ""), "")
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({ id: s.join("") }) }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: ReactNode }) => <>{children}</>, useLingui: () => ({ t, i18n }) }))
// The characters draw SVG faces on a frame loop; the picker's logic doesn't need them.
vi.mock("../live/StillBuddy", () => ({ StillBuddy: () => null }))
vi.mock("@lingui/react", () => ({ useLingui: () => ({ i18n }) }))
vi.mock("../live/LiveBuddy", async (importOriginal) => ({
  ...await importOriginal<typeof import("../live/LiveBuddy")>(),
  LiveBuddy: () => null,
}))
vi.mock("./usePreloadPoses", () => ({ usePreloadPoses() {} }))
const { AssistantPicker } = await import("./AssistantPicker")

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  setAssistantPrefs({ assistant: "classic" })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const surpriseMe = () => screen.getByRole("button", { name: "Surprise me" })
const live = (container: HTMLElement) => container.querySelector("[aria-live]")?.textContent
const finish = () => act(() => void vi.runAllTimers())

describe("AssistantPicker", () => {
  it("AC-10: keeps focus on Surprise me during the roll, and announces its pick", () => {
    const { container } = render(<AssistantPicker />)
    surpriseMe().focus()
    fireEvent.click(surpriseMe())
    act(() => void vi.advanceTimersByTime(100))
    expect(surpriseMe().getAttribute("aria-disabled")).toBe("true")
    expect(document.activeElement).toBe(surpriseMe())
    // A second press mid-roll is ignored.
    fireEvent.click(surpriseMe())
    finish()
    const picked = getAssistantPrefs().assistant
    expect(picked).not.toBe("classic")
    expect(surpriseMe().getAttribute("aria-disabled")).toBeNull()
    expect(document.activeElement).toBe(surpriseMe())
    finish() // the announcement waits for the pick to render
    expect(live(container)).toMatch(/^ADT's personality is now .+\.$/)
  })

  it("AC-10: doesn't announce a pick made by hand: the radio already reads out as checked", () => {
    const { container } = render(<AssistantPicker />)
    fireEvent.click(screen.getByRole("radio", { name: "Pirate" }))
    finish()
    expect(getAssistantPrefs().assistant).toBe("pirate")
    expect(live(container)).toBe("")
  })

  it("AC-7: a tile picked mid-roll wins over the roll", () => {
    render(<AssistantPicker />)
    fireEvent.click(surpriseMe())
    act(() => void vi.advanceTimersByTime(100))
    fireEvent.click(screen.getByRole("radio", { name: "Sensei" }))
    finish()
    expect(getAssistantPrefs().assistant).toBe("sensei")
  })

  it("AC-7: clicking the checked tile mid-roll cancels the draw and keeps the saved choice", () => {
    render(<AssistantPicker />)
    const classic = screen.getByRole<HTMLInputElement>("radio", { name: "Classic" })
    fireEvent.click(surpriseMe())
    act(() => void vi.advanceTimersByTime(100))
    expect(surpriseMe().getAttribute("aria-disabled")).toBe("true")

    fireEvent.click(classic)
    expect(surpriseMe().getAttribute("aria-disabled")).toBeNull()
    finish()

    expect(classic.checked).toBe(true)
    expect(getAssistantPrefs().assistant).toBe("classic")
    expect(JSON.parse(localStorage.getItem("adt.assistant") ?? "{}").assistant).toBe("classic")
  })

  it("AC-10: offers a focusable reaction and announces the reply", () => {
    render(<AssistantPicker />)
    const react = screen.getByRole("button", { name: "Make ADT giggle" })
    react.focus()
    fireEvent.click(react)
    expect(document.activeElement).toBe(react)
    expect(screen.getByRole("status").textContent).toBe("Hehe, that tickles!")
    expect(getAssistantPrefs().assistant).toBe("classic")
  })

  it("AC-8: skips the roll and reveals the full greeting with reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    const { container } = render(<AssistantPicker />)
    fireEvent.click(surpriseMe())
    expect(getAssistantPrefs().assistant).not.toBe("classic")
    expect(container.querySelector("[data-rolling], .sb-word:not(.sb-on), .ap-burst")).toBeNull()
  })

  it("AC-8: Pause cancels the draw and finishes the greeting without replaying either", () => {
    const { container } = render(<AssistantPicker />)
    const pause = screen.getByRole("button", { name: "Pause" })
    const greeting = () => container.querySelector(".sb-wrap")
    const shown = () => container.querySelectorAll(".sb-on").length
    const total = () => container.querySelectorAll(".sb-word").length

    act(() => void vi.advanceTimersByTime(500))
    expect(shown()).toBeGreaterThan(0)
    expect(shown()).toBeLessThan(total())
    fireEvent.click(surpriseMe())
    act(() => void vi.advanceTimersByTime(100))
    expect(surpriseMe().getAttribute("aria-disabled")).toBe("true")

    fireEvent.click(pause)
    expect(shown()).toBe(total())
    expect(surpriseMe().getAttribute("aria-disabled")).toBeNull()
    finish()
    expect(getAssistantPrefs().assistant).toBe("classic")
    expect(container.querySelector(".sb-enter")).toBeNull()
    const finishedGreeting = greeting()

    fireEvent.click(pause)
    finish()
    expect(greeting()).toBe(finishedGreeting)
    expect(container.querySelector(".sb-enter")).toBeNull()
    expect(shown()).toBe(total())
    expect(getAssistantPrefs().assistant).toBe("classic")
    expect(container.querySelector(".ap-burst, .ap-poof-in, .ap-poof-out")).toBeNull()
  })

  it("AC-8: a pick made while paused is quiet and stays settled when motion resumes", () => {
    const { container } = render(<AssistantPicker />)
    const pause = screen.getByRole("button", { name: "Pause" })
    fireEvent.click(pause)
    fireEvent.click(screen.getByRole("radio", { name: "Pirate" }))
    const greeting = container.querySelector(".sb-wrap")
    expect(greeting?.querySelectorAll(".sb-on").length).toBe(greeting?.querySelectorAll(".sb-word").length)

    fireEvent.click(pause)
    expect(container.querySelector(".sb-wrap")).toBe(greeting)
    expect(container.querySelector(".ap-wipe, .ap-stamp, .ap-poof-in, .ap-poof-out")).toBeNull()
    expect(getAssistantPrefs().assistant).toBe("pirate")
  })

  it("AC-8: Pause during a pick's effects ends them, so Play doesn't replay them", () => {
    const { container } = render(<AssistantPicker />)
    fireEvent.click(screen.getByRole("radio", { name: "Emo" }))
    expect(container.querySelector(".ap-wipe")).not.toBeNull()
    const pause = screen.getByRole("button", { name: "Pause" })
    fireEvent.click(pause)
    fireEvent.click(pause)
    expect(container.querySelector(".ap-wipe")).toBeNull()
    expect(container.querySelector(".ap-stamp")).toBeNull()
  })

  it("AC-7: unmounting mid-roll cancels it", () => {
    const { unmount } = render(<AssistantPicker />)
    fireEvent.click(surpriseMe())
    act(() => void vi.advanceTimersByTime(100))
    unmount()
    finish()
    expect(getAssistantPrefs().assistant).toBe("classic")
  })

  it("AC-10: describes each character to screen readers", () => {
    render(<AssistantPicker />)
    const emo = screen.getByRole("radio", { name: "Emo" })
    const look = document.getElementById(emo.getAttribute("aria-describedby") ?? "")
    expect(look?.textContent).toBe("Purple, with a fringe over one eye")
  })
})
