import { useEffect, useRef, useState, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { PanelLeftOpen } from "lucide-react"
import { useVariant } from "@/components/app/lab/variants"
import { focusPanelToggle, panelSlides, useRailOpen } from "@/components/app/screens/pipeline/shared/panelFit"
import { cn } from "@/lib/utils"
import { RailOverlayContext } from "./Rail"
import { RailResizeHandle } from "./RailResizeHandle"
import { useRailLayout } from "./useRailWidth"

/**
 * The rail's width shell in lab `railview` a/b (left-rail design §3.3, §4), in place of `SideRail`. No fold while
 * empty: a screen with nothing to list has no rail at all (the Spotlight), decided before the pages load.
 * - a: the tier width or the stored drag (200–420), the 72 px strip when collapsed or when the canvas needs the
 *   room; under 1100 px the strip's expand opens the full rail over the content.
 * - b: the tier width; collapsed, the rail is hidden and a floating button brings it back (as today).
 */
export function RailShell({ children, hex }: { children: ReactNode; hex: string }) {
  const { t } = useLingui()
  const mode = useVariant("railview") === "b" ? "b" : "a"
  const layout = useRailLayout(mode)
  const [open, setOpen] = useRailOpen()
  const [dragging, setDragging] = useState(false)
  const overlayRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!layout.overlay) return
    const onDown = (event: PointerEvent) => {
      if (overlayRef.current && !overlayRef.current.contains(event.target as Node)) layout.closeOverlay()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") layout.closeOverlay()
    }
    window.addEventListener("pointerdown", onDown, true)
    window.addEventListener("keydown", onKey)
    requestAnimationFrame(() => overlayRef.current?.querySelector<HTMLElement>('[data-rail-key][tabindex="0"]')?.focus())
    return () => {
      window.removeEventListener("pointerdown", onDown, true)
      window.removeEventListener("keydown", onKey)
    }
  }, [layout.overlay, layout])

  const slides = panelSlides() && !dragging
  const style = { "--rail-hex": hex } as React.CSSProperties

  if (mode === "b") {
    return (
      <>
        <div
          data-chrome="rail"
          inert={!open}
          aria-hidden={!open}
          style={{ ...style, width: open ? layout.width : 0 }}
          className={cn(
            "relative shrink-0 overflow-hidden border-r bg-card",
            !open && "border-r-0",
            slides && "transition-[width] duration-[220ms] ease-[cubic-bezier(.22,.61,.36,1)] motion-reduce:transition-none",
          )}
        >
          <div className="h-full" style={{ width: layout.width }}>
            {children}
          </div>
        </div>
        <button
          type="button"
          data-panel-toggle="rail-show"
          onClick={() => {
            setOpen(true)
            focusPanelToggle("rail-hide")
          }}
          inert={open}
          aria-hidden={open}
          title={t`Show the page list`}
          aria-label={t`Show the page list`}
          className={cn(
            "absolute top-6 left-6 z-20 grid size-8 place-items-center rounded-lg border bg-card/85 text-muted-foreground shadow-sm backdrop-blur-sm transition-[opacity,scale] hover:bg-muted hover:text-foreground motion-reduce:transition-none",
            open ? "pointer-events-none scale-90 opacity-0 duration-100" : "scale-100 opacity-100 delay-150 duration-200",
          )}
        >
          <PanelLeftOpen className="size-3.5" />
        </button>
      </>
    )
  }

  return (
    <div
      data-chrome="rail"
      style={{ ...style, width: layout.shown }}
      className={cn(
        "relative shrink-0 border-r bg-card",
        slides && "transition-[width] duration-[220ms] ease-[cubic-bezier(.22,.61,.36,1)] motion-reduce:transition-none",
      )}
    >
      {/* The list is clipped while the width animates, so rows don't re-flow during it. */}
      <div className="h-full overflow-hidden" style={{ width: layout.shown }}>
        {children}
      </div>
      {!layout.mini && <RailResizeHandle width={layout.width} onWidth={layout.setWidth} onReset={layout.resetWidth} onDragging={setDragging} />}
      {layout.overlay && (
        <div
          ref={overlayRef}
          style={{ width: layout.tier.width }}
          className="absolute top-0 bottom-0 left-0 z-40 border-r bg-card shadow-[12px_0_32px_-12px_rgba(15,23,42,0.35)] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-left-2 motion-safe:duration-150 dark:shadow-[12px_0_32px_-10px_rgba(0,0,0,0.7)]"
        >
          <RailOverlayContext.Provider value={{ full: true, onPicked: layout.closeOverlay }}>{children}</RailOverlayContext.Provider>
        </div>
      )}
    </div>
  )
}
