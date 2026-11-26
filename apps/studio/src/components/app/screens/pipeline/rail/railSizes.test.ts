import { describe, expect, it } from "vitest"
import { MAX_FIT, clampRailWidth, fitCells, fitRow, railTier, rowHeight, shotWidthFor, thumbBox } from "./railSizes"

describe("railTier", () => {
  it("picks the tier by viewport width (§3.2)", () => {
    expect(railTier(1280).width).toBe(232)
    expect(railTier(1366).width).toBe(232)
    expect(railTier(1920).width).toBe(256)
    expect(railTier(2560).width).toBe(320)
    expect(railTier(3840).width).toBe(400)
  })

  it("gives rows of thumbnail + 16", () => {
    expect(rowHeight(thumbBox(railTier(1280), true).h)).toBe(74)
    expect(rowHeight(thumbBox(railTier(1280), false).h)).toBe(84)
    expect(rowHeight(thumbBox(railTier(2560), false).h)).toBe(112)
    expect(rowHeight(thumbBox(railTier(3840), false).h)).toBe(136)
  })
})

describe("fitRow", () => {
  it("leaves long books at 1", () => {
    expect(fitRow(200, 900, 68)).toBe(1)
  })

  it("grows a short book until it fills the list, up to 1.4", () => {
    const scale = fitRow(11, 1500, 96)
    expect(scale).toBeGreaterThan(1)
    expect(scale).toBeLessThanOrEqual(MAX_FIT)
    expect(fitRow(2, 1240, 96)).toBe(MAX_FIT)
  })

  it("is 1 with no rows or no height", () => {
    expect(fitRow(0, 600, 68)).toBe(1)
    expect(fitRow(5, 0, 68)).toBe(1)
  })
})

describe("fitCells", () => {
  it("2 columns for 11 pages at 1280 (fills the height)", () => {
    expect(fitCells(11, 232, 520, 1.45).columns).toBe(2)
  })

  it("1 big column for 11 pages at 2560, 2 for 200 pages", () => {
    expect(fitCells(11, 320, 1240, 1.45).columns).toBe(1)
    expect(fitCells(200, 320, 1240, 1.45).columns).toBe(2)
  })

  it("3 columns for 200 pages at 3840", () => {
    expect(fitCells(200, 400, 1900, 1.45).columns).toBe(3)
  })

  it("keeps cells at least 96 px", () => {
    for (const columns of [1, 2, 3] as const) {
      const fit = fitCells(200, 232, 600, 1.45, columns)
      expect(fit.cellWidth >= 96 || fit.columns === 1).toBe(true)
    }
  })
})

describe("clampRailWidth / shotWidthFor", () => {
  it("clamps the drag to 200–420", () => {
    expect(clampRailWidth(120)).toBe(200)
    expect(clampRailWidth(999)).toBe(420)
    expect(clampRailWidth(300.4)).toBe(300)
  })

  it("never requests more than 384", () => {
    expect(shotWidthFor(84)).toBe(192)
    expect(shotWidthFor(150)).toBe(384)
    expect(shotWidthFor(150 * 1.4)).toBe(384)
  })
})
