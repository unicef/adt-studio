import { describe, expect, it } from "vitest"
import { fitCols, resultsFontSize } from "./fitCols"

const card = { min: 190, max: 640, gap: 12, heightOf: (w: number) => w * 0.62 + 90 }

describe("fitCols", () => {
  it("gives a short book large cards that all fit", () => {
    const fit = fitCols(4, 1200, 900, card)
    expect(fit.width).toBeLessThanOrEqual(640)
    const rows = Math.ceil(4 / fit.cols)
    expect(rows * fit.height + (rows - 1) * 12).toBeLessThanOrEqual(900)
    expect(fitCols(4, 1200, 900, card).cols).toBeLessThanOrEqual(fitCols(40, 1200, 900, card).cols)
  })

  it("gives a long book the most columns at the minimum width, and it scrolls", () => {
    const fit = fitCols(200, 1000, 500, card)
    expect(fit.width).toBeGreaterThanOrEqual(190)
    expect(fit.cols).toBe(Math.floor((1000 + 12) / (190 + 12)))
  })

  it("never goes over the maximum width", () => {
    expect(fitCols(1, 3000, 3000, card).width).toBeLessThanOrEqual(640)
  })

  it("always has at least one column", () => {
    expect(fitCols(10, 120, 100, card).cols).toBe(1)
  })
})

describe("fitCols grow (RV02)", () => {
  const quiz = { min: 280, max: 560, gap: 12, heightOf: () => 396, grow: 2 }
  it("fills a 4K area with few cards instead of one short row", () => {
    const plain = fitCols(6, 3790, 1800, { ...quiz, grow: undefined })
    expect(plain.cols).toBeGreaterThanOrEqual(6)
    const grown = fitCols(6, 3790, 1800, quiz)
    const rows = Math.ceil(6 / grown.cols)
    expect(rows).toBeGreaterThan(1)
    expect(rows * grown.height).toBeGreaterThan(1800 / 2)
    expect(grown.width).toBeLessThanOrEqual(560 * 2.5)
    expect(grown.cols).toBe(3)
  })
  it("leaves a list that already fills alone", () => {
    expect(fitCols(40, 1200, 900, { ...card, grow: 2 })).toEqual(fitCols(40, 1200, 900, card))
  })
})

describe("resultsFontSize", () => {
  it("follows the frame width between 13 and 18 px", () => {
    expect(resultsFontSize(1000)).toBe(13)
    expect(resultsFontSize(2500)).toBe(16)
    expect(resultsFontSize(5000)).toBe(18)
  })
})
