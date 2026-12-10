import { describe, it, expect } from "vitest"
import type { SourcePdfPageLayout } from "@adt/types"
import { candidateGroups, groupScore, mergeOverlapping, showcaseMarks } from "./extractShowcase"

const page = (n: number, blocks: SourcePdfPageLayout["blocks"]): SourcePdfPageLayout => ({ page: n, ratio: 0.75, blocks })
const text = (y: number, words = 20) => ({ kind: "text" as const, x: 0.1, y, w: 0.5, h: 0.1, words })
const picture = (area = 0.3) => ({ kind: "image" as const, x: 0, y: 0, w: Math.sqrt(area), h: Math.sqrt(area), words: 0 })
const label = (kind: string, info: { words: number; blocks: number; first: boolean }) => ({ title: `${kind}:${info.words}/${info.blocks}`, detail: info.first ? "first" : undefined })

describe("candidateGroups", () => {
  it("spreads picks over the range and puts the preferred page's group first", () => {
    const groups = Array.from({ length: 20 }, (_, index) => [index + 1])
    const picked = candidateGroups(groups, 7, 4)
    expect(picked[0]).toEqual([7])
    expect(picked).toHaveLength(4)
    expect(picked.flat().every((n) => n > 1)).toBe(true)
  })
})

describe("groupScore", () => {
  it("prefers text with a separate picture over text on a full-page background", () => {
    const together = [page(1, [picture(), text(0.5)])]
    const onBackground = [page(2, [{ ...picture(1), w: 1, h: 1 }, text(0.5)])]
    expect(groupScore(together)).toBeGreaterThan(groupScore(onBackground))
  })

  it("counts a full-page picture on its own page as a picture (a spread's illustration)", () => {
    const spread = [page(4, [text(0.2), text(0.4)]), page(5, [{ ...picture(1), w: 1, h: 1 }])]
    expect(groupScore(spread)).toBeGreaterThanOrEqual(100)
  })
})

describe("showcaseMarks", () => {
  it("gives each page one text note over all its blocks, numbered page by page, top to bottom", () => {
    const marks = showcaseMarks([page(1, [text(0.6, 10), text(0.2, 30), picture()]), page(2, [text(0.1, 5)])], label)
    expect(marks.map((mark) => [mark.page, mark.title])).toEqual([
      [0, "picture:0/1"],
      [0, "text:40/2"],
      [1, "text:5/1"],
    ])
    // The page's text note outlines each block and spans them all.
    expect(marks[1].group).toHaveLength(2)
    expect(marks[1].box).toMatchObject({ y: 0.2, h: expect.closeTo(0.5) })
    expect(marks.map((mark) => mark.detail)).toEqual(["first", "first", undefined])
  })

  it("mutes page backgrounds and edge text", () => {
    const marks = showcaseMarks([page(1, [{ ...picture(1), w: 1, h: 1 }, text(0.4), { kind: "furniture", x: 0.5, y: 0.95, w: 0.02, h: 0.02, words: 1 }])], label)
    expect(marks.filter((mark) => mark.tone === "muted").map((mark) => mark.title)).toEqual(["background:0/1", "edge:1/1"])
  })
})

describe("mergeOverlapping", () => {
  it("joins overlapping blocks and leaves separate ones alone", () => {
    const merged = mergeOverlapping([text(0.1, 10), { ...text(0.15, 3), x: 0.4, w: 0.3 }, text(0.5, 5)])
    expect(merged).toHaveLength(2)
    expect(merged[0]).toMatchObject({ x: 0.1, y: 0.1, words: 13 })
    expect(merged[0].w).toBeCloseTo(0.6)
  })
})
