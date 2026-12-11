import { describe, expect, it } from "vitest"
import { resultsFontSize } from "./resultsFontSize"

describe("resultsFontSize", () => {
  it("follows the frame width between 13 and 18 px", () => {
    expect(resultsFontSize(1000)).toBe(13)
    expect(resultsFontSize(2500)).toBe(16)
    expect(resultsFontSize(5000)).toBe(18)
  })
})
