// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { framesOf, linesOf, placesIn, textAt, wordRange, type TextPlace } from "./textFrames"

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

describe("a text that only screen readers get", () => {
  afterEach(() => vi.restoreAllMocks())
  const placesOf = (html: string) => {
    document.body.innerHTML = html
    vi.stubGlobal("CSS", { escape: (value: string) => value })
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const [left, top, width, height] = (this.getAttribute("data-box") ?? "0,0,500,500").split(",").map(Number)
      return { left, top, width, height } as DOMRect
    })
    Range.prototype.getClientRects = () => [{ left: 0, top: 0, width: 90, height: 20 }] as unknown as DOMRectList
    return placesIn(document, ["title", "picture"])
  }
  const HIDDEN = '<div data-box="0,0,1,1" style="overflow:hidden"><h1 data-id="title" data-box="0,0,300,40">Title</h1></div>'
  const picture = (id: string) => `<img data-id="${id}" data-box="40,60,200,300">`
  it("frames the one picture that shows it", () => {
    const places = placesOf(`<section>${picture("picture")}${HIDDEN}</section>`)
    expect(places.get("title")).toMatchObject({ frames: [box(40, 60, 200, 300)], inPicture: true })
    expect(textAt(places, 100, 100)).toBe("picture")
  })
  it("frames nothing when there is no picture, or more than one", () => {
    expect(placesOf(`<section>${HIDDEN}</section>`).has("title")).toBe(false)
    expect(placesOf(`<section>${picture("picture")}${picture("other")}${HIDDEN}</section>`).has("title")).toBe(false)
  })
})

describe("the place of one word in a text", () => {
  const element = (html: string) => Object.assign(document.createElement("p"), { innerHTML: html })
  const pattern = /feathers?/giu
  it("is the nth match, counted from 0", () => {
    const text = element("A feather, two <b>feathers</b> and a feather")
    expect(wordRange(text, { id: "t", pattern, index: 1 })?.toString()).toBe("feathers")
    expect(wordRange(text, { id: "t", pattern, index: 3 })).toBeNull()
  })
  it("runs over pieces of a word in bold", () => expect(wordRange(element("Two <b>fea</b>thers"), { id: "t", pattern, index: 0 })?.toString()).toBe("feathers"))
})
