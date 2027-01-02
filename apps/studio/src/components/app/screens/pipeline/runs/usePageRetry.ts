import { useLingui } from "@lingui/react/macro"
import { useBookRun } from "@/hooks/use-book-run"
import { wouldLoseActivity } from "@/components/app/screens/pipeline/canvas/editing/sectioningDraft"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { useStoryboardPageConsent } from "./ProtectedRunConsent"
import type { PageRebuild } from "./usePageRebuild"

/** The pages with sections and nothing built, that no run was told to skip. */
export function unbuiltPages(pages: readonly PipelinePage[], skipped: ReadonlySet<string>): PipelinePage[] {
  return pages.filter((page) => !page.hasRendering && !page.isDiscarded && page.sections.length > 0 && !skipped.has(page.pageId))
}

export interface PageRetry {
  /** The page was skipped in its last Storyboard run. */
  skipped: boolean
  /** The run is still on: the page goes back into it instead of starting again. */
  resuming: boolean
  label: string
  run: () => void
  disabledReason: string | null
}

/**
 * Develop's "Resume this page" / "Retry this page". A skipped page goes back into the run that is on; with none on,
 * develop's retry runs what the page still needs and asks first about a page edited by hand. A page that was never
 * built and isn't skipped is rebuilt on its own.
 */
export function usePageRetry(page: PipelinePage | null, rebuild: PageRebuild, storyboardRunning: boolean): PageRetry {
  const { t } = useLingui()
  const { skippedPageIds, resumePages } = useBookRun()
  const { retryPages } = useStoryboardPageConsent()
  const pageId = page?.pageId ?? null
  const skipped = !!pageId && skippedPageIds.has(pageId)
  const resuming = skipped && storyboardRunning
  return {
    skipped,
    resuming,
    label: resuming ? t`Resume this page` : skipped ? t`Retry this page` : t`Build this page`,
    run: () => {
      if (!pageId) return
      if (resuming) resumePages([pageId])
      else if (skipped) retryPages([pageId])
      else rebuild.rebuild([pageId])
    },
    disabledReason: page && wouldLoseActivity(page)
      ? t`This page has a custom activity, and rebuilding would remove its script. Use HTML source or Ask AI instead.`
      : resuming ? null : rebuild.disabledReason ?? (rebuild.rebuilding.size > 0 ? t`Wait for the current operation to finish.` : null),
  }
}
