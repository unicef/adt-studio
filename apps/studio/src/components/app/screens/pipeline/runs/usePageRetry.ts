import { useLingui } from "@lingui/react/macro"
import { useBookRun } from "@/hooks/use-book-run"
import type { PageRebuild } from "./usePageRebuild"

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
 * Develop's "Resume this page" / "Retry this page". A skipped page goes through the saved skips, which the run
 * reads; a page that was never built and isn't skipped is rebuilt on its own.
 */
export function usePageRetry(pageId: string | null, rebuild: PageRebuild, storyboardRunning: boolean): PageRetry {
  const { t } = useLingui()
  const { skippedPageIds, resumePages } = useBookRun()
  const skipped = !!pageId && skippedPageIds.has(pageId)
  const resuming = skipped && storyboardRunning
  return {
    skipped,
    resuming,
    label: resuming ? t`Resume this page` : t`Retry this page`,
    run: () => {
      if (!pageId) return
      if (skipped) resumePages([pageId])
      else rebuild.rebuild([pageId])
    },
    disabledReason: resuming ? null : rebuild.disabledReason ?? (rebuild.rebuilding.size > 0 ? t`Wait for the current operation to finish.` : null),
  }
}
