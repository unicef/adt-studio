import type { NextStep } from "@/components/app/screens/pipeline/shared/useNextStep"
import type { CheckScope } from "./useCheckScope"

/** Where the page sits among the pages to check, and where to go next (built by the stage step: Extract, later Sectioning). */
export interface CheckNav {
  scope: CheckScope
  /** In scope: this page's place in the frozen "To check" list; otherwise its place in the book. */
  position: number
  total: number
  /** Pages that need a look now (live), for the chip's `👁 2`. */
  lookCount: number
  /** The frozen list's size (in scope), else the pages that had something to check. */
  lookTotal: number
  /** Other pages still to check (live, this one excluded). */
  remaining: number
  nextToCheck: { pageId: string; pageNumber: number } | null
  prevId: string | null
  nextId: string | null
  goTo: (pageId: string) => void
  enterScope: () => void
  leaveScope: () => void
  onClose: () => void
  next: NextStep | null
  /** The last run could not finish this page. */
  failed: { run: () => void; canRun: boolean } | null
}
