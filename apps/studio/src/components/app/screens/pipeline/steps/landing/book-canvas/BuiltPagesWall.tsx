import { memo, type ReactNode } from "react"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { cn } from "@/lib/utils"
import { LANDING_TILE, LandingGrid, PAGE_CHIP_ON_IMAGE, tileEntrance } from "./LandingCanvasFrame"
import type { KeptSection } from "./useKeptSections"

const SHOT_WIDTH = 384

/** One built reader page (a kept section's rendering), with an optional badge and footer. */
export const BuiltPageTile = memo(function BuiltPageTile({
  bookLabel,
  section,
  badge,
  footer,
  dimmed = false,
  className,
}: {
  bookLabel: string
  section: KeptSection
  badge?: ReactNode
  footer?: ReactNode
  dimmed?: boolean
  className?: string
}) {
  return (
    <figure className={cn(LANDING_TILE, "flex flex-col", className)}>
      <div className="relative aspect-[16/10] overflow-hidden bg-white">
        <PageThumb
          label={bookLabel}
          pageId={section.pageId}
          sectionIndex={section.sectionIndex}
          cacheKey={section.renderingVersion}
          shotWidth={SHOT_WIDTH}
          viewport="desktop"
          className={cn(
            "absolute inset-0 size-full rounded-none border-0 transition-[opacity,filter] duration-300",
            dimmed && "opacity-60 grayscale",
          )}
        />
        {badge && <div className="absolute top-1.5 right-1.5 left-1.5 flex justify-end">{badge}</div>}
        <span className={cn(PAGE_CHIP_ON_IMAGE, "absolute bottom-1.5 left-1.5")}>{section.pageNumber}</span>
      </div>
      {footer && <figcaption className="border-t px-2.5 py-2 text-[11px] leading-snug text-muted-foreground">{footer}</figcaption>}
    </figure>
  )
})

/** Pill badge for a built page tile, tinted with the stage accent. */
export function TileBadge({ icon: Icon, hex, dashed = false, children }: { icon?: React.ComponentType<{ className?: string; strokeWidth?: number; style?: React.CSSProperties }>; hex: string; dashed?: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        "flex max-w-full items-center gap-1 truncate rounded-full bg-card/95 px-1.5 py-0.5 text-[10.5px] font-semibold text-foreground shadow-sm ring-1 ring-black/5 backdrop-blur-sm dark:ring-white/10",
        dashed && "bg-card/80 font-medium text-muted-foreground ring-0 outline-1 outline-dashed",
      )}
      style={dashed ? { outlineColor: hex } : undefined}
    >
      {Icon && <Icon className="size-3 shrink-0" strokeWidth={2.4} style={{ color: hex }} />}
      <span className="truncate">{children}</span>
    </span>
  )
}

/** A wall of the book's built pages, each with a stage-specific badge and footer. */
export function BuiltPagesWall({
  bookLabel,
  sections,
  renderBadge,
  renderFooter,
  isDimmed,
  min = 220,
}: {
  bookLabel: string
  sections: readonly KeptSection[]
  renderBadge?: (section: KeptSection) => ReactNode
  renderFooter?: (section: KeptSection) => ReactNode
  isDimmed?: (section: KeptSection) => boolean
  min?: number
}) {
  return (
    <LandingGrid min={min}>
      {sections.map((section, index) => {
        const entrance = tileEntrance(index)
        return (
          <div key={section.key} className={entrance.className} style={entrance.style}>
            <BuiltPageTile
              bookLabel={bookLabel}
              section={section}
              badge={renderBadge?.(section)}
              footer={renderFooter?.(section)}
              dimmed={isDimmed?.(section)}
            />
          </div>
        )
      })}
    </LandingGrid>
  )
}
