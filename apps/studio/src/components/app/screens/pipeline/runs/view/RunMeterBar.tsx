import { cn } from "@/lib/utils"

const SEGMENT_MAX = 12

/**
 * The bar of the run meter: one segment per item when there are 12 or fewer (filled = the count, not
 * specific items), a continuous bar above that, a moving sweep when the step has no count (a still
 * hatched track under reduced motion), and an empty dashed track while queued. Fixed height either way.
 */
export function RunMeterBar({
  done,
  total,
  queued = false,
  frozen = false,
  complete = false,
  className,
}: {
  done?: number
  total?: number
  queued?: boolean
  /** Stopping: the bar holds still. */
  frozen?: boolean
  /** Finished: a full bar. */
  complete?: boolean
  className?: string
}) {
  const track = "relative h-1.5 w-full overflow-hidden rounded-full"
  if (queued)
    return <div aria-hidden className={cn(track, "border border-dashed border-muted-foreground/40 bg-transparent", className)} />
  if (complete) return <div aria-hidden className={cn(track, "bg-[color:var(--run-hex)]", className)} />
  if (total == null || total <= 0)
    return (
      <div aria-hidden className={cn(track, "bg-muted", className)}>
        <span
          className={cn(
            "absolute inset-y-0 left-0 w-2/5 rounded-full bg-[color:var(--run-hex)] motion-reduce:hidden",
            !frozen && "animate-indeterminate",
          )}
        />
        <span className="absolute inset-0 hidden bg-[repeating-linear-gradient(-45deg,var(--run-hex)_0_4px,transparent_4px_8px)] opacity-40 motion-reduce:block" />
      </div>
    )
  const value = Math.min(total, Math.max(0, done ?? 0))
  if (total <= SEGMENT_MAX)
    return (
      <div aria-hidden className={cn("flex h-1.5 w-full gap-1", className)}>
        {Array.from({ length: total }, (_, index) => (
          <span
            key={index}
            className={cn(
              "h-full flex-1 rounded-full transition-colors duration-500 ease-out motion-reduce:transition-none",
              index < value ? "bg-[color:var(--run-hex)]" : "bg-muted",
            )}
          />
        ))}
      </div>
    )
  return (
    <div aria-hidden className={cn(track, "bg-muted", className)}>
      <span
        className="absolute inset-y-0 left-0 w-full origin-left rounded-full bg-[color:var(--run-hex)] transition-transform duration-500 ease-out motion-reduce:transition-none"
        style={{ transform: `scaleX(${value / total})` }}
      />
    </div>
  )
}
