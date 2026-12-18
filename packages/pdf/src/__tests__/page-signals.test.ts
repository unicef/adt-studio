import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import mupdf from "mupdf";
import { extractPdf, type ExtractedPage } from "../extract.js";
import { recordPageStream } from "../page-stream-recorder.js";
import { countReplacementChars, newGlyphCounters } from "../source-signals.js";
import {
  createMaskAndBlendTestPdf,
  createSourceSignalsTestPdf,
  createTextTestPdf,
  BODY_TEXT,
  HIDDEN_WORD,
  OCR_TEXT,
  SIGNAL_PAGES,
} from "./source-signals-pdf.fixture.js";

// Lets one test make a signal pass throw inside a real extraction.
const passFailure = vi.hoisted(() => ({ enabled: false }));
vi.mock("../source-signals.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../source-signals.js")>();
  return {
    ...actual,
    // The real builder, handed draw ops that cannot be read: the failure happens inside it.
    buildPageSignals: (input: Parameters<typeof actual.buildPageSignals>[0]) => actual.buildPageSignals(
      passFailure.enabled ? { ...input, get parts(): never { throw new Error("occlusion pass failed"); } } : input,
    ),
  };
});

// Lets one test make the figure renders fail: the SVG render of a vector figure, and the
// crop of a figure out of the page render.
const renderFailure = vi.hoisted(() => ({ svg: false, crop: false }));
vi.mock("../svg-render.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../svg-render.js")>();
  return {
    ...actual,
    renderSvgToPng: async (...args: Parameters<typeof actual.renderSvgToPng>) => {
      if (renderFailure.svg) throw new Error("no SVG render");
      return actual.renderSvgToPng(...args);
    },
  };
});
vi.mock("../png-utils.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../png-utils.js")>();
  return {
    ...actual,
    cropPng: (...args: Parameters<typeof actual.cropPng>) => {
      if (renderFailure.crop) throw new Error("no crop");
      return actual.cropPng(...args);
    },
  };
});

afterEach(() => {
  passFailure.enabled = false;
  renderFailure.svg = false;
  renderFailure.crop = false;
  vi.restoreAllMocks();
});

const PAGE_COUNT = Object.keys(SIGNAL_PAGES).length;
/** The page as extraction stores it: everything except the transient signals. */
const stored = (pages: ExtractedPage[]) => pages.map(({ sourceSignals: _signals, pagePixels: _pixels, ...page }) => ({
  ...page,
  pageImage: { ...page.pageImage, buffer: page.pageImage.buffer.length },
  images: page.images.map((image) => ({ ...image, buffer: image.buffer.length })),
}));
const quiet = () => vi.spyOn(console, "warn").mockImplementation(() => {});

describe("countReplacementChars", () => {
  it("counts U+FFFD in the page's text", () => {
    expect(countReplacementChars("")).toBe(0);
    expect(countReplacementChars("plain text")).toBe(0);
    expect(countReplacementChars("a�b��")).toBe(3);
  });
});

describe("the recorder's glyph counters and paint flags", () => {
  it("AC-20: counts the glyphs of render mode 3 as invisible, and every glyph as shown", () => {
    const doc = mupdf.PDFDocument.openDocument(createSourceSignalsTestPdf(), "application/pdf");
    try {
      const ocr = newGlyphCounters();
      recordPageStream(doc.loadPage(SIGNAL_PAGES.ocr - 1), { glyphCounters: ocr });
      expect(ocr).toEqual({ totalGlyphs: OCR_TEXT.length, unmappedGlyphs: 0, invisibleGlyphs: OCR_TEXT.length });

      const word = newGlyphCounters();
      const ops = recordPageStream(doc.loadPage(SIGNAL_PAGES.hiddenWord - 1), { glyphCounters: word });
      expect(word).toEqual({ totalGlyphs: BODY_TEXT.length + HIDDEN_WORD.length, unmappedGlyphs: 0, invisibleGlyphs: HIDDEN_WORD.length });
      // Invisible text is still no draw op.
      expect(ops.filter((op) => op.kind === "fillText")).toHaveLength(1);
    } finally {
      doc.destroy();
    }
  });

  it("returns the same ops with and without counters", () => {
    const doc = mupdf.PDFDocument.openDocument(createSourceSignalsTestPdf(), "application/pdf");
    try {
      for (let index = 0; index < PAGE_COUNT; index++) {
        const page = doc.loadPage(index);
        expect(recordPageStream(page, { glyphCounters: newGlyphCounters() })).toEqual(recordPageStream(page));
      }
    } finally {
      doc.destroy();
    }
  });

  it("marks a fill that shapes a soft mask, one drawn through it and one in a blended group, and nothing else", () => {
    const doc = mupdf.PDFDocument.openDocument(createMaskAndBlendTestPdf(), "application/pdf");
    try {
      const fills = recordPageStream(doc.loadPage(0)).filter((op) => op.kind === "fillPath");
      const flags = fills.map((op) => ({ color: op.kind === "fillPath" ? op.color : "", softMask: op.softMask, blendMode: op.kind === "fillPath" ? op.blendMode : undefined }));
      expect(flags).toEqual([
        { color: "#ffffff", softMask: "shape", blendMode: undefined },   // the mask's own shape
        { color: "#ff0000", softMask: "through", blendMode: undefined }, // the fill seen through the mask
        // The mask ended with the fill's own graphics state.
        { color: "#00ff00", softMask: undefined, blendMode: "Multiply" },
        { color: "#0000ff", softMask: undefined, blendMode: undefined },
        // The form drawn through the mask: mupdf applies the mask to each of the form's
        // two fills, inside and after the form's own clip.
        { color: "#ffffff", softMask: "shape", blendMode: undefined },
        { color: "#00ffff", softMask: "through", blendMode: undefined },
        { color: "#ffffff", softMask: "shape", blendMode: undefined },
        { color: "#ffff00", softMask: "through", blendMode: undefined },
        { color: "#ff00ff", softMask: undefined, blendMode: undefined },
      ]);
      expect(Object.keys(fills[3])).not.toContain("softMask");
      expect(Object.keys(fills[3])).not.toContain("blendMode");
    } finally {
      doc.destroy();
    }
  });

  it("keeps a soft mask active across a clip that begins and ends inside it", () => {
    // mupdf ends a mask's scope with popClip, as it ends a clip's. A page that draws, through
    // one mask: a clipped fill, then a fill after that clip, then one after the mask.
    const square = (x: number) => {
      const path = new mupdf.Path();
      path.rect(x, 0, x + 10, 10);
      return path;
    };
    const gray = mupdf.ColorSpace.DeviceGray;
    const identity = mupdf.Matrix.identity;
    const page = {
      run(device: InstanceType<typeof mupdf.Device>) {
        device.beginMask([0, 0, 100, 100], true, gray, [0]);
        device.fillPath(square(0), false, identity, gray, [1], 1);
        device.endMask();
        device.clipPath(square(10), false, identity);
        device.fillPath(square(20), false, identity, gray, [0], 1);
        device.popClip();
        device.fillPath(square(30), false, identity, gray, [0], 1);
        device.popClip();
        device.fillPath(square(40), false, identity, gray, [0], 1);
      },
    };
    const ops = recordPageStream(page as never);
    expect(ops.map((op) => [op.bbox.x0, op.softMask])).toEqual([[0, "shape"], [20, "through"], [30, "through"], [40, undefined]]);
    // The clip is read as it was drawn: on the fill inside it only.
    expect(ops.map((op) => op.clipBounds?.x0 ?? null)).toEqual([null, 10, null, null]);
  });

  it("gives each op the area that all its active clips leave, also after a soft mask", () => {
    const rect = (x0: number, y0: number, x1: number, y1: number) => {
      const path = new mupdf.Path();
      path.rect(x0, y0, x1, y1);
      return path;
    };
    const gray = mupdf.ColorSpace.DeviceGray;
    const identity = mupdf.Matrix.identity;
    const page = {
      run(device: InstanceType<typeof mupdf.Device>) {
        const paint = () => device.fillPath(rect(0, 0, 612, 792), false, identity, gray, [0], 1);
        device.clipPath(rect(0, 0, 100, 100), false, identity);       // a frame
        device.clipPath(rect(0, 0, 612, 792), false, identity);       // inside it, a form's own box: the page
        paint();                                                       // 0: what the frame leaves
        device.popClip();
        device.clipPath(rect(50, 50, 200, 200), false, identity);
        paint();                                                       // 1: where the two overlap
        device.popClip();
        device.clipPath(rect(300, 300, 400, 400), false, identity);
        paint();                                                       // 2: the two do not overlap, nothing
        device.popClip();
        device.beginMask([0, 0, 612, 792], true, gray, [0]);
        device.fillPath(rect(0, 0, 10, 10), false, identity, gray, [1], 1); // 3: the mask's shape
        device.endMask();
        paint();                                                       // 4: through the mask, in the frame
        device.popClip();                                              // ends the mask
        paint();                                                       // 5: still in the frame
        device.popClip();
        paint();                                                       // 6: no clip
      },
    };
    const ops = recordPageStream(page as never);
    const frame = { x0: 0, y0: 0, x1: 100, y1: 100 };
    expect(ops.map((op) => op.clipBounds).filter((_bounds, index) => index !== 2)).toEqual([
      frame, { x0: 50, y0: 50, x1: 100, y1: 100 }, frame, frame, frame, null,
    ]);
    const nothing = ops[2].clipBounds!;
    expect((nothing.x1 - nothing.x0) * (nothing.y1 - nothing.y0)).toBe(0);
    // The innermost clip alone, as extraction reads it, is the form's box on the first fill.
    expect(ops[0].activeClipBbox).toEqual({ x0: 0, y0: 0, x1: 612, y1: 792 });
  });

  it("counts a run drawn as fill and stroke once, as the text layer has it", () => {
    const doc = mupdf.PDFDocument.openDocument(createSourceSignalsTestPdf(), "application/pdf");
    try {
      const page = doc.loadPage(SIGNAL_PAGES.textModes - 1);
      const counters = newGlyphCounters();
      recordPageStream(page, { glyphCounters: counters });
      // "ABCD" filled, "EFGHI" filled and stroked, "JKL" stroked only.
      expect(counters).toEqual({ totalGlyphs: 12, unmappedGlyphs: 0, invisibleGlyphs: 0 });
      expect(page.toStructuredText("").asText().replace(/\s/g, "")).toBe("ABCDEFGHIJKL");
    } finally {
      doc.destroy();
    }
  });

  it("counts text that is stroked as a clip (a stroke in a pattern), once per text object", () => {
    const words = new mupdf.Text();
    words.showString(new mupdf.Font("Helvetica"), [12, 0, 0, 12, 100, 700], "EFGHI");
    const again = new mupdf.Text();
    again.showString(new mupdf.Font("Helvetica"), [12, 0, 0, 12, 100, 700], "EFGHI");
    const identity = mupdf.Matrix.identity;
    const stroke = new mupdf.StrokeState({ lineCap: "Butt", lineJoin: "Miter", lineWidth: 1, miterLimit: 10 });
    const count = (run: (device: InstanceType<typeof mupdf.Device>) => void) => {
      const counters = newGlyphCounters();
      recordPageStream({ run } as never, { glyphCounters: counters });
      return counters.totalGlyphs;
    };
    expect(count((device) => { device.clipStrokeText(words, stroke, identity); device.popClip(); })).toBe(5);
    // Filled in a pattern and stroked in a pattern: one text object, twice.
    expect(count((device) => {
      device.clipText(words, identity); device.popClip();
      device.clipStrokeText(words, stroke, identity); device.popClip();
    })).toBe(5);
    // The same words as another text object are another run.
    expect(count((device) => {
      device.clipText(words, identity); device.popClip();
      device.clipStrokeText(again, stroke, identity); device.popClip();
    })).toBe(10);
  });

  it("counts what the text layer has, whichever way a run is drawn", () => {
    const run = (mode: number, y: number, text = "EFGHI") => `BT /F1 12 Tf ${mode} Tr 100 ${y} Td (${text}) Tj ET`;
    const cases: Array<[name: string, content: string, glyphs: number]> = [
      ["fill and stroke, in one array of strings", "BT /F1 12 Tf 2 Tr 100 700 Td [(EF) -200 (GHI)] TJ ET", 5],
      ["fill and stroke, then another run stroked", `${run(2, 700)} ${run(1, 680, "JKL")}`, 8],
      ["filled, then another run stroked", `${run(0, 700)} ${run(1, 680, "JKL")}`, 8],
      // The same words drawn twice by two operations are two runs, also in the text layer.
      ["filled, then drawn again as a stroke", `${run(0, 700)} ${run(1, 700)}`, 10],
      ["filled twice", `${run(0, 700)} ${run(0, 700)}`, 10],
      // A run that is also a clip is in the text layer twice.
      ["fill and clip", `q ${run(4, 700)} Q`, 10],
      ["stroke and clip", `q ${run(5, 700)} Q`, 10],
      ["fill, stroke and clip", `q ${run(6, 700)} Q`, 10],
      ["clip only", `q ${run(7, 700)} Q`, 5],
      ["invisible", run(3, 700), 5],
    ];
    for (const [name, content, glyphs] of cases) {
      const doc = mupdf.PDFDocument.openDocument(createTextTestPdf(content), "application/pdf");
      try {
        const page = doc.loadPage(0);
        const counters = newGlyphCounters();
        recordPageStream(page, { glyphCounters: counters });
        expect(counters.totalGlyphs, name).toBe(glyphs);
        expect(page.toStructuredText("").asText().replace(/\s/g, ""), name).toHaveLength(glyphs);
        expect(counters.invisibleGlyphs, name).toBe(name === "invisible" ? 5 : 0);
      } finally {
        doc.destroy();
      }
    }
  });
});

// One extraction of the ten-page fixture per mode; the default 5 s is too tight on a busy machine.
describe("page signals in extraction", { timeout: 120_000 }, () => {
  let pages: ExtractedPage[];
  const page = (name: keyof typeof SIGNAL_PAGES) => pages[SIGNAL_PAGES[name] - 1];
  const signals = (name: keyof typeof SIGNAL_PAGES) => page(name).sourceSignals!;

  beforeAll(async () => {
    quiet();
    // Figure grouping off: every raster stays an image of its own.
    pages = (await extractPdf({ pdfBuffer: createSourceSignalsTestPdf(), vectorTextGrouping: false })).pages;
  });

  it("gives every page its signals, with the ink fraction of the pixel pass", () => {
    expect(pages).toHaveLength(PAGE_COUNT);
    for (const item of pages) {
      expect(item.sourceSignals).not.toBeNull();
      expect(item.sourceSignals?.inkFraction).toBe(item.pagePixels?.inkFraction);
      expect(item.sourceSignals?.truncated).toEqual([]);
    }
  });

  it("AC-20: counts invisible glyphs on a scan with an OCR layer and on a digital page", () => {
    expect(signals("ocr")).toMatchObject({ totalGlyphs: OCR_TEXT.length, invisibleGlyphs: OCR_TEXT.length, unmappedGlyphs: 0, replacementChars: 0 });
    // mupdf still returns the invisible text as text.
    expect(page("ocr").text).toContain(OCR_TEXT);
    expect(signals("hiddenWord")).toMatchObject({ totalGlyphs: BODY_TEXT.length + HIDDEN_WORD.length, invisibleGlyphs: HIDDEN_WORD.length });
    expect(signals("rotated")).toMatchObject({ totalGlyphs: 0, invisibleGlyphs: 0 });
  });

  it("AC-7: reads the rotation and whether the page boxes differ", () => {
    expect(signals("rotated")).toMatchObject({ rotate: 90, cropBoxDiffers: false, trimBoxDiffers: false });
    expect(signals("cropped")).toMatchObject({ rotate: 0, cropBoxDiffers: true, trimBoxDiffers: false });
    expect(signals("bleed")).toMatchObject({ rotate: 0, cropBoxDiffers: false, trimBoxDiffers: true });
    expect(signals("ocr")).toMatchObject({ rotate: 0, cropBoxDiffers: false, trimBoxDiffers: false });
  });

  it("AC-22: reports the rasters under an opaque panel, and none of the others", () => {
    const byWidth = (width: number) => page("occlusion").images.find((image) => image.width === width)!.imageId;
    expect(page("occlusion").images.filter((image) => image.renderMethod === "raster")).toHaveLength(8);
    // Under a white panel over its lower half, and under a small one in its middle (16 % of
    // it, read on the 32 x 32 grid). Not: painted over the panel, under a translucent
    // panel, under a panel clipped to 2 %, under text, under a panel drawn through a soft
    // mask. Once that mask has ended, a panel is opaque again.
    expect(signals("occlusion").occludedRasters).toEqual([
      { imageId: byWidth(31), coveredRatio: 0.5, byKind: "fill" },
      { imageId: byWidth(27), coveredRatio: 0.1406, byKind: "fill" },
      { imageId: byWidth(20), coveredRatio: 0.5, byKind: "fill" },
    ]);
    expect(signals("occlusion").occludedRasters.map((entry) => entry.imageId)).not.toContain(byWidth(30));
    expect(signals("colors").occludedRasters).toEqual([]);
  });

  it("a placed graphic that its frame crops away from a picture does not cover it", () => {
    expect(page("nestedClip").images.filter((image) => image.renderMethod === "raster")).toHaveLength(1);
    expect(signals("nestedClip").occludedRasters).toEqual([]);
    expect(signals("textModes")).toMatchObject({ totalGlyphs: 12, invisibleGlyphs: 0 });
  });

  it("AC-9: counts an image that cannot be decoded, and extraction still completes", () => {
    expect(signals("corruptImage")).toMatchObject({ imageDecodeFailed: 1, figureRenderFailed: 0, orientationNotApplied: 0 });
    expect(page("corruptImage").images.map((image) => image.width)).toEqual([25]);
    expect(signals("ocr")).toMatchObject({ imageDecodeFailed: 0, figureRenderFailed: 0, orientationNotApplied: 0 });
  });

  it("AC-9: an orientation that is not applied is counted apart and is no failure", () => {
    expect(signals("skewed")).toMatchObject({ orientationNotApplied: 1, imageDecodeFailed: 0, figureRenderFailed: 0 });
    expect(page("skewed").images).toHaveLength(1);
  });

  it("records each raster's colour class and masks", () => {
    const facts = new Map(signals("colors").rasters.map((raster) => [raster.imageId, raster]));
    const of = (width: number, height: number) => {
      const image = page("colors").images.find((item) => item.width === width && item.height === height)!;
      const { imageId: _id, ...rest } = facts.get(image.imageId)!;
      return rest;
    };
    expect(signals("colors").rasters).toHaveLength(4);
    expect(of(4, 4)).toEqual({ colorClass: "cmyk", imageMask: false, softMask: false });
    expect(of(5, 5)).toEqual({ colorClass: "indexed", imageMask: false, softMask: false });
    expect(of(6, 6)).toEqual({ colorClass: "gray", imageMask: false, softMask: false });
    expect(of(8, 8)).toEqual({ colorClass: "rgb", imageMask: false, softMask: true });
    // The extractor does not extract a stencil mask (`/ImageMask`): it has no entry, and
    // it is counted with the images that could not be decoded.
    expect(page("colors").images.some((image) => image.width === 8 && image.height === 7)).toBe(false);
    expect(signals("colors").imageDecodeFailed).toBe(1);
    // One entry per image of the page, in the order of the images.
    for (const item of pages) {
      expect(item.sourceSignals?.rasters.map((raster) => raster.imageId))
        .toEqual(item.images.filter((image) => image.renderMethod === "raster").map((image) => image.imageId));
    }
  });

  it("counts the page's annotations", () => {
    expect(signals("annotated").annotations).toBe(2);
    expect(signals("ocr").annotations).toBe(0);
  });

  it("AC-9: counts a figure that cannot be rendered or cropped, and the page is extracted without it", async () => {
    quiet();
    // Figure extraction "auto" on the occlusion page: vector figures, and one figure cropped from the page render.
    const options = { pdfBuffer: createSourceSignalsTestPdf(), startPage: SIGNAL_PAGES.occlusion, endPage: SIGNAL_PAGES.occlusion, keepCoveredRasters: true };
    const count = (extracted: ExtractedPage, method: string) => extracted.images.filter((image) => image.renderMethod === method).length;
    const clean = (await extractPdf(options)).pages[0];
    expect(count(clean, "vector")).toBeGreaterThan(1);
    expect(count(clean, "page-crop")).toBe(1);
    expect(clean.sourceSignals).toMatchObject({ figureRenderFailed: 0, imageDecodeFailed: 0 });

    renderFailure.svg = true;
    const noVector = (await extractPdf(options)).pages[0];
    expect(count(noVector, "vector")).toBe(0);
    expect(noVector.sourceSignals).toMatchObject({ figureRenderFailed: count(clean, "vector"), imageDecodeFailed: 0, orientationNotApplied: 0 });
    expect([count(noVector, "raster"), count(noVector, "page-crop")]).toEqual([count(clean, "raster"), 1]);

    renderFailure.svg = false;
    renderFailure.crop = true;
    const noCrop = (await extractPdf(options)).pages[0];
    expect(count(noCrop, "page-crop")).toBe(0);
    expect(noCrop.sourceSignals?.figureRenderFailed).toBeGreaterThanOrEqual(1);
    // One count per figure the page is missing.
    expect(noCrop.sourceSignals?.figureRenderFailed).toBe(clean.images.length - noCrop.images.length);
    expect(count(noCrop, "raster")).toBe(count(clean, "raster"));
  });

  it("AC-38: a failing signal pass leaves every page extracted unchanged, without signals", async () => {
    const warn = quiet();
    passFailure.enabled = true;
    const failed = (await extractPdf({ pdfBuffer: createSourceSignalsTestPdf(), vectorTextGrouping: false })).pages;
    expect(failed.map((item) => item.sourceSignals)).toEqual(Array(PAGE_COUNT).fill(null));
    expect(stored(failed)).toEqual(stored(pages));
    expect(warn.mock.calls.some((call) => String(call[0]).includes("source signals"))).toBe(true);
  });

  it("a raster grouped into a figure is not reported as covered by that figure's shapes", async () => {
    quiet();
    // Figure extraction "auto": a small panel inside a picture makes one figure of the two,
    // and the picture under it is kept as well.
    const auto = (await extractPdf({
      pdfBuffer: createSourceSignalsTestPdf(), startPage: SIGNAL_PAGES.occlusion, endPage: SIGNAL_PAGES.occlusion, keepCoveredRasters: true,
    })).pages[0];
    const under = auto.images.find((image) => image.width === 27 && image.renderMethod === "raster")!;
    const group = auto.extractionDebug?.groups.find((item) => item.coveredRasterImageIds?.includes(under.imageId));
    expect(group).toBeDefined();
    const occluded = auto.sourceSignals?.occludedRasters.map((entry) => entry.imageId);
    expect(occluded).not.toContain(under.imageId);
    // The panels over the two other pictures belong to no figure of those pictures.
    expect(occluded).toEqual([31, 20].map((width) => auto.images.find((image) => image.width === width)!.imageId));
  });

  it("lists the colour facts of the rasters the page keeps, not of one a figure replaced", async () => {
    quiet();
    // Figure extraction "all": the picture under the small panel is replaced by the figure of the two.
    const all = (await extractPdf({ pdfBuffer: createSourceSignalsTestPdf(), startPage: SIGNAL_PAGES.occlusion, endPage: SIGNAL_PAGES.occlusion })).pages[0];
    const rasters = all.images.filter((image) => image.renderMethod === "raster");
    expect(rasters.map((image) => image.width)).not.toContain(27);
    expect(rasters).toHaveLength(7);
    expect(all.sourceSignals?.rasters.map((raster) => raster.imageId)).toEqual(rasters.map((image) => image.imageId));
    expect(all.sourceSignals?.occludedRasters.map((entry) => entry.imageId)).toEqual([31, 20].map((width) => rasters.find((image) => image.width === width)!.imageId));
  });

  it("combines the two pages of a spread", async () => {
    quiet();
    // Pages 2 and 3 as one spread: the hidden word, and the rotated page.
    const spread = (await extractPdf({ pdfBuffer: createSourceSignalsTestPdf(), startPage: 1, endPage: 3, spreadMode: true, vectorTextGrouping: false })).pages[1];
    expect(spread.pageId).toBe("pg002003");
    expect(spread.sourceSignals).toMatchObject({
      totalGlyphs: BODY_TEXT.length + HIDDEN_WORD.length, invisibleGlyphs: HIDDEN_WORD.length, rotate: 90,
      cropBoxDiffers: false, trimBoxDiffers: false, annotations: 0,
    });
    expect(spread.sourceSignals?.inkFraction).toBe(spread.pagePixels?.inkFraction);

    // Pages 4 and 5: the first has a crop box of its own, the second a trim box.
    const boxes = (await extractPdf({ pdfBuffer: createSourceSignalsTestPdf(), startPage: 3, endPage: 5, spreadMode: true, vectorTextGrouping: false })).pages[1];
    expect(boxes.pageId).toBe("pg004005");

    // Pages 1 and 2 merged: both have text, the first only invisible text.
    const text = (await extractPdf({ pdfBuffer: createSourceSignalsTestPdf(), startPage: 1, endPage: 2, spreadPairs: [1], vectorTextGrouping: false })).pages[0];
    expect(text.pageId).toBe("pg001002");
    expect(text.sourceSignals).toMatchObject({
      totalGlyphs: OCR_TEXT.length + BODY_TEXT.length + HIDDEN_WORD.length, invisibleGlyphs: OCR_TEXT.length + HIDDEN_WORD.length, unmappedGlyphs: 0,
    });
    expect(boxes.sourceSignals).toMatchObject({ rotate: 0, cropBoxDiffers: true, trimBoxDiffers: true });
  });

  it("in a spread, what one page paints past its own edge does not cover the other page's picture", async () => {
    quiet();
    const spread = (await extractPdf({
      pdfBuffer: createSourceSignalsTestPdf(), startPage: SIGNAL_PAGES.annotated, endPage: SIGNAL_PAGES.spreadRight, spreadMode: true, vectorTextGrouping: false,
    })).pages[1];
    expect(spread.pageId).toBe("pg011012");
    const byWidth = (width: number) => spread.images.find((image) => image.width === width)!.imageId;
    // The right page's own picture is half under the panel; the left page's is not under it at all.
    expect(spread.sourceSignals?.occludedRasters).toEqual([{ imageId: byWidth(29), coveredRatio: 0.5, byKind: "fill" }]);
    expect(spread.sourceSignals?.rasters.map((raster) => raster.imageId)).toEqual([byWidth(28), byWidth(29)]);
    // Alone, the right page reads the same.
    expect(signals("spreadRight").occludedRasters).toEqual([{ imageId: page("spreadRight").images.find((image) => image.width === 29)!.imageId, coveredRatio: 0.5, byKind: "fill" }]);
  });

  it("keeps the counters of two extractions running at once apart", async () => {
    quiet();
    const options = { pdfBuffer: createSourceSignalsTestPdf(), startPage: SIGNAL_PAGES.corruptImage, endPage: SIGNAL_PAGES.skewed, vectorTextGrouping: false };
    const [first, second] = await Promise.all([extractPdf(options), extractPdf({ ...options, pdfBuffer: createSourceSignalsTestPdf() })]);
    for (const result of [first, second]) {
      expect(result.pages.map((item) => [item.sourceSignals?.imageDecodeFailed, item.sourceSignals?.orientationNotApplied])).toEqual([[1, 0], [0, 1]]);
    }
  });
});
