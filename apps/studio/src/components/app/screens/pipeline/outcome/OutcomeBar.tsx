import { cn } from "@/lib/utils"
import type { OutcomeKind } from "./outcome"

const SEGMENT_MAX = 40
const HATCH = "bg-[repeating-linear-gradient(-45deg,#d97706_0_3px,transparent_3px_6px)] dark:bg-[repeating-linear-gradient(-45deg,#fbbf24_0_3px,transparent_3px_6px)]"

/**
 * The frozen bar of an outcome (design §2.2): finished pages in the stage colour, failed pages amber with
 * a diagonal hatch (pattern, not only colour), not reached in muted. Segments only when the counts are
 * really known (gap 2); otherwise a plain track. Nothing-found: a full bar at 45%.
 */
export function OutcomeBar({ kind, done, failed = 0, total, className }: { kind: OutcomeKind; done?: number; failed?: number; total?: number; className?: string }) {
  const track = "h-1.5 w-full rounded-full"
  if (kind === "nothing") return <div aria-hidden className={cn(track, "bg-[color:var(--run-hex)] opacity-45", className)} />
  if (total == null || total <= 0 || done == null) return <div aria-hidden className={cn(track, "bg-muted", className)} />
  const doneN = Math.min(total, Math.max(0, done))
  const failedN = Math.min(total - doneN, Math.max(0, failed))
  if (total <= SEGMENT_MAX)
    return (
      <div aria-hidden className={cn("flex h-1.5 w-full gap-[3px]", className)}>
        {Array.from({ length: total }, (_, index) => (
          <span
            key={index}
            className={cn(
              "h-full flex-1 rounded-full transition-colors duration-300 motion-reduce:transition-none",
              index < doneN ? "bg-[color:var(--run-hex)]" : index < doneN + failedN ? cn("border border-[#d97706] dark:border-[#fbbf24]", HATCH) : "bg-muted",
            )}
          />
        ))}
      </div>
    )
  return (
    <div aria-hidden className={cn(track, "flex overflow-hidden bg-muted", className)}>
      <span className="h-full bg-[color:var(--run-hex)]" style={{ width: `${(doneN / total) * 100}%` }} />
      <span className={cn("h-full", HATCH)} style={{ width: `${(failedN / total) * 100}%` }} />
    </div>
  )
}
