import { describe, expect, it } from "vitest"
import { adoptThumbnail, claimThumbnail, findPooledThumbnail, hasPooledThumbnail, releaseThumbnail } from "./thumbnailPool"

const picture = (complete = true) => ({ complete, naturalWidth: complete ? 500 : 0 }) as HTMLImageElement
const preloaded = () => ({ complete: true, naturalWidth: 500, decode: () => Promise.resolve() }) as unknown as HTMLImageElement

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

  it("keeps a preloaded picture as the pooled one, without loading it again", async () => {
    const image = preloaded()
    await adoptThumbnail("http://x/shot?width=96", image)
    expect(hasPooledThumbnail("http://x/shot?width=96")).toBe(true)
    expect(claimThumbnail("http://x/shot?width=96")).toBe(image)
  })

  it("finds the widest pooled picture that matches", async () => {
    await adoptThumbnail("http://x/find?viewport=desktop&width=96", preloaded())
    await adoptThumbnail("http://x/find?viewport=desktop&width=200", preloaded())
    await adoptThumbnail("http://x/other?viewport=desktop&width=400", preloaded())
    expect(findPooledThumbnail((url) => url.startsWith("http://x/find?"))).toBe("http://x/find?viewport=desktop&width=200")
    expect(findPooledThumbnail((url) => url.startsWith("http://x/none?"))).toBeNull()
  })
})
