/** A box in a section frame's own pixels (before the frame is scaled to the column). */
export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface TextPlace {
  /** What the frame is drawn around: one box, or one per line for a text that runs inside a line. */
  frames: Box[]
  /** Where a click counts as this text (its whole element). */
  hit: Box
}

const ANSWER_ID = /^(pg\d+_sec\d+)_ans_(.+)$/

/** The element a catalog id names on the built page: its `data-id`, or the answer slot of an activity. */
export function placeSelector(id: string): string {
  const answer = ANSWER_ID.exec(id)
  if (answer) return `[data-section-id="${CSS.escape(answer[1])}"] [data-activity-item="${CSS.escape(answer[2])}"]`
  return `[data-id="${CSS.escape(id)}"]`
}

const boxOf = ({ left, top, width, height }: DOMRect): Box => ({ left, top, width, height })

function union(boxes: readonly Box[]): Box {
  const left = Math.min(...boxes.map((box) => box.left))
  const top = Math.min(...boxes.map((box) => box.top))
  return {
    left,
    top,
    width: Math.max(...boxes.map((box) => box.left + box.width)) - left,
    height: Math.max(...boxes.map((box) => box.top + box.height)) - top,
  }
}

/** Joins the pieces of each line (bold words, links) into one box per line, top to bottom. */
export function linesOf(rects: readonly Box[]): Box[] {
  const lines: Box[] = []
  for (const rect of [...rects].sort((a, b) => a.top - b.top || a.left - b.left)) {
    if (rect.width < 1 || rect.height < 1) continue
    const middle = rect.top + rect.height / 2
    const index = lines.findIndex((line) => middle > line.top && middle < line.top + line.height)
    if (index < 0) lines.push(rect)
    else lines[index] = union([lines[index], rect])
  }
  return lines
}

/**
 * The frames of a text's lines. A text alone in its block gets one frame around all its lines; one that starts or
 * ends in the middle of a line that it shares with another text gets a frame per line, so it never covers the other.
 */
export function framesOf(lines: readonly Box[], sharesLine: boolean): Box[] {
  if (lines.length < 2 || sharesLine) return [...lines]
  return [union(lines)]
}

/** Whether another text sits in the same block of running text as this inline element. */
function sharesBlock(element: Element): boolean {
  const view = element.ownerDocument.defaultView
  let block: Element | null = element
  while (block && view && view.getComputedStyle(block).display.startsWith("inline")) block = block.parentElement
  if (!block || block === element) return false
  const own = element.textContent?.trim() ?? ""
  return (block.textContent?.trim() ?? "") !== own
}

/** Where each text sits in a section's document; texts that aren't in it are left out. */
export function placesIn(doc: Document, ids: Iterable<string>): Map<string, TextPlace> {
  const places = new Map<string, TextPlace>()
  for (const id of ids) {
    const element = doc.querySelector(placeSelector(id))
    if (!element) continue
    const hit = boxOf(element.getBoundingClientRect())
    const range = doc.createRange()
    range.selectNodeContents(element)
    const lines = linesOf([...range.getClientRects()].map(boxOf))
    const hasText = !!element.textContent?.trim()
    const frames = hasText && lines.length > 0 ? framesOf(lines, sharesBlock(element)) : [hit]
    if (frames.some((frame) => frame.width >= 1 && frame.height >= 1)) places.set(id, { frames, hit })
  }
  return places
}

/** The text at a point: the smallest one whose lines or element hold it. */
export function textAt(places: ReadonlyMap<string, TextPlace>, x: number, y: number): string | null {
  const holds = (box: Box) => x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height
  let best: { id: string; area: number } | null = null
  for (const [id, place] of places) {
    if (!holds(place.hit) && !place.frames.some(holds)) continue
    const area = place.hit.width * place.hit.height
    if (!best || area < best.area) best = { id, area }
  }
  return best?.id ?? null
}
