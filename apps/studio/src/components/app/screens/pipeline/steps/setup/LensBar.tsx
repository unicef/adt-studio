import { useRef, type KeyboardEvent, type ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { Check } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"

export interface Lens<K extends string> {
  key: K
  icon: LucideIcon
  name: string
  /** This book's number(s): "11", "11 kept · 49 left out". Dropped under 1100 px of row. */
  number?: ReactNode
  /** `fine`: green tick · a number: n to check · `checking`: the count is not known yet · null: no mark. */
  mark: "fine" | "checking" | number | null
  /** The lens's full name for screen readers ("Pictures, 11 kept, 49 left out, 2 to check"). */
  ariaLabel: string
}

/**
 * The stage's lenses (extract-sectioning design §3.1): one tab per thing the stage did to this book, each with this
 * book's number and a green tick or an amber "n to check". A `tablist` (arrows, Home / End). Under 1100 px of row the
 * numbers drop and the pill becomes the bare count; the name and the mark always stay.
 */
export function LensBar<K extends string>({ lenses, value, onChange, label, panelId }: { lenses: readonly Lens<K>[]; value: K; onChange: (key: K) => void; label: string; panelId?: string }) {
  const { t } = useLingui()
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = lenses.findIndex((lens) => lens.key === value)
    const next =
      event.key === "ArrowRight" ? (index + 1) % lenses.length : event.key === "ArrowLeft" ? (index - 1 + lenses.length) % lenses.length : event.key === "Home" ? 0 : event.key === "End" ? lenses.length - 1 : -1
    if (next < 0) return
    event.preventDefault()
    onChange(lenses[next].key)
    refs.current[next]?.focus()
  }
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className="flex h-10 min-w-0 items-center gap-1.5 overflow-hidden">
      {lenses.map((lens, index) => {
        const on = lens.key === value
        return (
          <button
            key={lens.key}
            ref={(node) => {
              refs.current[index] = node
            }}
            type="button"
            role="tab"
            id={`lens-${lens.key}`}
            aria-selected={on}
            aria-controls={panelId}
            aria-label={lens.ariaLabel}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(lens.key)}
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-semibold whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              on
                ? "border-[color-mix(in_oklab,var(--chrome-hex)_55%,transparent)] bg-[color-mix(in_oklab,var(--chrome-hex)_10%,var(--card))] text-foreground"
                : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <lens.icon aria-hidden className="size-3.5 shrink-0" />
            <span aria-hidden>{lens.name}</span>
            {lens.number != null && <span aria-hidden className="font-mono text-[11px] font-normal text-muted-foreground tabular-nums max-[1150px]:hidden">{lens.number}</span>}
            {lens.mark === "fine" ? (
              <Check aria-hidden className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={2.8} />
            ) : lens.mark === "checking" ? (
              <span aria-hidden className="rounded-full bg-muted px-1.5 font-mono text-[10.5px] font-normal text-muted-foreground">
                <Trans>checking…</Trans>
              </span>
            ) : typeof lens.mark === "number" && lens.mark > 0 ? (
              <span aria-hidden className="rounded-full bg-[#f59e0b]/16 px-1.5 text-[11px] font-semibold text-[#b45309] dark:text-[#fbbf24]">
                <span className="max-[1150px]:hidden">{t`${plural(lens.mark, { one: "# to check", other: "# to check" })}`}</span>
                <span className="hidden font-mono max-[1150px]:inline">{lens.mark}</span>
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
