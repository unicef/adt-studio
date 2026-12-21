export const PDF_CARD_SPREAD = 480
export const PDF_CARD_SINGLE = 340
export const PDF_CARD_GAP = 8
export const PDF_CARD_MARGIN = 16
/** Everything in the card besides the picture: padding, border, the title and the two lines. */
export const PDF_CARD_FRAME = 98
const INSET = 26
const TAIL_MARGIN = 18

interface Size {
  width: number
  height: number
}

/** The card's width, and the picture's height: the page's own shape, shorter when the window has no room for it. */
export function pdfCardSize({ spread, ratio, viewport }: { spread: boolean; ratio: number; viewport: Size }) {
  const width = spread ? PDF_CARD_SPREAD : PDF_CARD_SINGLE
  const room = viewport.height - 2 * PDF_CARD_MARGIN - PDF_CARD_FRAME
  return { width, pictureHeight: Math.max(80, Math.min(Math.round((width - INSET) / ratio), room)) }
}

/** Beside the rail, centred on the row, and moved to stay inside the window; `tail` is where it points at the row. */
export function pdfCardPlace({ row, railRight, width, height, viewport }: { row: Pick<DOMRect, "top" | "height">; railRight: number; width: number; height: number; viewport: Size }) {
  const middle = row.top + row.height / 2
  const top = Math.max(PDF_CARD_MARGIN, Math.min(middle - height / 2, viewport.height - height - PDF_CARD_MARGIN))
  const left = Math.min(railRight + PDF_CARD_GAP, viewport.width - width - PDF_CARD_MARGIN)
  return { top, left, tail: Math.max(TAIL_MARGIN, Math.min(middle - top, height - TAIL_MARGIN)) }
}
