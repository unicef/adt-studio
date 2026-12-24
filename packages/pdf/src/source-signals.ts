/**
 * What only the extractor can see about a page, for the source assessment
 * (SPEC-0021 §Where it is computed): glyph and failure counters, the page's
 * rotation and boxes, each raster's colour class and masks, and the rasters
 * that opaque content is painted over.
 *
 * Nothing here changes what extraction produces. Every pass is
 * failure-isolated: when one cannot run, the page has no signals and is
 * extracted exactly as without it (SPEC-0021 decision 28).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { SourcePageSignals } from "@adt/types";
import type { BBox, StreamOp } from "./page-stream-recorder.js";
import { extractFilteredTextFromStructuredText } from "./fm-sinhala.js";
import { isWatermarkLine, watermarkSignaturesNear, type WatermarkSignature } from "./watermarks.js";

// ── Counters at the sites that drop or keep content ─────────────────────────

/** Content the extractor could not produce on a page, counted where it is logged. */
export interface PageFailureCounters {
  /** An image XObject that could not be extracted; the image is missing. */
  imageDecodeFailed: number;
  /** A figure that could not be rendered or cropped; the figure is missing. */
  figureRenderFailed: number;
  /** An image kept with its original pixels because its orientation could not be applied. */
  orientationNotApplied: number;
}

export const newFailureCounters = (): PageFailureCounters => ({ imageDecodeFailed: 0, figureRenderFailed: 0, orientationNotApplied: 0 });

/**
 * The counters of the page being extracted. The sites that count are deep in
 * the image and figure code, some of them behind awaits, and two extractions
 * can run in one process: the store follows each page's own call chain.
 */
const failureCounters = new AsyncLocalStorage<PageFailureCounters>();

/** Run a page's extraction with its own failure counters. */
export function withFailureCounters<T>(counters: PageFailureCounters, extract: () => Promise<T>): Promise<T> {
  return failureCounters.run(counters, extract);
}

/** Count one failure on the page being extracted. Does nothing outside `withFailureCounters`, and never throws. */
export function countFailure(kind: keyof PageFailureCounters): void {
  try {
    const counters = failureCounters.getStore();
    if (counters) counters[kind]++;
  } catch {
    // A counter must never cost a page.
  }
}

// ── Glyphs ──────────────────────────────────────────────────────────────────

/** Glyph counts of one run of the page stream recorder. */
export interface GlyphCounters {
  /** Every glyph the page shows as text, the two kinds below included. */
  totalGlyphs: number;
  /** Glyphs without a character code (`ucs <= 0`). */
  unmappedGlyphs: number;
  /** Glyphs in render mode 3: not painted, but still returned as text. */
  invisibleGlyphs: number;
}

export const newGlyphCounters = (): GlyphCounters => ({ totalGlyphs: 0, unmappedGlyphs: 0, invisibleGlyphs: 0 });

/** U+FFFD in the page's text: characters the PDF could not name. */
export function countReplacementChars(text: string): number {
  let count = 0;
  for (let index = text.indexOf("\uFFFD"); index !== -1; index = text.indexOf("\uFFFD", index + 1)) count++;
  return count;
}

// ── Page dictionary reads ───────────────────────────────────────────────────

/** The part of a mupdf PDF object these reads use. */
interface PdfObjectLike {
  get(key: string | number): PdfObjectLike;
  isNull(): boolean;
  isName(): boolean;
  isArray(): boolean;
  isBoolean?(): boolean;
  asName(): string;
  asNumber(): number;
  asBoolean(): boolean;
  resolve(): PdfObjectLike;
  getInheritable?(key: string): PdfObjectLike;
  length: number;
}

/** The part of a mupdf PDF page these reads use. */
export interface PdfPageLike {
  getBounds(box?: string): number[];
  getObject(): PdfObjectLike;
}

export type PageBoxSignals = Pick<SourcePageSignals, "rotate" | "cropBoxDiffers" | "trimBoxDiffers" | "annotations">;

/** Two boxes differ when any edge is more than half a point apart. */
const boxesDiffer = (a: number[], b: number[]): boolean => a.some((value, index) => Math.abs(value - b[index]) > 0.5);

/**
 * `/Rotate`, whether the CropBox is smaller than the MediaBox and the TrimBox
 * smaller than the CropBox, and the number of annotations. A box the page does
 * not define takes the value of the one it defaults to, so it does not differ.
 */
export function readPageBoxSignals(page: PdfPageLike): PageBoxSignals {
  const object = page.getObject();
  const rotateObject = object.getInheritable ? object.getInheritable("Rotate") : object.get("Rotate");
  const rotate = rotateObject.isNull() ? 0 : Math.round(rotateObject.asNumber());
  const media = page.getBounds("MediaBox");
  const crop = page.getBounds("CropBox");
  const trim = page.getBounds("TrimBox");
  const annots = object.get("Annots");
  return {
    rotate: ((rotate % 360) + 360) % 360,
    cropBoxDiffers: boxesDiffer(crop, media),
    trimBoxDiffers: boxesDiffer(trim, crop),
    annotations: annots.isNull() || !annots.isArray() ? 0 : annots.length,
  };
}

// ── Raster colour class and masks ───────────────────────────────────────────

export type RasterFacts = SourcePageSignals["rasters"][number];
export type RasterColorClass = RasterFacts["colorClass"];

const NAMED_COLOR_CLASS: Record<string, RasterColorClass> = {
  DeviceRGB: "rgb", CalRGB: "rgb", DeviceGray: "gray", CalGray: "gray", DeviceCMYK: "cmyk",
  Indexed: "indexed", Separation: "separation", DeviceN: "separation", Lab: "lab",
};

/** The colour class of an image dictionary's `/ColorSpace`. */
export function imageColorClass(image: PdfObjectLike): RasterColorClass {
  try {
    const colorSpace = image.get("ColorSpace");
    if (colorSpace.isNull()) return "other";
    if (colorSpace.isName()) return NAMED_COLOR_CLASS[colorSpace.asName()] ?? "other";
    if (!colorSpace.isArray()) return "other";
    const family = colorSpace.get(0).asName();
    if (family === "ICCBased") {
      const components = colorSpace.get(1).resolve().get("N").asNumber();
      return components === 1 ? "gray" : components === 3 ? "rgb" : components === 4 ? "cmyk" : "other";
    }
    return NAMED_COLOR_CLASS[family] ?? "other";
  } catch {
    return "other";
  }
}

/** Colour class, `/ImageMask` and `/SMask` of one image dictionary. */
export function readRasterFacts(imageId: string, image: PdfObjectLike): RasterFacts {
  let imageMask = false;
  let softMask = false;
  try {
    const mask = image.get("ImageMask");
    imageMask = !mask.isNull() && mask.asBoolean() === true;
    softMask = !image.get("SMask").isNull();
  } catch {
    // Unreadable flags read as absent.
  }
  return { imageId, colorClass: imageColorClass(image), imageMask, softMask };
}

// ── Occlusion ───────────────────────────────────────────────────────────────

/** Coverage is marked on a grid of this many cells per side over the raster. */
export const OCCLUSION_GRID = 32;
/** A fill or an image is opaque from this composed alpha on. */
export const OCCLUDER_MIN_ALPHA = 0.95;
/** A raster is reported from this covered share on; the pass stops marking it there. */
export const OCCLUSION_MIN_RATIO = 0.1;
/** The work one page may cost (SPEC-0021 §Work budget; frozen by AC-29). */
export const OCCLUSION_BUDGET = { rasters: 60, tests: 200_000, cellMarks: 2_000_000 } as const;
export type OcclusionBudget = { rasters: number; tests: number; cellMarks: number };

interface Bounds { x: number; y: number; width: number; height: number }

/** A raster as the occlusion pass reads it. */
export interface OcclusionRaster {
  imageId: string;
  /** Placement in the coordinates of the recorded ops; a raster without one is skipped. */
  bounds: Bounds | undefined;
  /** The `seqno` of the op that draws it. */
  streamSeqno: number | undefined;
  /** Bounds of the figures this raster was grouped into: their shapes are part of it. */
  ownGroupBounds: Bounds[];
}

export interface OcclusionResult {
  occluded: SourcePageSignals["occludedRasters"];
  /** True when the pass hit its budget; what it found before stands. */
  truncated: boolean;
}

const toBox = (bounds: Bounds): BBox => ({ x0: bounds.x, y0: bounds.y, x1: bounds.x + bounds.width, y1: bounds.y + bounds.height });
const intersect = (a: BBox, b: BBox): BBox | null => {
  const box = { x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) };
  return box.x1 > box.x0 && box.y1 > box.y0 ? box : null;
};
const contains = (outer: BBox, inner: BBox): boolean =>
  inner.x0 >= outer.x0 && inner.y0 >= outer.y0 && inner.x1 <= outer.x1 && inner.y1 <= outer.y1;
const round4 = (value: number): number => Math.round(value * 10000) / 10000;

interface Occluder { seqno: number; box: BBox; kind: "fill" | "image" }

/** The opaque ops of a page, each box cut to its clip, in paint order. Text never occludes. */
function opaqueOccluders(ops: readonly StreamOp[]): Occluder[] {
  const occluders: Occluder[] = [];
  for (const op of ops) {
    let kind: Occluder["kind"];
    if (op.kind === "fillPath") {
      // A fill that shapes a soft mask or is drawn through one, or one that is blended.
      if (op.softMask || (op.blendMode !== undefined && op.blendMode !== "Normal")) continue;
      kind = "fill";
    } else if (op.kind === "image") {
      // A stencil, a soft-masked or a blended image lets what is under it show.
      if (op.softMask || op.hasMask || op.blendMode !== "Normal") continue;
      kind = "image";
    } else {
      continue;
    }
    if (!(op.alpha >= OCCLUDER_MIN_ALPHA)) continue;
    const box = op.clipBounds ? intersect(op.bbox, op.clipBounds) : op.bbox;
    if (box && box.x1 > box.x0 && box.y1 > box.y0) occluders.push({ seqno: op.seqno, box, kind });
  }
  return occluders.sort((a, b) => a.seqno - b.seqno);
}

/** The first occluder painted after `seqno`. */
function firstAfter(occluders: readonly Occluder[], seqno: number): number {
  let low = 0;
  let high = occluders.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (occluders[middle].seqno <= seqno) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * The rasters that opaque fills or images are painted over, by at least a
 * tenth of what is visible of them (SPEC-0021 §Where it is computed).
 *
 * For each raster, largest first, the opaque ops painted after it are visited
 * in paint order; each one's clipped box is marked on a 32 × 32 grid over the
 * raster's own clipped bounds, a cell counting when its centre is covered. The
 * raster is done once a tenth of the grid is marked. Shapes inside a figure
 * the raster was grouped into belong to that figure and are left out.
 *
 * The page's work is bounded: intersection tests, cell marks, and the number
 * of rasters that have anything painted over them. When a limit is hit the
 * pass stops and says so; a raster nothing is painted over costs only its
 * tests and is not a candidate.
 */
export function findOccludedRasters(
  rasters: readonly OcclusionRaster[],
  ops: readonly StreamOp[],
  budget: OcclusionBudget = OCCLUSION_BUDGET,
): OcclusionResult {
  const occluders = opaqueOccluders(ops);
  const clipBySeqno = new Map<number, BBox | null>();
  for (const op of ops) {
    if (op.kind === "image" || op.kind === "imageMask") clipBySeqno.set(op.seqno, op.clipBounds);
  }
  const placed = rasters
    .filter((raster): raster is OcclusionRaster & { bounds: Bounds; streamSeqno: number } =>
      raster.bounds !== undefined && raster.streamSeqno !== undefined && raster.bounds.width > 0 && raster.bounds.height > 0)
    .sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height || (a.imageId < b.imageId ? -1 : a.imageId > b.imageId ? 1 : 0));

  const cells = OCCLUSION_GRID * OCCLUSION_GRID;
  const needed = Math.ceil(cells * OCCLUSION_MIN_RATIO);
  const grid = new Uint8Array(cells);
  const occluded: OcclusionResult["occluded"] = [];
  let tests = 0;
  let cellMarks = 0;
  let candidates = 0;
  let truncated = false;

  page: for (const raster of placed) {
    const clip = clipBySeqno.get(raster.streamSeqno);
    const visible = clip ? intersect(toBox(raster.bounds), clip) : toBox(raster.bounds);
    if (!visible) continue;
    const ownGroups = raster.ownGroupBounds.map(toBox);
    const cellWidth = (visible.x1 - visible.x0) / OCCLUSION_GRID;
    const cellHeight = (visible.y1 - visible.y0) / OCCLUSION_GRID;
    grid.fill(0);
    let covered = 0;
    const byKind = { fill: 0, image: 0 };
    let isCandidate = false;

    for (let index = firstAfter(occluders, raster.streamSeqno); index < occluders.length; index++) {
      if (++tests > budget.tests) { truncated = true; break page; }
      const occluder = occluders[index];
      const over = intersect(occluder.box, visible);
      if (!over || ownGroups.some((group) => contains(group, occluder.box))) continue;
      if (!isCandidate) {
        if (++candidates > budget.rasters) { truncated = true; break page; }
        isCandidate = true;
      }
      // The cells whose centre lies inside the overlap.
      const column0 = Math.max(0, Math.ceil((over.x0 - visible.x0) / cellWidth - 0.5));
      const column1 = Math.min(OCCLUSION_GRID - 1, Math.floor((over.x1 - visible.x0) / cellWidth - 0.5));
      const row0 = Math.max(0, Math.ceil((over.y0 - visible.y0) / cellHeight - 0.5));
      const row1 = Math.min(OCCLUSION_GRID - 1, Math.floor((over.y1 - visible.y0) / cellHeight - 0.5));
      if (column1 < column0 || row1 < row0) continue;
      cellMarks += (column1 - column0 + 1) * (row1 - row0 + 1);
      if (cellMarks > budget.cellMarks) { truncated = true; break page; }
      for (let row = row0; row <= row1; row++) {
        for (let column = column0; column <= column1; column++) {
          const cell = row * OCCLUSION_GRID + column;
          if (grid[cell]) continue;
          grid[cell] = 1;
          covered++;
          byKind[occluder.kind]++;
        }
      }
      if (covered >= needed) break;
    }
    if (covered >= needed) {
      occluded.push({ imageId: raster.imageId, coveredRatio: round4(covered / cells), byKind: byKind.image > byKind.fill ? "image" : "fill" });
    }
  }
  occluded.sort((a, b) => (a.imageId < b.imageId ? -1 : a.imageId > b.imageId ? 1 : 0));
  return { occluded, truncated };
}

// ── One page's signals ──────────────────────────────────────────────────────

/** One PDF page's share of the signals: a page has one, a spread has two. */
export interface PageSignalsPart {
  page: PdfPageLike;
  /** The glyphs counted while the page's stream was recorded. */
  glyphs: GlyphCounters;
  /** The page's recorded ops, in the coordinates of the rasters' bounds. */
  ops: readonly StreamOp[];
  /** The page's own area in those coordinates. */
  region: BBox;
}

/** A page's text as mupdf structures it, with the page's origin in that text's coordinates. */
export interface StampSearchPart {
  stext: Parameters<typeof extractFilteredTextFromStructuredText>[0];
  origin: readonly [x: number, y: number];
}

/**
 * How many of the document's text-stamp signatures are found on a page (on
 * either page of a spread). A line counts when watermark removal would drop
 * it (`isWatermarkLine`); a signature counts when its text is in such a line.
 * Nothing is removed.
 *
 * `undefined` when there is nothing to count against: detection did not run
 * for this extraction (removal is on, and the debug record holds the result),
 * or it failed. Never throws.
 */
export function countTextWatermarkSignatures(
  parts: readonly StampSearchPart[],
  signatures: readonly WatermarkSignature[] | null | undefined,
): number | undefined {
  if (!signatures) return undefined;
  if (signatures.length === 0) return 0;
  try {
    // A signature is counted once per page, however many of its lines the page has.
    const found = new Set<WatermarkSignature>();
    for (const { stext, origin } of parts) {
      extractFilteredTextFromStructuredText(stext, ({ rawText, bbox }) => {
        const onPage = bbox && ([bbox[0] - origin[0], bbox[1] - origin[1], bbox[2] - origin[0], bbox[3] - origin[1]] as [number, number, number, number]);
        if (onPage && isWatermarkLine(rawText, onPage, signatures as WatermarkSignature[])) {
          // The signatures removal would match the line against: near it, and in its text.
          const line = rawText.replace(/\s+/g, "");
          for (const signature of watermarkSignaturesNear(onPage, signatures)) {
            if (signature.text.length > 0 && line.includes(signature.text)) found.add(signature);
          }
        }
        return false;
      });
    }
    return found.size;
  } catch (err) {
    console.warn("[pdf] text watermarks could not be counted on a page, continuing without the count:", err instanceof Error ? err.message : err);
    return undefined;
  }
}

/** What extraction holds for a page (or for the two pages of a spread) when it is done. */
export interface PageSignalsInput {
  pageId: string;
  /** The pixel pass of the page render; without it the page has no signals. */
  inkFraction: number | null | undefined;
  /** The page's extracted text. */
  text: string;
  failures: PageFailureCounters;
  /** The PDF page, or the two pages of a spread, left first. */
  parts: readonly PageSignalsPart[];
  /** The colour class and masks of every image XObject that was extracted. */
  rasterFacts: readonly RasterFacts[];
  /** The page's raster images, as extracted. */
  rasters: ReadonlyArray<{ imageId: string; bounds?: Bounds; streamSeqno?: number }>;
  /** The page's figures with the rasters each one covers. */
  figures: ReadonlyArray<{ bounds?: Bounds; coveredRasterImageIds: readonly string[] }>;
  /** The text-stamp signatures found on the page; undefined when they were not counted. */
  textWatermarkSignatures?: number;
}

/**
 * The ops the occlusion pass reads, each seen through its page: what a page
 * paints past its own edge is not on the page, and in a spread it is not over
 * the other page's rasters either.
 */
function opsInsidePage(part: PageSignalsPart): StreamOp[] {
  const { region } = part;
  const nothing: BBox = { x0: region.x0, y0: region.y0, x1: region.x0, y1: region.y0 };
  const inside: StreamOp[] = [];
  for (const op of part.ops) {
    if (op.kind !== "fillPath" && op.kind !== "image" && op.kind !== "imageMask") continue;
    const clip = op.clipBounds ? intersect(op.clipBounds, region) : region;
    inside.push({ ...op, clipBounds: clip ?? nothing });
  }
  return inside;
}

/**
 * Put a page's signals together. Never throws: when any part fails, the page
 * has no signals (null), which the assessment reads as "not evaluated", and
 * extraction goes on unchanged.
 */
export function buildPageSignals(input: PageSignalsInput): SourcePageSignals | null {
  try {
    if (typeof input.inkFraction !== "number") return null;
    const boxes = input.parts.map((part) => readPageBoxSignals(part.page));
    const facts = new Map(input.rasterFacts.map((raster) => [raster.imageId, raster]));
    const occlusion = findOccludedRasters(
      input.rasters.map((raster) => ({
        imageId: raster.imageId,
        bounds: raster.bounds,
        streamSeqno: raster.streamSeqno,
        ownGroupBounds: input.figures
          .filter((figure) => figure.bounds !== undefined && figure.coveredRasterImageIds.includes(raster.imageId))
          .map((figure) => figure.bounds as Bounds),
      })),
      input.parts.flatMap(opsInsidePage),
    );
    const sum = (pick: (counters: GlyphCounters) => number): number => input.parts.reduce((total, part) => total + pick(part.glyphs), 0);
    return {
      inkFraction: input.inkFraction,
      unmappedGlyphs: sum((counters) => counters.unmappedGlyphs),
      totalGlyphs: sum((counters) => counters.totalGlyphs),
      invisibleGlyphs: sum((counters) => counters.invisibleGlyphs),
      replacementChars: countReplacementChars(input.text),
      imageDecodeFailed: input.failures.imageDecodeFailed,
      figureRenderFailed: input.failures.figureRenderFailed,
      orientationNotApplied: input.failures.orientationNotApplied,
      // A spread shows the rotation of whichever of its pages is rotated.
      rotate: boxes.find((page) => page.rotate !== 0)?.rotate ?? 0,
      cropBoxDiffers: boxes.some((page) => page.cropBoxDiffers),
      trimBoxDiffers: boxes.some((page) => page.trimBoxDiffers),
      occludedRasters: occlusion.occluded,
      rasters: input.rasters.flatMap((raster) => facts.get(raster.imageId) ?? []),
      annotations: boxes.reduce((total, page) => total + page.annotations, 0),
      truncated: occlusion.truncated ? ["raster-occluded"] : [],
      ...(input.textWatermarkSignatures !== undefined ? { textWatermarkSignatures: input.textWatermarkSignatures } : {}),
    };
  } catch (err) {
    console.warn(`[pdf] source signals failed on ${input.pageId}, continuing without them:`, err instanceof Error ? err.message : err);
    return null;
  }
}
