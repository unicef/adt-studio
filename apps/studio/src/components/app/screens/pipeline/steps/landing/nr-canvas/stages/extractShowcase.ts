import type { SourcePdfBlock, SourcePdfPageLayout } from "@adt/types"
import type { Mark } from "../parts/MarkupPage"

/** Groups (a page, or a spread) whose layout the showcase compares to pick the one it marks up. */
export const SHOWCASE_CANDIDATES = 8
const MAX_PICTURE_MARKS = 2
/** A picture covering this share of its page is the page's background (a cover, a texture, a full-bleed scene). */
const BACKGROUND_AREA = 0.8

export type MarkKind = "picture" | "background" | "text" | "edge"

const overlaps = (a: SourcePdfBlock, b: SourcePdfBlock) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** A page-sized picture with text on top of it is the page's background; on its own it is the page's picture. */
export function isBackground(block: SourcePdfBlock, page: readonly SourcePdfBlock[]): boolean {
  return block.kind === "image" && block.w * block.h >= BACKGROUND_AREA && page.some((other) => other.kind === "text" && overlaps(block, other))
}

/**
 * Up to `n` groups spread evenly over the range (a book's first pages are often a cover, credits and a
 * dedication), the busiest page's group first when the pages summary already names one.
 */
export function candidateGroups(groups: readonly (readonly number[])[], preferPage: number | undefined, n = SHOWCASE_CANDIDATES): number[][] {
  const out: number[][] = []
  const push = (group: readonly number[] | undefined) => {
    if (group && !out.some((picked) => picked[0] === group[0])) out.push([...group])
  }
  if (preferPage != null) push(groups.find((group) => group.includes(preferPage)))
  for (let index = 0; index < n && out.length < n; index++) push(groups[Math.round(((groups.length - 1) * (index + 1)) / (n + 1))])
  return out
}

/**
 * How well a group shows what Extract does: text and a separate picture together score highest; a page
 * whose only picture is its background scores like a text page; a wall of tiny blocks is marked down.
 */
export function groupScore(layouts: readonly SourcePdfPageLayout[]): number {
  const blocks = layouts.flatMap((layout) => layout.blocks)
  const text = blocks.filter((block) => block.kind === "text")
  const pictures = layouts.flatMap((layout) => layout.blocks.filter((block) => block.kind === "image" && !isBackground(block, layout.blocks)))
  const words = text.reduce((sum, block) => sum + block.words, 0)
  const both = text.length > 0 && pictures.length > 0 ? 100 : 0
  const crowded = blocks.length > 12 ? 40 : 0
  return both + Math.min(40, words / 2) + (pictures.length > 0 ? 10 : 0) - crowded
}

/** Boxes that overlap become one box (a drop cap inside its stanza): outlines never cross. */
export function mergeOverlapping(blocks: readonly SourcePdfBlock[]): SourcePdfBlock[] {
  const out = [...blocks]
  for (let merged = true; merged; ) {
    merged = false
    for (let i = 0; i < out.length && !merged; i++)
      for (let j = i + 1; j < out.length && !merged; j++) {
        const a = out[i]
        const b = out[j]
        if (!overlaps(a, b)) continue
        const x = Math.min(a.x, b.x)
        const y = Math.min(a.y, b.y)
        out[i] = { ...a, x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y, words: a.words + b.words }
        out.splice(j, 1)
        merged = true
      }
  }
  return out
}

/** At most this many text blocks are outlined under a page's one text note. */
const MAX_TEXT_BOXES = 8

export interface MarkLabelInfo {
  /** Words in the block, or in all of a page's text blocks. */
  words: number
  /** Text: how many blocks the note covers. */
  blocks: number
  /** The first note of its kind (its outcome is said once). */
  first: boolean
}

/**
 * The marks for a group: its pictures (separate ones before backgrounds), one note per page for all its
 * text blocks (each block still outlined), and one page-edge line, numbered top to bottom across pages.
 */
export function showcaseMarks(layouts: readonly SourcePdfPageLayout[], label: (kind: MarkKind, info: MarkLabelInfo) => { title: string; detail?: string }): Mark[] {
  const all = layouts.flatMap((layout, page) => layout.blocks.map((block) => ({ page, block, background: isBackground(block, layout.blocks) })))
  const pictures = all
    .filter(({ block }) => block.kind === "image")
    .sort((a, b) => Number(a.background) - Number(b.background) || b.block.w * b.block.h - a.block.w * a.block.h)
    .slice(0, MAX_PICTURE_MARKS)
    .map(({ page, block, background }) => ({ page, box: block, group: undefined, kind: (background ? "background" : "picture") as MarkKind, words: 0, blocks: 1 }))
  const texts = layouts.flatMap((layout, page) => {
    const blocks = layout.blocks.filter((block) => block.kind === "text")
    if (blocks.length === 0) return []
    // Overlapping blocks are one block to the reader (a drop cap and its stanza): counted and outlined once.
    const merged = mergeOverlapping(blocks)
    const shown = [...merged].sort((a, b) => b.words - a.words).slice(0, MAX_TEXT_BOXES)
    const x = Math.min(...shown.map((block) => block.x))
    const y = Math.min(...shown.map((block) => block.y))
    const box = { x, y, w: Math.max(...shown.map((block) => block.x + block.w)) - x, h: Math.max(...shown.map((block) => block.y + block.h)) - y }
    const words = blocks.reduce((sum, block) => sum + block.words, 0)
    return [{ page, box, group: shown, kind: "text" as MarkKind, words, blocks: merged.length }]
  })
  const edge = all
    .filter(({ block }) => block.kind === "furniture")
    .slice(0, 1)
    .map(({ page, block }) => ({ page, box: block, group: undefined, kind: "edge" as MarkKind, words: block.words, blocks: 1 }))
  const seen = new Set<MarkKind>()
  return [...pictures, ...texts, ...edge]
    .sort((a, b) => a.page - b.page || a.box.y + a.box.h / 2 - (b.box.y + b.box.h / 2) || a.box.x - b.box.x)
    .map(({ page, box, group, kind, words, blocks }) => {
      const first = !seen.has(kind)
      seen.add(kind)
      return { page, box, group, tone: kind === "edge" || kind === "background" ? "muted" : "main", ...label(kind, { words, blocks, first }) }
    })
}
