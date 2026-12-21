import { describe, expect, it } from "vitest"
import { loaderSize } from "./loaderSize"

describe("loaderSize — the Storyboard loader takes the page's shape", () => {
  it.each([
    ["portrait", 1169 / 1568, { width: 313, height: 420 }],
    ["spread", 2326 / 1560, { width: 560, height: 376 }],
    ["landscape", 1190 / 840, { width: 560, height: 395 }],
    ["square", 1, { width: 420, height: 420 }],
  ])("%s", (_name, ratio, size) => {
    expect(loaderSize(ratio)).toEqual(size)
  })
})
