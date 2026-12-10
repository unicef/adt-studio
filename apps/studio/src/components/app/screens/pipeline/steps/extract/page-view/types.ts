import type { PageDetail, PageSummaryItem } from "@/api/client"
import type { PageDetailData } from "../page-detail/usePageDetailData"
import type { CheckNav } from "../../shared/page-view/checkNav"
import type { PageCheck } from "./usePageCheck"
import type { TextSheetKind } from "./parts/TextPeek"
import type { Width } from "../../shared/page-view/width"

export { widthOf, type Width } from "../../shared/page-view/width"

export interface PageViewProps {
  label: string
  pageId: string
  page: PageDetail
  data: PageDetailData
  check: PageCheck
  nav: CheckNav
  width: Width
  /** The picture the keys act on (↑ ↓, K, L); the page box of it is outlined. */
  focusId: string | null
  setFocusId: (imageId: string | null) => void
  /** A row or box the pointer is on (looks-right boxes show only then). */
  hoverId: string | null
  setHoverId: (imageId: string | null) => void
  openSheet: (kind: TextSheetKind) => void
  sheet: { open: boolean; kind: TextSheetKind; close: () => void }
  /** A Keep / Undo / crop that could not be saved on this page (shown in the check bar). */
  saveError: { message: string; dismiss: () => void } | null
}

export interface SkeletonProps {
  label: string
  pageId: string
  pageNumber: number
  summary: PageSummaryItem | null
  ratio: number
  pageSrc: string | null
  /**
   * The page is in the grid's "needs a look" list: draw the to-check card's skeleton. null while the review has not
   * answered yet: the lists stay out until it does, so they appear in empty space instead of moving down (no shift).
   */
  expectCheck: boolean | null
  width: Width
}
