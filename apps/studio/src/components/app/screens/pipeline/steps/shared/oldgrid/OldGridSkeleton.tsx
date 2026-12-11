import { useLingui } from "@lingui/react/macro"
import { isLandscapeRatio } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { cn } from "@/lib/utils"
import { AspectPending, SKELETON_BAR, SKELETON_LINE } from "../StepLoadingSkeleton"
import { cardGridStyle, cardSizeStore } from "./cardSize"
import { OLDGRID_BODY } from "./layout"
import { STATUS_LINE_HEIGHT } from "./OldGridStatusLine"
import { TOOLBAR_HEIGHT } from "./OldGridToolbar"

const PULSE = "motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]"

/**
 * Old grid+ while the pages load: the same column, header, 44 px status line, 36 px toolbar and card grid
 * (the remembered S / M / L size and the book's page shape), so the loaded screen lands on the same boxes.
 */
export function OldGridSkeleton({ ratio, slug }: { ratio: number | null; slug?: string }) {
  const { t } = useLingui()
  const [size] = cardSizeStore.use()
  return (
    <div data-skeleton="oldgrid" role="status" aria-busy className="h-full w-full overflow-hidden">
      <span className="sr-only">{t`Loading…`}</span>
      <div aria-hidden className={cn(OLDGRID_BODY, PULSE)}>
        <div className="flex min-h-9 items-center gap-3">
          <div className={cn("h-5 w-28", SKELETON_BAR)} />
          <div className={cn("h-2.5 w-14", SKELETON_LINE)} />
          <div className="ml-auto flex items-center gap-2">
            <div className="h-9 w-[131px] rounded-[10px] border bg-card shadow-sm" />
            <div className="h-9 w-[145px] rounded-[10px] border bg-card shadow-sm" />
          </div>
        </div>
        <div className={cn("flex items-center gap-2 rounded-xl border bg-card pr-1.5 pl-3.5", STATUS_LINE_HEIGHT)}>
          <div className="size-4 rounded-full bg-muted" />
          <div className={cn("h-3 w-56", SKELETON_BAR)} />
          {/* The right end as the stage draws it (OG13): Notes, and on Extract the Next button too. */}
          <div className="ml-auto h-8 w-[96px] rounded-lg bg-muted" />
          {slug !== "sectioning" && <div className="h-8 w-[145px] rounded-lg bg-muted" />}
        </div>
        <div className={cn("flex items-center gap-2", TOOLBAR_HEIGHT)}>
          <div className="h-9 min-w-[140px] flex-1 basis-[200px] max-w-[280px] rounded-[10px] border bg-card" />
          <div className="min-w-0 flex-1">
            <div className="h-8 w-[min(100%,420px)] rounded-lg border bg-muted/40" />
          </div>
          <div className="h-9 w-[120px] rounded-[10px] border bg-card" />
          <div className="h-9 w-[106px] rounded-[10px] border bg-card" />
        </div>
        {ratio == null ? (
          <AspectPending />
        ) : (
          <div style={cardGridStyle(size, isLandscapeRatio(ratio))}>
            {Array.from({ length: 24 }, (_, index) => (
              <div key={index} className="flex flex-col overflow-hidden rounded-xl border bg-card">
                <div className="border-b bg-muted" style={{ aspectRatio: ratio }} />
                <div className="flex flex-col gap-0.5 px-2.5 py-2">
                  <div className="flex h-[18px] items-center justify-between gap-2">
                    <div className={cn("h-2.5 w-12", SKELETON_BAR)} />
                    {/* Sectioning's card says the part's kind in words on the right ("Chapter opener"). */}
                    <div className={cn("h-2", slug === "sectioning" ? "w-20" : "w-8", SKELETON_LINE)} />
                  </div>
                  <div className="flex h-9 flex-col justify-center gap-2.5">
                    <div className={cn("h-2 w-full", SKELETON_LINE)} />
                    <div className={cn("h-2 w-3/4", SKELETON_LINE)} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
