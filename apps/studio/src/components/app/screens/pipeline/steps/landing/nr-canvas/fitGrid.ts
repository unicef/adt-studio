/**
 * Geometry for the not-run canvas concepts. Everything here is a pure function of the canvas size and
 * the item count, never of loaded data, so a skeleton and the loaded canvas get the exact same boxes.
 */

export const clamp = (min: number, value: number, max: number) => Math.min(max, Math.max(min, value))

export interface FitResult {
  cols: number
  rows: number
  /** Tile width in px. */
  tile: number
  /** Even `min` px tiles do not fit: the grid scrolls with `min` px tiles. */
  scroll: boolean
}

/** Largest tile (width) for `cols` columns of `cells` tiles with width/height `ratio` inside W×H. */
function tileFor(cols: number, cells: number, ratio: number, W: number, H: number, gap: number, max: number): number {
  const rows = Math.ceil(cells / cols)
  const byW = (W - gap * (cols - 1)) / cols
  const byH = ((H - gap * (rows - 1)) / rows) * ratio
  return Math.min(byW, byH, max)
}

/**
 * The column count that makes `n` tiles as large as possible inside W×H. Prefers a count with no empty
 * cells in the last row when its tile is within 8% of the best. `minCols` / `minRows` bound the search
 * (Book map needs two of each for its 2×2 lens).
 */
export function fitCols(
  n: number,
  ratio: number,
  W: number,
  H: number,
  { gap = 10, min = 96, max = 640, minCols = 1, minRows = 1 }: { gap?: number; min?: number; max?: number; minCols?: number; minRows?: number } = {},
): FitResult {
  const cells = Math.max(1, n)
  let best: FitResult | null = null
  const candidates: FitResult[] = []
  for (let cols = Math.max(1, minCols); cols <= Math.max(minCols, cells); cols++) {
    const rows = Math.ceil(cells / cols)
    if (rows < minRows && cols > minCols) break
    const tile = tileFor(cols, cells, ratio, W, H, gap, max)
    const result = { cols, rows, tile, scroll: false }
    candidates.push(result)
    if (!best || tile > best.tile) best = result
  }
  if (!best || W <= 0 || H <= 0) return { cols: Math.max(1, minCols), rows: 1, tile: 0, scroll: false }
  const bestTile = best.tile
  const noHoles = candidates.filter((c) => c.cols * c.rows === cells && c.tile >= bestTile * 0.92).sort((a, b) => b.tile - a.tile)[0]
  const pick = noHoles ?? best
  if (pick.tile < min) {
    const cols = Math.max(Math.max(1, minCols), Math.floor((W + gap) / (min + gap)))
    return { cols, rows: Math.ceil(cells / cols), tile: min, scroll: true }
  }
  return pick
}

/** Thumbnail request width for a box of `cssWidth` px: rounded up to shared buckets so the cache is reused. */
export function thumbBucket(cssWidth: number, dpr = 1, maxWidth = 1600): number {
  const px = Math.max(1, cssWidth) * Math.max(1, dpr)
  const bucket = px <= 200 ? 200 : px <= 400 ? 400 : px <= 800 ? 800 : 1600
  return Math.min(maxWidth, bucket)
}

/** Tiles of `tileW` px that fit one row of `width` px; when there are more items, the last slot becomes "+N". */
export function stripFit(width: number, tileW: number, gap: number, count: number): { shown: number; more: number } {
  const fit = Math.max(1, Math.floor((width + gap) / (tileW + gap)))
  if (count <= fit) return { shown: count, more: 0 }
  return { shown: fit - 1, more: count - (fit - 1) }
}

/** Shared type scale: headline, sub-line and the fixed headline box (two headline lines + the sub-line). */
export function headlineBox(W: number) {
  const h1 = clamp(18, W * 0.021, 44)
  const sub = clamp(12.5, W * 0.0095, 19)
  const showSub = W >= 640
  return { h1, sub, showSub, height: Math.ceil(h1 * 1.15 * 2 + (showSub ? 6 + sub * 1.45 : 0)) }
}

export interface SpotlightLayout {
  padX: number
  padT: number
  padB: number
  gap: number
  head: ReturnType<typeof headlineBox>
  mode: "strip" | "rail" | "none"
  main: { width: number }
  hero: { height: number; pairWidth: number; arrow: number; font: number }
  strip: { tileH: number; tileW: number; labelH: number; gap: number; shown: number; more: number }
  rail: { width: number; colGap: number; height: number; labelH: number; fit: FitResult }
}

export const DOCK_RESERVE = 104
const STRIP_GAP = 10
const LABEL_H = 22

/** Concept A (Spotlight): hero pair, then the rest of the book as a strip, or as a rail from 1400 px of canvas width. */
export function spotlightLayout(W: number, H: number, rest: number, itemRatio: number): SpotlightLayout {
  const padX = clamp(24, W * 0.032, 80)
  const padT = clamp(24, H * 0.032, 64)
  const padB = DOCK_RESERVE
  const gap = clamp(14, H * 0.024, 40)
  const head = headlineBox(W)
  const mode = rest <= 0 ? "none" : W >= 1400 && rest > 3 ? "rail" : "strip"
  const railW = clamp(300, W * 0.24, 760)
  const colGap = clamp(32, W * 0.03, 72)
  const mainW = Math.max(0, W - padX * 2 - (mode === "rail" ? railW + colGap : 0))
  const tileH = clamp(64, H * 0.11, 112)
  const tileW = Math.round(tileH * itemRatio)
  const stripH = mode === "strip" ? gap + LABEL_H + tileH : 0
  const heroH = Math.max(120, H - padT - padB - head.height - gap - stripH)
  const { shown, more } = mode === "strip" ? stripFit(mainW, tileW, STRIP_GAP, rest) : { shown: 0, more: 0 }
  const railH = Math.max(0, H - padT - 24)
  const fit = fitCols(rest, itemRatio, railW, railH - LABEL_H, { gap: STRIP_GAP, min: 96, max: 640 })
  return {
    padX,
    padT,
    padB,
    gap,
    head,
    mode,
    main: { width: mainW },
    hero: { height: heroH, pairWidth: Math.min(mainW, heroH * 2.3), arrow: clamp(36, W * 0.05, 96), font: clamp(12, W * 0.012, 22) },
    strip: { tileH, tileW, labelH: LABEL_H, gap: STRIP_GAP, shown, more },
    rail: { width: railW, colGap, height: railH, labelH: LABEL_H, fit },
  }
}

export interface MapLayout {
  padX: number
  padT: number
  padB: number
  gap: number
  head: ReturnType<typeof headlineBox>
  showLegend: boolean
  board: { width: number; height: number; gap: number; font: number }
  fit: FitResult
  /** Cells the lens and the items take (the lens counts as four). */
  cells: number
  /** Empty cells at the end of the last row, filled by one closing tile. */
  leftover: number
  lens: boolean
}

/** Concept B (Book map): every item fitted to the canvas, the first one as a 2×2 lens. `n` counts the lens item. */
export function mapLayout(W: number, H: number, n: number, itemRatio: number): MapLayout {
  const padX = clamp(24, W * 0.032, 80)
  const padT = clamp(24, H * 0.032, 64)
  const padB = DOCK_RESERVE
  const gap = clamp(12, H * 0.02, 32)
  const head = headlineBox(W)
  const boardW = Math.max(0, W - padX * 2)
  const boardH = Math.max(0, H - padT - padB - head.height - gap)
  const gridGap = clamp(8, W * 0.009, 18)
  const lens = n > 1
  const cells = lens ? n + 3 : 1
  const fit = lens
    ? fitCols(cells, itemRatio, boardW, boardH, { gap: gridGap, min: 96, max: 640, minCols: 2, minRows: 2 })
    : { cols: 1, rows: 1, tile: Math.min(640, boardW, boardH * itemRatio), scroll: false }
  const rows = Math.max(lens ? 2 : 1, Math.ceil(cells / fit.cols))
  return {
    padX,
    padT,
    padB,
    gap,
    head,
    showLegend: W >= 760,
    board: { width: boardW, height: boardH, gap: gridGap, font: clamp(11, W * 0.0085, 17) },
    fit: { ...fit, rows },
    cells,
    leftover: fit.cols * rows - cells,
    lens,
  }
}

const FILL_MIN_TILE = 200
const FILL_MAX_TILE = 640
/** Gap between Fill-in board tiles (running-states concept B). */
export const FILL_GAP = 14

/** Fill-in board columns from the board width only (never from data): tiles grow with the screen, 200 to 640 px. */
export function fillColumns(width: number): number {
  const ideal = clamp(FILL_MIN_TILE, width * 0.18, FILL_MAX_TILE)
  return Math.max(1, Math.floor((width + FILL_GAP) / (ideal + FILL_GAP)))
}
