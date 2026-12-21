import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { PageStatusMark } from "../pagebypage/PageStatus"

const LINE = "h-1.5 rounded-full"

export interface WorkingPageCardProps {
  /** "Page 8", as on the finished card. */
  title: ReactNode
  /** What the run does to the page ("Reading…"), or "Waiting" while the run has not started. */
  work: ReactNode
  /** The run has started: the spinner turns, light passes over the picture and the border takes the step's colour. */
  working: boolean
  aspect: number
  /** The page's picture. */
  children?: ReactNode
}

/**
 * Old grid+: a page the run has not finished yet (board card 6). It has the finished card's size, picture and number,
 * and a spinner where the finished card has its counts. Every unfinished page looks the same: which pages the run is
 * on right now is not known (ledger B10).
 */
export function WorkingPageCard({ title, work, working, aspect, children }: WorkingPageCardProps) {
  return (
    <div
      data-working-card={working ? "working" : "waiting"}
      className={cn(
        "relative flex w-full flex-col overflow-hidden rounded-xl border bg-card text-left transition-colors duration-200",
        working && "border-[color-mix(in_srgb,var(--chrome-hex)_60%,transparent)]",
      )}
    >
      <div className="relative overflow-hidden border-b bg-muted" style={{ aspectRatio: aspect }}>
        {children}
        {working && (
          <div aria-hidden className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/50 to-transparent motion-safe:animate-shimmer dark:via-white/20" />
        )}
      </div>
      <div className="flex flex-col gap-0.5 px-2.5 py-2">
        <div className="flex h-[18px] min-w-0 items-center justify-between gap-2">
          <span className="shrink-0 text-[12px] font-medium">{title}</span>
          <span
            className={cn(
              "flex min-w-0 items-center gap-1 text-[11px] font-medium",
              working ? "text-[color-mix(in_oklab,var(--chrome-hex)_80%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_55%,white)]" : "text-muted-foreground",
            )}
          >
            <span className="truncate">{work}</span>
            <PageStatusMark status={working ? "now" : "waiting"} className="shrink-0" />
          </span>
        </div>
        <div aria-hidden className="flex min-h-[2lh] flex-col justify-center gap-2 text-[11px] leading-relaxed">
          {["w-11/12", "w-3/5"].map((width) => (
            <span key={width} className={cn(LINE, width, working ? "bg-[color-mix(in_srgb,var(--chrome-hex)_16%,transparent)]" : "bg-muted-foreground/10")} />
          ))}
        </div>
      </div>
    </div>
  )
}
