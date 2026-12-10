/**
 * How a change on the Sectioning page view reaches the book (review SF01). Any sectioning save marks the Storyboard
 * as outdated and clears the book's image descriptions; Undo only brings the parts back. So, only while that output
 * exists (a first run stays frictionless: every change saves at once):
 *
 * - `"confirm"` — each change saves on its own, and each save that would cost later stages' output first says so
 *   ("Storyboard will need to be built again · 14 image descriptions will be cleared"), every time, not once.
 * - `"apply"` — kind and in/out changes wait on the page (free Undo while they wait); one Apply in the check bar
 *   states the cost once and saves them together. Split and join are done by the server, so they still ask, and apply
 *   the waiting changes with them.
 *
 * The default is "confirm" (one rule for every change, splits and joins included); switch here to try "apply".
 */
export type SaveMode = "confirm" | "apply"

export const SECTIONING_SAVE_MODE: SaveMode = "confirm"

/** What a save costs the stages after Sectioning; null when nothing would be lost. */
export interface SaveConsequences {
  /** The Storyboard has been built: it will need to be built again. */
  storyboard: boolean
  /** Image descriptions in the whole book that the save clears. */
  descriptions: number
}

export function consequencesOf(storyboardBuilt: boolean, descriptions: number): SaveConsequences | null {
  return storyboardBuilt || descriptions > 0 ? { storyboard: storyboardBuilt, descriptions } : null
}
