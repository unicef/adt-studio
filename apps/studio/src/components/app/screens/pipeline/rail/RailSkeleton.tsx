import { cn } from "@/lib/utils"
import { STRIP_THUMB_FIT } from "./railSizes"

const PULSE = "motion-safe:animate-[rail-pulse_1.2s_ease-in-out_infinite]"
const BAR = "rounded bg-muted-foreground/20 dark:bg-muted-foreground/25"
const LINE = "rounded bg-muted-foreground/14 dark:bg-muted-foreground/18"

/**
 * Skeleton rows of the exact row box (left-rail design §2.4): thumbnail block of the tier's size, a 46 % name bar,
 * two text bars (94 %, 62 %) and a count pill. Same CSS variables, same pitch as the rows they stand for.
 */
export function RailSkeletonRows({
  count,
  pitch,
  rowHeight,
  layout,
  columns = 1,
  padX = 10,
}: {
  count: number
  pitch: number
  rowHeight: number
  layout: "rows" | "strip" | "grid"
  columns?: number
  padX?: number
}) {
  const rows = Math.ceil(count / (layout === "grid" ? columns : 1))
  return (
    <div data-skeleton="rail-rows" aria-hidden className="absolute inset-0 overflow-hidden [scrollbar-gutter:stable]">
      <div className={cn("relative", PULSE)} style={{ height: rows * pitch + 12, paddingTop: 6 }}>
        {Array.from({ length: rows }, (_, row) => (
          <div
            key={row}
            className={layout === "grid" ? "grid" : "flex"}
            style={{
              height: rowHeight,
              marginBottom: pitch - rowHeight,
              paddingInline: padX,
              ...(layout === "grid" ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, columnGap: 8 } : {}),
            }}
          >
            {layout === "grid" ? (
              Array.from({ length: columns }, (_, cell) => (
                <div key={cell} className="flex flex-col">
                  <div className="h-[var(--rt-h)] w-[var(--rt-w)] rounded-[6px] bg-muted" />
                  <div className="flex h-6 items-center gap-1 px-0.5">
                    <div className={cn("h-2.5 w-6", BAR)} />
                    <span className="flex-1" />
                    <div className="h-3.5 w-5 rounded-full bg-muted" />
                  </div>
                </div>
              ))
            ) : layout === "strip" ? (
              <div className="flex size-full flex-col items-center justify-center gap-1">
                <div className={cn("rounded-[6px] bg-muted", STRIP_THUMB_FIT)} />
                <div className={cn("h-2 w-4", BAR)} />
              </div>
            ) : (
              <div className="flex size-full items-center gap-2.5 px-2">
                <div className="h-[var(--rt-h)] w-[var(--rt-w)] shrink-0 rounded-[6px] bg-muted" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <div className={cn("h-2.5 w-[46%]", BAR)} />
                    <span className="flex-1" />
                    <div className="h-3.5 w-5 rounded-full bg-muted" />
                  </div>
                  <div className={cn("h-2 w-[94%]", LINE)} />
                  <div className={cn("h-2 w-[62%]", LINE)} />
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
