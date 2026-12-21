// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { PromptNames } from "./TaskModelIndicators"

afterEach(cleanup)

/** Book settings › Models at 1280 px: a long prompt name wraps between its words, never inside one (user, 21 Dec). */
describe("PromptNames", () => {
  it("breaks a prompt name only after its underscores, and copies back unchanged", () => {
    const { container } = render(<PromptNames prompts={["book_outline_synthesis"]} />)
    const chip = container.querySelector("code")!
    expect(chip.className).not.toMatch(/break-all/)
    expect(chip.querySelectorAll("wbr")).toHaveLength(2)
    expect(chip.innerHTML).toBe("book_<wbr>outline_<wbr>synthesis")
    expect(chip.textContent).toBe("book_outline_synthesis")
  })

  it("keeps the search highlight and the breaks together", () => {
    const { container } = render(<PromptNames prompts={["image_meaningfulness"]} query="age_mea" />)
    const chip = container.querySelector("code")!
    expect(chip.querySelector("mark")?.textContent).toBe("age_mea")
    expect(chip.textContent).toBe("image_meaningfulness")
    expect(chip.querySelectorAll("wbr").length).toBeGreaterThan(0)
  })
})
