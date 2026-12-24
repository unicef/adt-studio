import { useRef, useState, type KeyboardEvent } from "react"
import { useLingui } from "@lingui/react/macro"
import { AlertTriangle, Check, ChevronDown, MessageCircle, RefreshCw } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { AMBER_TEXT, RAIL_INK } from "./RailRow"
import type { RailFilterKey } from "./railModel"

export interface RailFilterOption {
  key: RailFilterKey
  label: string
  count: number
}

/**
 * The always-present filter line (left-rail design §2.3): the filter menu on the left (`All 21 ▾`), attention
 * chips on the right (failed, out of date) only while they have pages. Nothing moves when a filter is set.
 */
export function RailFilterLine({
  options: allOptions,
  value,
  onChange,
  narrow,
  loading,
  className,
}: {
  options: readonly RailFilterOption[]
  value: RailFilterKey
  onChange: (key: RailFilterKey) => void
  /** Under 300 px the second chip is icon + count, with its word as the name. */
  narrow: boolean
  loading?: boolean
  className?: string
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  // The pages with comments have their own switch beside the menu, with the number of comments on it.
  const comments = allOptions.find((option) => option.key === "comments" && (option.count > 0 || value === "comments"))
  const options = allOptions.filter((option) => option.key !== "comments")
  const current = options.find((option) => option.key === value) ?? options[0]
  const active = value !== "all" && value !== "comments"
  const chips = options.filter((option) => (option.key === "failed" || option.key === "stale") && option.count > 0 && option.key !== value)
  const items = useRef<(HTMLButtonElement | null)[]>([])

  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = items.current.filter((node): node is HTMLButtonElement => !!node && !node.disabled)
    const at = list.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      const next = event.key === "ArrowDown" ? (at + 1) % list.length : (at - 1 + list.length) % list.length
      list[next]?.focus()
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault()
      list[event.key === "Home" ? 0 : list.length - 1]?.focus()
    }
  }

  return (
    <div className={cn("flex h-7 min-w-0 items-center gap-1.5", className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={loading}
            aria-haspopup="menu"
            aria-label={t`Show pages: ${current?.label ?? ""}`}
            className={cn(
              "inline-flex h-6 min-w-0 shrink items-center gap-1 rounded-md px-1.5 text-[12px] font-semibold transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60",
              active ? RAIL_INK : "text-foreground",
            )}
          >
            <span className="truncate">{current?.label}</span>
            {!loading && <span className="font-mono text-[11px] font-normal tabular-nums opacity-75">{current?.count}</span>}
            <ChevronDown aria-hidden className="size-3 shrink-0 opacity-70" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={4}
          className="w-52 p-1"
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            requestAnimationFrame(() => items.current[Math.max(0, options.findIndex((option) => option.key === value))]?.focus())
          }}
        >
          <div role="menu" aria-label={t`Show pages`} onKeyDown={onMenuKey} className="flex flex-col">
            {options.map((option, index) => {
              const on = option.key === value
              return (
                <button
                  key={option.key}
                  ref={(node) => {
                    items.current[index] = node
                  }}
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  disabled={option.count === 0 && option.key !== "all"}
                  onClick={() => {
                    onChange(option.key)
                    setOpen(false)
                  }}
                  className="flex h-8 items-center gap-2 rounded-md px-2 text-left text-[12.5px] text-foreground hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:text-muted-foreground disabled:opacity-60"
                >
                  <Check aria-hidden className={cn("size-3.5 shrink-0", on ? "opacity-100" : "opacity-0")} />
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{option.count}</span>
                </button>
              )
            })}
          </div>
        </PopoverContent>
      </Popover>
      {comments && (
        <button
          type="button"
          aria-pressed={value === "comments"}
          aria-label={chips.length > 0 ? `${comments.label} ${comments.count}` : undefined}
          title={t`Only the pages with comments`}
          onClick={() => onChange(value === "comments" ? "all" : "comments")}
          className={cn(
            "inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            value === "comments" ? "bg-foreground text-background dark:text-neutral-900" : "border bg-card text-foreground hover:bg-muted",
          )}
        >
          <MessageCircle aria-hidden className="size-3" />
          {chips.length === 0 && <span>{comments.label}</span>}
          <span className="tabular-nums">{comments.count}</span>
        </button>
      )}
      <span className="flex-1" />
      {chips.map((chip, index) => {
        const Icon = chip.key === "failed" ? AlertTriangle : RefreshCw
        const short = narrow && (index > 0 || !!comments)
        return (
          <button
            key={chip.key}
            type="button"
            aria-pressed={false}
            aria-label={short ? `${chip.label} ${chip.count}` : undefined}
            title={short ? chip.label : undefined}
            onClick={() => onChange(chip.key)}
            className={cn(
              "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-[#f59e0b]/45 px-2 text-[11.5px] font-semibold transition-colors hover:bg-[#f59e0b]/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:border-[#fbbf24]/45",
              AMBER_TEXT,
            )}
          >
            <Icon aria-hidden className="size-3" strokeWidth={2.5} />
            {!short && <span className="truncate">{chip.label}</span>}
            <span className="font-mono tabular-nums">{chip.count}</span>
          </button>
        )
      })}
    </div>
  )
}
