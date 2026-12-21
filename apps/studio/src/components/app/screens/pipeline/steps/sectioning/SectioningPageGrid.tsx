import { SectioningPageCard } from "./SectioningPageCard"
import { AspectPending } from "../shared/StepLoadingSkeleton"
import { Trans } from "@lingui/react/macro"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { PdfPagePicture } from "../shared/oldgrid/PdfPagePicture"
import type { PlannedPage } from "../shared/oldgrid/usePlannedPages"
import { WorkingPageCard } from "../shared/oldgrid/WorkingPageCard"
import { usePartWords } from "./page/partWords"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { isLandscapeRatio, type PageAspect } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { cardGridStyle, type CardSize } from "../shared/oldgrid/cardSize"
import { useGridFlip } from "../shared/oldgrid/useGridFlip"

/**
 * Old grid+ for Sectioning: the cards in an S / M / L grid, a "Needs a look" tag (with its reason) only where one is
 * due. Filtered to a few pages, the cards keep their size and stay left-aligned (design G6).
 */
export function SectioningPageGrid({
  label,
  pages,
  onOpen,
  aspect,
  size,
  pending = false,
  working = false,
  planned = [],
  selectedId = null,
  needsLook,
  reasonOf,
}: {
  label: string
  pages: readonly PipelinePage[]
  onOpen: (pageId: string) => void
  aspect: PageAspect
  size: CardSize
  /** Sectioning, or Extract before it, is queued or running: a page without parts is still to come. */
  pending?: boolean
  /** Sectioning itself runs (else the pages to come wait). */
  working?: boolean
  /** Pages Extract still has to read before them. */
  planned?: readonly PlannedPage[]
  selectedId?: string | null
  needsLook?: ReadonlySet<string>
  reasonOf?: (pageId: string) => string | null
}) {
  const words = usePartWords()
  // Filter, search and S / M / L: the cards glide to their new place (FLIP), leaving ones fade out.
  const flip = useGridFlip<HTMLDivElement>([pages.map((page) => page.pageId).join(","), size, aspect.known])
  if (!aspect.known) return <AspectPending />
  // `auto-fill` keeps the empty tracks, so one or two matches keep their S / M / L width and sit on the left.
  return (
    <div ref={flip} className="relative isolate" style={cardGridStyle(size, isLandscapeRatio(aspect.ratio))}>
      {pages.map((page) =>
        pending && page.sectionCount === 0 ? (
          <WorkingPageCard key={`pending-${page.pageId}`} title={words.page(page)} work={working ? <Trans>Sectioning…</Trans> : <Trans>Waiting</Trans>} working={working} aspect={aspect.ratio}>
            <PageThumb label={label} pageId={page.pageId} sectionIndex={null} className="w-full rounded-none border-0" style={{ aspectRatio: aspect.ratio }} fit={aspect.fitOf(page)} />
          </WorkingPageCard>
        ) : (
          <div key={page.pageId} data-flip-key={page.pageId} className={pending ? "animate-in fade-in zoom-in-95 duration-300 motion-reduce:animate-none" : undefined}>
            <SectioningPageCard
              label={label}
              page={page}
              onOpen={onOpen}
              aspect={aspect.ratio}
              fit={aspect.fitOf(page)}
              needsLook={needsLook?.has(page.pageId) ?? false}
              reason={reasonOf?.(page.pageId) ?? null}
              showReason={size === "l"}
              selected={selectedId === page.pageId}
            />
          </div>
        ),
      )}
      {planned.map((page) => (
        <WorkingPageCard key={page.pageId} title={words.page(page)} work={<Trans>Waiting</Trans>} working={false} aspect={aspect.ratio}>
          <PdfPagePicture label={label} pdfPages={page.pdfPages} />
        </WorkingPageCard>
      ))}
    </div>
  )
}
