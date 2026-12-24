import { useState, type KeyboardEvent, type ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { FOLD, useHeaderFold } from "../pagebypage/headerFold"
import { Mark, type PageMark } from "./marks"

export interface Choice<T extends string> {
  value: T
  name: string
  /** What the button shows once the header is narrow ("PT-BR"). */
  short?: string
  /** What it still needs, under its name. */
  marks?: readonly PageMark[]
  /** Under its name when it needs nothing ("All translated"). */
  settled?: string
  /** A quiet line of its own ("gpt-4o-mini-tts · alloy"). */
  detail?: string
  /** How many there are of it, at the end of its line. */
  count?: string
}

/** The arrows, Home and End move between the choices, as in any list to pick from. */
function onListKey(event: KeyboardEvent<HTMLElement>) {
  const options = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=option]")]
  const at = options.indexOf(document.activeElement as HTMLElement)
  const to = { ArrowDown: Math.min(at + 1, options.length - 1), ArrowUp: Math.max(at - 1, 0), Home: 0, End: options.length - 1 }[event.key]
  if (to === undefined) return
  event.preventDefault()
  options[to]?.focus()
}

/** The language (or voice) being checked; the menu says under each one what it still needs. */
export function ChoicePicker<T extends string>({ choices, value, heading, ariaLabel, onChange, triggerClassName }: { choices: readonly Choice<T>[]; value: T; heading?: ReactNode; ariaLabel: string; onChange: (value: T) => void; /** In a row's own buttons instead of the header. */ triggerClassName?: string }) {
  const [open, setOpen] = useState(false)
  const narrow = useHeaderFold() >= FOLD.picker
  const current = choices.find((choice) => choice.value === value)
  const tabStop = current?.value ?? choices[0]?.value
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={triggerClassName ?? "inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-lg bg-muted pr-2.5 pl-3 text-[13.5px] font-semibold whitespace-nowrap text-foreground transition-colors hover:bg-muted-foreground/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"}
        >
          <span className="max-w-[14em] truncate">{(narrow && current?.short) || current?.name}</span>
          <ChevronDown aria-hidden className="size-4 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className="w-[310px] rounded-xl p-1.5">
        {heading && <p className="px-2.5 pt-1 pb-1.5 text-[12.5px] text-muted-foreground">{heading}</p>}
        <div role="listbox" aria-label={ariaLabel} onKeyDown={onListKey} className="flex max-h-[55vh] flex-col overflow-y-auto">
          {choices.map((choice) => (
            <button
              key={choice.value}
              type="button"
              role="option"
              aria-selected={choice.value === value}
              tabIndex={choice.value === tabStop ? 0 : -1}
              onClick={() => {
                onChange(choice.value)
                setOpen(false)
              }}
              className={cn(
                "flex min-h-10 flex-col justify-center gap-0.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
                choice.value === value && "bg-muted",
              )}
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="truncate text-[14px] text-foreground">{choice.name}</span>
                {choice.count !== undefined && <span className="text-[13px] text-muted-foreground tabular-nums">{choice.count}</span>}
              </span>
              {choice.detail && <span className="truncate text-[12.5px] text-muted-foreground">{choice.detail}</span>}
              {(choice.marks || choice.settled) && (
                <span className="flex flex-wrap gap-x-3 text-[13px]">
                  {choice.marks?.map((mark) => (
                    <Mark key={mark.kind} kind={mark.kind}>
                      {mark.words}
                    </Mark>
                  ))}
                  {!choice.marks?.length && choice.settled && <span className="text-muted-foreground">{choice.settled}</span>}
                </span>
              )}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
