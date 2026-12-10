import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, beforeAll, vi, afterEach } from "vitest";
import { PNG } from "pngjs";
import mupdf from "mupdf";
import { extractPdf, type ExtractedPage, type ExtractResult } from "../extract.js";
import { renderPageFiltered } from "../watermarks.js";
import { samplePageEdges } from "../png-utils.js";
import {
  combineSpreadPixels,
  scanPagePixmap,
  scanPixels,
  PAGE_EDGE_SAMPLES,
  PAGE_PIXEL_STEP,
} from "../pixmap-signals.js";
import { createWatermarkedTestPdf } from "./create-test-pdf.js";

// Lets one test make the extractor's pixmap unreadable, so the real
// scanPagePixmap isolation runs inside a real extraction.
const scanFailure = vi.hoisted(() => ({ enabled: false }));
vi.mock("../pixmap-signals.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../pixmap-signals.js")>();
  return {
    ...actual,
    scanPagePixmap: (pixmap: Parameters<typeof actual.scanPagePixmap>[0]) =>
      actual.scanPagePixmap(scanFailure.enabled
        ? { ...pixmap, getPixels: () => { throw new Error("pixels unavailable"); }, getWidth: () => 1, getHeight: () => 1, getNumberOfComponents: () => 3, getStride: () => 3 }
        : pixmap),
  };
});

const RAVEN_PDF = resolve(import.meta.dirname, "../../../../tests/fixtures/raven.pdf");
const raven = () => Buffer.from(readFileSync(RAVEN_PDF));

afterEach(() => {
  scanFailure.enabled = false;
  vi.restoreAllMocks();
});

/** The page as extraction stores it: everything except the transient pixel signals.
 *  Image bytes are compared through their hash and length (a deep compare of the
 *  buffers themselves takes tens of seconds). */
const withoutPixels = (pages: ExtractedPage[]) => pages.map(({ pagePixels: _pagePixels, sourceSignals: _sourceSignals, ...page }) => ({
  ...page,
  pageImage: { ...page.pageImage, buffer: page.pageImage.buffer.length },
  images: page.images.map((image) => ({ ...image, buffer: image.buffer.length })),
}));

/** Pages 2 and 3 of raven as one spread (page 1 is the single cover). */
const SPREAD_OPTIONS = { startPage: 1, endPage: 3, spreadMode: true } as const;

/** The signals a scan of the stored page PNG gives. */
function scanOfStoredRender(page: ExtractedPage) {
  const { data, width, height } = PNG.sync.read(page.pageImage.buffer);
  return scanPixels(data, width, height, 4);
}

/** A white RGB buffer with a black block over the given rows. */
function rgbPage(width: number, height: number, blackRows: [number, number] = [0, 0]): Uint8Array {
  const pixels = new Uint8Array(width * height * 3).fill(255);
  for (let y = blackRows[0]; y < blackRows[1]; y++) pixels.fill(0, y * width * 3, (y + 1) * width * 3);
  return pixels;
}

describe("scanPixels", () => {
  it("measures the ink fraction on every fourth pixel, to four decimals", () => {
    expect(scanPixels(rgbPage(40, 40), 40, 40, 3).inkFraction).toBe(0);
    expect(scanPixels(rgbPage(40, 40, [0, 40]), 40, 40, 3).inkFraction).toBe(1);
    // Rows 0..11 are black: sampled rows 0, 4 and 8 of 10 sampled rows.
    const third = scanPixels(rgbPage(40, 40, [0, 12]), 40, 40, 3);
    expect(third.inkFraction).toBe(0.3);
    expect(third.samples).toBe((40 / PAGE_PIXEL_STEP) ** 2);
    expect(third.inkSamples).toBe(30);
  });

  it("treats near-white as paper and anything darker than 240 as ink", () => {
    expect(scanPixels(new Uint8Array(16 * 16 * 3).fill(240), 16, 16, 3).inkFraction).toBe(0);
    expect(scanPixels(new Uint8Array(16 * 16 * 3).fill(239), 16, 16, 3).inkFraction).toBe(1);
  });

  it("reads grayscale buffers and honours a row stride wider than the pixels", () => {
    const stride = 20;
    const pixels = new Uint8Array(stride * 8).fill(0);
    for (let y = 0; y < 8; y++) pixels.fill(255, y * stride, y * stride + 16);
    const scan = scanPixels(pixels, 16, 8, 1, stride);
    expect(scan.inkFraction).toBe(0);
    expect(scan.leftEdge).toHaveLength(PAGE_EDGE_SAMPLES);
    expect(new Set(scan.rightEdge)).toEqual(new Set([255]));
  });

  it("rejects a buffer that does not match its dimensions", () => {
    expect(() => scanPixels(new Uint8Array(10), 16, 16, 3)).toThrow();
    expect(() => scanPixels(new Uint8Array(0), 0, 0, 3)).toThrow();
  });

  it("pools the ink of a spread's halves and keeps the outer edges", () => {
    const left = scanPixels(rgbPage(40, 40, [0, 40]), 40, 40, 3);
    const right = scanPixels(rgbPage(40, 40), 40, 40, 3);
    const spread = combineSpreadPixels(left, right);
    expect(spread?.inkFraction).toBe(0.5);
    expect(spread?.leftEdge).toBe(left.leftEdge);
    expect(spread?.rightEdge).toBe(right.rightEdge);
    expect(combineSpreadPixels(left, null)).toBeNull();
  });
});

// Each test runs one or two real extractions; the default 5 s is too tight on a busy machine.
describe("page pixel signals in extraction", { timeout: 60_000 }, () => {
  let pages: ExtractResult["pages"];
  beforeAll(async () => {
    pages = (await extractPdf({ pdfBuffer: raven(), startPage: 1, endPage: 3 })).pages;
  });

  it("AC-18: pixmap edge samples equal samplePageEdges of the PNG", () => {
    for (const page of pages) {
      const fromPng = samplePageEdges(page.pageImage.buffer);
      expect(page.pagePixels?.leftEdge).toEqual(fromPng.leftEdge);
      expect(page.pagePixels?.rightEdge).toEqual(fromPng.rightEdge);
    }
  });

  it("AC-18: pixmap edge samples equal samplePageEdges of the PNG with text-watermark removal", async () => {
    const result = await extractPdf({ pdfBuffer: createWatermarkedTestPdf(), removeWatermarks: true });
    expect(result.pages.length).toBeGreaterThan(0);
    for (const page of result.pages) {
      const fromPng = samplePageEdges(page.pageImage.buffer);
      expect(page.pagePixels?.leftEdge).toEqual(fromPng.leftEdge);
      expect(page.pagePixels?.rightEdge).toEqual(fromPng.rightEdge);
    }
  });

  it("reports the ink fraction of the render that was stored", () => {
    for (const page of pages) {
      expect(page.pagePixels?.inkFraction).toBe(scanOfStoredRender(page).inkFraction);
      expect(page.pagePixels?.inkFraction).toBeGreaterThan(0);
      expect(page.pagePixels?.inkFraction).toBeLessThanOrEqual(1);
    }
  });

  it("pools both halves of a spread", async () => {
    const [cover, spread] = (await extractPdf({ pdfBuffer: raven(), ...SPREAD_OPTIONS })).pages;
    const { data, width, height } = PNG.sync.read(spread.pageImage.buffer);
    expect(width).toBe(cover.pageImage.width * 2);
    expect(spread.pagePixels?.samples).toBe((cover.pagePixels?.samples ?? 0) * 2);
    // The stitched render holds the same pixels as the two halves; the pooled
    // fraction can differ from a scan of the stitched image only by the grid phase.
    expect(spread.pagePixels?.inkFraction).toBeCloseTo(scanPixels(data, width, height, 4).inkFraction, 2);
  });

  it("AC-38: a failing pixel scan leaves the page extracted unchanged, without signals", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(scanPagePixmap({
      getPixels: () => { throw new Error("no pixels"); },
      getWidth: () => 10, getHeight: () => 10, getNumberOfComponents: () => 3, getStride: () => 30,
    })).toBeNull();
    expect(warn).toHaveBeenCalled();

    scanFailure.enabled = true;
    const failed = (await extractPdf({ pdfBuffer: raven(), startPage: 1, endPage: 3 })).pages;
    expect(failed.map((page) => page.pagePixels)).toEqual([null, null, null]);
    // The page signals need the ink fraction of this scan (PR 3b): none without it.
    expect(failed.map((page) => page.sourceSignals)).toEqual([null, null, null]);
    expect(pages.every((page) => page.sourceSignals)).toBe(true);
    expect(withoutPixels(failed)).toEqual(withoutPixels(pages));
  });

  it("AC-38: a failing pixel scan leaves a watermark-filtered extraction unchanged", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const clean = (await extractPdf({ pdfBuffer: createWatermarkedTestPdf(), removeWatermarks: true })).pages;
    scanFailure.enabled = true;
    const failed = (await extractPdf({ pdfBuffer: createWatermarkedTestPdf(), removeWatermarks: true })).pages;
    expect(clean.every((page) => page.pagePixels)).toBe(true);
    expect(failed.every((page) => page.pagePixels === null && page.sourceSignals === null)).toBe(true);
    expect(withoutPixels(failed)).toEqual(withoutPixels(clean));
  });

  it("AC-38: a failing pixel scan leaves a spread without signals and otherwise unchanged", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const clean = (await extractPdf({ pdfBuffer: raven(), ...SPREAD_OPTIONS })).pages;
    scanFailure.enabled = true;
    const failed = (await extractPdf({ pdfBuffer: raven(), ...SPREAD_OPTIONS })).pages;
    expect(failed).toHaveLength(2);
    expect(failed.map((page) => page.pagePixels)).toEqual([null, null]);
    expect(failed.map((page) => page.sourceSignals)).toEqual([null, null]);
    expect(withoutPixels(failed)).toEqual(withoutPixels(clean));
  });

  it("AC-38: a throwing pixmap callback does not change the filtered render", () => {
    const doc = mupdf.PDFDocument.openDocument(raven(), "application/pdf");
    try {
      const page = doc.loadPage(0);
      const plain = renderPageFiltered(page, 2, { watermarks: [] });
      const withThrow = renderPageFiltered(page, 2, { watermarks: [], onPixmap: () => { throw new Error("callback failed"); } });
      expect(plain).not.toBeNull();
      expect(withThrow?.equals(plain as Buffer)).toBe(true);
    } finally {
      doc.destroy();
    }
  });

  it("reports the signals of the fallback render when the filtered render fails after its scan", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const options = { pdfBuffer: createWatermarkedTestPdf(), removeWatermarks: true, startPage: 1, endPage: 1 };
    const [filtered] = (await extractPdf(options)).pages;
    // The first PNG encode of the extraction is the filtered page render.
    vi.spyOn(mupdf.Pixmap.prototype, "asPNG").mockImplementationOnce(() => { throw new Error("encode failed"); });
    const [fallback] = (await extractPdf(options)).pages;

    expect(fallback.pageImage.hash).not.toBe(filtered.pageImage.hash);
    const stored = scanOfStoredRender(fallback);
    expect(fallback.pagePixels?.inkFraction).toBe(stored.inkFraction);
    expect(fallback.pagePixels?.inkFraction).not.toBe(filtered.pagePixels?.inkFraction);
    expect(fallback.pagePixels?.leftEdge).toEqual(samplePageEdges(fallback.pageImage.buffer).leftEdge);
  });
});
