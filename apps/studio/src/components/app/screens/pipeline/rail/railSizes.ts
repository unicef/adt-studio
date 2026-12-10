/**
 * Left rail sizes (left-rail design §3.2): one tier per viewport width, one thumbnail box per book shape, so every
 * row has the same height and the virtual list can use a fixed pitch. Chrome heights never change with the tier.
 */

export interface RailTier {
  minViewport: number
  /** Default rail width (A) and the fixed width (B). */
  width: number
  landscape: { w: number; h: number }
  portrait: { w: number; h: number }
  /** Name / text font sizes (px). */
  name: number
  text: number
}

export const RAIL_TIERS: readonly RailTier[] = [
  { minViewport: 0, width: 232, landscape: { w: 84, h: 58 }, portrait: { w: 50, h: 68 }, name: 12, text: 11 },
  { minViewport: 1600, width: 256, landscape: { w: 92, h: 64 }, portrait: { w: 56, h: 76 }, name: 12.5, text: 11.5 },
  { minViewport: 2400, width: 320, landscape: { w: 120, h: 82 }, portrait: { w: 70, h: 96 }, name: 14, text: 13 },
  { minViewport: 3200, width: 400, landscape: { w: 150, h: 104 }, portrait: { w: 88, h: 120 }, name: 16, text: 15 },
]

/** The collapsed rail (A): a strip of thumbnails with the page number under them. */
export const MINI_WIDTH = 72
export const MINI_THUMB = { landscape: { w: 56, h: 39 }, portrait: { w: 30, h: 40 } }
/** Number line under a strip thumbnail + padding. */
export const MINI_ROW = 64
export const RAIL_MIN = 200
export const RAIL_MAX = 420
/** Dragging under this snaps to the strip. */
export const RAIL_SNAP = 160
/** Under this viewport width the rail is always the strip (Review desk rule). */
export const STRIP_BELOW = 1100
/** Row padding (8 top + 8 bottom) and the gap between rows. */
export const ROW_PAD = 16
export const ROW_GAP = 2
/** The fit grows a short book's rows up to this. */
export const MAX_FIT = 1.4
/** Thumbnails never request more than this width (the 384 bucket). */
export const MAX_SHOT = 384
/** Shell chrome (head 44 + search 32+8 + filter line 28+6) and embedded chrome (one 36 px line + 8). */
export const SHELL_CHROME = 118
export const EMBEDDED_CHROME = 44

/**
 * The strip's thumbnail box in the book's own shape: landscape books fill the width (56) and get shorter as they get
 * wider, portrait books fill the height (40). In the row the box is also capped to the row's width (`STRIP_THUMB_FIT`),
 * so a scrollbar never pushes it past the selected outline.
 */
export function miniThumb(ratio: number): { w: number; h: number } {
  const safe = ratio > 0 && Number.isFinite(ratio) ? ratio : MINI_THUMB.portrait.w / MINI_THUMB.portrait.h
  if (safe > 1.05) {
    const w = MINI_THUMB.landscape.w
    return { w, h: Math.max(20, Math.min(MINI_THUMB.landscape.h, Math.round(w / safe))) }
  }
  const h = MINI_THUMB.portrait.h
  return { w: Math.max(20, Math.min(MINI_THUMB.portrait.w + 6, Math.round(h * safe))), h }
}

/** Strip box: at most the row's width minus 4 px each side (the 2 px selected outline + 2 px air), shape kept. */
export const STRIP_THUMB_FIT = "h-auto w-[min(var(--rt-w),calc(100%-8px))] aspect-[var(--rt-ratio)]"

export function railTier(viewportWidth: number): RailTier {
  let tier = RAIL_TIERS[0]
  for (const candidate of RAIL_TIERS) if (viewportWidth >= candidate.minViewport) tier = candidate
  return tier
}

export function thumbBox(tier: RailTier, landscape: boolean): { w: number; h: number } {
  return landscape ? tier.landscape : tier.portrait
}

/** Row height for a thumbnail height (row = thumbnail + 16). */
export function rowHeight(thumbHeight: number): number {
  return Math.round(thumbHeight + ROW_PAD)
}

/**
 * Short books fill the rail: the scale (1 … 1.4) that makes `count` rows end at the bottom of the list. Computed
 * from the unfiltered count and the list height only, so search and filters never resize rows.
 */
export function fitRow(count: number, listHeight: number, thumbHeight: number): number {
  if (count <= 0 || listHeight <= 0) return 1
  const perRow = listHeight / count - ROW_PAD - ROW_GAP
  const scale = perRow / thumbHeight
  return Math.max(1, Math.min(MAX_FIT, scale))
}

export function clampRailWidth(width: number): number {
  return Math.max(RAIL_MIN, Math.min(RAIL_MAX, Math.round(width)))
}

/** The shot width to request for a thumbnail drawn `cssWidth` wide (2× for sharp screens, capped at 384). */
export function shotWidthFor(cssWidth: number, dpr = 2): number {
  const want = Math.ceil(cssWidth * Math.max(1, Math.min(2, dpr)))
  for (const bucket of [96, 192, 288, MAX_SHOT]) if (want <= bucket) return bucket
  return MAX_SHOT
}

// ── B: contact sheet ─────────────────────────────────────────────────────────────────────────────────────
export const CELL_MIN = 96
export const CELL_CAPTION = 24
export const CELL_GAP = 8
export const SHEET_PAD = 10

export interface CellFit {
  columns: number
  cellWidth: number
  thumbHeight: number
  /** Cell height (thumbnail + caption) and the row pitch (cell + gap). */
  cellHeight: number
  pitch: number
}

export function cellFit(columns: number, railWidth: number, ratio: number): CellFit {
  const inner = railWidth - SHEET_PAD * 2 - CELL_GAP * (columns - 1)
  const cellWidth = Math.floor(inner / columns)
  const thumbHeight = Math.round(cellWidth / ratio)
  const cellHeight = thumbHeight + CELL_CAPTION
  return { columns, cellWidth, thumbHeight, cellHeight, pitch: cellHeight + CELL_GAP }
}

/**
 * The most columns (up to 3, cells at least 96 px) whose sheet still fills the rail's height; otherwise 1.
 * A long book gets small thumbnails and many per screen, a short book big ones. `chosen` is the user's pick.
 */
export function fitCells(count: number, railWidth: number, listHeight: number, ratio: number, chosen?: 1 | 2 | 3 | null): CellFit {
  if (chosen) {
    const fit = cellFit(chosen, railWidth, ratio)
    if (fit.cellWidth >= CELL_MIN || chosen === 1) return fit
  }
  for (const columns of [3, 2] as const) {
    const fit = cellFit(columns, railWidth, ratio)
    if (fit.cellWidth < CELL_MIN) continue
    if (Math.ceil(count / columns) * fit.pitch >= listHeight) return fit
  }
  return cellFit(1, railWidth, ratio)
}
