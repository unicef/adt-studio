import { describe, expect, it, vi } from "vitest"

// The lab bar pulls in translated labels; these tests only need the pure helpers.
vi.mock("@/components/app/lab/variants", () => ({ useVariant: () => "today" }))
import { hasPageMotion, motionDir } from "./pageMotion"
import { hasPickedChrome, LANDING_CARD, STEP_CARD, STEP_CARD_SURFACE } from "./stepCard"

const pages = [
  { pageId: "pg001", pageNumber: 1 },
  { pageId: "pg002003", pageNumber: 2 },
  { pageId: "pg010", pageNumber: 10 },
]

describe("motionDir", () => {
  it("opens from all pages and goes back to them", () => {
    expect(motionDir(null, "pg002003", pages)).toBe("open")
    expect(motionDir("pg002003", null, pages)).toBe("back")
  })
  it("reads next and previous from the page numbers, not the ids", () => {
    expect(motionDir("pg001", "pg010", pages)).toBe("next")
    expect(motionDir("pg010", "pg002003", pages)).toBe("prev")
  })
  it("calls an unknown page next", () => {
    expect(motionDir("pg001", "pg999", pages)).toBe("next")
  })
})

describe("page motion stages", () => {
  it("moves Extract and Sectioning, nothing else", () => {
    expect(hasPageMotion("extract")).toBe(true)
    expect(hasPageMotion("sectioning")).toBe(true)
    expect(hasPageMotion("captions")).toBe(false)
    expect(hasPageMotion("storyboard")).toBe(false)
  })
})

describe("picked chrome", () => {
  it("is on for the picked stages (Extract, Sectioning, Quizzes…), never for Storyboard", () => {
    expect(hasPickedChrome("extract")).toBe(true)
    expect(hasPickedChrome("storyboard")).toBe(false)
    expect(hasPickedChrome("sectioning")).toBe(true)
    expect(hasPickedChrome("quizzes")).toBe(true)
  })
  it("shares one surface between the not-run card and the step card", () => {
    expect(LANDING_CARD).toContain(STEP_CARD_SURFACE)
    expect(STEP_CARD).toContain(STEP_CARD_SURFACE)
    expect(STEP_CARD).toContain("m-[11px]")
  })
})
