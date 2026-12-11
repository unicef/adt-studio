import { cn } from "@/lib/utils"
import { useChangedSinceMount } from "./useChangedSinceMount"

/**
 * A count that changes in place (filter chips, "2 to check"): the new number fades up from 2 px, so a change is
 * seen without anything moving around it. Keyed by the value, so it plays only when the number changes, and never
 * when the count first appears (a stage change draws it already settled).
 */
export function Count({ value, className }: { value: number | string; className?: string }) {
  const changed = useChangedSinceMount(value)
  return (
    <span
      key={value}
      className={cn(
        "inline-block tabular-nums",
        changed && "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-0.5 motion-safe:duration-200 motion-safe:ease-out",
        className,
      )}
    >
      {value}
    </span>
  )
}
