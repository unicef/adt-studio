import type { ReactNode } from "react"
import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { SELECTED_ITEM } from "./ResultsFrame"

/** The state dot (8 px), only when there is something to say (results design §2.3). */
export type ItemDot = "edited" | "attention" | "missing" | null

export function StateDot({ dot }: { dot: ItemDot }) {
  if (!dot) return null
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        dot === "edited" && "bg-[color:var(--chrome-hex)]",
        dot === "attention" && "bg-[#d97706] dark:bg-[#fbbf24]",
        dot === "missing" && "border-[1.5px] border-muted-foreground/70",
      )}
    />
  )
}

const SURFACE = "border bg-card transition-[border-color] duration-100 hover:border-foreground/20 motion-reduce:transition-none"
const LEFT_OUT = "border-dashed bg-transparent"
const BAR = "rounded bg-muted-foreground/20 dark:bg-muted-foreground/25 motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]"

export function LeftOutTag() {
  return (
    <span className="rounded-full border border-dashed px-1.5 py-px text-[0.75em] font-medium text-muted-foreground">
      <Trans>Left out of the book</Trans>
    </span>
  )
}

/** Row geometry: 3.7 em. */
export const ROW_EM = 3.7

/** A one-line row: name · one line of text · count · page chip · one icon action. */
export function RowItem({
  lead,
  text,
  meta,
  action,
  dot = null,
  selected = false,
  leftOut = false,
  skeleton = false,
}: {
  lead?: ReactNode
  text?: ReactNode
  meta?: ReactNode
  action?: ReactNode
  dot?: ItemDot
  selected?: boolean
  leftOut?: boolean
  skeleton?: boolean
}) {
  return (
    <div className={cn("flex size-full items-center gap-[0.75em] rounded-[10px] px-[0.85em]", SURFACE, leftOut && LEFT_OUT, selected && SELECTED_ITEM)}>
      {skeleton ? (
        <>
          <span className={cn(BAR, "h-[0.85em] w-[8.5em] shrink-0")} />
          <span className={cn(BAR, "h-[0.75em] w-[60%] opacity-70")} />
          <span className="flex-1" />
          <span className={cn(BAR, "h-[1.3em] w-[3em] rounded-full")} />
        </>
      ) : (
        <>
          <StateDot dot={dot} />
          <span className={cn("max-w-[40%] shrink-0 truncate font-semibold text-foreground", leftOut && "line-through decoration-foreground/60")}>{lead}</span>
          <span className={cn("min-w-0 flex-1 truncate text-muted-foreground", leftOut && "opacity-60")}>{text}</span>
          {meta && <span className="flex shrink-0 items-center gap-[0.5em] text-[0.85em] text-muted-foreground">{meta}</span>}
          {action}
        </>
      )}
    </div>
  )
}
