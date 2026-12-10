import { cn } from "@/lib/utils"

/**
 * A count that changes in place (filter chips, "2 to check"): the new number fades up from 2 px, so a change is
 * seen without anything moving around it. Keyed by the value, so it plays only when the number changes.
 */
export function Count({ value, className }: { value: number | string; className?: string }) {
  return (
    <span key={value} className={cn("inline-block tabular-nums motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-0.5 motion-safe:duration-200 motion-safe:ease-out", className)}>
      {value}
    </span>
  )
}
