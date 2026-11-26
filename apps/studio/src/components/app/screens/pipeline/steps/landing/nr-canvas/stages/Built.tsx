import type { ReactNode } from "react"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { cn } from "@/lib/utils"
import type { KeptSection } from "../../book-canvas/useKeptSections"

/**
 * A built reader page in a minimal browser frame, as large as the card body allows at 16:10. The body is
 * a size container, so the frame is sized from the card alone, never from the screenshot.
 */
export function BuiltBody({
  bookLabel,
  section,
  thumb,
  dim = false,
  portrait = false,
  overlay,
  className,
}: {
  bookLabel: string
  section: KeptSection | undefined
  thumb: number
  dim?: boolean
  /** Show the page's phone layout in a tall frame (tall cards on wide canvases). */
  portrait?: boolean
  overlay?: ReactNode
  className?: string
}) {
  return (
    <div className={cn("absolute inset-0 grid place-items-center bg-muted/50 pt-[2.4em] [container-type:size]", className)}>
      <div
        className={cn(
          "relative flex flex-col overflow-hidden rounded-[0.5em] bg-white shadow-[0_10px_26px_-14px_rgba(0,0,0,0.5)] ring-1 ring-black/10",
          portrait ? "aspect-[10/17]" : "aspect-[16/10]",
        )}
        style={{ width: portrait ? "min(90cqw, calc(90cqh * 10 / 17))" : "min(90cqw, calc(82cqh * 1.6))" }}
      >
        <div className="flex h-[1.3em] shrink-0 items-center gap-[0.25em] border-b bg-zinc-100 px-[0.5em] dark:bg-zinc-800">
          {[0, 1, 2].map((dot) => (
            <span key={dot} className="size-[0.4em] rounded-full bg-zinc-300 dark:bg-zinc-600" />
          ))}
        </div>
        <div className="relative min-h-0 flex-1">
          {section ? (
            <PageThumb
              label={bookLabel}
              pageId={section.pageId}
              sectionIndex={section.sectionIndex}
              cacheKey={section.renderingVersion}
              shotWidth={Math.min(1600, thumb)}
              viewport={portrait ? "mobile" : "desktop"}
              fit="contain"
              className={cn("absolute inset-0 size-full rounded-none border-0 transition-opacity", dim && "opacity-45")}
            />
          ) : (
            <div className="absolute inset-0 bg-muted motion-safe:animate-pulse" />
          )}
          {overlay}
        </div>
      </div>
    </div>
  )
}
