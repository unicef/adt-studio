/**
 * A page's status in the page list (results figma "Page status"): one slot, one mark at a time.
 * - `failed`: the run failed on this page (amber triangle).
 * - `partial`: the run finished but some items on the page have no result (amber dot).
 * - `review`: something on the page may need attention (Out of sync, Needs review): amber dot.
 * - `now`: the page is being worked on (spinning arc).
 * - `waiting`: a run goes and this page's result isn't saved yet (grey ring).
 * No status: done, no mark. "Edited by you" is not a status: its pencil sits beside the mark.
 */
export type PageStatus = "failed" | "review" | "partial" | "now" | "waiting"

export const PAGE_STATUS_PRIORITY: readonly PageStatus[] = ["failed", "review", "partial", "now", "waiting"]

/** The one status to show when several apply: Failed › May need attention › Not all done › Now › Waiting. */
export function pickPageStatus(...statuses: (PageStatus | null | undefined | false)[]): PageStatus | undefined {
  return PAGE_STATUS_PRIORITY.find((status) => statuses.includes(status))
}


/**
 * A page with items that have no result yet (results figma "Page status"): while a run goes they are still
 * coming, so the page spins like every page develop's storyboard has not built yet (user, 21 Dec: "spin on
 * all"); once the run stops they are missing (amber dot).
 */
export function missingStatus(running: boolean): "now" | "partial" {
  return running ? "now" : "partial"
}
