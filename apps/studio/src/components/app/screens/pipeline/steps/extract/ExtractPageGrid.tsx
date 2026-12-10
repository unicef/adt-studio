import { ExtractPageCard } from "./ExtractPageCard"
import { AspectPending } from "../shared/StepLoadingSkeleton"
import { PendingPageCard } from "@/components/app/screens/pipeline/runs/LiveRunPanel"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { isLandscapeRatio, type PageAspect } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { cardGridStyle, FEW_CARDS, type CardSize } from "../shared/oldgrid/cardSize"
import { useGridFlip } from "../shared/oldgrid/useGridFlip"

/** Old grid+ for Extract: the old cards in an S / M / L grid, a "Needs a look" tag only where one is due. */
export function ExtractPageGrid({
  label,
  pages,
  onOpen,
  aspect,
  size,
  pendingCount = 0,
  hex,
  selectedId = null,
  needsLook,
}: {
  label: string
  pages: readonly PipelinePage[]
  onOpen: (pageId: string) => void
  aspect: PageAspect
  size: CardSize
  pendingCount?: number
  hex?: string
  selectedId?: string | null
  needsLook?: ReadonlySet<string>
}) {
  // A filter with 1–3 matches: large cards, centred, so the screen is not mostly blank.
  const few = pendingCount === 0 && pages.length <= FEW_CARDS
  // Filter, search and S / M / L: the cards glide to their new place (FLIP) instead of jumping.
  const flip = useGridFlip<HTMLDivElement>([pages.map((page) => page.pageId).join(","), size, few, aspect.known])
  if (!aspect.known) return <AspectPending />
  return (
    <div ref={flip} data-few={few || undefined} className="relative isolate" style={cardGridStyle(size, isLandscapeRatio(aspect.ratio), few ? { count: pages.length, ratio: aspect.ratio } : undefined)}>
      {pages.map((page) => (
        <div key={page.pageId} data-flip-key={page.pageId} className={pendingCount > 0 ? "animate-in fade-in zoom-in-95 duration-300 motion-reduce:animate-none" : undefined}>
          <ExtractPageCard
            label={label}
            page={page}
            onOpen={onOpen}
            aspect={aspect.ratio}
            fit={aspect.fitOf(page)}
            needsLook={needsLook?.has(page.pageId) ?? false}
            selected={selectedId === page.pageId}
          />
        </div>
      ))}
      {Array.from({ length: pendingCount }, (_, index) => (
        <PendingPageCard key={`pending-${pages.length + index}`} index={pages.length + index} hex={hex ?? "#2563eb"} textPreview aspect={aspect.ratio} numbered={false} />
      ))}
    </div>
  )
}
