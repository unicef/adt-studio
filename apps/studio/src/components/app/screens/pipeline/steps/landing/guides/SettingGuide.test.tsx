// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }) }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: ReactNode }) => <>{children}</> }))

const { defineGuide, guideTextId } = await import("./guide")
const { SettingGuide } = await import("./SettingGuide")
const { guidePlace, SettingGuides } = await import("./SettingGuides")
const { CLOSE_MS, FADE_MS, OPEN_MS, SETTLE_MS } = await import("./useGuideTiming")

const split = defineGuide({
  id: "test.split",
  name: "How to split",
  choice: true,
  options: {
    activity: { title: "By activity", text: "Splits a mixed page.", goodFor: <>Good for <b>schoolbooks</b></> },
    page: { title: "One part per page", text: "Never splits a page." },
  },
  picture: (option) => <i data-picture={option} />,
})
const find = defineGuide({ id: "test.find", name: "Find activities", options: { on: { title: "When on", text: "Readers can answer." } }, picture: () => null })

function Settings({ off = false, unavailable }: { off?: boolean; unavailable?: { page: string } }) {
  const [value, setValue] = useState<"activity" | "page">("activity")
  return (
    <SettingGuides off={off}>
      <SettingGuide guide={split} value={value} unavailable={unavailable}>
        <label>How to split</label>
        {(["activity", "page"] as const).map((option) => (
          <button key={option} data-option={option} aria-describedby={guideTextId(split, option)} onClick={() => setValue(option)}>
            {option}
          </button>
        ))}
      </SettingGuide>
      <SettingGuide guide={find} value="on">
        <button aria-describedby={guideTextId(find, "on")}>find</button>
      </SettingGuide>
      <button>run</button>
    </SettingGuides>
  )
}

const guide = () => document.querySelector<HTMLElement>("[data-setting-guide]")
const shown = () => guide()?.querySelector<HTMLElement>("[data-guide-words]")?.textContent ?? null
const button = (name: string) => screen.getByRole("button", { name })
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const over = (element: Element) => fireEvent.pointerOver(element)
const leave = (element: Element) => fireEvent.pointerOut(element, { relatedTarget: document.body })
const esc = () => {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
  act(() => void document.body.dispatchEvent(event))
  return event
}

/** How the focus arrived: jsdom doesn't tell the keyboard's from a click's. */
let byKeyboard = true
const { matches } = Element.prototype

beforeEach(() => {
  byKeyboard = true
  Element.prototype.matches = function (selector: string) {
    return selector === ":focus-visible" ? byKeyboard && document.activeElement === this : matches.call(this, selector)
  }
  vi.useFakeTimers()
  vi.advanceTimersByTime(1000)
})
afterEach(() => {
  cleanup()
  Element.prototype.matches = matches
  vi.useRealTimers()
})

describe("with the mouse", () => {
  it("opens after a rest on a choice, and says whether it is the selected one", () => {
    render(<Settings />)
    over(button("page"))
    wait(OPEN_MS - 1)
    expect(guide()).toBeNull()
    wait(1)
    expect(shown()).toContain("One part per page")
    expect(shown()).toContain("Not selected")
    expect(guide()?.querySelector("[data-picture=page]")).not.toBeNull()
    fireEvent.click(button("page"))
    expect(shown()).toContain("Selected")
    expect(shown()).not.toContain("Not selected")
  })

  it("does not open when the pointer only passes over the settings", () => {
    render(<Settings />)
    over(button("page"))
    wait(OPEN_MS - 50)
    leave(button("page"))
    wait(1000)
    expect(guide()).toBeNull()
  })

  it("shows the current choice when the pointer is on the setting's name", () => {
    render(<Settings />)
    over(screen.getByText("How to split", { selector: "label" }))
    wait(OPEN_MS)
    expect(shown()).toContain("By activity")
  })

  it("goes to another choice after a short rest, and to another setting at once", () => {
    render(<Settings />)
    over(button("activity"))
    wait(OPEN_MS)
    over(button("page"))
    expect(shown()).toContain("By activity")
    wait(SETTLE_MS)
    expect(shown()).toContain("One part per page")
    over(button("find"))
    expect(shown()).toContain("When on")
    expect(shown()).not.toMatch(/selected/i)
  })

  it("keeps the choice while the pointer crosses others on its way to the guide", () => {
    render(<Settings />)
    over(button("activity"))
    wait(OPEN_MS)
    const toTheRight = () => Object.defineProperties(new MouseEvent("pointermove", { bubbles: true }), { movementX: { value: 12 }, movementY: { value: 1 } })
    act(() => void button("activity").dispatchEvent(toTheRight()))
    over(button("page"))
    wait(SETTLE_MS - 20)
    act(() => void button("page").dispatchEvent(toTheRight()))
    wait(SETTLE_MS - 20)
    leave(button("page"))
    fireEvent.pointerEnter(guide()!)
    wait(2000)
    expect(shown()).toContain("By activity")
  })

  it("closes a moment after the pointer leaves, and stays while the pointer is on it", () => {
    render(<Settings />)
    over(button("page"))
    wait(OPEN_MS)
    leave(button("page"))
    wait(CLOSE_MS - 1)
    fireEvent.pointerEnter(guide()!)
    wait(2000)
    expect(guide()).not.toBeNull()
    fireEvent.pointerLeave(guide()!)
    wait(CLOSE_MS)
    wait(FADE_MS)
    expect(guide()).toBeNull()
  })
})

describe("with the keyboard", () => {
  it("opens on focus at once, follows the focus and closes when it leaves the settings", () => {
    render(<Settings />)
    act(() => button("activity").focus())
    expect(shown()).toContain("By activity")
    act(() => button("find").focus())
    wait(0)
    expect(shown()).toContain("When on")
    act(() => button("run").focus())
    wait(0)
    wait(FADE_MS)
    expect(guide()).toBeNull()
  })

  it("leaves the focus of a click to the mouse", () => {
    render(<Settings />)
    byKeyboard = false
    act(() => button("page").focus())
    wait(1000)
    expect(guide()).toBeNull()
  })

  it("closes with Esc, keeps the focus where it was and stays closed until the focus has been elsewhere", () => {
    render(<Settings />)
    act(() => button("activity").focus())
    expect(esc().defaultPrevented).toBe(true)
    wait(FADE_MS)
    expect(guide()).toBeNull()
    expect(document.activeElement).toBe(button("activity"))
    act(() => button("page").focus())
    // Focus left one choice for the other: still the same setting.
    expect(guide()).toBeNull()
    act(() => button("find").focus())
    expect(shown()).toContain("When on")
    act(() => button("activity").focus())
    expect(shown()).toContain("By activity")
  })

  it("lets an open menu or dialog take its Esc first", () => {
    render(<Settings />)
    act(() => button("activity").focus())
    const menu = (event: KeyboardEvent) => event.preventDefault()
    document.addEventListener("keydown", menu, true)
    esc()
    document.removeEventListener("keydown", menu, true)
    wait(FADE_MS)
    expect(guide()).not.toBeNull()
  })

  it("never takes the focus: nothing in it can have it, and screen readers skip it", () => {
    render(<Settings />)
    act(() => button("page").focus())
    expect(guide()?.getAttribute("aria-hidden")).toBe("true")
    expect(guide()?.querySelectorAll("a,button,input,select,textarea,[tabindex]")).toHaveLength(0)
    expect(document.activeElement).toBe(button("page"))
  })
})

it("gives each choice's words to screen readers even while it is closed", () => {
  render(<Settings />)
  const words = document.getElementById(button("activity").getAttribute("aria-describedby")!)
  expect(words?.textContent).toBe("Splits a mixed page. Good for schoolbooks")
})

it("says why a choice is not available instead of what it is good for", () => {
  render(<Settings unavailable={{ page: "Run Image descriptions first." }} />)
  act(() => button("page").focus())
  expect(shown()).toContain("Not available yet")
  expect(shown()).toContain("Run Image descriptions first.")
  expect(document.getElementById(guideTextId(split, "page"))?.textContent).toContain("Not available yet. Run Image descriptions first.")
})

it("closes when the settings lock for a run, and opens nothing while they are", () => {
  const { rerender } = render(<Settings />)
  act(() => button("page").focus())
  rerender(<Settings off />)
  expect(guide()).toBeNull()
  over(button("find"))
  wait(1000)
  expect(guide()).toBeNull()
})

describe("its place", () => {
  it("points its arrow at the setting's name, 34 px under its top", () => {
    expect(guidePlace({ label: 200, height: 350, frame: 720 })).toEqual({ top: 166, arrow: 27, short: false })
  })
  it("stays inside the card and above the dock, with the arrow still on the name", () => {
    expect(guidePlace({ label: 20, height: 350, frame: 720 }).top).toBe(12)
    expect(guidePlace({ label: 560, height: 350, frame: 720 })).toEqual({ top: 298, arrow: 255, short: false })
  })
  it("leaves the picture out when the window is too short for it", () => {
    expect(guidePlace({ label: 100, height: 350, frame: 420 })).toMatchObject({ short: true, top: 66 })
  })
})
