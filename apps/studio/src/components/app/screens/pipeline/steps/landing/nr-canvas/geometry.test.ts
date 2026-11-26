import { describe, expect, it } from "vitest"
import { asideWidth, fitBoard, spotlightGeometry } from "./geometry"

const STAGES = {
  quizzes: { ratios: [1.24, 1.24] as const, emH: 21, emHMin: 17, tileRatio: 1, nRest: 11, tileMin: 72 },
  captions: { ratios: [0.84, 0.84] as const, emH: Infinity, tileRatio: 1, nRest: 10, tileMin: 72 },
  toc: { ratios: [1.09, 1.09] as const, emH: 22, emHMin: 18, tileRatio: 1.6, nRest: 8, tileMin: 72 },
  easyRead: { ratios: [1.6, 1.6] as const, emH: 20, emHMin: 13, tileRatio: 2.2, nRest: 25, tileMin: 150 },
}

function at(vw: number, vh: number, stage: keyof typeof STAGES) {
  return spotlightGeometry({ cw: vw - asideWidth(vw), ch: vh - 56, vw, ...STAGES[stage] })
}

// Design §7 reference numbers: [card w, card h, cols, rows, tile, shown (capped) or undefined]
const REFERENCE: [number, number, keyof typeof STAGES, number, number, number, number, number, number?][] = [
  [1024, 700, "quizzes", 270, 217, 6, 2, 87],
  [1024, 700, "captions", 221, 263, 5, 2, 75],
  [1024, 700, "toc", 270, 247, 4, 2, 133],
  [1024, 700, "easyRead", 270, 168, 3, 3, 172, 8],
  [1280, 720, "quizzes", 312, 252, 6, 2, 79],
  [1280, 720, "captions", 218, 260, 10, 1, 73],
  [1280, 720, "toc", 287, 264, 4, 2, 117],
  [1280, 720, "easyRead", 384, 240, 5, 2, 157, 9],
  [1920, 1080, "quizzes", 474, 382, 6, 2, 186],
  [1920, 1080, "captions", 398, 474, 5, 2, 140],
  [1920, 1080, "toc", 416, 382, 4, 2, 243],
  [1920, 1080, "easyRead", 612, 382, 7, 4, 182],
  [2560, 1440, "quizzes", 668, 538, 6, 2, 264],
  [2560, 1440, "captions", 561, 668, 5, 2, 199],
  [2560, 1440, "toc", 587, 538, 4, 2, 342],
  [2560, 1440, "easyRead", 862, 538, 5, 5, 219],
  [3840, 2160, "quizzes", 729, 588, 4, 3, 381],
  [3840, 2160, "captions", 913, 1087, 5, 2, 328],
  [3840, 2160, "toc", 671, 616, 4, 2, 542],
  [3840, 2160, "easyRead", 896, 560, 5, 5, 392],
]

describe("spotlightGeometry matches the design reference (±2 px)", () => {
  for (const [vw, vh, stage, cardW, cardH, cols, rows, tile, shown] of REFERENCE) {
    it(`${stage} at ${vw}×${vh}`, () => {
      const g = at(vw, vh, stage)
      expect(Math.abs(g.cards[0] - cardW)).toBeLessThanOrEqual(2)
      expect(Math.abs(g.cardH - cardH)).toBeLessThanOrEqual(2)
      expect(g.board?.cols).toBe(cols)
      expect(g.board?.rows).toBe(rows)
      expect(Math.abs((g.board?.tile ?? 0) - tile)).toBeLessThanOrEqual(2)
      if (shown != null) expect(g.board?.capped).toBe(shown)
    })
  }

  it("leaves at most ~23% of the height empty (design rounds 23.1% down)", () => {
    for (const [vw, vh, stage] of REFERENCE) expect(at(vw, vh, stage).emptyShare).toBeLessThanOrEqual(0.235)
  })

  it("is a pure function of its inputs (skeleton == loaded)", () => {
    expect(at(1366, 768, "toc")).toEqual(at(1366, 768, "toc"))
  })
})

describe("fitBoard", () => {
  it("never scrolls: below the minimum it caps and leaves one cell for +N more", () => {
    const board = fitBoard(200, 1, 600, 200, 72, 300)
    expect(board.capped).toBe(board.cols * board.rows - 1)
    expect(board.tile).toBeGreaterThanOrEqual(72)
  })
  it("prefers a hole-free column count within 15%", () => {
    const board = fitBoard(12, 1, 1000, 500, 72, 400)
    expect(board.holes).toBe(0)
  })
})
