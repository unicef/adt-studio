import { useLingui } from "@lingui/react/macro"
import { Image as ImageIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { SkeletonBar } from "@/components/app/screens/pipeline/steps/shared/page-inspector/loading/SkeletonBar"
import { Block, LoadingNote, SkeletonCheckBar, SkeletonPage, skeletonCounts } from "./parts/Skeleton"
import type { SkeletonProps } from "./types"
import { PAGE_CARD, PAGE_GRID, othersOpen, pageColumnStyle } from "./layout"

/** The page view while the page loads (design §2.6): the same grid, rows counted from the page list, grey blocks only. */
export function PageColumnsSkeleton(props: SkeletonProps) {
  const { t } = useLingui()
  const counts = skeletonCounts(props)
  const viewHeight = props.width === "compact" ? "h-[76px]" : props.width === "base" ? "h-[88px]" : props.width === "wide" ? "h-[120px]" : "h-[160px]"
  const lines = props.width === "wide" || props.width === "huge" ? 5 : 2
  const largeKept = (props.width === "wide" || props.width === "huge") && counts.check === 0
  return (
    <div data-skeleton="page-columns" aria-busy className={PAGE_GRID} style={pageColumnStyle(props.summary?.pageWidth)}>
      <LoadingNote />
      <div className={PAGE_CARD}>
        <div className="absolute inset-0 px-5 pt-5 pb-8 max-[1179px]:px-3.5 max-[1179px]:pt-3.5">
          <SkeletonPage props={props} />
        </div>
      </div>
      <aside className={cn(PAGE_CARD, "flex flex-col")}>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-4 py-3 max-[1179px]:px-3.5">
          <header className="flex h-7 shrink-0 items-center gap-2">
            <ImageIcon className="size-4 text-muted-foreground" aria-hidden />
            {counts.images != null ? <h2 className="text-[13.5px] font-semibold">{t`Pictures · ${counts.images}`}</h2> : <SkeletonBar className="h-3 w-20" />}
            <SkeletonBar className="ml-auto h-6 w-10 rounded-md" />
          </header>
          {props.expectCheck !== null && (
            <>
              {counts.check > 0 && (
                <div className="flex shrink-0 flex-col gap-2">
                  <span className="flex h-7 items-center justify-between">
                    <SkeletonBar className="h-2.5 w-36" />
                    <SkeletonBar className="h-2.5 w-20" />
                  </span>
                  <div className="flex flex-col gap-2.5 rounded-xl border-[1.5px] p-3">
                    <span className="flex h-[22px] items-center gap-2">
                      <SkeletonBar className="h-5 w-5 rounded-[5px]" />
                      <SkeletonBar className="h-3 w-48" />
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      {[0, 1].map((index) => (
                        <span key={index} className="flex flex-col gap-1">
                          <Block className={viewHeight} />
                          <span className="flex h-[16.5px] items-center">
                            <SkeletonBar className="h-2 w-20" />
                          </span>
                        </span>
                      ))}
                    </div>
                    <Block className={props.width === "compact" ? "h-8" : "h-[50px]"} />
                    <span className="flex gap-2">
                      <Block className="h-8 flex-1" />
                      <Block className="h-8 flex-1" />
                      <Block className="h-8 w-8" />
                    </span>
                  </div>
                </div>
              )}
              <div className="flex shrink-0 flex-col gap-1">
                <span className="flex h-6 items-center">
                  <SkeletonBar className="h-2.5 w-14" />
                </span>
                {Array.from({ length: Math.max(1, counts.kept) }, (_, index) => (
                  <span key={index} className={cn("flex items-center gap-2.5 px-1", largeKept ? "h-[104px]" : "h-[52px]")}>
                    <Block className={cn("rounded-md", largeKept ? "size-24" : "size-11")} />
                    <SkeletonBar className="h-5 w-5 rounded-[5px]" />
                    <span className="flex flex-1 flex-col gap-1.5">
                      <SkeletonBar className="h-2.5 w-20" />
                      <SkeletonBar className="h-2 w-14" />
                    </span>
                  </span>
                ))}
              </div>
              {counts.others > 0 &&
                (othersOpen(props.width, counts.check, counts.others) ? (
                  // Starts open at 1920+ with nothing to check (EP09): the 44 px head, then one row per picture.
                  <span className="flex shrink-0 flex-col rounded-[10px] border">
                    <span className="flex h-11 items-center px-2.5">
                      <SkeletonBar className="h-2.5 w-32" />
                    </span>
                    <span className="flex flex-col border-t px-1.5 py-1">
                      {Array.from({ length: counts.others }, (_, index) => (
                        <span key={index} className={cn("flex items-center gap-2.5 px-1", props.width === "huge" ? "h-[76px]" : "h-11")}>
                          <Block className={cn("rounded-md", props.width === "huge" ? "h-16 w-[88px]" : "h-8 w-11")} />
                          <span className="flex flex-1 flex-col gap-1.5">
                            <SkeletonBar className="h-2.5 w-24" />
                            <SkeletonBar className="h-2 w-16" />
                          </span>
                        </span>
                      ))}
                    </span>
                  </span>
                ) : (
                  <Block className="h-11 shrink-0 rounded-[10px]" />
                ))}
              {props.width === "compact" || (props.width === "base" && counts.check > 0) ? (
                <Block className="h-11 shrink-0 rounded-[10px]" />
              ) : props.width === "wide" || props.width === "huge" ? (
                // The text box hugs its lines (EP09): ~6 lines at reading size, then the fonts block.
                <div className="flex shrink-0 flex-col gap-1.5">
                  <span className="flex h-7 shrink-0 items-center gap-2">
                    <SkeletonBar className="h-3 w-12" />
                  </span>
                  <span className="flex min-h-0 flex-col gap-[12px] overflow-hidden rounded-[10px] border px-3.5 py-[16px]" style={{ height: 6 * 22 + 20 }}>
                    {Array.from({ length: 6 }, (_, index) => (
                      <SkeletonBar key={index} className={cn("h-2.5 shrink-0", index % 2 ? "w-1/2" : "w-2/3")} />
                    ))}
                  </span>
                  <span className="flex shrink-0 flex-col gap-1.5 pt-1.5">
                    <span className="flex h-7 items-center">
                      <SkeletonBar className="h-3 w-16" />
                    </span>
                    <Block className="h-7 w-32 rounded-full" />
                  </span>
                </div>
              ) : (
                <div className="flex shrink-0 flex-col gap-1.5">
                  <span className="flex h-7 items-center gap-2">
                    <SkeletonBar className="h-3 w-12" />
                    <SkeletonBar className="ml-auto h-2.5 w-28" />
                  </span>
                  <span className="flex flex-col justify-center gap-[9px] rounded-[10px] border px-3" style={{ height: lines * 19 + 14 }}>
                    {Array.from({ length: lines }, (_, index) => (
                      <SkeletonBar key={index} className={cn("h-2.5", index % 2 ? "w-1/2" : "w-2/3")} />
                    ))}
                  </span>
                </div>
              )}
            </>
          )}
        </div>
        <SkeletonCheckBar />
      </aside>
    </div>
  )
}
