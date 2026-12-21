import { Trans, useLingui } from "@lingui/react/macro"
import { PageThumb } from "./PageThumb"
import { loaderSize } from "./loaderSize"
import { pageNumbersOf } from "@/components/app/screens/pipeline/steps/shared/list/pageJump"
import { usePageAspect } from "@/components/app/screens/pipeline/shared/usePageAspect"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"

/**
 * The page's own PDF picture while Storyboard (or Sectioning) has not reached it, in the page's real shape: portrait,
 * spread or landscape (board card 7).
 *
 * B30: on develop with `layoutSwitch` on, Storyboard commits every page at the end of the run
 * (`storyboard-publication.ts`, `publishedPageId` undefined), so pages cannot appear here one by one; this loader
 * then holds the page's shape for the whole run. Which page is being built is not known until the backend says it (B10):
 * "not built yet" is true for a page that waits and for one being built.
 */
export function BuildingPagePreview({
  label,
  page,
  mode,
}: {
  label: string
  page: PipelinePage
  mode: "building" | "sectioning"
}) {
  const { t } = useLingui()
  const { ratioOf } = usePageAspect(label, [page])
  const numbers = pageNumbersOf(page)
  const first = numbers[0]
  const last = numbers[numbers.length - 1]
  const pageName = numbers.length > 1 ? t`Pages ${first}–${last}` : t`Page ${page.pageNumber}`
  return (
    <div className="flex w-[560px] flex-col items-center gap-4 animate-in fade-in duration-500">
      <div style={loaderSize(ratioOf(page))} className="relative overflow-hidden rounded-xl border bg-card shadow-[0_24px_60px_-30px_rgba(0,0,0,0.35)]">
        <PageThumb
          label={label}
          pageId={page.pageId}
          sectionIndex={null}
          fit="contain"
          className="absolute inset-0 h-full w-full rounded-none border-0 opacity-55 saturate-50"
        />
        {mode === "sectioning" && (
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-transparent via-brand-400/25 to-transparent motion-safe:animate-scan" />
        )}
        <span className="absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-foreground/85 px-3 py-1 text-[11.5px] font-medium text-background backdrop-blur">
          {mode === "building" ? <Trans>{pageName} · not built yet</Trans> : <Trans>Sectioning page {page.pageNumber}</Trans>}
        </span>
      </div>
      <p className="max-w-[56ch] text-center text-[12.5px] leading-relaxed text-balance text-muted-foreground">
        {mode === "building" ? (
          <Trans>This is your PDF page, in its real shape. Its accessible version replaces it here when it is built. The run builds several pages at once.</Trans>
        ) : (
          <Trans>This is your PDF page. Its sections show up here as soon as sectioning reaches it.</Trans>
        )}
      </p>
    </div>
  )
}
