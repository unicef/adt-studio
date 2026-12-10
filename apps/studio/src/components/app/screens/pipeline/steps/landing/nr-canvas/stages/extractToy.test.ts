import { describe, expect, it } from "vitest"
import { sheetLayers } from "./extractToy"

describe("sheetLayers", () => {
  it("sorts one page's blocks into pictures, text and edges", () => {
    const layers = sheetLayers([
      {
        page: 6,
        ratio: 0.75,
        blocks: [
          { kind: "image", x: 0.1, y: 0.1, w: 0.4, h: 0.4, words: 0 },
          { kind: "text", x: 0.1, y: 0.6, w: 0.8, h: 0.1, words: 20 },
          { kind: "text", x: 0.12, y: 0.62, w: 0.2, h: 0.05, words: 1 },
          { kind: "furniture", x: 0.45, y: 0.95, w: 0.1, h: 0.02, words: 1 },
        ],
      },
    ])
    expect(layers.pictures).toHaveLength(1)
    expect(layers.text).toHaveLength(1)
    expect(layers.edges).toHaveLength(1)
    expect(layers.words).toBe(21)
    expect(layers.ratio).toBe(0.75)
  })

  it("keeps a page-sized picture under text on the paper", () => {
    const layers = sheetLayers([
      { page: 1, ratio: 0.75, blocks: [{ kind: "image", x: 0, y: 0, w: 1, h: 1, words: 0 }, { kind: "text", x: 0.1, y: 0.1, w: 0.5, h: 0.1, words: 5 }] },
    ])
    expect(layers.backgrounds).toHaveLength(1)
    expect(layers.pictures).toHaveLength(0)
  })

  it("places a spread's right page in the right half", () => {
    const layers = sheetLayers([
      { page: 8, ratio: 0.75, blocks: [] },
      { page: 9, ratio: 0.75, blocks: [{ kind: "text", x: 0, y: 0.2, w: 0.5, h: 0.1, words: 3 }] },
    ])
    expect(layers.ratio).toBe(1.5)
    expect(layers.pages).toEqual([
      { page: 8, x: 0, w: 0.5 },
      { page: 9, x: 0.5, w: 0.5 },
    ])
    expect(layers.text[0]).toEqual({ x: 0.5, y: 0.2, w: 0.25, h: 0.1 })
  })
})
