/**
 * A page's status in the page list (results figma "Page status"): one slot, one mark at a time.
 * - `failed`: the run failed on this page (amber triangle).
 * - `partial`: the run finished but some items on the page have no result (amber dot).
 * - `now`: the page is being worked on (spinning arc).
 * - `waiting`: a run goes and this page's result isn't saved yet (grey ring).
 * No status: done, no mark. "Edited by you" is not a status: its pencil sits beside the mark.
 */
export type PageStatus = "failed" | "partial" | "now" | "waiting"

export const PAGE_STATUS_PRIORITY: readonly PageStatus[] = ["failed", "partial", "now", "waiting"]

/** The one status to show when several apply: Failed › Not all done › Now › Waiting. */
export function pickPageStatus(...statuses: (PageStatus | null | undefined | false)[]): PageStatus | undefined {
  return PAGE_STATUS_PRIORITY.find((status) => statuses.includes(status))
}


/**
 * A page with items that have no result yet (fallback 2b, results figma "Page status"): while a run goes they
 * are still coming, so the page waits (grey ring); once it stops they are missing (amber dot). No per-page
 * "now" until the run reports which page it is on (ledger B10).
 */
export function missingStatus(running: boolean): "waiting" | "partial" {
  return running ? "waiting" : "partial"
}
