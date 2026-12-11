import { Trans } from "@lingui/react/macro"
import { Eye } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

/**
 * Old grid+: the one mark a page card can carry, on its top-left corner, only when the page needs a look.
 * `reason` (Sectioning: "Not in the book") is the tooltip and the screen-reader words; with `showReason` (the L card
 * size) the tag itself reads the reason. Without a reason it is the plain "Needs a look" tag (Extract).
 */
export function NeedsLookTag({
  className,
  reason,
  showReason = false,
  animate = true,
}: {
  className?: string
  reason?: string
  showReason?: boolean
  /** Fades in (a tag that appears on a card already on screen); off for a tag the card mounts with. */
  animate?: boolean
}) {
  return (
    <Badge
      asChild
      variant="attention"
      className={cn(
        "absolute top-2 left-2 z-10 h-6 px-2 text-[11px] ring-1 ring-white/70 dark:ring-black/50",
        reason ? "pointer-events-auto" : "pointer-events-none",
        animate && "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-200 motion-safe:ease-out",
        className,
      )}
    >
      <span title={reason} data-needs-look-tag={reason ? "reason" : ""}>
        <Eye aria-hidden className="size-3" strokeWidth={2.4} />
        {reason && showReason ? (
          <span>{reason}</span>
        ) : reason ? (
          <>
            <span aria-hidden>
              <Trans>Needs a look</Trans>
            </span>
            <span className="sr-only">
              <Trans>Needs a look: {reason}</Trans>
            </span>
          </>
        ) : (
          <Trans>Needs a look</Trans>
        )}
      </span>
    </Badge>
  )
}

/** The card you came back from (full page view): a steady ring in the stage colour. */
export const CARD_SELECTED = cn(
  "border-[color-mix(in_srgb,var(--chrome-hex)_70%,transparent)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--chrome-hex)_26%,transparent)]",
)
