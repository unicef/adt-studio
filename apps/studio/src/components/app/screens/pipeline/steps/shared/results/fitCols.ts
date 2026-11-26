/**
 * Columns for a results grid (results design §2.3): as few columns as still show every item without
 * scrolling, never narrower than `min`, never wider than `max`. A short book gets large cards; a long book
 * gets minimum cards and scrolls. The same call sizes the skeleton, so loaded cards land on its boxes.
 */
export interface FitColsOptions {
  min: number
  max: number
  /** The card height for a card of this width (fixed per column count). */
  heightOf: (width: number) => number
  gap: number
  /**
   * RV02: when the plain fit fills under half the height (a few items on a big screen), cards may grow up to
   * this factor (width over `max`, height over `heightOf`) and use fewer columns, so they fill the space.
   */
  grow?: number
}

export interface FitColsResult {
  cols: number
  /** The card width. */
  width: number
  /** The card height. */
  height: number
}

export function fitCols(count: number, width: number, height: number, options: FitColsOptions): FitColsResult {
  const plain = fitPlain(count, width, height, options)
  const { grow, gap, heightOf, max } = options
  const n = Math.max(1, count)
  const rows = Math.ceil(n / plain.cols)
  if (!grow || grow <= 1 || count === 0 || height <= 0 || rows * plain.height + (rows - 1) * gap >= height / 2) return plain
  // Few items: the column count whose grown cards cover the most of the area.
  const widthFor = (cols: number) => (width - gap * (cols - 1)) / cols
  let best = plain
  let bestCover = (n * plain.width * plain.height) / (width * height)
  for (let cols = 1; cols <= n; cols++) {
    const cardW = widthFor(cols)
    // Width may grow a little more than height, so few cards balance into full rows (3 × 2, not 4 + 2).
    if (cardW > max * (grow + 0.5)) continue
    const r = Math.ceil(n / cols)
    const base = heightOf(Math.min(cardW, max))
    const cardH = Math.min(base * grow, (height - gap * (r - 1)) / r)
    if (cardH < base) continue
    const cover = (n * cardW * cardH) / (width * height)
    if (cover > bestCover) {
      best = { cols, width: cardW, height: Math.floor(cardH) }
      bestCover = cover
    }
  }
  return best
}

function fitPlain(count: number, width: number, height: number, { min, max, heightOf, gap }: FitColsOptions): FitColsResult {
  const widthFor = (cols: number) => (width - gap * (cols - 1)) / cols
  const maxCols = Math.max(1, Math.floor((width + gap) / (min + gap)))
  const n = Math.max(1, count)
  for (let cols = 1; cols <= maxCols; cols++) {
    const cardW = widthFor(cols)
    if (cardW > max) continue
    const rows = Math.ceil(n / cols)
    const cardH = heightOf(cardW)
    if (rows * cardH + (rows - 1) * gap <= height) return { cols, width: cardW, height: cardH }
  }
  // Nothing shows every item: the most columns at the minimum width (the list scrolls), capped by `max`.
  let cols = maxCols
  while (cols > 1 && widthFor(cols) < min) cols -= 1
  const cardW = Math.min(max, widthFor(cols))
  return { cols, width: cardW, height: heightOf(cardW) }
}

/** The list and pane text size: `clamp(13px, .3cqw + 8.5px, 18px)` of the frame width, in px. */
export function resultsFontSize(frameWidth: number): number {
  return Math.min(18, Math.max(13, 0.003 * frameWidth + 8.5))
}
