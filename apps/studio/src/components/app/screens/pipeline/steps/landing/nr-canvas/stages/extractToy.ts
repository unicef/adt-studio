import type { SourcePdfPageLayout } from "@adt/types"
import { isBackground, mergeOverlapping } from "./extractShowcase"

/** A box in sheet fractions: 0..1 across the whole sheet (one page, or a spread side by side). */
export interface SheetBox {
  x: number
  y: number
  w: number
  h: number
}

/** What "pull apart" lifts off a sheet: its pictures, its text, and the paper with its edge lines. */
export interface SheetLayers {
  /** Sheet width / height. */
  ratio: number
  /** Where each page sits across the sheet. */
  pages: { page: number; x: number; w: number }[]
  pictures: SheetBox[]
  text: SheetBox[]
  /** Page numbers and running heads, on the paper. */
  edges: SheetBox[]
  /** Page-sized pictures behind the text: they stay on the paper. */
  backgrounds: SheetBox[]
  words: number
}

/**
 * The layers of a page or spread from its PDF layout (no AI). Pages sit side by side at the same height,
 * so a box at x on page i moves to (offset_i + x·ratio_i) / total ratio. Overlapping text blocks count once.
 */
export function sheetLayers(layouts: readonly SourcePdfPageLayout[]): SheetLayers {
  const ratio = layouts.reduce((sum, layout) => sum + layout.ratio, 0) || 1
  const out: SheetLayers = { ratio, pages: [], pictures: [], text: [], edges: [], backgrounds: [], words: 0 }
  let offset = 0
  for (const layout of layouts) {
    const toSheet = (box: SheetBox): SheetBox => ({ x: (offset + box.x * layout.ratio) / ratio, y: box.y, w: (box.w * layout.ratio) / ratio, h: box.h })
    out.pages.push({ page: layout.page, x: offset / ratio, w: layout.ratio / ratio })
    for (const block of layout.blocks) {
      if (block.kind === "image") (isBackground(block, layout.blocks) ? out.backgrounds : out.pictures).push(toSheet(block))
      else if (block.kind === "furniture") out.edges.push(toSheet(block))
    }
    const text = layout.blocks.filter((block) => block.kind === "text")
    out.words += text.reduce((sum, block) => sum + block.words, 0)
    out.text.push(...mergeOverlapping(text).map(toSheet))
    offset += layout.ratio
  }
  return out
}
