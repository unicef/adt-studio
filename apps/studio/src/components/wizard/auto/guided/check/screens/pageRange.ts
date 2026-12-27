import type { useWizardForm } from "../../../../core/wizardForm"

/** Order the range before the flow moves on: `bookCreationConfig` drops a reversed one and would convert the whole book. */
export type PageRange = { start: number; end: number; scope: "whole" | "range" }

export const toPage = (raw: string, fallback: number, total: number) => {
  const n = parseInt(raw, 10)
  return Number.isFinite(n) ? Math.min(total, Math.max(1, n)) : fallback
}

export function orderedRange(startPage: string, endPage: string, pageCount: number): PageRange {
  const total = Math.max(1, pageCount)
  const a = toPage(startPage, 1, total)
  const b = toPage(endPage, total, total)
  const start = Math.min(a, b)
  const end = Math.max(a, b)
  return { start, end, scope: start === 1 && end === total ? "whole" : "range" }
}

export function settleRange(form: ReturnType<typeof useWizardForm>, pageCount: number) {
  const { scope, startPage, endPage } = form.state.values
  if (scope !== "range" || pageCount < 1) return
  const r = orderedRange(startPage, endPage, pageCount)
  if (String(r.start) !== startPage) form.setFieldValue("startPage", String(r.start))
  if (String(r.end) !== endPage) form.setFieldValue("endPage", String(r.end))
  if (r.scope !== scope) form.setFieldValue("scope", r.scope)
}
