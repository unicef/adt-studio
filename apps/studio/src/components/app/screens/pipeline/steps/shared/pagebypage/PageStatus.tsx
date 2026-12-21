import type { ReactNode } from "react"
import { PenLine, TriangleAlert } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import type { PageStatus } from "./pageStatusPriority"

export type { PageStatus }

/** The mark alone (decorative; the row's tooltip or `label` says what it means). */
export function PageStatusMark({ status, label, className }: { status: PageStatus; label?: string; className?: string }) {
  const a11y = label ? { role: "img" as const, "aria-label": label, title: label } : { "aria-hidden": true as const }
  switch (status) {
    case "failed":
      return (
        <span {...a11y} className={cn("grid size-4 place-items-center", className)}>
          <TriangleAlert className="size-3.5 fill-[#f59e0b] text-white dark:text-zinc-900" strokeWidth={2.5} />
        </span>
      )
    case "review":
    case "partial":
      return (
        <span {...a11y} className={cn("grid size-4 place-items-center", className)}>
          <span className="size-2 rounded-full bg-[#f59e0b]" />
        </span>
      )
    case "now":
      return (
        <span {...a11y} className={cn("grid size-4 place-items-center", className)}>
          <span className="size-3 rounded-full border-2 border-muted-foreground/25 border-t-[color:var(--chrome-hex)] motion-safe:animate-spin" />
        </span>
      )
    case "waiting":
      return (
        <span {...a11y} className={cn("grid size-4 place-items-center", className)}>
          <span className="size-3 rounded-full border-[3px] border-muted-foreground/45" />
        </span>
      )
  }
}

/** A legend item for the page list's footer: a status mark and what it means. */
export function LegendMark({ status, children }: { status: PageStatus; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <PageStatusMark status={status} />
      {children}
    </span>
  )
}

/** The "Edited by you" legend item. */
export function LegendEdited() {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <PenLine aria-hidden className="size-3 text-[color:var(--chrome-hex)]" />
      <Trans>Edited by you</Trans>
    </span>
  )
}
