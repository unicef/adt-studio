import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { useWindowControls } from "@/hooks/use-window-controls"
import { usePlatform } from "@/hooks/use-platform"
import { LinuxControls } from "@/components/title-bar/LinuxControls"
import { WindowsControls } from "@/components/title-bar/WindowsControls"

/**
 * Colored bar at the top of a step view. Owns the `drag-region` and the
 * Windows/Linux window controls so every step header keeps them in sync.
 */
export function StepHeaderBar({
  color,
  className,
  wrapContent = false,
  children,
}: {
  /** Stage accent background color class (e.g. `stage.color`). */
  color: string
  className?: string
  /** Let content wrap without moving desktop window controls out of the top row. */
  wrapContent?: boolean
  children: ReactNode
}) {
  const { available: hasWindowControls } = useWindowControls()
  const platform = usePlatform()

  return (
    <div
      className={cn(
        "shrink-0 h-10 px-4 flex items-center gap-3 text-white drag-region",
        color,
        wrapContent && "h-auto min-h-10 items-start",
        hasWindowControls && platform !== "macos" && "pr-0",
        className,
      )}
    >
      {wrapContent ? <div className="drag-region flex min-h-10 min-w-0 flex-1 flex-wrap items-center gap-3 py-1">{children}</div> : children}
      <LinuxControls className={wrapContent ? "h-10 shrink-0 self-start" : "self-stretch"} />
      <WindowsControls variant="dark" className={wrapContent ? "h-10 shrink-0 self-start" : "self-stretch"} />
    </div>
  )
}
