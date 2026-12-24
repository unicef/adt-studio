import { useMemo } from "react"
import { Trans } from "@lingui/react/macro"
import { ExtractPageCard } from "./ExtractPageCard"
import type { PictureCheck } from "./usePictureCheck"
import { AspectPending } from "../shared/StepLoadingSkeleton"
import { WorkingPageCard } from "../shared/oldgrid/WorkingPageCard"
import { PdfPagePicture } from "../shared/oldgrid/PdfPagePicture"
import type { PlannedPage } from "../shared/oldgrid/usePlannedPages"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { isLandscapeRatio, type PageAspect } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { cardGridStyle, FEW_CARDS, type CardSize } from "../shared/oldgrid/cardSize"
import { useGridFlip } from "../shared/oldgrid/useGridFlip"
import { usePageWords } from "../shared/list/pageWords"

const NONE: readonly PlannedPage[] = []

/** Old grid+ for Extract: the old cards in an S / M / L grid, a "Needs a look" tag only where one is due. */
export function ExtractPageGrid({
  label,
  pages,
  onOpen,
  aspect,
  size,
  planned = NONE,
  working = false,
  selectedId = null,
  needsLook,
  pictureCheck = null,
  unchecked,
}: {
  label: string
  pages: readonly PipelinePage[]
  onOpen: (pageId: string) => void
  aspect: PageAspect
  size: CardSize
  /** Pages the run still has to read. */
  planned?: readonly PlannedPage[]
  /** The run reads them now (else it is queued). */
  working?: boolean
  selectedId?: string | null
  needsLook?: ReadonlySet<string>
  /** The run's check of the pictures, the same for every page. */
  pictureCheck?: PictureCheck | null
  /** Pages the check left out (skipped after an error): never "Pictures checked". */
  unchecked?: ReadonlySet<string>
}) {
  const pageWords = usePageWords()
  // A filter with 1–3 matches: large cards, centred, so the screen is not mostly blank.
  const few = planned.length === 0 && pages.length <= FEW_CARDS
  // Filter, search and S / M / L: the cards glide to their new place (FLIP) instead of jumping.
  const flip = useGridFlip<HTMLDivElement>([pages.map((page) => page.pageId).join(","), size, few, aspect.known])
  // Every page of the run is in its place from the start, read or not.
  const cards = useMemo<readonly (PipelinePage | PlannedPage)[]>(() => (planned.length === 0 ? pages : [...pages, ...planned].sort((a, b) => a.pageNumber - b.pageNumber)), [pages, planned])
  if (!aspect.known) return <AspectPending />
  return (
    <div ref={flip} data-few={few || undefined} className="relative isolate" style={cardGridStyle(size, isLandscapeRatio(aspect.ratio), few ? { count: pages.length, ratio: aspect.ratio } : undefined)}>
      {cards.map((card) =>
        "pdfPages" in card ? (
          <WorkingPageCard key={card.pageId} title={pageWords.page(card)} work={working ? <Trans>Reading…</Trans> : <Trans>Waiting</Trans>} working={working} aspect={aspect.ratio}>
            <PdfPagePicture label={label} pdfPages={card.pdfPages} />
          </WorkingPageCard>
        ) : (
          <div key={card.pageId} data-flip-key={card.pageId}>
            <ExtractPageCard
              label={label}
              page={card}
              onOpen={onOpen}
              aspect={aspect.ratio}
              fit={aspect.fitOf(card)}
              needsLook={needsLook?.has(card.pageId) ?? false}
              pictureCheck={unchecked?.has(card.pageId) ? null : pictureCheck}
              selected={selectedId === card.pageId}
            />
          </div>
        ),
      )}
    </div>
  )
}
