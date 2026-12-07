import { describe, expect, it } from "vitest"
import { shiftWithin } from "./palette-position"

const start = {
  offset: { x: 10, y: 20 },
  rect: { left: 50, top: 50, right: 150, bottom: 100 },
  bounds: { left: 0, top: 0, right: 400, bottom: 300 },
}

describe("shiftWithin", () => {
  it("adds the delta to the offset when it stays inside the bounds", () => {
    expect(shiftWithin(start, 30, -10)).toEqual({ x: 40, y: 10 })
  })

  it("stops at each edge of the bounds", () => {
    expect(shiftWithin(start, -500, -500)).toEqual({ x: -40, y: -30 })
    expect(shiftWithin(start, 500, 500)).toEqual({ x: 260, y: 220 })
  })
})
