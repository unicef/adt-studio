import { useState, type ReactNode } from "react"
import { Check, ChevronDown } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { FOLD, useHeaderFold } from "../../shared/pagebypage/headerFold"

export interface MenuOption<T extends string> {
  value: T
  label: ReactNode
  count?: number
  /** What the page-by-page picker shows once the header folds that far ("PT-BR"). */
  short?: string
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
  look = "toolbar",
  heading,
  icon,
}: {
  /** Shown before the selected option ("Type: Text"). */
  label?: ReactNode
  options: readonly MenuOption<T>[]
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  /** The scope look: stage colour for the chosen option. */
  tinted?: boolean
  /** "picker": the page-by-page header's quiet 28 px select (results figma round 9). */
  look?: "toolbar" | "picker"
  /** A quiet line at the top of the menu ("From Portuguese (Brazil)"). */
  heading?: ReactNode
  /** An icon before the picked option. */
  icon?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const fold = useHeaderFold()
  const short = look === "picker" && fold >= FOLD.picker
  const current = options.find((option) => option.value === value) ?? options[0]
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={cn(
            look === "picker"
              ? "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border bg-card pr-2 pl-2.5 text-[13px] font-medium whitespace-nowrap text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              : "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            look !== "picker" && (tinted ? "border-transparent bg-[color:var(--chrome-hex)] text-white" : "bg-card text-foreground hover:bg-muted"),
          )}
        >
          {icon}
          {label && !short && <span className={cn(tinted ? "text-white/80" : "text-muted-foreground")}>{label}</span>}
          <span className="max-w-[14em] truncate">{short && current?.short ? current.short : current?.label}</span>
          {current?.count != null && <span className="font-mono text-[11px] tabular-nums opacity-80">{current.count}</span>}
          <ChevronDown aria-hidden className={cn(look === "picker" ? "size-3.5 text-muted-foreground" : "size-3.5 opacity-70")} />
        </button>
      </PopoverTrigger>
      <PopoverContent align={look === "picker" ? "start" : "end"} sideOffset={6} className="w-56 p-1">
        {heading && <p className="px-2 pt-1.5 pb-1 text-[12px] text-muted-foreground">{heading}</p>}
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
