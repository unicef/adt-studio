import type { SourcePdfBlock } from "@adt/types"

type JsonBox = [number, number, number, number] | { x: number; y: number; w: number; h: number }

interface StextLayoutLine {
  text?: string
}

interface StextLayoutBlock {
  type: string
  bbox?: JsonBox
  lines?: StextLayoutLine[]
}

/** The page's StructuredText JSON (mupdf `asJSON()` with "preserve-images"). */
export interface StextLayoutJson {
  blocks: StextLayoutBlock[]
}

/** Page bounds in PDF points: [x0, y0, x1, y1]. */
export type PageBounds = [number, number, number, number]

/** Blocks smaller than this share of the page (pictures) are specks, not pictures. */
const MIN_IMAGE_AREA = 0.004
/** A text block this close to the top or bottom edge, short and low, is page furniture. */
const EDGE = 0.09
const FURNITURE_MAX_WORDS = 6
const FURNITURE_MAX_H = 0.05
const MAX_BLOCKS = 40

function toRect(box: JsonBox | undefined): { x: number; y: number; w: number; h: number } | null {
  if (!box) return null
  if (Array.isArray(box)) return { x: box[0], y: box[1], w: box[2] - box[0], h: box[3] - box[1] }
  return box
}

function countWords(lines: readonly StextLayoutLine[] | undefined): number {
  return (lines ?? []).reduce((sum, line) => sum + (line.text ?? "").trim().split(/\s+/).filter(Boolean).length, 0)
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
/** Four decimals: a tenth of a pixel on a 1000 px page, and short JSON. */
const round = (value: number) => Math.round(value * 10000) / 10000

/**
 * PDFs often store each printed line as its own block (verse, captions). Join a block to the one above
 * when they share a left edge or overlap sideways and the gap is under one line height, so a stanza or
 * paragraph is one box.
 */
type TextBox = SourcePdfBlock & { lineH: number }

function mergeLines(texts: TextBox[]): SourcePdfBlock[] {
  const sorted = [...texts].sort((a, b) => a.y - b.y || a.x - b.x)
  const merged: TextBox[] = []
  for (const block of sorted) {
    const above = [...merged].reverse().find((prev) => {
      const gap = block.y - (prev.y + prev.h)
      const overlap = Math.min(prev.x + prev.w, block.x + block.w) - Math.max(prev.x, block.x)
      const sameColumn = Math.abs(prev.x - block.x) < 0.02 || overlap > 0.5 * Math.min(prev.w, block.w)
      return sameColumn && gap > -0.5 * block.lineH && gap < Math.min(prev.lineH, block.lineH) * 0.9
    })
    if (!above) {
      merged.push({ ...block })
      continue
    }
    const right = Math.max(above.x + above.w, block.x + block.w)
    const bottom = Math.max(above.y + above.h, block.y + block.h)
    above.x = Math.min(above.x, block.x)
    above.y = Math.min(above.y, block.y)
    above.w = right - above.x
    above.h = bottom - above.y
    above.words += block.words
  }
  return merged.map(({ lineH: _lineH, ...block }) => block)
}

/** A short, low block at the top or bottom edge is page furniture (page number, running header). */
function classifyEdge(block: SourcePdfBlock): SourcePdfBlock {
  const atEdge = block.y < EDGE || block.y + block.h > 1 - EDGE
  const furniture = atEdge && block.words <= FURNITURE_MAX_WORDS && block.h <= FURNITURE_MAX_H
  return furniture ? { ...block, kind: "furniture" } : block
}

/**
 * Turn one page's StructuredText into boxes a client can draw over a page image: text blocks, pictures,
 * and "furniture" (a page number or running header at the top or bottom edge). Boxes are fractions of
 * the page, top-left origin. Pure: the caller loads the page.
 */
export function pageLayoutBlocks(json: StextLayoutJson, bounds: PageBounds): SourcePdfBlock[] {
  const [x0, y0, x1, y1] = bounds
  const pw = x1 - x0
  const ph = y1 - y0
  if (pw <= 0 || ph <= 0) return []
  const pictures: SourcePdfBlock[] = []
  const texts: TextBox[] = []
  for (const block of json.blocks ?? []) {
    const rect = toRect(block.bbox)
    if (!rect || rect.w <= 0 || rect.h <= 0) continue
    const x = clamp01((rect.x - x0) / pw)
    const y = clamp01((rect.y - y0) / ph)
    const w = clamp01((rect.x + rect.w - x0) / pw) - x
    const h = clamp01((rect.y + rect.h - y0) / ph) - y
    if (w <= 0 || h <= 0) continue
    if (block.type === "image") {
      if (w * h >= MIN_IMAGE_AREA) pictures.push({ kind: "image", x, y, w, h, words: 0 })
      continue
    }
    if (block.type !== "text") continue
    const words = countWords(block.lines)
    if (words > 0) texts.push({ kind: "text", x, y, w, h, words, lineH: h / Math.max(1, block.lines?.length ?? 1) })
  }
  const out = [...pictures, ...mergeLines(texts).map(classifyEdge)].map((block) => ({
    ...block,
    x: round(block.x),
    y: round(block.y),
    w: round(block.w),
    h: round(block.h),
  }))
  // Biggest pictures first, then text in reading order; a busy page keeps its largest blocks.
  return out
    .sort((a, b) => (a.kind === "image" ? 0 : 1) - (b.kind === "image" ? 0 : 1) || (a.kind === "image" ? b.w * b.h - a.w * a.h : a.y - b.y || a.x - b.x))
    .slice(0, MAX_BLOCKS)
}
