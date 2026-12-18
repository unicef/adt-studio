import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import * as mupdf from "mupdf";
import { extractPdf, type ExtractedPage } from "../extract.js";
import { countTextWatermarkSignatures } from "../source-signals.js";
import { detectTextWatermarks } from "../watermarks.js";
import { createStampedPdf, STAMPED_PAGES, STAMP_TEXT } from "./source-document-pdf.fixture.js";

// Lets one test make the detection throw, and another make it find nothing.
const detection = vi.hoisted(() => ({ mode: "real" as "real" | "throws" | "nothing" }));
vi.mock("../watermarks.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../watermarks.js")>();
  return {
    ...actual,
    detectTextWatermarks: (...args: Parameters<typeof actual.detectTextWatermarks>) => {
      if (detection.mode === "throws") throw new Error("no detection");
      if (detection.mode === "nothing") return [];
      return actual.detectTextWatermarks(...args);
    },
  };
});

afterEach(() => {
  detection.mode = "real";
  vi.restoreAllMocks();
});

const STAMP = STAMP_TEXT.replace(/\s/g, "");
const hasStamp = (page: ExtractedPage) => page.text.replace(/\s/g, "").includes(STAMP);
const counts = (pages: ExtractedPage[]) => pages.map((page) => page.sourceSignals?.textWatermarkSignatures);
/** What a page stores, without the signals. */
const stored = (pages: ExtractedPage[]) => pages.map(({ sourceSignals: _signals, ...page }) => page);

/**
 * SPEC-0021 AC-44: text-layer stamps are counted on each page when removal is
 * off, and nothing is removed.
 */
describe("countTextWatermarkSignatures", () => {
  it("counts a signature only near the line it matches, as removal does", () => {
    const doc = mupdf.Document.openDocument(createStampedPdf(), "application/pdf");
    try {
      const [stamp, ...others] = detectTextWatermarks(doc);
      expect(others).toEqual([]);
      const page = doc.loadPage(STAMPED_PAGES[0] - 1);
      const bounds = page.getBounds();
      const parts = [{ stext: page.toStructuredText(""), origin: [bounds[0], bounds[1]] as const }];
      // The same text stamped somewhere else is another signature, not on this page.
      const below: typeof stamp = { ...stamp, bbox: [stamp.bbox[0], stamp.bbox[1] + 2000, stamp.bbox[2], stamp.bbox[3] + 2000] };
      expect(countTextWatermarkSignatures(parts, [stamp])).toBe(1);
      expect(countTextWatermarkSignatures(parts, [stamp, below])).toBe(1);
      expect(countTextWatermarkSignatures(parts, [below])).toBe(0);
      // Another signature over the same place whose text the line does not have.
      expect(countTextWatermarkSignatures(parts, [stamp, { ...stamp, text: "OTHER" }])).toBe(1);
      // A line that has a signature's text but more besides is page text, which removal keeps.
      const body: typeof stamp = { ...stamp, text: "Body", bbox: [0, 0, 612, 792] };
      expect(countTextWatermarkSignatures(parts, [body])).toBe(0);
      expect(countTextWatermarkSignatures(parts, [])).toBe(0);
      expect(countTextWatermarkSignatures(parts, null)).toBeUndefined();
      expect(countTextWatermarkSignatures(parts, undefined)).toBeUndefined();
    } finally {
      doc.destroy();
    }
  });
});

describe("AC-44: text-layer stamps without removal", { timeout: 120_000 }, () => {
  let off: ExtractedPage[];
  beforeAll(async () => {
    off = (await extractPdf({ pdfBuffer: createStampedPdf(), vectorTextGrouping: false })).pages;
  });

  it("(a) counts the stamp on the pages that carry it, and 0 on the others", () => {
    expect(off).toHaveLength(6);
    expect(counts(off)).toEqual(off.map((page) => (STAMPED_PAGES.includes(page.pageNumber) ? 1 : 0)));
  });

  it("(b) removes nothing: the stamp stays in the text and the debug record names no watermark", () => {
    expect(off.filter(hasStamp).map((page) => page.pageNumber)).toEqual(STAMPED_PAGES);
    for (const page of off) {
      expect(page.extractionDebug).toBeDefined();
      expect(Object.keys(page.extractionDebug!)).not.toContain("watermarks");
      expect(Object.keys(page.extractionDebug!)).not.toContain("rasterWatermark");
    }
  });

  it("(b) what a page stores does not depend on what the detection found", async () => {
    detection.mode = "nothing";
    const blind = (await extractPdf({ pdfBuffer: createStampedPdf(), vectorTextGrouping: false })).pages;
    expect(counts(blind)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(stored(blind)).toEqual(stored(off));
  });

  it("(e) with removal on the stamp is removed, as before, and the signals do not carry the count", async () => {
    const on = (await extractPdf({ pdfBuffer: createStampedPdf(), vectorTextGrouping: false, removeWatermarks: true })).pages;
    expect(on.filter(hasStamp)).toEqual([]);
    for (const page of on) {
      expect(page.sourceSignals).not.toBeNull();
      expect(Object.keys(page.sourceSignals!)).not.toContain("textWatermarkSignatures");
      expect(page.extractionDebug?.watermarks).toHaveLength(1);
    }
  });

  it("(f) when the detection throws, no page carries the count and every page is extracted the same", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    detection.mode = "throws";
    const failed = (await extractPdf({ pdfBuffer: createStampedPdf(), vectorTextGrouping: false })).pages;
    for (const page of failed) {
      expect(page.sourceSignals).not.toBeNull();
      expect(Object.keys(page.sourceSignals!)).not.toContain("textWatermarkSignatures");
    }
    expect(stored(failed)).toEqual(stored(off));
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual(["[pdf] text watermark detection failed, continuing without it:"]);
  });

  it("with removal on, a detection that throws still fails the extraction, as before", async () => {
    detection.mode = "throws";
    await expect(extractPdf({ pdfBuffer: createStampedPdf(), vectorTextGrouping: false, removeWatermarks: true })).rejects.toThrow("no detection");
  });

  it("counts a stamp once on a spread, whichever of its pages carry it", async () => {
    // Pages 2 and 3 (only the right one stamped), then 4 and 5 (both stamped).
    const spreads = (await extractPdf({ pdfBuffer: createStampedPdf(), vectorTextGrouping: false, spreadMode: true })).pages;
    expect(spreads.map((page) => page.pageId)).toEqual(["pg001", "pg002003", "pg004005", "pg006"]);
    expect(counts(spreads)).toEqual([1, 1, 1, 0]);
  });
});
