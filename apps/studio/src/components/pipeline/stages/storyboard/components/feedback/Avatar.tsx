import { initialOf } from "@/components/publication-feedback/lib/initial"
import { cn } from "@/lib/utils"

export function Avatar({ name, color, small = false, className }: { name: string; color: string; small?: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: color }}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full rounded-bl-none font-bold text-white",
        small ? "mt-0.5 size-5 text-[10px]" : "size-7 text-xs",
        className,
      )}
    >
      {initialOf(name)}
    </span>
  )
}
