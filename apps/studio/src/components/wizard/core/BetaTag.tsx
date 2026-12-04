import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"

/**
 * The Beta mark for the assistant's setup: on the mode choice and in the assistant's own top bar.
 * `quiet`: a thin outlined label in the page's muted ink, for a screen where Beta is a footnote.
 */
export function BetaTag({ className, quiet }: { className?: string; quiet?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full uppercase",
        quiet
          ? "px-1.5 py-px text-[10px] font-semibold tracking-[0.08em] text-muted-foreground ring-1 ring-border"
          : "bg-amber-100 px-2 py-0.5 text-[11px] font-bold tracking-[0.06em] text-amber-800 ring-1 ring-amber-300/70 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30",
        className,
      )}
    >
      <Trans>Beta</Trans>
    </span>
  )
}
