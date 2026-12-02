// @vitest-environment jsdom
import React, { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { PageRangeField } from "./page-range-field"

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (s: TemplateStringsArray) => s.join(""), i18n: { _: () => "", locale: "en" } }),
}))

afterEach(cleanup)

/** The field as the Pages screen uses it: settling puts the range's ends in order. */
function Range({ onCommit }: { onCommit: () => void }) {
  const [value, setValue] = useState<[number, number]>([2, 11])
  return (
    <>
      <PageRangeField
        value={value}
        min={1}
        max={120}
        startLabel="From"
        endLabel="To"
        onChange={setValue}
        onCommit={() => {
          onCommit()
          setValue(([a, b]) => (a > b ? [b, a] : [a, b]))
        }}
      />
      <button type="button">Next</button>
      <output data-testid="range">{value.join("-")}</output>
    </>
  )
}

describe("PageRangeField", () => {
  it("does not settle while focus moves from From to To, so a range typed upward stays as typed", () => {
    const onCommit = vi.fn()
    render(<Range onCommit={onCommit} />)
    const from = screen.getByLabelText("From")
    const to = screen.getByLabelText("To")

    fireEvent.focus(from)
    fireEvent.change(from, { target: { value: "40" } })
    fireEvent.blur(from, { relatedTarget: to })
    expect(onCommit).not.toHaveBeenCalled()

    fireEvent.focus(to)
    fireEvent.change(to, { target: { value: "60" } })
    fireEvent.blur(to, { relatedTarget: screen.getByRole("button", { name: "Next" }) })
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("range").textContent).toBe("40-60")
  })

  it("settles when Enter is pressed in a field", () => {
    const onCommit = vi.fn()
    render(<Range onCommit={onCommit} />)
    fireEvent.keyDown(screen.getByLabelText("From"), { key: "Enter" })
    expect(onCommit).toHaveBeenCalledTimes(1)
  })
})
