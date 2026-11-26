import { TriangleAlert } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"

/** The amber `!` on a failed item (16 px disc, top right, where the running tick sits). Decorative. */
export function FailedMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-4 place-items-center rounded-full bg-[#b45309] text-[10px] leading-none font-bold text-white shadow-sm dark:bg-[#fbbf24] dark:text-[#1b1b20]",
        "animate-in fade-in zoom-in-50 duration-200 motion-reduce:animate-none",
        className,
      )}
    >
      !
    </span>
  )
}

/** The outline a failed tile gets, with the mark. */
export const FAILED_OUTLINE = "outline-2 outline-offset-0 outline-[#d97706] dark:outline-[#fbbf24]"

/** `Failed {n}` for a filter bar (design §2.3): amber icon + count, a toggle. */
export function FailedFilterChip({ count, pressed, onToggle, className }: { count: number; pressed: boolean; onToggle: () => void; className?: string }) {
  if (count <= 0) return null
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onToggle}
      className={cn(
        "flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
        pressed ? "border-[#b45309] bg-[#b45309]/10 text-foreground dark:border-[#fbbf24] dark:bg-[#fbbf24]/12" : "bg-card text-foreground/85 hover:bg-muted",
        className,
      )}
    >
      <TriangleAlert aria-hidden className="size-3.5 text-[#b45309] dark:text-[#fbbf24]" strokeWidth={2.4} />
      <Trans>Failed</Trans>
      <span className="font-mono tabular-nums text-muted-foreground">{count}</span>
    </button>
  )
}
