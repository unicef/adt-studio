import { describe, it, expect, vi } from "vitest";
import type { ImageStreamOp, PathStreamOp, StreamOp } from "../page-stream-recorder.js";
import {
  buildPageSignals, findOccludedRasters, imageColorClass, newFailureCounters, newGlyphCounters, OCCLUSION_BUDGET,
  readPageBoxSignals, readRasterFacts,
  type OcclusionRaster, type PageSignalsInput, type PdfPageLike,
} from "../source-signals.js";

let seq = 0;
const box = (x: number, y: number, width: number, height: number) => ({ x0: x, y0: y, x1: x + width, y1: y + height });
const fill = (x: number, y: number, width: number, height: number, over: Partial<PathStreamOp> = {}): StreamOp => ({
  kind: "fillPath", seqno: seq++, bbox: box(x, y, width, height), geomBbox: box(x, y, width, height),
  color: "#ffffff", alpha: 1, activeClipBbox: null, clipBounds: null, ...over,
});
const image = (x: number, y: number, width: number, height: number, over: Partial<ImageStreamOp> = {}): StreamOp => ({
  kind: "image", seqno: seq++, bbox: box(x, y, width, height), nativeWidth: 100, nativeHeight: 100,
  currentTransformationMatrix: [width, 0, 0, height, x, y], hasMask: false, activeClipBbox: null, clipBounds: null, activeClipPaths: [],
  blendMode: "Normal", alpha: 1, ...over,
});
const text = (x: number, y: number, width: number, height: number): StreamOp => ({
  kind: "fillText", seqno: seq++, bbox: box(x, y, width, height), glyphs: [], activeClipBbox: null, clipBounds: null,
});
/** A raster and the op that draws it, at the next seqno. */
function raster(imageId: string, x: number, y: number, width: number, height: number, over: Partial<OcclusionRaster> = {}): { raster: OcclusionRaster; op: StreamOp } {
  const op = image(x, y, width, height);
  return { raster: { imageId, bounds: { x, y, width, height }, streamSeqno: op.seqno, ownGroupBounds: [], ...over }, op };
}

describe("findOccludedRasters", () => {
  it("AC-22: reports a raster with an opaque fill painted after it over a tenth of its bounds", () => {
    const photo = raster("pg001_im001", 100, 100, 200, 100);
    const result = findOccludedRasters([photo.raster], [photo.op, fill(100, 100, 100, 50)]);
    expect(result.truncated).toBe(false);
    expect(result.occluded).toEqual([{ imageId: "pg001_im001", coveredRatio: 0.25, byKind: "fill" }]);
  });

  it("AC-22: a fill painted before the raster, a translucent one, or one clipped below a tenth does not count", () => {
    const before = fill(100, 100, 200, 100);
    const photo = raster("pg001_im001", 100, 100, 200, 100);
    expect(findOccludedRasters([photo.raster], [before, photo.op]).occluded).toEqual([]);
    expect(findOccludedRasters([photo.raster], [photo.op, fill(100, 100, 200, 100, { alpha: 0.5 })]).occluded).toEqual([]);
    expect(findOccludedRasters([photo.raster], [photo.op, fill(100, 100, 200, 100, { alpha: 0.94 })]).occluded).toEqual([]);
    expect(findOccludedRasters([photo.raster], [photo.op, fill(100, 100, 200, 100, { alpha: 0.95 })]).occluded).toHaveLength(1);
    // The fill covers the raster, but its clip lets only a 18 x 10 corner through: 0.9 % of the raster.
    const clipped = fill(100, 100, 200, 100, { clipBounds: box(100, 100, 18, 10) });
    expect(findOccludedRasters([photo.raster], [photo.op, clipped]).occluded).toEqual([]);
    // A fill over 9 % of the raster's width, and one over 12.5 % (the grid has 32 columns: 3 and 4 of them).
    expect(findOccludedRasters([photo.raster], [photo.op, fill(100, 100, 18, 100)]).occluded).toEqual([]);
    expect(findOccludedRasters([photo.raster], [photo.op, fill(100, 100, 25, 100)]).occluded)
      .toEqual([{ imageId: "pg001_im001", coveredRatio: 0.125, byKind: "fill" }]);
  });

  it("reads what every active clip leaves of an op, not the innermost clip alone", () => {
    // A placed graphic: its white artboard fills the page, the form's own box is the page,
    // and the frame it sits in lets a 100 x 100 corner through, away from the photo.
    const photo = raster("pg001_im001", 100, 400, 400, 300);
    const artboard = fill(0, 0, 612, 792, { activeClipBbox: box(0, 0, 612, 792), clipBounds: box(0, 0, 100, 100) });
    expect(findOccludedRasters([photo.raster], [photo.op, artboard]).occluded).toEqual([]);
    // The same for the raster itself: drawn inside a frame that shows a tenth of it, under a panel there.
    const framed = { ...photo.op, activeClipBbox: box(0, 0, 612, 792), clipBounds: box(100, 400, 40, 300) } as StreamOp;
    expect(findOccludedRasters([photo.raster], [framed, fill(100, 400, 40, 300)]).occluded)
      .toEqual([{ imageId: "pg001_im001", coveredRatio: 1, byKind: "fill" }]);
    // A clip that leaves nothing of an op: it paints nothing.
    const hidden = fill(100, 400, 400, 300, { clipBounds: box(0, 0, 0, 0) });
    expect(findOccludedRasters([photo.raster], [photo.op, hidden]).occluded).toEqual([]);
  });

  it("AC-22: text over the raster never occludes it", () => {
    const photo = raster("pg001_im001", 100, 100, 200, 100);
    expect(findOccludedRasters([photo.raster], [photo.op, text(100, 100, 200, 100)]).occluded).toEqual([]);
  });

  it("an opaque image painted after the raster counts as an image; a masked, stencil, blended or translucent one does not", () => {
    const photo = raster("pg001_im001", 100, 100, 200, 100);
    expect(findOccludedRasters([photo.raster], [photo.op, image(100, 100, 200, 50)]).occluded)
      .toEqual([{ imageId: "pg001_im001", coveredRatio: 0.5, byKind: "image" }]);
    for (const over of [{ hasMask: true }, { kind: "imageMask" as const }, { blendMode: "Multiply" as const }, { alpha: 0.5 }]) {
      expect(findOccludedRasters([photo.raster], [photo.op, image(100, 100, 200, 50, over)]).occluded).toEqual([]);
    }
  });

  it("a fill inside a blended group, one that shapes a soft mask or one drawn through a soft mask paints nothing opaque", () => {
    const photo = raster("pg001_im001", 100, 100, 200, 100);
    expect(findOccludedRasters([photo.raster], [photo.op, fill(100, 100, 200, 100, { blendMode: "Multiply" })]).occluded).toEqual([]);
    expect(findOccludedRasters([photo.raster], [photo.op, fill(100, 100, 200, 100, { softMask: "shape" })]).occluded).toEqual([]);
    expect(findOccludedRasters([photo.raster], [photo.op, fill(100, 100, 200, 100, { softMask: "through" })]).occluded).toEqual([]);
    // Nor does an image drawn through one.
    expect(findOccludedRasters([photo.raster], [photo.op, image(100, 100, 200, 100, { softMask: "through" })]).occluded).toEqual([]);
    expect(findOccludedRasters([photo.raster], [photo.op, image(100, 100, 200, 100, { softMask: "shape" })]).occluded).toEqual([]);
  });

  it("names the kind that covers more, and stops marking once a tenth is covered", () => {
    const photo = raster("pg001_im001", 0, 0, 320, 320);
    // 3 rows by a fill, then 1 row by an image: the tenth is reached by the fill alone (4 of 32 rows = 12.5 %).
    const ops = [photo.op, fill(0, 0, 320, 30), image(0, 30, 320, 10), fill(0, 40, 320, 280)];
    const [entry] = findOccludedRasters([photo.raster], ops).occluded;
    expect(entry.byKind).toBe("fill");
    // The last fill would bring it to 100 %; the pass stopped at the first op that crossed the threshold.
    expect(entry.coveredRatio).toBe(0.125);
  });

  it("counts a cell once when two fills overlap", () => {
    const photo = raster("pg001_im001", 0, 0, 320, 320);
    const ops = [photo.op, fill(0, 0, 320, 20), fill(0, 0, 320, 20), fill(0, 0, 160, 20)];
    expect(findOccludedRasters([photo.raster], ops).occluded).toEqual([]);
  });

  it("leaves out the shapes of the figure the raster was grouped into", () => {
    const grouped = raster("pg001_im001", 100, 100, 200, 100, { ownGroupBounds: [{ x: 90, y: 90, width: 220, height: 120 }] });
    // A label box inside the figure's own bounds: part of the composite, not an occlusion.
    expect(findOccludedRasters([grouped.raster], [grouped.op, fill(100, 100, 200, 50)]).occluded).toEqual([]);
    // A panel that reaches beyond the figure is something else painted over it.
    expect(findOccludedRasters([grouped.raster], [grouped.op, fill(0, 0, 400, 150)]).occluded).toHaveLength(1);
  });

  it("measures the raster inside its own clip", () => {
    // The raster is 200 wide but clipped to its left half; a fill over that half covers all of what is visible.
    const photo = raster("pg001_im001", 100, 100, 200, 100);
    const clippedOp = { ...photo.op, clipBounds: box(100, 100, 100, 100) } as StreamOp;
    const [entry] = findOccludedRasters([photo.raster], [clippedOp, fill(100, 100, 100, 100)]).occluded;
    expect(entry.coveredRatio).toBeGreaterThanOrEqual(0.1);
    // A fill over the hidden right half touches nothing visible.
    expect(findOccludedRasters([photo.raster], [clippedOp, fill(200, 100, 100, 100)]).occluded).toEqual([]);
  });

  it("skips a raster that has no placement", () => {
    const photo = raster("pg001_im001", 100, 100, 200, 100);
    const unplaced = { imageId: "pg001_im002", bounds: undefined, streamSeqno: undefined, ownGroupBounds: [] };
    expect(findOccludedRasters([unplaced, photo.raster], [photo.op, fill(100, 100, 200, 100)]).occluded.map((entry) => entry.imageId))
      .toEqual(["pg001_im001"]);
  });

  it("lists the rasters in the order of their ids", () => {
    // The larger raster is measured first; the list is by id all the same.
    const small = raster("pg001_im001", 0, 0, 50, 50);
    const large = raster("pg001_im002", 100, 100, 200, 100);
    const ops = [small.op, large.op, fill(0, 0, 400, 400)];
    expect(findOccludedRasters([small.raster, large.raster], ops).occluded.map((entry) => entry.imageId))
      .toEqual(["pg001_im001", "pg001_im002"]);
    expect(findOccludedRasters([large.raster, small.raster], ops).occluded.map((entry) => entry.imageId))
      .toEqual(["pg001_im001", "pg001_im002"]);
  });

  it("reads the paint order from the ops' sequence numbers, not from their place in the list", () => {
    const before = fill(0, 0, 10, 10);
    const photo = raster("pg001_im001", 100, 100, 200, 100);
    const after = fill(100, 100, 200, 100);
    expect(findOccludedRasters([photo.raster], [after, photo.op, before]).occluded).toHaveLength(1);
    expect(findOccludedRasters([photo.raster], [before, photo.op, after]).occluded).toHaveLength(1);
  });

  it("counts a cell when its centre is covered", () => {
    // 320 pt wide: each of the 32 columns is 10 pt, with its centre at 5, 15, 25, ...
    const photo = raster("pg001_im001", 0, 0, 320, 320);
    // From 6 to 38: the centres of columns 1, 2 and 3. Three columns are 9.4 % of the raster.
    expect(findOccludedRasters([photo.raster], [photo.op, fill(6, 0, 32, 320)]).occluded).toEqual([]);
    // From 4 to 36: the centres of columns 0 to 3, 12.5 %.
    expect(findOccludedRasters([photo.raster], [photo.op, fill(4, 0, 32, 320)]).occluded)
      .toEqual([{ imageId: "pg001_im001", coveredRatio: 0.125, byKind: "fill" }]);
    // The same across the rows.
    expect(findOccludedRasters([photo.raster], [photo.op, fill(0, 6, 320, 32)]).occluded).toEqual([]);
    expect(findOccludedRasters([photo.raster], [photo.op, fill(0, 4, 320, 32)]).occluded).toHaveLength(1);
  });

  describe("AC-29: the work budget", () => {
    /** `count` rasters in a row, then `fills` opaque fills, each over every raster. */
    function page(count: number, fills: number) {
      const rasters = Array.from({ length: count }, (_, index) => raster(`im${String(index).padStart(3, "0")}`, index * 10, 0, 10, 10));
      const ops = [...rasters.map((item) => item.op), ...Array.from({ length: fills }, () => fill(0, 0, count * 10, 1))];
      return { rasters: rasters.map((item) => item.raster), ops };
    }

    it("stops and says so on a page with 20,000 opaque fills and 201 rasters, within 50 ms", () => {
      const { rasters, ops } = page(201, 20_000);
      let best = Infinity;
      let result = findOccludedRasters(rasters, ops);
      for (let run = 0; run < 3; run++) {
        const started = performance.now();
        result = findOccludedRasters(rasters, ops);
        best = Math.min(best, performance.now() - started);
      }
      expect(result.truncated).toBe(true);
      expect(best).toBeLessThan(50);
    });

    it("is not truncated by 200 rasters that nothing is painted over", () => {
      const { rasters, ops } = page(200, 0);
      expect(findOccludedRasters(rasters, [...ops, fill(5000, 5000, 10, 10)])).toEqual({ occluded: [], truncated: false });
    });

    it("has the limits the spec froze", () => {
      expect(OCCLUSION_BUDGET).toEqual({ rasters: 60, tests: 200_000, cellMarks: 2_000_000 });
    });

    it("stops at the limit of intersection tests", () => {
      // Three rasters, then five fills that miss them. Each raster is tested against every
      // opaque op painted after it: 2 + 5, 1 + 5 and 5 tests.
      const { rasters, ops } = page(3, 0);
      const far = Array.from({ length: 5 }, () => fill(9000, 9000, 1, 1));
      expect(findOccludedRasters(rasters, [...ops, ...far], { ...OCCLUSION_BUDGET, tests: 18 }).truncated).toBe(false);
      expect(findOccludedRasters(rasters, [...ops, ...far], { ...OCCLUSION_BUDGET, tests: 17 }).truncated).toBe(true);
    });

    it("stops at the limit of rasters that something is painted over", () => {
      const over = page(OCCLUSION_BUDGET.rasters + 1, 0);
      const panel = fill(0, 0, 10_000, 10);
      const sixtyOne = findOccludedRasters(over.rasters, [...over.ops, panel]);
      expect(sixtyOne.truncated).toBe(true);
      expect(sixtyOne.occluded).toHaveLength(OCCLUSION_BUDGET.rasters);
      expect(findOccludedRasters(over.rasters.slice(0, OCCLUSION_BUDGET.rasters), [...over.ops, panel])).toMatchObject({ truncated: false });
    });

    it("counts a raster once, however many things are painted over it", () => {
      // One raster under 200 specks that together cover far less than a tenth of it.
      const one = raster("im000", 0, 0, 320, 320);
      const specks = Array.from({ length: 200 }, () => fill(0, 0, 12, 12));
      expect(findOccludedRasters([one.raster], [one.op, ...specks])).toEqual({ occluded: [], truncated: false });
      expect(findOccludedRasters([one.raster], [one.op, ...specks], { ...OCCLUSION_BUDGET, rasters: 1 }).truncated).toBe(false);
    });

    it("stops at the limit of cell marks", () => {
      // Each sliver covers 31 cells of the first row (3 % of the raster), again and again.
      const one = raster("im000", 0, 0, 320, 320);
      const slivers = Array.from({ length: 4 }, () => fill(0, 0, 310, 10));
      expect(findOccludedRasters([one.raster], [one.op, ...slivers], { ...OCCLUSION_BUDGET, cellMarks: 124 })).toEqual({ occluded: [], truncated: false });
      expect(findOccludedRasters([one.raster], [one.op, ...slivers], { ...OCCLUSION_BUDGET, cellMarks: 123 }).truncated).toBe(true);
    });

    it("takes the largest rasters first and keeps what it found before it stopped", () => {
      const small = raster("im000", 0, 0, 10, 10);
      const large = raster("im001", 100, 100, 200, 200);
      const ops = [small.op, large.op, fill(0, 0, 400, 400)];
      // One test: the large raster against the panel. The small one is never reached.
      const result = findOccludedRasters([small.raster, large.raster], ops, { ...OCCLUSION_BUDGET, tests: 1 });
      expect(result.truncated).toBe(true);
      expect(result.occluded.map((entry) => entry.imageId)).toEqual(["im001"]);
    });
  });
});

// ── Stand-ins for mupdf's PDF objects ─────────────────────────────────────

type Obj = Parameters<typeof imageColorClass>[0];
/** An entry that is not there. */
const absent: Obj = {
  get: () => absent, getInheritable: () => absent, resolve: () => absent,
  isNull: () => true, isName: () => false, isArray: () => false,
  asName: () => { throw new Error("not a name"); }, asNumber: () => { throw new Error("not a number"); }, asBoolean: () => { throw new Error("not a boolean"); },
  length: 0,
};
const name = (value: string): Obj => ({ ...absent, isNull: () => false, isName: () => true, asName: () => value });
const number = (value: number): Obj => ({ ...absent, isNull: () => false, asNumber: () => value });
const bool = (value: boolean): Obj => ({ ...absent, isNull: () => false, asBoolean: () => value });
const array = (...items: Obj[]): Obj => ({ ...absent, isNull: () => false, isArray: () => true, length: items.length, get: (key) => items[key as number] ?? absent });
function dict(entries: Record<string, Obj>): Obj {
  const self: Obj = { ...absent, isNull: () => false, get: (key) => entries[key as string] ?? absent, getInheritable: (key) => entries[key] ?? absent, resolve: () => self };
  return self;
}
/** A PDF page of 612 x 792 pt; `boxes` are the ones it defines itself. */
function pdfPage(entries: Record<string, Obj> = {}, boxes: Record<string, number[]> = {}): PdfPageLike {
  const media = boxes.MediaBox ?? [0, 0, 612, 792];
  const crop = boxes.CropBox ?? media;
  const all: Record<string, number[]> = { MediaBox: media, CropBox: crop, TrimBox: boxes.TrimBox ?? crop };
  return { getBounds: (box = "CropBox") => all[box], getObject: () => dict(entries) };
}

describe("imageColorClass and readRasterFacts", () => {
  const image = (colorSpace: Obj, more: Record<string, Obj> = {}) => dict({ ColorSpace: colorSpace, ...more });
  const icc = (components: number) => array(name("ICCBased"), dict({ N: number(components) }));

  it("names the colour class of a device, calibrated, indexed, spot and ICC colour space", () => {
    const classes = (spaces: Obj[]) => spaces.map((space) => imageColorClass(image(space)));
    expect(classes([name("DeviceRGB"), name("CalRGB"), array(name("CalRGB"), dict({}))])).toEqual(["rgb", "rgb", "rgb"]);
    expect(classes([name("DeviceGray"), array(name("CalGray"), dict({}))])).toEqual(["gray", "gray"]);
    expect(classes([name("DeviceCMYK")])).toEqual(["cmyk"]);
    expect(classes([array(name("Indexed"), name("DeviceCMYK"), number(255), dict({}))])).toEqual(["indexed"]);
    expect(classes([array(name("Separation"), name("Gold")), array(name("DeviceN"), array(name("Cyan")))])).toEqual(["separation", "separation"]);
    expect(classes([array(name("Lab"), dict({}))])).toEqual(["lab"]);
    expect(classes([icc(1), icc(3), icc(4), icc(2)])).toEqual(["gray", "rgb", "cmyk", "other"]);
  });

  it("reads a colour space it does not know, a missing or an unreadable one as other", () => {
    expect(imageColorClass(image(name("Pattern")))).toBe("other");
    expect(imageColorClass(image(array(name("Pattern"))))).toBe("other");
    expect(imageColorClass(image(array()))).toBe("other");
    expect(imageColorClass(dict({}))).toBe("other");
    // An ICC profile without its component count, and a dictionary that cannot be read.
    expect(imageColorClass(image(array(name("ICCBased"), dict({}))))).toBe("other");
    expect(imageColorClass({ ...absent, get: () => { throw new Error("broken object"); } })).toBe("other");
  });

  it("reads the stencil flag and the soft mask of an image", () => {
    expect(readRasterFacts("pg001_im001", image(name("DeviceRGB")))).toEqual({ imageId: "pg001_im001", colorClass: "rgb", imageMask: false, softMask: false });
    expect(readRasterFacts("pg001_im002", dict({ ImageMask: bool(true) }))).toEqual({ imageId: "pg001_im002", colorClass: "other", imageMask: true, softMask: false });
    expect(readRasterFacts("pg001_im003", image(name("DeviceGray"), { ImageMask: bool(false) }))).toMatchObject({ imageMask: false });
    expect(readRasterFacts("pg001_im004", image(name("DeviceCMYK"), { SMask: dict({}) }))).toEqual({ imageId: "pg001_im004", colorClass: "cmyk", imageMask: false, softMask: true });
    // Flags that cannot be read are read as absent; the colour class is kept.
    expect(readRasterFacts("pg001_im005", image(name("DeviceRGB"), { ImageMask: name("true") }))).toEqual({ imageId: "pg001_im005", colorClass: "rgb", imageMask: false, softMask: false });
  });
});

describe("readPageBoxSignals", () => {
  it("reads the rotation as 0, 90, 180 or 270, also when it is inherited, negative or above 360", () => {
    expect(readPageBoxSignals(pdfPage()).rotate).toBe(0);
    expect(readPageBoxSignals(pdfPage({ Rotate: number(90) })).rotate).toBe(90);
    expect(readPageBoxSignals(pdfPage({ Rotate: number(-90) })).rotate).toBe(270);
    expect(readPageBoxSignals(pdfPage({ Rotate: number(450) })).rotate).toBe(90);
    // A page tree that sets the rotation for its pages: the page reads the inherited value.
    const inherited: PdfPageLike = { ...pdfPage(), getObject: () => ({ ...dict({}), getInheritable: (key) => (key === "Rotate" ? number(180) : absent) }) };
    expect(readPageBoxSignals(inherited).rotate).toBe(180);
  });

  it("says a box differs from more than half a point on any edge", () => {
    const boxes = (crop?: number[], trim?: number[]) => {
      const { cropBoxDiffers, trimBoxDiffers } = readPageBoxSignals(pdfPage({}, { ...(crop ? { CropBox: crop } : {}), ...(trim ? { TrimBox: trim } : {}) }));
      return [cropBoxDiffers, trimBoxDiffers];
    };
    expect(boxes()).toEqual([false, false]);
    expect(boxes([0.5, 0, 612, 792])).toEqual([false, false]);
    expect(boxes([0.6, 0, 612, 792])).toEqual([true, false]);
    expect(boxes([0, 0, 612, 791.4])).toEqual([true, false]);
    // The trim box is compared with the crop box, not with the media box.
    expect(boxes([10, 10, 602, 782], [10, 10, 602, 782])).toEqual([true, false]);
    expect(boxes(undefined, [0, 9, 612, 792])).toEqual([false, true]);
  });

  it("counts the annotations, and none when the entry is not a list", () => {
    expect(readPageBoxSignals(pdfPage({ Annots: array(dict({}), dict({}), dict({})) })).annotations).toBe(3);
    expect(readPageBoxSignals(pdfPage({ Annots: name("None") })).annotations).toBe(0);
    expect(readPageBoxSignals(pdfPage()).annotations).toBe(0);
  });
});

describe("buildPageSignals", () => {
  const part = (ops: StreamOp[], x = 0, page: PdfPageLike = pdfPage()): PageSignalsInput["parts"][number] => (
    { page, glyphs: newGlyphCounters(), ops, region: box(x, 0, 612, 792) }
  );
  const input = (rasters: OcclusionRaster[], parts: PageSignalsInput["parts"], more: Partial<PageSignalsInput> = {}): PageSignalsInput => ({
    pageId: "pg001", inkFraction: 0.2, text: "", failures: newFailureCounters(), rasterFacts: [], figures: [],
    rasters: rasters.map(({ imageId, bounds, streamSeqno }) => ({ imageId, bounds, streamSeqno })), parts, ...more,
  });
  const build = (rasters: OcclusionRaster[], parts: PageSignalsInput["parts"], more: Partial<PageSignalsInput> = {}) => buildPageSignals(input(rasters, parts, more));

  it("measures a raster that runs off the page on the part that is on the page", () => {
    // 100 pt wide, 50 of them past the right edge; the panel covers all that is on the page.
    const photo = raster("pg001_im001", 562, 100, 100, 100);
    const signals = build([photo.raster], [part([photo.op, fill(562, 100, 50, 100)])]);
    expect(signals?.occludedRasters).toEqual([{ imageId: "pg001_im001", coveredRatio: 1, byKind: "fill" }]);
    // The same when the raster is drawn through a clip that is wider than the page.
    const wide = { ...photo.op, clipBounds: box(0, 0, 700, 792) };
    expect(build([photo.raster], [part([wide, fill(562, 100, 50, 100)])])?.occludedRasters)
      .toEqual([{ imageId: "pg001_im001", coveredRatio: 1, byKind: "fill" }]);
  });

  it("a raster that is not on its page at all, or whose clip is not, is not measured", () => {
    const outside = raster("pg001_im001", 700, 100, 100, 100);
    expect(build([outside.raster], [part([outside.op, fill(700, 100, 100, 100)])])?.occludedRasters).toEqual([]);
    // On the page, but drawn through a clip that lies past the page's edge: nothing of it shows.
    const clipped = raster("pg001_im002", 500, 100, 100, 100);
    const clippedOp = { ...clipped.op, clipBounds: box(700, 100, 50, 50) };
    expect(build([clipped.raster], [part([clippedOp, fill(500, 100, 100, 100)])])?.occludedRasters).toEqual([]);
  });

  it("in a spread, a page's panel that runs past its edge does not cover the other page's raster", () => {
    // The left page is 0..612 and the right page 612..1224 in the spread's coordinates.
    const left = raster("pg001_im001", 400, 300, 100, 100);
    const right = raster("pg001_im002", 662, 300, 100, 100);
    const panel = fill(312, 0, 400, 792);
    const signals = build([left.raster, right.raster], [part([left.op]), part([right.op, panel], 612)]);
    expect(signals?.occludedRasters).toEqual([{ imageId: "pg001_im002", coveredRatio: 0.5, byKind: "fill" }]);
    // The same ops read as one page: the panel is over both.
    expect(findOccludedRasters([left.raster, right.raster], [left.op, right.op, panel]).occluded.map((entry) => entry.imageId))
      .toEqual(["pg001_im001", "pg001_im002"]);
  });

  it("keeps an op's own clip inside the page", () => {
    const photo = raster("pg001_im001", 100, 100, 200, 100);
    // The panel covers the raster, but its own clip lets a 18 x 10 corner through.
    const clipped = fill(100, 100, 200, 100, { clipBounds: box(100, 100, 18, 10) });
    expect(build([photo.raster], [part([photo.op, clipped])])?.occludedRasters).toEqual([]);
  });

  it("puts the two pages of a spread together", () => {
    const left = { ...part([]), glyphs: { totalGlyphs: 5, unmappedGlyphs: 1, invisibleGlyphs: 2 } };
    const right = {
      ...part([], 612, pdfPage({ Rotate: number(90), Annots: array(dict({}), dict({})) }, { CropBox: [10, 10, 602, 782], TrimBox: [20, 20, 592, 772] })),
      glyphs: { totalGlyphs: 7, unmappedGlyphs: 0, invisibleGlyphs: 3 },
    };
    const expected = { totalGlyphs: 12, unmappedGlyphs: 1, invisibleGlyphs: 5, rotate: 90, cropBoxDiffers: true, trimBoxDiffers: true, annotations: 2 };
    expect(build([], [left, right])).toMatchObject(expected);
    // Whichever of the two pages it is.
    expect(build([], [{ ...right, region: left.region }, { ...left, region: right.region }])).toMatchObject(expected);
    expect(build([], [left, { ...left, region: right.region }])).toMatchObject({ rotate: 0, cropBoxDiffers: false, trimBoxDiffers: false, annotations: 0 });
  });

  it("carries the ink fraction, the failure counters and the replacement characters", () => {
    expect(build([], [part([])], { inkFraction: 0.37, text: "a�b�", failures: { imageDecodeFailed: 1, figureRenderFailed: 2, orientationNotApplied: 3 } }))
      .toEqual({
        inkFraction: 0.37, unmappedGlyphs: 0, totalGlyphs: 0, invisibleGlyphs: 0, replacementChars: 2,
        imageDecodeFailed: 1, figureRenderFailed: 2, orientationNotApplied: 3,
        rotate: 0, cropBoxDiffers: false, trimBoxDiffers: false, occludedRasters: [], rasters: [], annotations: 0, truncated: [],
      });
  });

  it("lists the colour facts of the rasters the page kept, in their order", () => {
    const facts = (imageId: string) => ({ imageId, colorClass: "rgb" as const, imageMask: false, softMask: false });
    const kept = [raster("pg001_im003", 0, 0, 10, 10).raster, raster("pg001_im001", 20, 0, 10, 10).raster];
    // im002 was extracted and then dropped (a figure replaced it); im003 has no facts.
    const signals = build(kept, [part([])], { rasterFacts: [facts("pg001_im001"), facts("pg001_im002")] });
    expect(signals?.rasters).toEqual([facts("pg001_im001")]);
  });

  it("leaves out the shapes of a figure the raster was grouped into", () => {
    const photo = raster("pg001_im001", 100, 100, 200, 100);
    const parts = [part([photo.op, fill(120, 120, 100, 50)])];
    const figure = { bounds: { x: 100, y: 100, width: 200, height: 100 }, coveredRasterImageIds: ["pg001_im001"] };
    expect(build([photo.raster], parts)?.occludedRasters).toHaveLength(1);
    expect(build([photo.raster], parts, { figures: [figure] })?.occludedRasters).toEqual([]);
    // A figure of another raster, or one without a placement, takes nothing out.
    expect(build([photo.raster], parts, { figures: [{ ...figure, coveredRasterImageIds: ["pg001_im009"] }] })?.occludedRasters).toHaveLength(1);
    expect(build([photo.raster], parts, { figures: [{ ...figure, bounds: undefined }] })?.occludedRasters).toHaveLength(1);
  });

  it("AC-29: says that the occlusion pass stopped at its budget", () => {
    const photos = Array.from({ length: OCCLUSION_BUDGET.rasters + 1 }, (_, index) => raster(`pg001_im${String(index).padStart(3, "0")}`, (index % 10) * 60, Math.floor(index / 10) * 60, 50, 50));
    const ops = [...photos.map((photo) => photo.op), fill(0, 0, 612, 792)];
    const over = build(photos.map((photo) => photo.raster), [part(ops)]);
    expect(over?.truncated).toEqual(["raster-occluded"]);
    expect(over?.occludedRasters).toHaveLength(OCCLUSION_BUDGET.rasters);
    expect(build(photos.slice(1).map((photo) => photo.raster), [part(ops)])?.truncated).toEqual([]);
  });

  it("AC-38: gives no signals, and does not throw, when the pixel scan gave none or a read fails", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // No ink fraction: the pixel scan failed and said so itself.
      expect(build([], [part([])], { inkFraction: null })).toBeNull();
      expect(build([], [part([])], { inkFraction: undefined })).toBeNull();
      expect(warn).not.toHaveBeenCalled();

      const broken: PdfPageLike = { getBounds: () => { throw new Error("no boxes"); }, getObject: () => dict({}) };
      expect(build([], [part([], 0, broken)])).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain("source signals failed on pg001");
      expect(warn.mock.calls[0][1]).toBe("no boxes");
    } finally {
      warn.mockRestore();
    }
  });
});
