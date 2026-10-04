import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react"

export interface SectionNavContext {
  sectionIndex: number
  setSectionIndex: (index: number | ((prev: number) => number)) => void
  /**
   * Set before a navigation that picks its own section on the new page. The
   * reset below runs after the destination's effects, so without this flag it
   * would overwrite the chosen section with the first one.
   */
  skipNextResetRef: React.MutableRefObject<boolean>
}

export const SectionNavCtx = createContext<SectionNavContext>({
  sectionIndex: 0,
  setSectionIndex: () => {},
  skipNextResetRef: { current: false },
})

export function useSectionNav() { return useContext(SectionNavCtx) }

/** Book-level section index, reset to the first section on page or stage change. */
export function useSectionNavState(pageId: string | undefined, activeStep: string): SectionNavContext {
  const [sectionIndex, setSectionIndex] = useState(0)
  const skipNextResetRef = useRef(false)
  const prevPageIdRef = useRef(pageId)
  const prevStepRef = useRef(activeStep)

  useEffect(() => {
    if (prevPageIdRef.current !== pageId || prevStepRef.current !== activeStep) {
      if (!skipNextResetRef.current) {
        setSectionIndex(0)
      }
      skipNextResetRef.current = false
      prevPageIdRef.current = pageId
      prevStepRef.current = activeStep
    }
  }, [pageId, activeStep])

  return useMemo(() => ({ sectionIndex, setSectionIndex, skipNextResetRef }), [sectionIndex, setSectionIndex])
}
