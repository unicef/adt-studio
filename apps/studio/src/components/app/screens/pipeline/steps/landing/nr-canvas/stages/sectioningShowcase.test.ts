import { describe, expect, it } from "vitest"
import type { SourcePdfBlock, SourcePdfPageLayout } from "@adt/types"
import { edgeBlocks, pdfPagesOf, sectionParts } from "./sectioningShowcase"

const text = (y: number, h: number, words = 20, x = 0.1, w = 0.6): SourcePdfBlock => ({ kind: "text", x, y, w, h, words })
const image = (x: number, y: number, w: number, h: number): SourcePdfBlock => ({ kind: "image", x, y, w, h, words: 0 })
const pageNumber: SourcePdfBlock = { kind: "furniture", x: 0.48, y: 0.95, w: 0.04, h: 0.02, words: 1 }
const layout = (page: number, blocks: SourcePdfBlock[], ratio = 0.75): SourcePdfPageLayout => ({ page, ratio, blocks })

describe("pdfPagesOf", () => {
  it("reads the PDF pages from the page id", () => {
    expect(pdfPagesOf("pg008009", 8)).toEqual([8, 9])
    expect(pdfPagesOf("pg001", 1)).toEqual([1])
  })
  it("falls back to the page number for any other id", () => {
    expect(pdfPagesOf("page-3", 3)).toEqual([3])
    expect(pdfPagesOf("pg12", 12)).toEqual([12])
  })
})

describe("sectionParts", () => {
  // Text on the left page, a picture on the right: the lab-triste spread shape.
  const spread = [layout(8, [text(0.1, 0.15), text(0.3, 0.15), pageNumber]), layout(9, [image(0.1, 0.1, 0.8, 0.8)])]

  it("guesses one part for a spread (never cuts at the page turn) and leaves the page number out", () => {
    const parts = sectionParts(spread, null)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({ words: 40, pictures: 1 })
    // The box spans both pages: x runs past 1 into the right page.
    expect(parts[0].box.x + parts[0].box.w).toBeGreaterThan(1.5)
  })

  it("cuts at the widest gaps when the real number of parts is known", () => {
    const parts = sectionParts(spread, 2)
    expect(parts.map((part) => [part.words, part.pictures])).toEqual([[40, 0], [0, 1]])
  })

  it("guesses a cut only at a tall gap on one page", () => {
    const page = [layout(1, [text(0.05, 0.1), text(0.17, 0.1), text(0.5, 0.1), text(0.62, 0.1)])]
    expect(sectionParts(page, null)).toHaveLength(2)
    expect(sectionParts(page, null, true)).toHaveLength(1)
  })

  it("draws nothing for a page with no text or pictures", () => {
    expect(sectionParts([layout(1, [pageNumber])], null)).toEqual([])
  })
})

describe("edgeBlocks", () => {
  it("keeps the page-edge blocks with their page", () => {
    expect(edgeBlocks([layout(4, [text(0.1, 0.2)]), layout(5, [pageNumber])])).toEqual([{ page: 1, box: pageNumber, words: 1 }])
  })
})
