/**
 * Pixel signals read from a page render while it is still a pixmap
 * (SPEC-0021 §Where it is computed): the ink fraction the source assessment
 * needs, and the edge samples spread detection used to get by decoding the
 * page PNG again (`samplePageEdges`). One pass over 1/16 of the pixels.
 *
 * Everything here is failure-isolated: a scan that cannot run returns null and
 * the page is extracted exactly as without it (SPEC-0021 decision 28).
 */

/** Rows sampled down each page edge; the count `samplePageEdges` uses. */
export const PAGE_EDGE_SAMPLES = 48;
/** The ink pass visits every Nth pixel in x and y. */
export const PAGE_PIXEL_STEP = 4;
/** A sampled pixel is ink when its gray value is below this (0..255). */
export const PAGE_INK_THRESHOLD = 240;

export interface PagePixels {
  /** Share of sampled pixels darker than `PAGE_INK_THRESHOLD`, 4 decimals. */
  inkFraction: number;
  /** Gray strips (0..255, top→bottom) a few pixels in from each edge. For a
   *  single page they equal `samplePageEdges` of the same render's PNG. For a
   *  spread they are the outer edges of its two halves, each sampled over its
   *  own height, which is not the stitched image's edge when the halves differ
   *  in height. Spread detection does not read them in spread mode. */
  leftEdge: number[];
  rightEdge: number[];
  /** Sample counts behind `inkFraction`, kept so two halves of a spread combine exactly. */
  inkSamples: number;
  samples: number;
}

/** The subset of a mupdf Pixmap the scan reads. */
export interface ScannablePixmap {
  getPixels(): Uint8Array | Uint8ClampedArray;
  getWidth(): number;
  getHeight(): number;
  getNumberOfComponents(): number;
  getStride(): number;
}

const roundFraction = (value: number): number => Math.round(value * 10000) / 10000;

/**
 * Scan raw samples (`components` bytes per pixel, `stride` bytes per row).
 * Gray is the mean of the first three components, or the first one for a
 * grayscale buffer — the formula `samplePageEdges` applies to decoded PNG data.
 */
export function scanPixels(
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  components: number,
  stride: number = width * components,
): PagePixels {
  if (!(width > 0) || !(height > 0) || !(components > 0) || pixels.length < stride * (height - 1) + width * components) {
    throw new Error("Pixel buffer does not match its dimensions");
  }
  const gray = (x: number, y: number): number => {
    const i = y * stride + x * components;
    return components >= 3 ? (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3 : pixels[i];
  };

  let inkSamples = 0;
  let samples = 0;
  for (let y = 0; y < height; y += PAGE_PIXEL_STEP) {
    for (let x = 0; x < width; x += PAGE_PIXEL_STEP) {
      samples++;
      if (gray(x, y) < PAGE_INK_THRESHOLD) inkSamples++;
    }
  }

  const leftX = Math.min(2, width - 1);
  const rightX = Math.max(0, width - 3);
  const leftEdge: number[] = [];
  const rightEdge: number[] = [];
  for (let i = 0; i < PAGE_EDGE_SAMPLES; i++) {
    const y = Math.min(height - 1, Math.floor(((i + 0.5) * height) / PAGE_EDGE_SAMPLES));
    leftEdge.push(gray(leftX, y));
    rightEdge.push(gray(rightX, y));
  }

  return { inkFraction: roundFraction(inkSamples / samples), leftEdge, rightEdge, inkSamples, samples };
}

/** Scan a page pixmap. Never throws: null means the signals are unavailable. */
export function scanPagePixmap(pixmap: ScannablePixmap): PagePixels | null {
  try {
    return scanPixels(
      pixmap.getPixels(),
      pixmap.getWidth(),
      pixmap.getHeight(),
      pixmap.getNumberOfComponents(),
      pixmap.getStride(),
    );
  } catch (err) {
    console.warn("[pdf] page pixel scan failed, continuing without it:", err instanceof Error ? err.message : err);
    return null;
  }
}

/** Signals for a spread rendered as two halves: the outer edges and the pooled ink. */
export function combineSpreadPixels(left: PagePixels | null, right: PagePixels | null): PagePixels | null {
  if (!left || !right) return null;
  const inkSamples = left.inkSamples + right.inkSamples;
  const samples = left.samples + right.samples;
  return {
    inkFraction: roundFraction(inkSamples / samples),
    leftEdge: left.leftEdge,
    rightEdge: right.rightEdge,
    inkSamples,
    samples,
  };
}
