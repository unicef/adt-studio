import type { ReactNode } from "react"
import { Eye } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { cn } from "@/lib/utils"
import { Count } from "./Count"

export interface FilterChip<F extends string> {
  value: F
  label: ReactNode
  /** null: not known yet; the badge keeps its width with no number in it. */
  count?: number | null
  /** "attention": the amber "Needs a look" filter (eye + count, never colour alone). */
  tone?: "default" | "danger" | "attention"
  /** Always shows the eye (the "Needs a look" chip), muted unless the tone is "attention", so its width never changes. */
  eye?: boolean
  /** No pages match: the chip stays (its 0 visible) but cannot be picked, so it never leads to "No pages match". */
  disabled?: boolean
}

/**
 * Old grid+ filter chips (Extract, Sectioning): a single-pick toggle group in a muted track, each chip with its
 * count. Picking the chip that is already on keeps it on (there is always one filter).
 */
export function FilterChips<F extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  accent,
  className,
}: {
  options: readonly FilterChip<F>[]
  value: F
  onChange: (value: F) => void
  ariaLabel: string
  /** The picked chip's count takes the stage colour. */
  accent?: string
  className?: string
}) {
  return (
    <ToggleGroup
      type="single"
      variant="chip"
      size="xs"
      value={value}
      onValueChange={(next) => next && onChange(next as F)}
      aria-label={ariaLabel}
      className={cn("h-9 shrink-0 gap-0.5 rounded-[10px] border bg-muted/40 p-[3px]", className)}
    >
      {options.map((option) => {
        const on = option.value === value
        const attention = option.tone === "attention"
        const danger = option.tone === "danger"
        return (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            disabled={!!option.disabled && !on}
            className={cn("px-2.5 text-[12px] font-medium whitespace-nowrap @max-[960px]/oldbar:gap-1 @max-[960px]/oldbar:px-2", danger && !on && "text-destructive/80 hover:text-destructive", attention && !on && "text-foreground/85")}
            data-filter-chip={option.value}
          >
            {(attention || option.eye) && (
              <Eye aria-hidden className={cn("size-3.5", attention ? "text-[#b45309] dark:text-[#fbbf24]" : "text-muted-foreground/60")} strokeWidth={2.4} />
            )}
            <span>{option.label}</span>
            {option.count !== undefined && (
              <Badge asChild variant="count">
                <span
                  className={cn(danger ? "text-destructive" : attention ? "text-[#b45309] dark:text-[#fbbf24]" : !on && "text-muted-foreground")}
                  style={on && accent && !danger && !attention ? { color: accent } : undefined}
                >
                  {option.count === null ? <span className="invisible inline-block tabular-nums">0</span> : <Count value={option.count} />}
                </span>
              </Badge>
            )}
          </ToggleGroupItem>
        )
      })}
    </ToggleGroup>
  )
}
