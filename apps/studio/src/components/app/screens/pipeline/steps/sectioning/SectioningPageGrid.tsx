import { SectioningPageCard } from "./SectioningPageCard"
import { AspectPending } from "../shared/StepLoadingSkeleton"
import { PendingPageCard } from "@/components/app/screens/pipeline/runs/LiveRunPanel"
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
  hex,
  pending = false,
  pendingCount = 0,
  selectedId = null,
  needsLook,
  reasonOf,
}: {
  label: string
  pages: readonly PipelinePage[]
  onOpen: (pageId: string) => void
  aspect: PageAspect
  size: CardSize
  hex: string
  pending?: boolean
  pendingCount?: number
  selectedId?: string | null
  needsLook?: ReadonlySet<string>
  reasonOf?: (pageId: string) => string | null
}) {
  // Filter, search and S / M / L: the cards glide to their new place (FLIP), leaving ones fade out.
  const flip = useGridFlip<HTMLDivElement>([pages.map((page) => page.pageId).join(","), size, aspect.known])
  if (!aspect.known) return <AspectPending />
  // `auto-fill` keeps the empty tracks, so one or two matches keep their S / M / L width and sit on the left.
  return (
    <div ref={flip} className="relative isolate" style={cardGridStyle(size, isLandscapeRatio(aspect.ratio))}>
      {pages.map((page) =>
        pending && page.sectionCount === 0 ? (
          <PendingPageCard
            key={`pending-${page.pageId}`}
            index={page.pageNumber - 1}
            hex={hex}
            label={label}
            pageId={page.pageId}
            pageNumber={page.pageNumber}
            textPreview
            aspect={aspect.ratio}
            fit={aspect.fitOf(page)}
          />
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
      {Array.from({ length: pendingCount }, (_, index) => (
        <PendingPageCard key={`waiting-${pages.length + index}`} index={pages.length + index} hex={hex} textPreview aspect={aspect.ratio} numbered={false} />
      ))}
    </div>
  )
}
