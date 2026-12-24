import { useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { Play, RotateCcw } from "lucide-react"
import { EmptyState } from "@/components/app/ui/EmptyState"
import { Button } from "@/components/ui/button"
import type { PageRetry } from "@/components/app/screens/pipeline/runs/usePageRetry"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { PageThumb } from "./PageThumb"
import { usePageWords } from "@/components/app/screens/pipeline/steps/shared/list/pageWords"

/** A page the last run skipped or left without a built version: develop's message, with Resume, Retry or Build. */
export function UnbuiltPage({ label, page, retry, others }: { label: string; page: PipelinePage; retry: PageRetry; /** Other pages have nothing built either. */ others: boolean }) {
  const { t } = useLingui()
  const pageWords = usePageWords()
  const name = pageWords.page(page)
  const ratio = page.pageWidth && page.pageHeight ? page.pageWidth / page.pageHeight : 0.75
  const Icon = retry.skipped && !retry.resuming ? RotateCcw : Play
  return (
    <div className="flex min-h-0 w-full flex-1 items-center justify-center px-6 pb-24">
      <EmptyState
        className="w-[520px]"
        illustration={
          <div aria-hidden className="mb-5 flex justify-center opacity-60">
            <div className="relative h-[186px] max-w-full" style={{ aspectRatio: ratio }}>
              <PageThumb label={label} pageId={page.pageId} sectionIndex={null} fit="contain" className="absolute inset-0 size-full" />
            </div>
          </div>
        }
        title={retry.skipped ? t`Page skipped` : t`${plural(pageWords.size(page), { one: `${name} has no Storyboard yet`, other: `${name} have no Storyboard yet` })}`}
        description={retry.resuming
            ? t`This page will not be rendered in this run`
            : retry.skipped
              ? t`This page has no Storyboard output yet. Retry it, or re-run Storyboard.`
              : others
                ? t`Its content is ready. Build only this page, or every missing page.`
                : t`Its content is ready.`}
      >
        <div className="flex flex-col items-center gap-2">
          <Button variant={retry.skipped ? "outline" : "stage"} onClick={retry.run} disabled={!!retry.disabledReason}>
            <Icon className="size-3.5" />
            {retry.label}
          </Button>
          {retry.disabledReason && <p className="text-[11.5px] text-muted-foreground">{retry.disabledReason}</p>}
        </div>
      </EmptyState>
    </div>
  )
}
