/**
 * Which frame a stage opens on before its data (stage switch and boot), decided only from what is already known:
 * the stage's run state (the live status, or the one remembered for this book) and whether its output is in the
 * query cache. One rule set for the step loader and the boot skeleton, so the two never disagree and a stage
 * change shows at most one placeholder, already in the final screen's shape:
 *
 * - output in the cache → that stage's results frame (running or not);
 * - output known empty (not run, a first run, a failed run that saved nothing, a run that found nothing) → the landing;
 * - not run → the landing (it needs no data), except for stages that can be idle with results;
 * - output not cached yet → what the stage showed the last time it was open, else: done → the results frame
 *   (the output is fetched next), anything else → a neutral frame;
 * - state unknown → the neutral frame (the card only): never a guess that could be swapped for another skeleton.
 */
export type StageShape =
  /** The stage's landing (not run, first run, found nothing). */
  | "landing"
  /** The page-by-page results screen (Image descriptions, Easy Read, Languages, Read aloud, Quizzes…). */
  | "page-by-page"
  /** A list + pane results screen (Glossary, Contents, Accessibility). */
  | "results"
  /** Extract's page grid inside the not-run card (picked chrome). */
  | "picked-grid"
  /** The old grid+ (Sectioning): status line, toolbar and the card grid, no rail. */
  | "oldgrid"
  /** Rail + content (a page view, or the classic results view). */
  | "rail"
  /** The card only: nothing is known yet. */
  | "neutral"

/** What a stage's screens look like (from the stage tables; see `stageTraits`). */
export interface StageTraits {
  /** The landing unless it has output (Sign language: an upload screen, or its videos once it has some). */
  alwaysLanding: boolean
  /** Has a landing (not-run screen). */
  landing: boolean
  /** Has a found-nothing landing. */
  nothingState: boolean
  /** Has a results-frame skeleton under the "page" results view. */
  resultsSkeleton: boolean
  /** Its results frame is page by page. */
  pageByPage: boolean
  /** Picked chrome (Extract): results load in the not-run card. */
  pickedChrome: boolean
  /** Its classic loader is the old grid+. */
  oldGrid: boolean
  /** Can be idle and still have results (Easy Read, Languages, Read aloud, Accessibility check). */
  idleResults: boolean
}

export type StageOutput = "results" | "empty" | "unknown"

export interface StageShapeInput {
  /** The stage's run state: live status, else the remembered one; null when nothing is known. */
  state: string | null | undefined
  /** The stage's output in the query cache: has results, is known empty, or not cached. */
  output: StageOutput
  /** What the stage showed the last time it was open in this profile (`rememberStageOutput`), if ever. */
  lastSeen?: Exclude<StageOutput, "unknown"> | null
  /** A page is open (`?page`): the page view, not the results frame. */
  pageOpen: boolean
  /** Lab `resultsview` ("current" = the classic results view). */
  resultsview: string
}

const NOT_RUN = new Set(["idle", "queued"])

export function stageShape(traits: StageTraits, { state, output, lastSeen = null, pageOpen, resultsview }: StageShapeInput): StageShape {
  const results = () => resultsShape(traits, pageOpen, resultsview)
  // Sign language has no run: its upload landing, unless it had videos (cached, or the last time it was open), when
  // it opens on its page-by-page videos screen.
  if (traits.alwaysLanding) return output === "results" || (output === "unknown" && lastSeen === "results") ? results() : "landing"
  if (output === "results") return results()
  if (!traits.landing) return results()
  // Nothing known about the stage: never guess between the landing and the results.
  if (state == null) return "neutral"
  const notRun = NOT_RUN.has(state)
  // Output known empty: not run, a first run, a failed run that saved nothing, or a run that found nothing.
  const landingWhenEmpty = state !== "done" || traits.nothingState
  if (output === "empty") return landingWhenEmpty ? "landing" : results()
  // Output not cached yet: what this stage showed the last time it was open decides, then its state. A stage that
  // is not run yet but showed results last time (Quizzes kept from an earlier run) loads on its results frame.
  if (notRun && !traits.idleResults && lastSeen !== "results") return "landing"
  if (lastSeen === "results") return results()
  if (lastSeen === "empty") return landingWhenEmpty ? "landing" : results()
  if (notRun) return "neutral"
  return state === "done" ? results() : "neutral"
}

function resultsShape(traits: StageTraits, pageOpen: boolean, resultsview: string): StageShape {
  if (resultsview !== "current" && !pageOpen && traits.resultsSkeleton) return traits.pageByPage ? "page-by-page" : "results"
  // Extract and Sectioning show their results in the old grid+ (no settings column), loading or not: their placeholder
  // is that grid, never the not-run card with a grid in it, so nothing jumps when the pages arrive.
  if (traits.oldGrid) return "oldgrid"
  return "rail"
}

/** Whether this shape is a placeholder for results (the step's own results skeleton may stand in for it). */
export function isResultsShape(shape: StageShape): boolean {
  return shape === "page-by-page" || shape === "results" || shape === "picked-grid" || shape === "oldgrid" || shape === "rail"
}
