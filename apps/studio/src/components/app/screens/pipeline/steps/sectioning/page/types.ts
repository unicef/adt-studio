import type { PageDetail } from "@/api/client"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import type { PageSize } from "../../shared/page-inspector/types"
import type { CheckNav } from "../../shared/page-view/checkNav"
import type { Width } from "../../shared/page-view/width"
import type { PartsPage } from "./usePartsPage"
import type { DecisionHandlers } from "./parts/PartDecision"

/** What every page view variant (A, B, C) gets: the page, its parts and the shared state of the screen. */
export interface PartsViewProps {
  label: string
  page: PageDetail
  summary: PipelinePage
  pages: readonly PipelinePage[]
  nav: CheckNav
  width: Width
  data: PartsPage
  pageSrc: string | null
  lowSrc: string | null
  size: PageSize | null
  pageName: string
  /** The part the keys act on (↑ ↓, T, L, S, J). */
  focus: number | null
  setFocus: (index: number | null) => void
  /** The part the pointer is on (its outline lights up). */
  hover: number | null
  setHover: (index: number | null) => void
  /** The part whose kind menu is open (T). */
  kindMenu: number | null
  setKindMenu: (index: number | null) => void
  /** The split seam the keys are on: split part `part` before block `before`. */
  seam: { part: number; before: number } | null
  setSeam: (seam: { part: number; before: number } | null) => void
  /** Open "Edit text and roles" for a part. */
  editPart: (index: number) => void
  editing: number | null
  closeEditor: () => void
  retry: { run: () => void; canRun: boolean } | null
  /** Split part `index` before block `before`; the keys and focus move to the new part. */
  split: (index: number, before: number) => void
  /** Move a block to another part of the page; the keys and focus follow it. */
  moveBlock: (from: number, nodeId: string, to: number) => void
  /** The decision cards' actions (Split first… focuses the likely seam, Pick a kind opens the kind menu). */
  handlers: DecisionHandlers
}

/** Part colours of "On the page" (design §5): by part number, so colour is never the only cue (each has its number). */
export const PART_COLOURS = ["#7c5cf0", "#0e8fd8", "#e0589b"] as const
export const partColour = (index: number) => PART_COLOURS[index % PART_COLOURS.length]
