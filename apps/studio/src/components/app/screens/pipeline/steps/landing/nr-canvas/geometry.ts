/**
 * Revision 1 geometry for the not-run canvas (design §7), ported from the designer's
 * `mock-shared.js` (`spotlightGeometry`, `fitBoard`). Pure: it needs only the canvas size, the viewport
 * width (content cap and type step) and counts / ratios known before any text loads, so the skeleton
 * and the loaded canvas have the same boxes (F27).
 */

export const clamp = (lo: number, value: number, hi: number) => Math.min(hi, Math.max(lo, value))

/** The dock zone at the bottom of every canvas (the dock, icon-only form included). Constant (F30). */
export const DOCK_ZONE = 104
export const BOARD_GAP = 10
export const LABEL_H = 22

/** Per-kind tile minimum (F29): below it the board stops shrinking and shows "+N more" instead. */
export const TILE_MIN = { picture: 72, page: 72, built: 96, text: 150 } as const
export type TileKind = keyof typeof TILE_MIN

export interface Board {
  cols: number
  rows: number
  holes: number
  /** Tile width in px. */
  tile: number
  tileH: number
  /** Board height in px. */
  h: number
  /** Set when even the minimum size won't fit: show `capped` tiles (the last cell is "+N more"). */
  capped?: number
}

/** Fitted board: largest tiles, hole-free within 15%, ties to fewer rows; never scrolls ("+N more" when even the min size won't fit). */
export function fitBoard(n: number, ratio: number, W: number, H: number, min: number, max: number, tg = BOARD_GAP): Board {
  type Candidate = { cols: number; rows: number; holes: number; tile: number; capped?: number }
  const all: Candidate[] = []
  for (let c = 1; c <= Math.max(1, n); c++) {
    const rows = Math.ceil(n / c)
    all.push({ cols: c, rows, holes: c * rows - n, tile: Math.min((W - tg * (c - 1)) / c, ((H - tg * (rows - 1)) / rows) * ratio, max) })
  }
  const better = (a: Candidate, b: Candidate) =>
    b.tile > a.tile * 1.05 || (b.tile >= a.tile * 0.95 && (b.rows < a.rows || (b.rows === a.rows && b.tile > a.tile))) ? b : a
  const top1 = all.reduce(better)
  const fulls = all.filter((x) => x.holes === 0 && x.tile >= 0.85 * top1.tile)
  let best: Candidate = fulls.length ? fulls.reduce(better) : top1
  if (best.tile < min) {
    const cols = Math.max(1, Math.floor((W + tg) / (min + tg)))
    const rows = Math.max(1, Math.floor((H + tg) / (min / ratio + tg)))
    best = { cols, rows, holes: 0, tile: Math.min((W - tg * (cols - 1)) / cols, ((H - tg * (rows - 1)) / rows) * ratio), capped: cols * rows - 1 }
  }
  return { ...best, tileH: best.tile / ratio, h: best.rows * (best.tile / ratio) + (best.rows - 1) * tg }
}

export interface SpotlightInput {
  /** Canvas size in px (the area right of the settings column). */
  cw: number
  ch: number
  /** Viewport width (content cap 1600 / 2200 px and the ≥ 2400 px type step). */
  vw: number
  /** Card width / height, before and after. */
  ratios: readonly [number, number]
  /** Comfortable content height in em (Infinity for picture and page heroes, whose content scales). */
  emH?: number
  /** Compact layout height in em. */
  emHMin?: number
  /** Rest-of-book tiles and their shape. */
  nRest: number
  tileRatio?: number
  tileMin?: number
}

export interface SpotlightGeometry {
  /** Content width and its left offset inside the canvas. */
  W: number
  left: number
  /** Top of the centred stack. */
  top: number
  font: number
  headFont: number
  showSub: boolean
  headH: number
  gap: number
  arrowW: number
  cardH: number
  cards: [number, number]
  compact: boolean
  board: Board | null
  labelH: number
  /** Share of the canvas height left empty (lab verify log). */
  emptyShare: number
}

export function spotlightGeometry({ cw, ch, vw, ratios, emH = Infinity, emHMin = emH, nRest, tileRatio = 1, tileMin = TILE_MIN.picture }: SpotlightInput): SpotlightGeometry {
  const maxW = vw >= 2400 ? 2200 : 1600
  const padX = clamp(24, 0.03 * cw, 64)
  const padT = clamp(24, 0.03 * ch, 56)
  const padB = DOCK_ZONE
  const W = Math.min(cw - 2 * padX, maxW)
  const H = ch - padT - padB
  const fontCap = vw >= 2400 ? 28 : 22
  let font = clamp(12, Math.min(0.012 * W, 0.016 * H), fontCap)
  const headFont = clamp(18, 0.021 * W, vw >= 2400 ? 52 : 40)
  const showSub = W >= 640
  const headH = headFont * 1.15 * (W < 900 ? 2 : 1) + (showSub ? 8 + font * 1.35 : 0)
  const gap = clamp(14, 0.024 * H, 36)
  const arrowW = clamp(36, 0.05 * W, 88)
  const avail = H - headH - 2 * gap - (nRest > 0 ? LABEL_H : 0)
  const widthBound = (W - arrowW) / (ratios[0] + ratios[1])
  const finite = Number.isFinite(emH)
  if (finite) font = clamp(font, (0.5 * avail) / emH, fontCap)
  let share = nRest > 0 ? 0.62 : 1
  let cardH = Math.min(emH * font, share * avail, widthBound)
  let compact = false
  if (finite) {
    font = Math.max(12, Math.min(font, cardH / emH))
    if (cardH < emH * 12) {
      share = 0.75
      cardH = Math.min(emH * 12, share * avail, widthBound)
      if (cardH < emH * 12) {
        compact = true
        cardH = Math.max(cardH, Math.min(emHMin * 12, widthBound))
      }
    }
  }
  const cards: [number, number] = [cardH * ratios[0], cardH * ratios[1]]
  const boardH = avail - cardH
  let board: Board | null = null
  for (const maxEm of [14, 18, 22, 26]) {
    if (nRest === 0) break
    board = fitBoard(nRest, tileRatio, W, boardH, tileMin, Math.max(140, maxEm * font))
    const used = headH + gap + cardH + gap + LABEL_H + board.h
    if (used >= 0.85 * H || board.capped != null) break
  }
  const used = headH + gap + cardH + (board ? gap + LABEL_H + board.h : 0)
  const top = padT + Math.max(0, (H - used) / 2)
  return { W, left: (cw - W) / 2, top, font, headFont, showSub, headH, gap, arrowW, cardH, cards, compact, board, labelH: LABEL_H, emptyShare: Math.max(0, 1 - used / H) }
}

/** The settings column width at a viewport width (mirrors `--landing-aside`), for tests and the mocks. */
export function asideWidth(vw: number): number {
  return Math.min(0.42 * vw, Math.min(600, Math.max(400, 0.26 * vw)))
}
