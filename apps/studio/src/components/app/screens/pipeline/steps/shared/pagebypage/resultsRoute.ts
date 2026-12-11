/**
 * Which screen a page-by-page step shows (Found nothing · what to build, 11 Dec):
 * - "pages": the page-by-page results, while they load or once the step has any output. A page that has nothing
 *   while other pages have results stays in this frame ("No pictures on this page"): it is one page's state.
 * - "landing": everything else — not run, a first run with nothing saved yet, and a run that finished and found
 *   nothing at all. The landing (`StepShell` + the empty view) draws the stage's Found nothing outcome.
 */
export type PageByPageRoute = "pages" | "landing"

export function pageByPageRoute({ busy, loading, hasOutput }: { busy: boolean; loading: boolean; hasOutput: boolean }): PageByPageRoute {
  return !busy && (loading || hasOutput) ? "pages" : "landing"
}
