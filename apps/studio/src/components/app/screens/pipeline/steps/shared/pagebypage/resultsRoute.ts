import { isResultsShape, type StageShape } from "@/components/app/screens/pipeline/shared/stageShape"

/**
 * Which screen a results step shows (Found nothing · what to build, 11 Dec; stage switch, 11 Dec):
 * - "pages": the results screen, once the step has any output, or while it loads when `stageShape` says the stage
 *   opens on its results (so the results skeleton is the one placeholder). A page that has nothing while other
 *   pages have results stays in this frame ("No pictures on this page"): it is one page's state.
 * - "landing": everything else — not run, a first run with nothing saved yet, a run that finished and found
 *   nothing at all, a run view held after its end, and loading when the stage opens on its landing or on the
 *   neutral frame. The landing (`StepShell` + the empty or loading view) draws those.
 *
 * `busy` (a run is going and no output is known) only counts once the output has loaded: a re-run of a stage with
 * results must not show the landing while its results are still on their way.
 */
export type PageByPageRoute = "pages" | "landing"

export function pageByPageRoute({
  busy,
  held = false,
  loading,
  hasOutput,
  shape,
}: {
  busy: boolean
  held?: boolean
  loading: boolean
  hasOutput: boolean
  shape: StageShape
}): PageByPageRoute {
  if (held) return "landing"
  if (loading) return isResultsShape(shape) ? "pages" : "landing"
  return !busy && hasOutput ? "pages" : "landing"
}
