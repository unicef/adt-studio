import { afterEach, describe, expect, it } from "vitest"
import { forgetReadyThumbnails, isThumbnailReady, nearViewport, readyThumbnailUrl, rememberReadyThumbnail, srcSetUrls } from "./readyThumbnails"

const BASE = "http://localhost:5173/pipeline/raven/extract"

describe("ready thumbnails", () => {
  afterEach(() => forgetReadyThumbnails())

  it("reads the URLs of a srcset", () => {
    expect(srcSetUrls("/a?width=500 1x, /a?width=1000 2x")).toEqual(["/a?width=500", "/a?width=1000"])
    expect(srcSetUrls("")).toEqual([])
  })

  it("is not ready before the picture loaded", () => {
    expect(isThumbnailReady("/api/books/raven/pages/pg001/thumbnail?width=500", "", BASE)).toBe(false)
  })

  it("matches a loaded currentSrc (absolute) against a relative src", () => {
    rememberReadyThumbnail("http://localhost:5173/api/books/raven/pages/pg001/thumbnail?width=500", BASE)
    expect(isThumbnailReady("/api/books/raven/pages/pg001/thumbnail?width=500", "", BASE)).toBe(true)
    expect(isThumbnailReady("/api/books/raven/pages/pg002/thumbnail?width=500", "", BASE)).toBe(false)
  })

  it("gives back the URL that loaded (absolute), the 2x one on a Retina screen", () => {
    expect(readyThumbnailUrl("/p?width=500", "/p?width=500 1x, /p?width=1000 2x", BASE)).toBeNull()
    rememberReadyThumbnail("/p?width=500", BASE)
    expect(readyThumbnailUrl("/p?width=500", "/p?width=500 1x, /p?width=1000 2x", BASE)).toBe("http://localhost:5173/p?width=500")
    rememberReadyThumbnail("/p?width=1000", BASE)
    expect(readyThumbnailUrl("/p?width=500", "/p?width=500 1x, /p?width=1000 2x", BASE)).toBe("http://localhost:5173/p?width=1000")
  })

  it("is ready when the 2x picture of the srcset loaded", () => {
    rememberReadyThumbnail("/p?width=1000", BASE)
    expect(isThumbnailReady("/p?width=500", "/p?width=500 1x, /p?width=1000 2x", BASE)).toBe(true)
  })
})

describe("near the viewport", () => {
  const viewport = { width: 1440, height: 900 }
  const box = (top: number, height = 200) => ({ top, bottom: top + height, left: 100, right: 300, width: 200, height })

  it("counts a box on screen and one within the margin", () => {
    expect(nearViewport(box(100), viewport, 800)).toBe(true)
    expect(nearViewport(box(1600), viewport, 800)).toBe(true)
  })

  it("leaves out a box beyond the margin and a box with no size", () => {
    expect(nearViewport(box(1800), viewport, 800)).toBe(false)
    expect(nearViewport({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }, viewport, 800)).toBe(false)
  })
})
