import type { ContentNode, PageSummaryItem } from "@/api/client"

/** A block's family (design §1.2 "block words"); `PartWords.block` turns it into words. */
export type BlockKind = "text" | "heading" | "verse" | "list" | "table" | "box" | "picture" | "picture-text" | "page-number"

export interface PartSection {
  sectionId: string
  sectionType: string
  isPruned: boolean
  nodes: ContentNode[]
}

/** A top-level block of a part, with what the lists show of it. */
export interface PartBlock {
  index: number
  nodeId: string
  kind: BlockKind
  /** First line of its text (empty for a picture without words). */
  first: string
  /** All its text in the book, line after line (the wide side columns show it whole). */
  text: string
  /** Text lines in the book (left-out lines are not counted). */
  lines: number
  /** Picture ids in the book under this block (an image leaf's `nodeId` is the image file's id). */
  pictures: string[]
  isPruned: boolean
  /** It holds a title (a chapter or book title): the block starts a title page. */
  titled: boolean
}

const HEADING_ROLE = /title|heading/
const TITLE_ROLE = /title/

function hasTitle(node: ContentNode): boolean {
  if (node.isPruned) return false
  if (node.role && TITLE_ROLE.test(node.role) && node.text?.trim()) return true
  return (node.children ?? []).some(hasTitle)
}

function texts(node: ContentNode, into: string[]) {
  if (node.isPruned) return
  if (node.role && node.role !== "image" && node.text?.trim()) into.push(node.text.trim())
  for (const child of node.children ?? []) texts(child, into)
}

function pictures(node: ContentNode, into: string[]) {
  if (node.isPruned) return
  if (node.role === "image") into.push(node.nodeId)
  for (const child of node.children ?? []) pictures(child, into)
}

function kindOf(node: ContentNode, lines: number): BlockKind {
  if (node.role === "image") return "picture"
  if (node.role === "page_number") return "page-number"
  if (node.role && HEADING_ROLE.test(node.role)) return "heading"
  switch (node.structure) {
    case "image_group":
      return lines > 0 ? "picture-text" : "picture"
    case "list":
      return "list"
    case "table":
      return "table"
    case "panel":
      return "box"
    case "preformatted":
      return "verse"
    default:
      return "text"
  }
}

/** The part's top-level blocks (design §8: blocks = top-level nodes). */
export function blocksOf(section: PartSection): PartBlock[] {
  return section.nodes.map((node, index) => {
    const lineList: string[] = []
    texts(node, lineList)
    const pictureList: string[] = []
    pictures(node, pictureList)
    return {
      index,
      nodeId: node.nodeId,
      kind: kindOf(node, lineList.length),
      first: lineList[0] ?? "",
      text: lineList.join(" · "),
      lines: lineList.length,
      pictures: pictureList,
      isPruned: node.isPruned,
      titled: hasTitle(node),
    }
  })
}

/** Lines = text leaves in the book; pictures = image leaves in the book; blocks = top-level nodes. */
export function countsOf(section: PartSection) {
  const blocks = blocksOf(section)
  return {
    blocks: blocks.length,
    lines: blocks.reduce((sum, block) => sum + block.lines, 0),
    pictures: blocks.reduce((sum, block) => sum + block.pictures.length, 0),
    pictureIds: blocks.flatMap((block) => block.pictures),
    first: blocks.find((block) => block.first)?.first ?? "",
  }
}

/** Whether Storyboard makes a page of it, as the server decides (`packages/pipeline/src/renderable-content.ts`): an emptied part, or one with only left-out blocks, is skipped. */
export function makesPage(section: PartSection): boolean {
  const included = (node: ContentNode): boolean => !node.isPruned && (!!node.role || (!!node.structure && !!node.children?.some(included)))
  return !section.isPruned && section.nodes.some(included)
}

const hasPicture = (block: PartBlock) => block.pictures.length > 0 || block.kind === "picture" || block.kind === "picture-text"

/**
 * The most likely place to split a part (design §4, gap 11): the first boundary where a picture block follows text
 * blocks, or text follows a picture. A guess from block order, never from the AI. null with fewer than two blocks.
 */
export function likelySeam(section: PartSection): number | null {
  const blocks = blocksOf(section)
  for (let index = 1; index < blocks.length; index++) {
    if (hasPicture(blocks[index]) !== hasPicture(blocks[index - 1])) return index
  }
  return null
}

export const isActivityKind = (kind: string) => kind.startsWith("activity_")

/**
 * "Storyboard page n" for each part in the book (design gap 6): its place among the parts in the book, in reading
 * order, from the page list. Keyed `pageId:sectionIndex`.
 */
export function storyboardOrder(pages: readonly PageSummaryItem[]): Map<string, number> {
  const order = new Map<string, number>()
  let next = 1
  for (const page of pages) {
    for (const section of page.sections) if (!section.isPruned) order.set(`${page.pageId}:${section.sectionIndex}`, next++)
  }
  return order
}

/** A joined page's numbers ("4–5") or its one number. */
export function pageNumbersLabel(page: { pageId: string; pageNumber: number }, numbersOf: (page: { pageId: string; pageNumber: number }) => number[]) {
  const numbers = numbersOf(page)
  return { first: numbers[0], last: numbers[numbers.length - 1], joined: numbers.length > 1 }
}

/**
 * The one-step fix for a page that is not in the book (SF04–SF06, design §7): split at the likely seam and put the
 * second half in the book with a reading kind, while the rest stays out. Offered when the half after the seam holds a
 * title or a picture (a title page, or the picture half). `kind` is the half's new kind: a title page opens a chapter
 * ("Chapter opener"), else the kind its contents call for; never a kind the book leaves out or turns off.
 */
export interface SuggestedFix {
  partIndex: number
  before: number
  kind: string
  /** "title": the half is a title page · "picture": pictures only · "half": anything else. */
  half: "title" | "picture" | "half"
}

export function halfKind(blocks: readonly PartBlock[], unavailable: (kind: string) => boolean): string {
  const lines = blocks.reduce((sum, block) => sum + block.lines, 0)
  const pictureCount = blocks.reduce((sum, block) => sum + block.pictures.length, 0)
  const base = pictureCount === 0 ? "text_only" : lines === 0 ? "images_only" : pictureCount === 1 ? "text_and_single_image" : "text_and_images"
  const order = blocks.some((block) => block.titled) ? ["separator", base, "text_only"] : [base, "text_only"]
  return order.find((kind) => !unavailable(kind)) ?? base
}

export function suggestedFix(
  parts: readonly { index: number; section: { isPruned: boolean }; blocks: PartBlock[]; seam: number | null }[],
  unavailable: (kind: string) => boolean,
): SuggestedFix | null {
  for (const part of parts) {
    if (part.seam == null || !part.section.isPruned) continue
    const first = part.blocks.slice(0, part.seam)
    const second = part.blocks.slice(part.seam)
    const titled = second.some((block) => block.titled)
    const pictureCount = second.reduce((sum, block) => sum + block.pictures.length, 0)
    if (first.some((block) => block.titled) || (!titled && pictureCount === 0)) continue
    const lines = second.reduce((sum, block) => sum + block.lines, 0)
    return { partIndex: part.index, before: part.seam, kind: halfKind(second, unavailable), half: titled ? "title" : lines === 0 ? "picture" : "half" }
  }
  return null
}
