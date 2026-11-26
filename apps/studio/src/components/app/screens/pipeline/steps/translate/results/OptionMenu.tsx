import { useState, type ReactNode } from "react"
import { Check, ChevronDown } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

export interface MenuOption<T extends string> {
  value: T
  label: ReactNode
  count?: number
}

/**
 * A single-choice menu of the results toolbar (results design §2.2): the second filter dimension (Type,
 * Voice) and a scope with more than four options. One button of the toolbar's height; never a second row
 * of tabs.
 */
export function OptionMenu<T extends string>({
  label,
  options,
  value,
  onChange,
  ariaLabel,
  tinted = false,
}: {
  /** Shown before the selected option ("Type: Text"). */
  label?: ReactNode
  options: readonly MenuOption<T>[]
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  /** The scope look: stage colour for the chosen option. */
  tinted?: boolean
}) {
  const [open, setOpen] = useState(false)
  const current = options.find((option) => option.value === value) ?? options[0]
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={cn(
            "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            tinted ? "border-transparent bg-[color:var(--chrome-hex)] text-white" : "bg-card text-foreground hover:bg-muted",
          )}
        >
          {label && <span className={cn(tinted ? "text-white/80" : "text-muted-foreground")}>{label}</span>}
          <span className="max-w-[14em] truncate">{current?.label}</span>
          {current?.count != null && <span className="font-mono text-[11px] tabular-nums opacity-80">{current.count}</span>}
          <ChevronDown aria-hidden className="size-3.5 opacity-70" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-56 p-1">
        <div role="listbox" aria-label={ariaLabel} className="flex max-h-[50vh] flex-col overflow-y-auto">
          {options.map((option) => {
            const on = option.value === value
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={on}
                onClick={() => {
                  onChange(option.value)
                  setOpen(false)
                }}
                className="flex h-8 items-center gap-2 rounded-md px-2 text-left text-[12.5px] text-foreground hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              >
                <Check aria-hidden className={cn("size-3.5 shrink-0", on ? "opacity-100" : "opacity-0")} />
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {option.count != null && <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{option.count}</span>}
              </button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
