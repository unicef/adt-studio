import { createContext, useContext, useEffect, type ComponentType, type MutableRefObject, type ReactNode } from "react"
import type { SetupRecommendation } from "@adt/types"
import type { UploadFlow } from "../../../start/upload/useUploadFlow"
import type { ScreenId } from "../check/screens"
import type { CreateRun, useCreateRun } from "../shared/useCreateRun"

/**
 * Dev-only seam between Add Book and its design lab (`?lab`). Production never provides it, so
 * every read below is null and the flow runs exactly as shipped; the lab (HierarchyLab) fills it
 * with the toolbar's values and the variant pieces, each read at one small seam in the flow.
 * Only types and this context live here: the variants themselves are imported by the lab alone.
 */

/** The ending (step 4) as a lab variant draws it. */
export interface EndingProps {
  run: CreateRun
  flow: UploadFlow
  values: Record<ScreenId, string> | null
  screens: ScreenId[]
  onRetry: () => void
  onRename: () => void
  onOpen: () => void
}

export interface PagesProps {
  rec: SetupRecommendation
  pageCount: number
}

/** What the flow hands the lab so its toolbar can drive it (jump to Pages, jump to the ending). */
export interface LabFlowApi {
  /** Sets the book up now (only once the recommendation is in). */
  create: (() => void) | null
  /** Check's Next, and where Check is. */
  next: () => void
  at: ScreenId
  screens: ScreenId[]
  /** The Check screens are on the page. */
  ready: boolean
  fileKey: unknown
}

export interface LabApi {
  values: Record<string, string>
  /** A canned create run, used instead of the real one while `endState` isn't `real`. */
  create: ReturnType<typeof useCreateRun> | null
  /** The bubble's words (null: no bubble) and what is under it. */
  Ending: { says: (p: EndingProps) => ReactNode; Panel: (p: EndingProps) => ReactNode } | null
  Pages: ComponentType<PagesProps> | null
  flow: MutableRefObject<LabFlowApi | null>
  onFlow: () => void
}

export const LabContext = createContext<LabApi | null>(null)

/** The lab, or null (always null outside `?lab`). */
export const useLab = () => useContext(LabContext)

/** The flow registers what the toolbar can do with it (no-op outside the lab). */
export function useLabFlow(api: LabFlowApi) {
  const lab = useContext(LabContext)
  if (lab) lab.flow.current = api
  useEffect(() => {
    lab?.onFlow()
  }, [lab, api.ready, api.fileKey])
}
