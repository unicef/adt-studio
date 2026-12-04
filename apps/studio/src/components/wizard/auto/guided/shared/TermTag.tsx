import type { ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import type { SetupSettingId } from "@adt/types"
import { cn } from "@/lib/utils"
import { SETTING_TERM } from "../../engine/words"

/** The industry term for a setting's value ("Spread", "Fixed layout"), or undefined when it has none. */
export function useTerm(): (id: SetupSettingId, value: unknown) => string | undefined {
  const { i18n } = useLingui()
  return (id, value) => {
    const term = SETTING_TERM[id]?.[String(value)]
    return term ? i18n._(term) : undefined
  }
}

/** The industry term as a quiet tag beside a plain name, so publishers recognise the feature. */
export function TermTag({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex w-fit shrink-0 items-center whitespace-nowrap rounded-md border border-border bg-[var(--lc-stage,var(--muted))] px-1.5 py-px text-[11.5px] font-medium leading-[18px] text-muted-foreground", className)}>{children}</span>
}

/**
 * The industry term as a label on a card's picture (its corner), so it reads as part of the card:
 * "FIXED LAYOUT" on the layout, "SPREAD" on the page grouping. `size`: small on compact cards.
 */
export function TermLabel({ children, size = "md", className }: { children: ReactNode; size?: "sm" | "md"; className?: string }) {
  return (
    <span className={cn("pointer-events-none absolute z-10 whitespace-nowrap rounded-md bg-card/95 font-semibold uppercase tracking-[0.05em] text-[var(--lc-accent-text)] shadow-sm ring-1 ring-brand-200 dark:ring-brand-500/30", size === "sm" ? "bottom-1 left-1 px-1 py-px text-[9.5px]" : "bottom-3 left-3 px-2 py-0.5 text-[11.5px]", className)}>
      {children}
    </span>
  )
}
