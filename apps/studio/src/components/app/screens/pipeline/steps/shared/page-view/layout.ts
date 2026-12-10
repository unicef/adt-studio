import type { CSSProperties } from "react"

/** The page is drawn at most this many times its pixel size: a Retina screen at 1 × CSS shows it as large already. */
export const PAGE_ZOOM = 2

/** The page column's largest width: the page at `zoom` plus the card's 2 × 20 px padding. */
export function pageColumnStyle(pageWidth: number | null | undefined, zoom = PAGE_ZOOM): CSSProperties | undefined {
  return pageWidth ? ({ "--page-col": `${Math.round(pageWidth * zoom) + 40}px` } as CSSProperties) : undefined
}

/** A page view's card (the page, the side column): Extract and Sectioning. */
export const PAGE_CARD = "relative min-h-0 min-w-0 overflow-hidden rounded-xl border bg-card shadow-sm"
