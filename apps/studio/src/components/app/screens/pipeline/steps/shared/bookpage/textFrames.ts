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
  /** The text can't be seen where it is: this is the picture that shows it. */
  inPicture?: boolean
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

/** Text only screen readers get (`sr-only`: a box of one pixel), or that isn't drawn at all. */
export function isUnseen(element: Element): boolean {
  if (element.checkVisibility && !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return true
  const view = element.ownerDocument.defaultView
  for (let box: Element | null = element; box && box !== element.ownerDocument.body; box = box.parentElement) {
    const { width, height } = box.getBoundingClientRect()
    if (width <= 1 && height <= 1 && view?.getComputedStyle(box).overflow !== "visible") return true
  }
  return false
}

/** The one picture beside an unseen text, going up from it; null where there are none or several to choose from. */
export function pictureOf(element: Element): Element | null {
  for (let box = element.parentElement; box; box = box.parentElement) {
    const pictures = [...box.querySelectorAll("img")].filter((picture) => picture.getBoundingClientRect().width > 1 && !isUnseen(picture))
    if (pictures.length > 0) return pictures.length === 1 ? pictures[0] : null
  }
  return null
}

/** One of the matches of a pattern inside a text ("feathers" in a sentence), counted from 0. */
export interface WordPlace {
  id: string
  pattern: RegExp
  index: number
}

/** The range of the nth match in an element's text, which can run over bold words and links. */
export function wordRange(element: Element, { pattern, index }: WordPlace): Range | null {
  const match = [...(element.textContent ?? "").matchAll(pattern)].at(index)
  if (!match) return null
  const doc = element.ownerDocument
  const range = doc.createRange()
  const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const from = match.index
  const to = from + match[0].length
  let at = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0
    if (from >= at && from < at + length) range.setStart(node, from - at)
    if (to > at && to <= at + length) {
      range.setEnd(node, to - at)
      return range
    }
    at += length
  }
  return null
}

/** Where each text sits in a section's document; texts that aren't in it, or can't be seen on it, are left out. `word` puts the frame of its text around one word. */
export function placesIn(doc: Document, ids: Iterable<string>, word?: WordPlace | null): Map<string, TextPlace> {
  const places = new Map<string, TextPlace>()
  for (const id of ids) {
    const element = doc.querySelector(placeSelector(id))
    if (!element) continue
    if (isUnseen(element)) {
      const picture = pictureOf(element)
      const around = picture && boxOf(picture.getBoundingClientRect())
      if (around) places.set(id, { frames: [around], hit: around, inPicture: true })
      continue
    }
    const hit = boxOf(element.getBoundingClientRect())
    const inWord = word?.id === id ? wordRange(element, word) : null
    if (inWord) {
      const frames = linesOf([...inWord.getClientRects()].map(boxOf))
      if (frames.length > 0) {
        places.set(id, { frames, hit })
        continue
      }
    }
    const range = doc.createRange()
    range.selectNodeContents(element)
    const lines = linesOf([...range.getClientRects()].map(boxOf))
    const hasText = !!element.textContent?.trim()
    const frames = hasText && lines.length > 0 ? framesOf(lines, sharesBlock(element)) : [hit]
    if (frames.some((frame) => frame.width >= 1 && frame.height >= 1)) places.set(id, { frames, hit })
  }
  return places
}

/** The text at a point: the smallest one whose lines or element hold it, before the ones a picture stands for. */
export function textAt(places: ReadonlyMap<string, TextPlace>, x: number, y: number): string | null {
  const holds = (box: Box) => x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height
  let best: { id: string; area: number; inPicture: boolean } | null = null
  for (const [id, place] of places) {
    if (!holds(place.hit) && !place.frames.some(holds)) continue
    const area = place.hit.width * place.hit.height
    const inPicture = place.inPicture === true
    if (!best || (inPicture === best.inPicture ? area < best.area : best.inPicture)) best = { id, area, inPicture }
  }
  return best?.id ?? null
}
