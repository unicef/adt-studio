// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useRef } from "react"
import { afterEach, describe, expect, it } from "vitest"
import { useFocusSearchShortcut } from "./useFocusSearchShortcut"

function Field() {
  const ref = useRef<HTMLInputElement>(null)
  useFocusSearchShortcut(ref)
  return <input ref={ref} aria-label="search" />
}
const dialog = (children?: React.ReactNode) => <div role="dialog" data-state="open">{children}</div>
const pressed = () => {
  fireEvent.keyDown(document.body, { key: "/" })
  return document.activeElement === screen.getByLabelText("search")
}

describe("useFocusSearchShortcut", () => {
  afterEach(cleanup)

  it("focuses the field, also when the field sits in the open dialog", () => {
    render(<Field />)
    expect(pressed()).toBe(true)
    cleanup()
    render(dialog(<Field />))
    expect(pressed()).toBe(true)
  })

  it("leaves the key to a dialog the field is not in", () => {
    render(<><Field />{dialog()}</>)
    expect(pressed()).toBe(false)
    cleanup()
    render(<>{dialog(<Field />)}{dialog()}</>)
    expect(pressed()).toBe(false)
  })
})
