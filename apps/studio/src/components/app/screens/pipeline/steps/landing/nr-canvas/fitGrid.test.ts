import { describe, expect, it } from "vitest"
import { fitCols, mapLayout, spotlightLayout, stripFit, thumbBucket } from "./fitGrid"

describe("fitCols", () => {
  it("picks the column count with the largest tile", () => {
    // 11 square tiles in a wide, short box: more columns win.
    const wide = fitCols(11, 1, 1200, 400)
    expect(wide.cols).toBeGreaterThanOrEqual(4)
    expect(wide.scroll).toBe(false)
    // The same tiles in a tall, narrow box: fewer columns.
    const tall = fitCols(11, 1, 400, 1200)
    expect(tall.cols).toBeLessThan(wide.cols)
  })

  it("prefers a column count without holes when it is nearly as large", () => {
    const result = fitCols(12, 1, 1000, 760, { gap: 10 })
    expect((result.cols * result.rows) % 12).toBe(0)
  })

  it("scrolls with min-size tiles when they cannot all fit", () => {
    const result = fitCols(200, 1, 600, 400, { min: 96 })
    expect(result.scroll).toBe(true)
    expect(result.tile).toBe(96)
    expect(result.cols).toBe(Math.floor((600 + 10) / (96 + 10)))
  })

  it("respects minCols and minRows", () => {
    const result = fitCols(5, 1, 2000, 300, { minCols: 2, minRows: 2 })
    expect(result.cols).toBeGreaterThanOrEqual(2)
    expect(result.rows).toBeGreaterThanOrEqual(2)
  })
})

describe("stripFit", () => {
  it("shows every tile when they fit", () => {
    expect(stripFit(500, 90, 10, 4)).toEqual({ shown: 4, more: 0 })
  })
  it("turns the last slot into +N when they do not", () => {
    expect(stripFit(500, 90, 10, 20)).toEqual({ shown: 4, more: 16 })
  })
})

describe("thumbBucket", () => {
  it("rounds up to shared buckets and applies the pixel ratio", () => {
    expect(thumbBucket(90)).toBe(200)
    expect(thumbBucket(150, 2)).toBe(400)
    expect(thumbBucket(700, 2)).toBe(1600)
    expect(thumbBucket(900, 2, 1200)).toBe(1200)
  })
})

describe("layouts depend only on the canvas size and the count", () => {
  it("spotlight switches from strip to rail at 1400 px and only with more than 3 items", () => {
    expect(spotlightLayout(800, 660, 10, 1).mode).toBe("strip")
    expect(spotlightLayout(1440, 1020, 10, 1).mode).toBe("rail")
    expect(spotlightLayout(1440, 1020, 3, 1).mode).toBe("strip")
    expect(spotlightLayout(1440, 1020, 0, 1).mode).toBe("none")
  })

  it("spotlight is identical for the same inputs (skeleton == loaded)", () => {
    expect(spotlightLayout(886, 708, 10, 1)).toEqual(spotlightLayout(886, 708, 10, 1))
  })

  it("spotlight hero fills the height left after the headline, strip and dock", () => {
    const layout = spotlightLayout(800, 660, 10, 1)
    const used = layout.padT + layout.head.height + layout.gap + layout.hero.height + layout.gap + layout.strip.labelH + layout.strip.tileH + layout.padB
    expect(used).toBeCloseTo(660, 0)
  })

  it("book map fills every cell: items + lens + closing tile = rows × cols", () => {
    for (const [W, H, n] of [[580, 630, 11], [800, 660, 11], [2080, 1384, 11], [3360, 2100, 26], [800, 660, 200]] as const) {
      const layout = mapLayout(W, H, n, 1)
      expect(layout.cells + layout.leftover).toBe(layout.fit.cols * layout.fit.rows)
      expect(layout.fit.cols).toBeGreaterThanOrEqual(2)
    }
  })

  it("book map with one item shows only the lens", () => {
    const layout = mapLayout(800, 660, 1, 1)
    expect(layout.lens).toBe(false)
    expect(layout.cells).toBe(1)
  })
})
