import { describe, it, expect } from "vitest";
import jpeg from "jpeg-js";
import { openPdfPageRenderer } from "../extract.js";
import { createTestPdf } from "./create-test-pdf.js";

describe("openPdfPageRenderer", () => {
  it("renders a page as a JPEG of the requested width", () => {
    const renderer = openPdfPageRenderer(createTestPdf());
    try {
      expect(renderer.pageCount).toBe(3);
      const image = renderer.renderJpeg(2, 120);
      expect(image.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(jpeg.decode(image).width).toBe(120);
    } finally {
      renderer.destroy();
    }
  });

  it("rejects pages outside the document", () => {
    const renderer = openPdfPageRenderer(createTestPdf());
    try {
      expect(() => renderer.renderJpeg(0, 120)).toThrow(RangeError);
      expect(() => renderer.renderJpeg(4, 120)).toThrow(RangeError);
    } finally {
      renderer.destroy();
    }
  });

  it("reports where pictures sit on a page, as page fractions", () => {
    const renderer = openPdfPageRenderer(createTestPdf());
    try {
      const layout = renderer.layout(3);
      expect(layout.page).toBe(3);
      expect(layout.ratio).toBeGreaterThan(0);
      const images = layout.blocks.filter((block) => block.kind === "image");
      expect(images.length).toBeGreaterThan(0);
      for (const block of layout.blocks) {
        expect(block.x).toBeGreaterThanOrEqual(0);
        expect(block.x + block.w).toBeLessThanOrEqual(1);
        expect(block.y + block.h).toBeLessThanOrEqual(1);
      }
      expect(() => renderer.layout(4)).toThrow(RangeError);
    } finally {
      renderer.destroy();
    }
  });
});
