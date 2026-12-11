import type { ReactNode } from "react"
import type { RunStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import type { StageOutcomeOptions } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import type { StepNote } from "../notes/NoteRow"
import type { GridGeometry } from "./ResultList"
import type { ResultsSearch } from "./ResultsHeader"
import type { FinishedLineProps, OldVersion } from "./ResultsStatusRow"
import type { SaveSource } from "./SaveTick"
import type { RailEntry } from "@/components/app/screens/pipeline/rail/railModel"

export interface RailPage {
  pageId: string
  pageNumber: number
}

export interface InspectorNav {
  onPrev: (() => void) | null
  onNext: (() => void) | null
  onOpenPage?: () => void
  /** Show another page: the page view steps to it, the pane selects its item. */
  goTo: (pageId: string) => void
}

/**
 * One stage's results screen (results design §10.1): what it lists, how an item looks, what the pane and the
 * page view show, and what the three fixed rows say. The Review desk reads only this.
 */
export interface StageResultsDef<T> {
  slug: string
  hex: string
  /** cards: page cards (pane = inspector) · rows / pairs: one- / two-text rows (pane = renderPane). */
  layout: "cards" | "rows" | "pairs"
  title: ReactNode
  count?: ReactNode
  help: { title: ReactNode; body: ReactNode }
  search?: ResultsSearch
  actions?: ReactNode
  status: {
    finished: FinishedLineProps
    notes?: StepNote[]
    oldVersion?: OldVersion | null
    outcome: Omit<StageOutcomeOptions, "label" | "slug" | "hasOutput" | "always">
    activity?: RunStageActivity | null
    /** Replaces the finished line (the meter and the outcome still come first): Extract / Sectioning's checks. */
    line?: ReactNode
    /** Results are saved as the run goes (per page, clip or language), so the meter says they appear as they finish. */
    streams?: boolean
  }
  /** Toolbar left: scope switch + filter tabs. Right: menus (sort, type). */
  toolbarLeft?: ReactNode
  toolbarRight?: ReactNode
  /** Go to page: `onJump` defaults to selecting the item on that page. */
  goToPage?: { pages: readonly RailPage[]; onJump?: (page: RailPage) => void; scope?: { pageNumber: number } | null; onClearScope?: () => void }
  toolbarCount?: ReactNode
  /** `null` while loading. */
  items: readonly T[] | null
  /** Items before filters and search (RV02: a short list gets a narrow column); defaults to `skeletonCount`. */
  total?: number
  skeletonCount: number
  keyOf: (item: T) => string
  pageOf?: (item: T) => string | null
  ariaLabel: string
  /** The list item (selected look applied by the list). */
  renderItem: (item: T, state: { selected: boolean }) => ReactNode
  renderSkeleton: () => ReactNode
  /** Grid geometry of the list (cards). */
  listGrid?: GridGeometry
  /** Row height in em (rows 3.7, pairs 5.1). */
  rowEm?: number
  /** Row stages: the pane for the selected item. */
  renderPane?: (item: T) => ReactNode
  /** Page stages (and row stages with a page view): the inspector of one page. */
  inspector?: (pageId: string, size: "peek" | "full", nav: InspectorNav) => ReactNode
  /** The pages the page view's rail lists (same order, filter and search as the list). */
  railPages?: readonly RailPage[]
  railThumb?: (pageId: string) => string | null
  /** What the page view's rail row shows for a page (count, text, state); defaults to the page's text. */
  railEntry?: (page: RailPage) => Partial<RailEntry>
  onRemove?: (key: string) => void
  /** Shown instead of the list when a filter or search leaves nothing. */
  noMatches?: ReactNode
  endLine?: ReactNode
  /** Mounted with the screen but outside the frame: the stage's dialogs (re-run confirm, …). */
  extra?: ReactNode
  /** Feeds the header tick when the stage's edits are not reported by a pane. */
  save?: SaveSource | null
}
