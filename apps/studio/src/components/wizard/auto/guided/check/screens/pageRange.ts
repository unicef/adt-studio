import type { useWizardForm } from "../../../../core/wizardForm"

/**
 * The Pages screen's From / To as a range the book can use: both ends within the PDF, in order.
 * While the user types, an end may pass the other ("4" on the way to "40"); the range is put in
 * order when a field is left, and before the flow moves on, so a reversed range never reaches the
 * book (`bookCreationConfig` drops one, and the whole book would be converted).
 */
export type PageRange = { start: number; end: number; scope: "whole" | "range" }

/** One typed end as a page of the PDF (clamped to it); `fallback` when it isn't a number yet. */
export const toPage = (raw: string, fallback: number, total: number) => {
  const n = parseInt(raw, 10)
  return Number.isFinite(n) ? Math.min(total, Math.max(1, n)) : fallback
}

/** The typed ends, clamped to the PDF and put in order; every page is the whole book. An empty end is the book's first or last page. */
export function orderedRange(startPage: string, endPage: string, pageCount: number): PageRange {
  const total = Math.max(1, pageCount)
  const a = toPage(startPage, 1, total)
  const b = toPage(endPage, total, total)
  const start = Math.min(a, b)
  const end = Math.max(a, b)
  return { start, end, scope: start === 1 && end === total ? "whole" : "range" }
}

/** Puts a picked range in order in the form (nothing to do for the whole book or a split). */
export function settleRange(form: ReturnType<typeof useWizardForm>, pageCount: number) {
  const { scope, startPage, endPage } = form.state.values
  if (scope !== "range" || pageCount < 1) return
  const r = orderedRange(startPage, endPage, pageCount)
  if (String(r.start) !== startPage) form.setFieldValue("startPage", String(r.start))
  if (String(r.end) !== endPage) form.setFieldValue("endPage", String(r.end))
  if (r.scope !== scope) form.setFieldValue("scope", r.scope)
}
