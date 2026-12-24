import type { ReactNode } from "react"
import { CircleDashed, Eye, LoaderCircle, TriangleAlert } from "lucide-react"
import { cn } from "@/lib/utils"

export type MarkKind = "check" | "issue" | "missing" | "busy" | "failed"

/** What a page, a language or a text needs, in the step's own words ("2 to check", "1 not translated"). */
export interface PageMark {
  kind: MarkKind
  words: string
  /** The number alone, for the folded page list. */
  count?: number
}

const ICON = { check: Eye, issue: TriangleAlert, missing: CircleDashed, busy: LoaderCircle, failed: TriangleAlert } as const

/** An icon and its words: amber for something to check (a triangle when a check found something wrong), red for something that failed, grey for something missing or on its way. */
export function Mark({ kind, children, className }: { kind: MarkKind; children: ReactNode; className?: string }) {
  const Icon = ICON[kind]
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap", kind === "check" || kind === "issue" ? "text-[#a8530a] dark:text-amber-300" : kind === "failed" ? "text-destructive" : "text-muted-foreground", className)}>
      <Icon aria-hidden className={cn("size-3.5 shrink-0", kind === "busy" && "motion-safe:animate-spin")} />
      <span className="truncate tabular-nums">{children}</span>
    </span>
  )
}

 
/** The background of the selected page, text and list row; on it, grey and red text are a little darker, to stay at 4.5:1. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
export const SELECTED = "[--muted-foreground:oklch(0.5_0_0)] [--destructive:oklch(0.54_0.225_27.3)] dark:[--muted-foreground:oklch(0.72_0.03_250)] dark:[--destructive:oklch(0.68_0.19_25.5)] bg-[color-mix(in_oklab,var(--chrome-hex)_7%,var(--card))] dark:bg-[color-mix(in_oklab,var(--chrome-hex)_16%,var(--card))]"
/** Text in the step's colour, dark enough to read. */
export const STEP_INK = "text-[color:var(--step-ink)]"
const FOCUS = "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
/** A text action under a text ("Translate again", "Keep as is"). */
export const ACTION = cn("rounded text-[13px] font-semibold whitespace-nowrap underline-offset-4 hover:underline disabled:pointer-events-none disabled:opacity-45", FOCUS)
export const FILLED = cn("inline-flex h-8 items-center rounded-lg bg-[color:var(--step-ink-on-paper)] px-3.5 text-[13px] font-semibold text-white hover:opacity-90 disabled:pointer-events-none disabled:opacity-50", FOCUS)
 
