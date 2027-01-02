import type { PageSummaryItem } from "@/api/client"
import { hasPositionedOwners } from "@/components/pipeline/stages/storyboard/lib/render-owners"

export interface StalenessPage extends PageSummaryItem {
  isDiscarded: boolean
}

export function isPageOutdated(page: StalenessPage): boolean {
  return (
    !page.isDiscarded &&
    // Sectioning's version says nothing about a page drawn from the PDF (develop's rule).
    !hasPositionedOwners(page) &&
    page.renderingVersion != null &&
    page.sectioningVersion != null &&
    page.sectioningVersion > page.renderingVersion
  )
}

export function isStoryboardInvalidated(hasRendering: boolean, storyboardState: string): boolean {
  return hasRendering && storyboardState !== "done"
}
