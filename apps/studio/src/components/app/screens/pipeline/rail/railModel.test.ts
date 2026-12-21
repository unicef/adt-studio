import { describe, expect, it } from "vitest"
import { buildingState, filterMatch, matchesNeedle, splitMatch, typeAheadIndex, type RailEntry } from "./railModel"

const page = (n: number, text = ""): RailEntry => ({ key: `p${n}`, kind: "page", title: `Page ${n}`, pageNumber: n, text })

describe("matchesNeedle", () => {
  it("matches a number from the start of the page number", () => {
    expect(matchesNeedle(page(1), "1")).toBe(true)
    expect(matchesNeedle(page(12), "1")).toBe(true)
    expect(matchesNeedle(page(21), "1")).toBe(false)
  })

  it("matches text in the search text", () => {
    expect(matchesNeedle(page(3, "The raven flew"), "raven")).toBe(true)
    expect(matchesNeedle(page(3, "The raven flew"), "zebra")).toBe(false)
  })

  it("hides quiz rows unless the question matches", () => {
    const quiz: RailEntry = { key: "q1", kind: "item", title: "Quiz", text: "Who ate the cheese?", quiz: { options: 3, answerIndex: 0 } }
    expect(matchesNeedle(quiz, "quiz")).toBe(false)
    expect(matchesNeedle(quiz, "cheese")).toBe(true)
  })
})

describe("filters", () => {
  it("each filter matches its state", () => {
    expect(filterMatch("stale")({ ...page(1), state: "stale" })).toBe(true)
    expect(filterMatch("failed")({ ...page(1), state: "stale" })).toBe(false)
    expect(filterMatch("leftOut")({ ...page(1), leftOut: true })).toBe(true)
    expect(filterMatch("all")(page(1))).toBe(true)
  })
})

describe("type-ahead", () => {
  const pages = Array.from({ length: 30 }, (_, index) => page(index + 1))
  it("goes to the exact page number first", () => {
    expect(typeAheadIndex(pages, "12")).toBe(11)
    expect(typeAheadIndex(pages, "1")).toBe(0)
  })
  it("matches item rows on their name", () => {
    const items: RailEntry[] = [{ key: "fr", kind: "item", title: "French" }, { key: "es", kind: "item", title: "Spanish" }]
    expect(typeAheadIndex(items, "sp")).toBe(1)
  })
})

describe("splitMatch", () => {
  it("splits around the match and skips numbers", () => {
    expect(splitMatch("The raven flew", "raven")).toEqual(["The ", "raven", " flew"])
    expect(splitMatch("Page 12", "12")).toBeNull()
  })
})

describe("buildingState (user, 21 Dec: spin on all, as develop)", () => {
  it("spins on every page not built yet while Storyboard runs, not only the first", () => {
    const pages = [{ hasRendering: true }, { hasRendering: false }, { hasRendering: false }, { hasRendering: false, isDiscarded: true }]
    expect(pages.map((page) => buildingState(page, true))).toEqual([undefined, "running", "running", undefined])
    expect(pages.map((page) => buildingState(page, false))).toEqual([undefined, undefined, undefined, undefined])
  })
})
