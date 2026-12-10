import type { SourcePdfBlock, SourcePdfPageLayout } from "@adt/types"
import type { Mark, MarkupBox } from "../parts/MarkupPage"
import { isBackground } from "./extractShowcase"

/** A guess splits a page only at a gap this tall (a share of the page height). */
const GUESS_GAP = 0.1
/** A guess never shows more parts than this. */
const MAX_GUESS_PARTS = 3
/** Room left around a part's blocks. */
const PAD = 0.012

interface Placed {
  page: number
  block: SourcePdfBlock
}

export interface SectionPart {
  box: MarkupBox
  words: number
  pictures: number
}

/** The PDF pages one extracted page was read from: `pg008009` → [8, 9]; anything else → [fallback]. */
export function pdfPagesOf(pageId: string, fallback: number): number[] {
  const digits = /^pg(\d+)$/.exec(pageId)?.[1]
  if (!digits || digits.length % 3 !== 0) return [fallback]
  return (digits.match(/\d{3}/g) ?? []).map(Number).filter((page) => page > 0)
}

/** The blocks a part can hold, in reading order: text and pictures, never a page background or the page edge. */
function contentBlocks(layouts: readonly SourcePdfPageLayout[]): Placed[] {
  return layouts
    .flatMap((layout, page) => layout.blocks.filter((block) => block.kind !== "furniture" && !isBackground(block, layout.blocks)).map((block) => ({ page, block })))
    .sort((a, b) => a.page - b.page || a.block.y - b.block.y || a.block.x - b.block.x)
}

/** The gap before each block after the first: the space above it, or 0.5 across a page turn. */
function gaps(blocks: readonly Placed[]): number[] {
  return blocks.slice(1).map((next, index) => {
    const prev = blocks[index]
    return next.page !== prev.page ? 0.5 : next.block.y - (prev.block.y + prev.block.h)
  })
}

/** Where to cut the blocks: before the `count - 1` largest gaps (exact count), or at every tall gap on one page (a guess). */
function cuts(blocks: readonly Placed[], count: number | null): Set<number> {
  const all = gaps(blocks).map((gap, index) => ({ gap, at: index + 1 }))
  if (count != null) return new Set([...all].sort((a, b) => b.gap - a.gap).slice(0, Math.max(0, count - 1)).map((cut) => cut.at))
  const tall = all.filter((cut) => cut.gap >= GUESS_GAP && cut.gap < 0.5)
  return new Set([...tall].sort((a, b) => b.gap - a.gap).slice(0, MAX_GUESS_PARTS - 1).map((cut) => cut.at))
}

/**
 * One box around some blocks, in the first page's coordinates: a page's x runs 0..1 and the next page of a
 * spread starts at 1 (scaled by the pages' ratios), so a part can span both pages of a spread.
 */
function unionBox(blocks: readonly Placed[], ratios: readonly number[]): MarkupBox {
  const offset = (page: number) => ratios.slice(0, page).reduce((sum, ratio) => sum + ratio, 0) / ratios[0]
  const scale = (page: number) => ratios[page] / ratios[0]
  const xs = blocks.flatMap(({ page, block }) => [offset(page) + block.x * scale(page), offset(page) + (block.x + block.w) * scale(page)])
  const ys = blocks.flatMap(({ block }) => [block.y, block.y + block.h])
  const maxX = offset(ratios.length)
  const x = Math.max(0, Math.min(...xs) - PAD)
  const y = Math.max(0, Math.min(...ys) - PAD)
  return { x, y, w: Math.min(maxX, Math.max(...xs) + PAD) - x, h: Math.min(1, Math.max(...ys) + PAD) - y }
}

/**
 * The parts a page is split into, drawn from the PDF layout (no AI). `count` is the real number of parts
 * once Sectioning has run (the boxes are then cut at the widest gaps); `null` before, when the AI picks
 * the parts: a guess cuts only at tall gaps inside one page, so a spread reads as one part. `whole`: one
 * part per page (the "By page" mode).
 */
export function sectionParts(layouts: readonly SourcePdfPageLayout[], count: number | null, whole = false): SectionPart[] {
  const blocks = contentBlocks(layouts)
  if (blocks.length === 0) return []
  const ratios = layouts.map((layout) => layout.ratio)
  const at = whole ? new Set<number>() : cuts(blocks, count)
  const groups: Placed[][] = []
  blocks.forEach((placed, index) => {
    if (index === 0 || at.has(index)) groups.push([])
    groups[groups.length - 1].push(placed)
  })
  return groups.map((group) => ({
    box: unionBox(group, ratios),
    words: group.reduce((sum, { block }) => sum + (block.kind === "text" ? block.words : 0), 0),
    pictures: group.filter(({ block }) => block.kind === "image").length,
  }))
}

/** The page-edge blocks (page numbers, running heads) that Sectioning leaves out, at most two. */
export function edgeBlocks(layouts: readonly SourcePdfPageLayout[]): Array<{ page: number; box: MarkupBox; words: number }> {
  return layouts
    .flatMap((layout, page) => layout.blocks.filter((block) => block.kind === "furniture").map((block) => ({ page, box: block, words: block.words })))
    .slice(0, 2)
}

/** Parts first (numbered in reading order), then the page edge. */
export function sectioningMarks(
  parts: readonly SectionPart[],
  edges: ReturnType<typeof edgeBlocks>,
  label: { part: (part: SectionPart, index: number) => { title: string; detail?: string }; edge: (words: number, first: boolean) => { title: string; detail?: string } },
): Mark[] {
  return [
    ...parts.map((part, index): Mark => ({ page: 0, box: part.box, tone: "main", ...label.part(part, index) })),
    ...edges.map((edge, index): Mark => ({ page: edge.page, box: edge.box, tone: "muted", ...label.edge(edge.words, index === 0) })),
  ]
}
