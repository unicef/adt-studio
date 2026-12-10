import { describe, it, expect } from "vitest";
import { pageLayoutBlocks } from "../page-layout.js";

const BOUNDS: [number, number, number, number] = [0, 0, 600, 800];
const line = (text: string) => ({ text });

describe("pageLayoutBlocks", () => {
  it("turns text and picture blocks into page fractions", () => {
    const blocks = pageLayoutBlocks(
      {
        blocks: [
          { type: "text", bbox: { x: 330, y: 100, w: 240, h: 120 }, lines: [line("Raven gave Hyena some feathers,"), line("which he made into wings.")] },
          { type: "image", bbox: { x: 30, y: 90, w: 280, h: 300 } },
        ],
      },
      BOUNDS,
    );
    expect(blocks[0]).toMatchObject({ kind: "image", x: 0.05, words: 0 });
    expect(blocks[1]).toMatchObject({ kind: "text", x: 0.55, y: 0.125, w: 0.4, h: 0.15, words: 10 });
  });

  it("marks a short line at the page edge as furniture and drops specks and empty text", () => {
    const blocks = pageLayoutBlocks(
      {
        blocks: [
          { type: "text", bbox: [290, 770, 310, 785], lines: [line("3")] },
          { type: "image", bbox: { x: 10, y: 10, w: 10, h: 10 } },
          { type: "text", bbox: { x: 10, y: 300, w: 100, h: 20 }, lines: [line("   ")] },
        ],
      },
      BOUNDS,
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: "furniture", words: 1 });
  });

  it("clamps boxes that bleed off the page", () => {
    const [block] = pageLayoutBlocks({ blocks: [{ type: "image", bbox: { x: -20, y: -20, w: 700, h: 900 } }] }, BOUNDS);
    expect(block).toMatchObject({ x: 0, y: 0, w: 1, h: 1 });
  });
});

describe("pageLayoutBlocks line merging", () => {
  const verse = (y: number) => ({ type: "text", bbox: { x: 200, y, w: 150, h: 12 }, lines: [line("O chão estava tomado")] });

  it("joins one-line blocks of a stanza but keeps stanzas and paragraphs apart", () => {
    const blocks = pageLayoutBlocks(
      {
        blocks: [
          verse(100), verse(114), verse(128), // one stanza
          verse(170), verse(184), // the next, after a blank line
          { type: "text", bbox: { x: 200, y: 400, w: 150, h: 60 }, lines: [line("a b"), line("c d"), line("e f")] },
          { type: "text", bbox: { x: 200, y: 480, w: 150, h: 40 }, lines: [line("g h"), line("i j")] },
        ],
      },
      BOUNDS,
    );
    expect(blocks.map((block) => block.words)).toEqual([12, 8, 6, 4]);
    expect(blocks[0]).toMatchObject({ kind: "text", y: 0.125 });
  });
});
