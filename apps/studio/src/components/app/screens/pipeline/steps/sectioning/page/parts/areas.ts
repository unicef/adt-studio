import type { PageDetail } from "@/api/client"
import { rectOf, type PageRect } from "@/components/app/screens/pipeline/steps/shared/page-inspector/pageRect"
import type { ImageBounds, PageSize } from "@/components/app/screens/pipeline/steps/shared/page-inspector/types"
import type { Part } from "../usePartsPage"

/** Where a part or a block sits on the page, as % of the page; only from data that has a position. */
export interface PartArea {
  index: number
  rect: PageRect
  /** "page": the only part, so the whole page; "known": the box around its blocks that have a position. */
  source: "page" | "known"
  /** Its blocks that have a position (pictures; text only on fixed-layout pages). */
  blocks: { nodeId: string; index: number; rect: PageRect; picture: boolean }[]
}

type Placement = Record<string, { blockBounds?: ImageBounds } | undefined>

function union(rects: PageRect[]): PageRect | null {
  if (rects.length === 0) return null
  const left = Math.min(...rects.map((rect) => rect.left))
  const top = Math.min(...rects.map((rect) => rect.top))
  const right = Math.max(...rects.map((rect) => rect.left + rect.width))
  const bottom = Math.max(...rects.map((rect) => rect.top + rect.height))
  return { left, top, width: right - left, height: bottom - top }
}

const clamp = (rect: PageRect): PageRect => {
  const left = Math.max(0, rect.left)
  const top = Math.max(0, rect.top)
  return { left, top, width: Math.min(100, rect.left + rect.width) - left, height: Math.min(100, rect.top + rect.height) - top }
}

/**
 * The parts' areas (design §4, gap 1). Pictures have a position (`imagesMeta.bounds`); text has one only on
 * fixed-layout pages (`placement[nodeId].blockBounds`). So: one part → the whole page; otherwise the box around the
 * blocks of the part that have a position. A part with no positioned block has no area — nothing is guessed.
 */
export function partAreas(parts: readonly Part[], page: PageDetail, size: PageSize | null): Map<number, PartArea> {
  const areas = new Map<number, PartArea>()
  if (!size) return areas
  const bounds = new Map(page.imagesMeta.map((meta) => [meta.imageId, meta.bounds]))
  for (const part of parts) {
    const placement = (part.section as { placement?: Placement }).placement ?? {}
    const blocks: PartArea["blocks"] = []
    for (const block of part.blocks) {
      const rects: PageRect[] = []
      for (const id of block.pictures) {
        const rect = rectOf({ imageId: id, number: 0, bounds: bounds.get(id) }, size)
        if (rect) rects.push(clamp(rect))
      }
      const placed = placement[block.nodeId]?.blockBounds
      if (placed) {
        const rect = rectOf({ imageId: block.nodeId, number: 0, bounds: placed }, size)
        if (rect) rects.push(clamp(rect))
      }
      const rect = union(rects)
      if (rect) blocks.push({ nodeId: block.nodeId, index: block.index, rect, picture: block.pictures.length > 0 })
    }
    if (parts.length === 1) {
      areas.set(part.index, { index: part.index, rect: { left: 0, top: 0, width: 100, height: 100 }, source: "page", blocks })
      continue
    }
    const rect = union(blocks.map((block) => block.rect))
    if (rect) areas.set(part.index, { index: part.index, rect, source: "known", blocks })
  }
  return areas
}

/** The page image's pixel size (the page's own meta, else the page list's). */
export function pageSizeOf(page: PageDetail | undefined, summary: { pageWidth?: number | null; pageHeight?: number | null } | null): PageSize | null {
  const meta = page?.imagesMeta.find((entry) => entry.imageId === `${page.pageId}_page`)
  if (meta?.width && meta.height) return { w: meta.width, h: meta.height }
  if (summary?.pageWidth && summary.pageHeight) return { w: summary.pageWidth, h: summary.pageHeight }
  return null
}
