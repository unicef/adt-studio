// @vitest-environment jsdom
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { TextSize } from "@/features/settings/lib/text-scale"
import { TextSizeRow } from "./TextSizeRow"

afterEach(cleanup)

function Row({ initial, onChange }: { initial: TextSize; onChange?: (size: TextSize) => void }) {
  const [size, setSize] = useState<TextSize>(initial)
  return (
    <TextSizeRow
      value={size}
      onChange={(next) => {
        onChange?.(next)
        setSize(next)
      }}
    />
  )
}

describe("the text-size control", () => {
  it("AC-14: is a radio group with one tab stop and arrow keys", () => {
    const onChange = vi.fn()
    render(<Row initial={150} onChange={onChange} />)

    const group = screen.getByRole("radiogroup", { name: "Text size" })
    const radios = screen.getAllByRole("radio")
    expect(radios.map((radio) => radio.getAttribute("aria-label"))).toEqual([
      "Size 1 of 5", "Size 2 of 5", "Size 3 of 5", "Size 4 of 5", "Size 5 of 5",
    ])
    expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual(["false", "false", "true", "false", "false"])
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, -1, 0, -1, -1])

    fireEvent.keyDown(group, { key: "ArrowRight" })
    expect(onChange).toHaveBeenLastCalledWith(175)
    expect(document.activeElement).toBe(radios[3])
    expect(radios[3].tabIndex).toBe(0)
    expect(radios[2].tabIndex).toBe(-1)

    fireEvent.keyDown(group, { key: "ArrowLeft" })
    fireEvent.keyDown(group, { key: "ArrowUp" })
    expect(onChange).toHaveBeenLastCalledWith(125)
    fireEvent.keyDown(group, { key: "End" })
    expect(onChange).toHaveBeenLastCalledWith(200)
    expect(document.activeElement).toBe(radios[4])
    // Past the last size the choice goes round to the first.
    fireEvent.keyDown(group, { key: "ArrowDown" })
    expect(onChange).toHaveBeenLastCalledWith(100)
    fireEvent.keyDown(group, { key: "Home" })
    expect(document.activeElement).toBe(radios[0])

    fireEvent.click(radios[1])
    expect(onChange).toHaveBeenLastCalledWith(125)
    expect(radios[1].getAttribute("aria-checked")).toBe("true")
  })

  it("keeps its glyphs out of the pass, so the control does not change shape", () => {
    render(<Row initial={100} />)
    for (const radio of screen.getAllByRole("radio")) {
      const glyph = radio.querySelector("[data-text-scale-skip]") as HTMLElement
      expect(glyph.textContent).toBe("A")
      expect(glyph.getAttribute("aria-hidden")).toBe("true")
      expect(glyph.style.fontSize).toMatch(/^\d+px$/)
    }
  })
})
