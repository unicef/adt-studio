// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { PooledThumbnail } from "./PooledThumbnail"
import { releaseThumbnail } from "./thumbnailPool"

const URL = "http://x/step-art/extract.webp"

function pooled() {
  const image = document.createElement("img")
  Object.defineProperty(image, "complete", { value: true })
  Object.defineProperty(image, "naturalWidth", { value: 1200 })
  releaseThumbnail(URL, image)
  return image
}

afterEach(cleanup)

describe("PooledThumbnail", () => {
  it("draws the kept picture at the size it is given, a number meaning px, and follows a new size", () => {
    const image = pooled()
    const picture = (width: number, height: number) => <PooledThumbnail url={URL} alt="" className="" style={{ width, height }} onMiss={() => {}} />
    const view = render(picture(582, 388))
    expect([image.style.width, image.style.height]).toEqual(["582px", "388px"])
    view.rerender(picture(300, 200))
    expect([image.style.width, image.style.height]).toEqual(["300px", "200px"])
  })

  it("keeps sizes with a unit, and numbers that have none", () => {
    const image = pooled()
    render(<PooledThumbnail url={URL} alt="" className="" style={{ width: "100%", opacity: 0.5 }} onMiss={() => {}} />)
    expect([image.style.width, image.style.opacity]).toEqual(["100%", "0.5"])
  })
})
