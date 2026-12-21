import { describe, expect, it } from "vitest"
import { pdfPagesOf } from "../shared/pdfPages"
import { PDF_CARD_FRAME, pdfCardPlace, pdfCardSize } from "./pdfPageCardLayout"

const viewport = { width: 1440, height: 900 }

describe("pdfPagesOf", () => {
  it("reads both PDF pages of a joined page and one of a single page", () => {
    expect(pdfPagesOf({ pageId: "pg008009", pageNumber: 8 })).toEqual([8, 9])
    expect(pdfPagesOf({ pageId: "pg003", pageNumber: 3 })).toEqual([3])
    expect(pdfPagesOf({ pageId: "cover", pageNumber: 1 })).toEqual([1])
  })
})

describe("the PDF card beside the rail", () => {
  it("is 480 px wide for a spread and 340 px for a single page", () => {
    expect(pdfCardSize({ spread: true, ratio: 1.5, viewport }).width).toBe(480)
    expect(pdfCardSize({ spread: false, ratio: 0.75, viewport }).width).toBe(340)
  })

  it("makes a tall picture shorter so the card fits a low window", () => {
    const low = { width: 1280, height: 420 }
    const size = pdfCardSize({ spread: false, ratio: 0.7, viewport: low })
    expect(size.pictureHeight + PDF_CARD_FRAME).toBeLessThanOrEqual(low.height - 32)
  })

  it("opens 8 px right of the rail, centred on the row", () => {
    const place = pdfCardPlace({ row: { top: 400, height: 60 }, railRight: 240, width: 480, height: 380, viewport })
    expect(place).toEqual({ top: 240, left: 248, tail: 190 })
  })

  it("stays 16 px inside the window and still points at the row", () => {
    const last = pdfCardPlace({ row: { top: 820, height: 60 }, railRight: 240, width: 480, height: 380, viewport })
    expect(last.top + 380).toBe(900 - 16)
    expect(last.top + last.tail).toBe(850)
    expect(pdfCardPlace({ row: { top: 60, height: 60 }, railRight: 240, width: 480, height: 380, viewport }).top).toBe(16)
  })
})
