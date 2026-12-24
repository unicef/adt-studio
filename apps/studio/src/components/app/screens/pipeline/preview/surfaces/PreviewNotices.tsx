import type { ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { TriangleAlert } from "lucide-react"
import { usePipelineState } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { isPageOutdated } from "@/components/app/screens/pipeline/shared/staleness"
import { useBookRun } from "@/hooks/use-book-run"

/** What the pages shown may lack: the book changed since some were built, or some aren't built at all. */
export function usePreviewGaps(label: string, sourceChanged = false): { outOfDate: boolean; notBuilt: number } {
  const { pages } = usePipelineState(label)
  const { sourceUpdateStages = [] } = useBookRun()
  return {
    outOfDate: sourceChanged || sourceUpdateStages.includes("storyboard") || pages.some((page) => page.hasRendering && isPageOutdated(page)),
    notBuilt: pages.filter((page) => !page.hasRendering && !page.isDiscarded).length,
  }
}

/** develop's notice over the preview, and the pages that aren't in it yet. */
export function PreviewNotices({ label, sourceChanged }: { label: string; sourceChanged: boolean }) {
  const { t } = useLingui()
  const { outOfDate, notBuilt } = usePreviewGaps(label, sourceChanged)
  if (!outOfDate && notBuilt === 0) return null
  return (
    <div role="status" data-preview-notices="" className="flex shrink-0 flex-col gap-1 border-b border-amber-200 bg-amber-50 px-5 py-2 text-[13px] text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
      {outOfDate && (
        <Line>
          <Trans>Source content changed after some Storyboard output was saved. The saved output remains available.</Trans>
        </Line>
      )}
      {notBuilt > 0 && <Line>{t`${plural(notBuilt, { one: "# page isn't built yet, so it isn't in the preview.", other: "# pages aren't built yet, so they aren't in the preview." })}`}</Line>}
    </div>
  )
}

function Line({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2">
      <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  )
}
