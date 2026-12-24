import { describe, expect, it } from "vitest"
import { framesOf, linesOf, textAt, type TextPlace } from "./textFrames"

const box = (left: number, top: number, width: number, height = 20) => ({ left, top, width, height })

describe("linesOf", () => {
  it("joins the pieces of a line and keeps lines apart", () => {
    expect(linesOf([box(0, 0, 50), box(50, 1, 30, 18), box(0, 24, 40)])).toEqual([box(0, 0, 80), box(0, 24, 40)])
  })
  it("drops empty pieces", () => expect(linesOf([box(0, 0, 0), box(4, 0, 9)])).toEqual([box(4, 0, 9)]))
})

describe("framesOf", () => {
  const lines = [box(60, 0, 40), box(0, 24, 30)]
  it("draws one frame around a text alone in its block", () => expect(framesOf(lines, false)).toEqual([box(0, 0, 100, 44)]))
  it("draws a frame per line when the line is shared", () => expect(framesOf(lines, true)).toEqual(lines))
})

it("a click picks the smallest text under it", () => {
  const place = (hit: ReturnType<typeof box>): TextPlace => ({ hit, frames: [hit] })
  const places = new Map([["picture", place(box(0, 0, 200, 200))], ["label", place(box(10, 10, 30))]])
  expect(textAt(places, 15, 15)).toBe("label")
  expect(textAt(places, 150, 150)).toBe("picture")
  expect(textAt(places, 250, 15)).toBeNull()
})
