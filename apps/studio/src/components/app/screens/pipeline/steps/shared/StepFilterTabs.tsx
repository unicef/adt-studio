import type { KeyboardEvent, ReactNode } from "react"
import { Eye } from "lucide-react"
import { cn } from "@/lib/utils"

export interface StepFilterOption<T extends string> {
  value: T
  label: ReactNode
  count?: number
  /** "attention": the amber "Needs a look" filter (eye + count, never colour alone). */
  tone?: "default" | "danger" | "attention"
  /** No pages match: the chip stays (its 0 visible) but cannot be picked, so it never leads to "No pages match". */
  disabled?: boolean
}

export interface StepFilterTabsProps<T extends string> {
  options: readonly StepFilterOption<T>[]
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  accent?: string
  className?: string
  /** "plain" (page-by-page screens): no tray; the picked tab is a bordered pill, the others plain text. */
  look?: "segmented" | "plain"
}

export function StepFilterTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  accent,
  className,
  look = "segmented",
}: StepFilterTabsProps<T>) {
  const plain = look === "plain"
  const values = options.map((option) => option.value)
  const focusIndex = Math.max(0, values.indexOf(value))
  const usable = (index: number) => !options[index]?.disabled || options[index]?.value === value
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0
    let target = event.key === "Home" ? 0 : event.key === "End" ? values.length - 1 : step ? (focusIndex + step + values.length) % values.length : -1
    if (target < 0) return
    // Arrow keys step over the chips that cannot be picked.
    const dir = step || (event.key === "End" ? -1 : 1)
    for (let tries = 0; tries < values.length && !usable(target); tries++) target = (target + dir + values.length) % values.length
    if (!usable(target)) return
    event.preventDefault()
    onChange(values[target])
    event.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")[target]?.focus()
  }
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn("inline-flex shrink-0 items-center", plain ? "gap-1" : "rounded-lg border bg-muted/40 p-0.5", className)}
    >
      {options.map((option, index) => {
        const active = option.value === value
        const danger = option.tone === "danger"
        const attention = option.tone === "attention"
        const off = !!option.disabled && !active
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={index === focusIndex ? 0 : -1}
            disabled={off}
            aria-disabled={off || undefined}
            onClick={() => onChange(option.value)}
            className={cn(
              plain ? "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px]" : "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium",
              "transition-[background-color,color,box-shadow] duration-200 motion-reduce:transition-none",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              "disabled:cursor-default disabled:opacity-45",
              active
                ? plain
                  ? "bg-card font-medium text-foreground ring-1 ring-border"
                  : "bg-card text-foreground shadow-sm ring-1 ring-border/60"
                : danger
                  ? "text-destructive/80 hover:text-destructive"
                  : attention
                    ? "text-foreground/85 enabled:hover:text-foreground"
                    : "text-muted-foreground enabled:hover:text-foreground",
            )}
          >
            {attention && <Eye aria-hidden className="size-3.5 text-[#b45309] dark:text-[#fbbf24]" strokeWidth={2.4} />}
            <span>{option.label}</span>
            {option.count !== undefined && (
              <span
                className={cn("font-mono text-[11px] tabular-nums", danger && "text-destructive", attention && "text-[#b45309] dark:text-[#fbbf24]")}
                style={active && accent && !danger ? { color: accent } : undefined}
              >
                {option.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
