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

export interface ResultActions {
  /** Open a page's page view. */
  openPage: (pageId: string) => void
  /** Select (A) or scroll to (B) the item on a page. */
  goTo: (pageId: string) => void
}

/**
 * One stage's results screen (results design §10.1): what it lists, how an item looks, what the pane and the
 * page view show, and what the three fixed rows say. The layouts (A desk, B cards) read only this.
 */
export interface StageResultsDef<T> {
  slug: string
  hex: string
  /** cards: page cards (pane = inspector) · rows / pairs: one- / two-text rows (pane = renderPane) · tiles: media. */
  layout: "cards" | "rows" | "pairs" | "tiles"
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
  }
  /** Toolbar left: scope switch + filter tabs. Right: menus (sort, type). */
  toolbarLeft?: ReactNode
  toolbarRight?: ReactNode
  /** Go to page: `onJump` defaults to selecting the item on that page. */
  goToPage?: { pages: readonly RailPage[]; onJump?: (page: RailPage) => void; scope?: { pageNumber: number } | null; onClearScope?: () => void }
  toolbarCount?: ReactNode
  /** `null` while loading. */
  items: readonly T[] | null
  /** Items before filters and search (RV02: a short list gets a narrow column in A); defaults to `skeletonCount`. */
  total?: number
  skeletonCount: number
  keyOf: (item: T) => string
  pageOf?: (item: T) => string | null
  ariaLabel: string
  /** A's list item (selected look applied by the list), and B's open card (defaults to the list item). */
  renderItem: (item: T, state: { selected: boolean }) => ReactNode
  renderSkeleton: () => ReactNode
  renderCard?: (item: T, actions: ResultActions) => ReactNode
  renderCardSkeleton?: () => ReactNode
  /** Grid geometry of A's list (cards / tiles) and of B's open cards. */
  listGrid?: GridGeometry
  cardGrid?: GridGeometry
  /** Row height in em (rows 3.7, pairs 5.1); B's open rows may be taller. */
  rowEm?: number
  cardRowEm?: number
  /** A, row stages: the pane for the selected item. */
  renderPane?: (item: T) => ReactNode
  /** Page stages (and row stages with a page view): the inspector of one page. */
  inspector?: (pageId: string, size: "peek" | "full", nav: InspectorNav) => ReactNode
  /** The pages the page view's rail lists (same order, filter and search as the list). */
  railPages?: readonly RailPage[]
  railThumb?: (pageId: string) => string | null
  /** Lab `railview` a/b: what the page view's rail row shows for a page (count, text, state); defaults to the page's text. */
  railEntry?: (page: RailPage) => Partial<RailEntry>
  onRemove?: (key: string) => void
  /** Shown instead of the list when a filter or search leaves nothing. */
  noMatches?: ReactNode
  endLine?: ReactNode
  /** B, row stages from 1700 px: the side card (progress, what needs a look). */
  sideCard?: ReactNode
  /** Mounted with the screen but outside the frame: the stage's dialogs (re-run confirm, …). */
  extra?: ReactNode
  /** Feeds the header tick when the stage's edits are not reported by a pane. */
  save?: SaveSource | null
  /** Replaces the list and pane (lab `setupux` b: the How to split and summary steps). */
  body?: ReactNode
  /** A full-height column in the workspace's left rail slot (lab `setupux` b: the Setup guide's steps). */
  sideRail?: ReactNode
}
