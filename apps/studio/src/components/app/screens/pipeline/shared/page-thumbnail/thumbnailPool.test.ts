import { describe, expect, it } from "vitest"
import { claimThumbnail, releaseThumbnail } from "./thumbnailPool"

const picture = (complete = true) => ({ complete, naturalWidth: complete ? 500 : 0 }) as HTMLImageElement

describe("thumbnail pool", () => {
  it("has nothing for a picture never pooled", () => {
    expect(claimThumbnail("http://x/never")).toBeNull()
  })

  it("lends a pooled picture to one screen at a time, and takes it back", () => {
    const image = picture()
    releaseThumbnail("http://x/p1", image)
    expect(claimThumbnail("http://x/p1")).toBe(image)
    expect(claimThumbnail("http://x/p1")).toBeNull()
    releaseThumbnail("http://x/p1", image)
    expect(claimThumbnail("http://x/p1")).toBe(image)
  })

  it("never lends a picture that has not loaded", () => {
    releaseThumbnail("http://x/p2", picture(false))
    expect(claimThumbnail("http://x/p2")).toBeNull()
  })
})
