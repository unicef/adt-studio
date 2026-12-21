import { isSpreadPageId } from "./usePageAspect"

/** The PDF pages a book page was made from: one, or two when two PDF pages were joined (`pg008009` → 8 and 9). */
export function pdfPagesOf(page: { pageId: string; pageNumber: number }): number[] {
  const digits = /^pg(\d+)$/.exec(page.pageId)?.[1]
  if (!digits || !isSpreadPageId(page.pageId) || digits.length % 2 !== 0) return [page.pageNumber]
  const half = digits.length / 2
  return [Number(digits.slice(0, half)), Number(digits.slice(half))]
}
