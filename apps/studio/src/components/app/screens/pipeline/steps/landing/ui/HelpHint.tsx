import type { ReactNode } from "react"
import { CircleHelp } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"
import { cn } from "@/lib/utils"

/** Keeps help popovers clear of the window edges and of the bottom dock (112px). */
export const HELP_POPOVER_COLLISION_PADDING = {
  top: 16,
  right: 16,
  bottom: 112,
  left: 16,
}

export function HelpHint({
  content,
  side = "right",
  ariaLabel,
}: {
  content: ReactNode
  side?: "top" | "right" | "bottom" | "left"
  ariaLabel?: string
}) {
  const { t } = useLingui()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel ?? t`More info`}
          className={cn(
            "inline-flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground transition-colors",
            "hover:text-foreground",
            FOCUS_RING_CLASSES,
          )}
        >
          <CircleHelp className="h-3 w-3" strokeWidth={2} />
        </button>
      </TooltipTrigger>
      <TooltipContent
        side={side}
        avoidCollisions
        collisionPadding={HELP_POPOVER_COLLISION_PADDING}
        className="max-w-[260px] text-center"
      >
        {/* Scroll inside a wrapper so the tooltip arrow isn't clipped. */}
        <div className="max-h-[min(24rem,calc(var(--radix-tooltip-content-available-height)_-_16px))] overflow-y-auto">
          {content}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}
