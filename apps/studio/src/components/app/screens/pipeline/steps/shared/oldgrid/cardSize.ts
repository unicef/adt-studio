import type { CSSProperties } from "react"
import { createPersistentStore } from "@/hooks/create-persistent-store"

/** The page-card size of the Extract and Sectioning grid (Old grid+): S / M / L, remembered across books. */
export type CardSize = "s" | "m" | "l"

export const cardSizeStore = createPersistentStore<CardSize>("adt.pagecard.size", "m", (value): value is CardSize => value === "s" || value === "m" || value === "l")

/**
 * The smallest card width per size. At 1440 px (about 1390 px of grid) portrait pages give S 6 columns, M 4 (the
 * old grid) and L 3; landscape pages (spreads) S 5, M 3 (the old grid), L 2. At 4K S passes 15 columns.
 */
const MIN_WIDTH: Record<CardSize, { portrait: number; landscape: number }> = {
  s: { portrait: 190, landscape: 240 },
  m: { portrait: 300, landscape: 360 },
  l: { portrait: 400, landscape: 480 },
}

export const GRID_GAP = 12

/** At most this many cards (a filter with 1–3 matches) are drawn large and centred instead of in a near-empty row. */
export const FEW_CARDS = 3

/**
 * Space above and below a card's thumbnail when the grid is drawn large: the app header, the grid's header,
 * status line and toolbar, the card's caption and the dock's band. A large card's thumbnail fills the rest of the
 * window height, so 1–3 matches fill the screen instead of leaving it mostly blank (OG04).
 */
const FEW_CHROME = 430

/** Large cards narrower than the full width by less than this (per card) snap to the full width. */
const SNAP_INSET = 48

/** Columns fill the width (no blank band at 4K); a card never gets narrower than its size's minimum. */
export function cardGridStyle(size: CardSize, landscape: boolean, few?: { count: number; ratio: number }): CSSProperties {
  const min = MIN_WIDTH[size][landscape ? "landscape" : "portrait"]
  if (few && few.count > 0 && few.count <= FEW_CARDS) {
    // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS values, not UI text
    const tall = `max(${MIN_WIDTH.l[landscape ? "landscape" : "portrait"]}px, calc((100dvh - ${FEW_CHROME}px) * ${few.ratio.toFixed(4)}))`
    // A column's share of the full width. When the height-capped cards would leave only a thin inset at the sides
    // (under SNAP_INSET per card), they take the full width instead, so their edges line up with the toolbar's.
    // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS values, not UI text
    const share = `((100% - ${(few.count - 1) * GRID_GAP * 2}px) / ${few.count})`
    // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS values, not UI text
    const column = `calc(${tall} + clamp(0px, (${tall} + ${SNAP_INSET}px - ${share}) * 1000, ${SNAP_INSET}px))`
    // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS values, not UI text
    return { display: "grid", gap: GRID_GAP * 2, justifyContent: "center", gridTemplateColumns: `repeat(${few.count}, minmax(0, ${column}))` }
  }
  // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS values, not UI text
  return { display: "grid", gap: GRID_GAP, gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${min}px), 1fr))` }
}
