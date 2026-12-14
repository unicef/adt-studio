import { describe, expect, it } from "vitest"
import { storyboardThumb } from "./storyboardThumb"

const page = (over: Partial<Parameters<typeof storyboardThumb>[0]> = {}) => ({
  pageId: "pg012",
  sections: [{ sectionIndex: 0 }] as never,
  renderingVersion: 1,
  hasRendering: true,
  isDiscarded: false,
  ...over,
})

describe("storyboardThumb", () => {
  it("uses the first section's screenshot for a built page in the book", () => {
    expect(storyboardThumb(page())).toEqual({ pageId: "pg012", sectionIndex: 0, cacheKey: 1, layered: true })
  })

  it("asks for no screenshot of a page left out of the book", () => {
    expect(storyboardThumb(page({ isDiscarded: true })).sectionIndex).toBeNull()
  })

  it("asks for no screenshot of a page not built yet", () => {
    expect(storyboardThumb(page({ hasRendering: false, renderingVersion: null })).sectionIndex).toBeNull()
  })
})
