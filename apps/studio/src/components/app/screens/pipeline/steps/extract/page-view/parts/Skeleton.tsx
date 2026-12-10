import { cn } from "@/lib/utils"
import { PlaceholderFrame } from "@/components/app/screens/pipeline/steps/shared/page-inspector/loading/PlaceholderFrame"
import type { SkeletonProps } from "../types"
import { PAGE_ZOOM } from "../layout"

/** Counts the skeleton can trust from the page list (design §2.6). */
export function skeletonCounts(props: SkeletonProps) {
  const summary = props.summary
  const kept = summary ? (summary.keptImageCount ?? summary.imageCount) : 1
  const leftOut = summary?.filteredImageCount ?? 0
  const check = props.expectCheck ? 1 : 0
  return { kept, others: Math.max(0, leftOut - check), check, images: summary ? summary.imageCount : null }
}

/** The page: low-res thumbnail first, then the sharp one fades in. */
export function SkeletonPage({ props, className }: { props: SkeletonProps; className?: string }) {
  const size = props.summary?.pageWidth && props.summary.pageHeight ? { w: props.summary.pageWidth, h: props.summary.pageHeight } : null
  return (
    <div className={cn("grid size-full place-items-center [container-type:size]", className)} style={{ maxWidth: size ? size.w * PAGE_ZOOM : undefined }}>
      <PlaceholderFrame label={props.label} pageId={props.pageId} ratio={props.ratio} pageSrc={props.pageSrc} size={size} pageNumber={props.pageNumber} />
    </div>
  )
}

export { Block, LoadingNote, SkeletonCheckBar } from "../../../shared/page-view/skeleton"
