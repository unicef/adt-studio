import type { ReactNode } from "react"
import type { RunStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import type { StageOutcomeOptions } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import type { StepNote } from "../notes/NoteRow"
import type { FilterChipsProps } from "../pagebypage/FilterChips"
import type { ResultsSearch } from "./ResultsHeader"
import type { FinishedLineProps, OldVersion } from "./ResultsStatusRow"

/**
 * One stage's results screen (results design §10.1): what it lists, how an item looks, what the pane shows, and
 * what the three fixed rows say. The Review desk reads only this.
 */
export interface StageResultsDef<T> {
  slug: string
  hex: string
  title: ReactNode
  count?: ReactNode
  help: { title: ReactNode; body: ReactNode }
  search?: ResultsSearch
  actions?: ReactNode
  /** The filter chips in the header row (page-by-page header, board card 10). */
  chips?: FilterChipsProps<string>
  /** The step's rerun button in the header row ("Check again"). */
  rerun?: ReactNode
  status: {
    /** Unused since the one-row header (board card 10): the notice row speaks only after a failure. */
    finished?: FinishedLineProps
    notes?: StepNote[]
    oldVersion?: OldVersion | null
    outcome: Omit<StageOutcomeOptions, "label" | "slug" | "hasOutput" | "always">
    activity?: RunStageActivity | null
    /** Replaces the finished line (the meter and the outcome still come first). */
    line?: ReactNode
    /** Results are saved as the run goes (per page, clip or language), so the meter says they appear as they finish. */
    streams?: boolean
  }
  /** Toolbar left: scope switch + filter tabs. Right: menus (sort, type). */
  toolbarLeft?: ReactNode
  toolbarRight?: ReactNode
  toolbarCount?: ReactNode
  /** `null` while loading. */
  items: readonly T[] | null
  skeletonCount: number
  keyOf: (item: T) => string
  ariaLabel: string
  /** The list item (selected look applied by the list). */
  renderItem: (item: T, state: { selected: boolean }) => ReactNode
  renderSkeleton: () => ReactNode
  /** Row height in em. */
  rowEm?: number
  /** The pane for the selected item. */
  renderPane: (item: T) => ReactNode
  /** Shown instead of the list and the pane: the step can't show any results (nothing to check, an unreadable report). */
  problem?: ReactNode
  /** Shown instead of the list when a filter or search leaves nothing. */
  noMatches?: ReactNode
}
