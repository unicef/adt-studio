import type { ReactNode } from "react"
import { X } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { PageJumpInput } from "../list/PageJumpInput"

/**
 * Toolbar row (40 px): left = scope switch + filter tabs; right = sort / type menus, Go to page, count. Not
 * sticky (nothing scrolls under it). The page view holds the inspector tabs and the `4 of 11` pager here.
 */
export function ResultsToolbar({ left, right }: { left?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex h-10 min-w-0 items-center gap-3">
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">{left}</div>
      <span className="flex-1" />
      <div className="flex shrink-0 items-center gap-2">{right}</div>
    </div>
  )
}

export function ToolbarCount({ children }: { children: ReactNode }) {
  return <span className="shrink-0 font-mono text-[11px] whitespace-nowrap text-muted-foreground tabular-nums">{children}</span>
}

/** Go to page; in row stages a jump sets a page scope and the same slot shows `Page 4 ✕`. */
export function GoToPage<P extends { pageId: string; pageNumber: number }>({
  pages,
  onJump,
  scope,
  onClearScope,
}: {
  pages: readonly P[]
  onJump: (page: P) => void
  scope?: { pageNumber: number } | null
  onClearScope?: () => void
}) {
  const { t } = useLingui()
  if (scope)
    return (
      <span className="flex h-8 w-[118px] shrink-0 items-center justify-between gap-1 rounded-lg border bg-card pr-1 pl-2.5 text-[12px] font-semibold text-foreground">
        <Trans>Page {scope.pageNumber}</Trans>
        <button
          type="button"
          onClick={onClearScope}
          aria-label={t`Show every page`}
          className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      </span>
    )
  return <PageJumpInput pages={pages} onJump={onJump} className={cn("w-[118px] shrink-0")} />
}

/** Segmented scope switch (languages, Automatic / By hand) in the stage colour: up to four options. */
export function ScopeSwitch<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: ReadonlyArray<{ value: T; label: ReactNode; count?: number }>
  value: T
  onChange: (value: T) => void
  ariaLabel: string
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="inline-flex shrink-0 items-center rounded-lg border bg-muted/40 p-0.5">
      {options.map((option) => {
        const on = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              on ? "bg-[color:var(--chrome-hex)] text-white shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
            {option.count != null && <span className="min-w-[2ch] font-mono text-[11px] tabular-nums opacity-80">{option.count}</span>}
          </button>
        )
      })}
    </div>
  )
}
