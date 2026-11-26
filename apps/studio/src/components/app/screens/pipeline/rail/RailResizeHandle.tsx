import { useRef } from "react"
import { useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { RAIL_MAX, RAIL_MIN } from "./railSizes"

/**
 * A: the rail's right edge (left-rail design §3.3, §2.8). 8 px hit area, 2 px line in stage ink on hover and focus.
 * Drag between 200 and 420 px (under 160 snaps to the strip); `←` `→` 16 px; `Home` `End` 200 / 420;
 * `Enter` or double-click = back to the default.
 */
export function RailResizeHandle({
  width,
  onWidth,
  onReset,
  onDragging,
}: {
  width: number
  onWidth: (width: number) => void
  onReset: () => void
  onDragging?: (dragging: boolean) => void
}) {
  const { t } = useLingui()
  const start = useRef<{ x: number; width: number } | null>(null)
  return (
    <div
      role="separator"
      data-rail-handle=""
      aria-orientation="vertical"
      aria-label={t`Resize the page list`}
      aria-valuenow={width}
      aria-valuemin={RAIL_MIN}
      aria-valuemax={RAIL_MAX}
      tabIndex={0}
      onDoubleClick={onReset}
      onPointerDown={(event) => {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        start.current = { x: event.clientX, width }
        onDragging?.(true)
      }}
      onPointerMove={(event) => {
        if (!start.current) return
        onWidth(start.current.width + event.clientX - start.current.x)
      }}
      onPointerUp={(event) => {
        if (!start.current) return
        event.currentTarget.releasePointerCapture(event.pointerId)
        start.current = null
        onDragging?.(false)
      }}
      onKeyDown={(event) => {
        const next =
          event.key === "ArrowLeft" ? width - 16 : event.key === "ArrowRight" ? width + 16 : event.key === "Home" ? RAIL_MIN : event.key === "End" ? RAIL_MAX : null
        // LR03: the handle's keys never reach the page view's hotkeys (← → step pages, Esc goes back).
        if (next != null || event.key === "Enter") event.stopPropagation()
        if (next != null) {
          event.preventDefault()
          onWidth(Math.max(RAIL_MIN, Math.min(RAIL_MAX, next)))
        } else if (event.key === "Enter") {
          event.preventDefault()
          onReset()
        }
      }}
      className={cn(
        "group absolute top-0 -right-1 bottom-0 z-20 w-2 cursor-col-resize touch-none outline-none",
      )}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-[3px] w-0.5 bg-transparent transition-colors duration-150 group-hover:bg-[color-mix(in_oklab,var(--rail-hex)_78%,black)] group-focus-visible:bg-[color-mix(in_oklab,var(--rail-hex)_78%,black)] dark:group-hover:bg-[color-mix(in_oklab,var(--rail-hex)_62%,white)] dark:group-focus-visible:bg-[color-mix(in_oklab,var(--rail-hex)_62%,white)]"
      />
    </div>
  )
}
