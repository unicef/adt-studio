import { useCallback } from "react"
import { useNavigate } from "@tanstack/react-router"
import { useSectionNav } from "@/components/pipeline/section-nav"
import type { ValidationFixDestination } from "@/lib/validation-fix-routing"

export function useOpenValidationFix(label: string) {
  const navigate = useNavigate()
  const { skipNextResetRef } = useSectionNav()

  return useCallback((destination: ValidationFixDestination) => {
    if (destination.kind === "stage") {
      void navigate({
        to: "/books/$label/$step",
        params: { label, step: destination.stage },
      })
      return
    }

    // Storyboard selects the requested section itself; when its page data is
    // already cached it does so before the layout's page-change reset runs,
    // which would otherwise snap it back to the first section.
    if (destination.stage === "storyboard" && destination.sectionId) skipNextResetRef.current = true
    void navigate({
      to: "/books/$label/$step/$pageId",
      params: { label, step: destination.stage, pageId: destination.pageId },
      search: destination.sectionId ? { sectionId: destination.sectionId } : {},
    })
  }, [label, navigate, skipNextResetRef])
}
