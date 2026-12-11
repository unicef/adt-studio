import type { ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { formatChipCount, useHeaderFold } from "./headerFold"

export interface FilterChip<T extends string> {
  value: T
  label: ReactNode
  /** Undefined while the counts load (the chip shows a placeholder). */
  count: number | undefined
  /** "attention": a failed subset (amber count). */
  tone?: "default" | "attention"
}

export interface FilterChipsProps<T extends string> {
  options: readonly FilterChip<T>[]
  /** The active chip; null shows everything (there is no "All" chip). */
  value: T | null
  onChange: (value: T | null) => void
  ariaLabel: string
}

/** The chips that show: never one with a 0 count, except the active one (so it can be turned off). */
export function visibleChips<T extends string>({ options, value }: Pick<FilterChipsProps<T>, "options" | "value">): FilterChip<T>[] {
  return options.filter((option) => option.value === value || option.count === undefined || option.count > 0)
}

/**
 * The page-by-page filter chips (results figma round 9): only the subsets that need attention, each with its
 * count. At most one is active (dark border, medium label); clicking it again shows everything.
 */
export function FilterChips<T extends string>({ options, value, onChange, ariaLabel }: FilterChipsProps<T>) {
  const { i18n } = useLingui()
  const fold = useHeaderFold()
  const shown = visibleChips({ options, value })
  if (shown.length === 0) return null
  return (
    <div role="group" aria-label={ariaLabel} className="flex min-w-0 items-center gap-1.5">
      {shown.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(active ? null : option.value)}
            className={cn(
              "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border bg-card px-2.5 text-[13px] whitespace-nowrap text-foreground",
              "transition-[border-color,background-color] duration-150 motion-reduce:transition-none",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              active ? "border-foreground font-medium" : "hover:bg-muted",
            )}
          >
            <span>{option.label}</span>
            {option.count === undefined ? (
              <span aria-hidden className="h-2.5 w-4 rounded bg-muted-foreground/20" />
            ) : (
              <span className={cn("tabular-nums", option.tone === "attention" ? "text-[#b45309] dark:text-[#fbbf24]" : "text-muted-foreground")}>{formatChipCount(option.count, i18n.locale, fold)}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
