import type { ReactNode } from "react"
import { Check, TriangleAlert } from "lucide-react"
import { cn } from "@/lib/utils"

export type CheckBarTone = "open" | "tick" | "warn" | "done"

/**
 * The check bar's frame (Extract, later Sectioning): a fixed 56 px line at the foot of the side column, so deciding
 * never moves anything. The stage says what to show; a new state fades up in place (150 ms), the "all checked" tick
 * pops in once. `stateKey` names the state, so the motion plays only when it changes, not on every count.
 */
export function CheckBarShell({
  tone,
  stateKey,
  title,
  sub,
  actions,
  stacked = false,
  className,
}: {
  /** tick: this page is checked; done: every page is; warn: the page did not finish. */
  tone: CheckBarTone
  stateKey: string
  title: ReactNode
  sub?: ReactNode
  actions?: ReactNode
  /** A question whose answers don't fit beside it: the bar grows and the buttons go under the words. */
  stacked?: boolean
  className?: string
}) {
  const tick = tone === "tick" || tone === "done"
  return (
    <div className={cn("flex h-14 shrink-0 items-center gap-2.5 border-t bg-card px-4 max-[1179px]:px-3.5", stacked && "h-auto items-start py-3", className)} data-check-bar-state={tone === "done" ? "tick" : tone}>
      {tick && (
        <span
          key={tone}
          className={cn(
            "grid size-6 shrink-0 place-items-center rounded-full bg-emerald-600 text-white dark:bg-emerald-500",
            tone === "done" ? "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-90 motion-safe:duration-[240ms] motion-safe:ease-out" : "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-75 motion-safe:duration-200",
          )}
        >
          <Check className="size-3.5" aria-hidden strokeWidth={3} />
        </span>
      )}
      {tone === "warn" && (
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#f59e0b] text-white dark:bg-[#fbbf24] dark:text-black">
          <TriangleAlert className="size-3.5" aria-hidden />
        </span>
      )}
      <div key={stateKey} className={cn("flex min-w-0 flex-1 items-center gap-2.5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-200 motion-safe:ease-out", stacked && "flex-col items-stretch")}>
        <p className="min-w-0 flex-1 leading-4" aria-live="polite">
          <b className="block truncate text-[12.5px] font-semibold">{title}</b>
          {sub && (
            <small className={cn("block text-[11.5px] text-muted-foreground", !stacked && "truncate")} title={typeof sub === "string" ? sub : undefined}>
              {sub}
            </small>
          )}
        </p>
        <div className={cn("flex min-w-0 shrink items-center gap-1.5", stacked && "flex-wrap")}>{actions}</div>
      </div>
    </div>
  )
}
