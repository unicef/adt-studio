import type { ReactNode } from "react"
import { ArrowRight, Check } from "lucide-react"
import { cn } from "@/lib/utils"

 
const ROW = "@container/status flex h-[52px] min-w-0 items-center gap-3 rounded-xl border bg-card px-3.5"
 
export const SETUP_QUIET =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"

export interface SetupPrimary {
  label: ReactNode
  onClick: () => void
  disabled?: boolean
  /** Every label this button can show: its box is as wide as the longest, so a label change never moves it. */
  labels: readonly ReactNode[]
}

/**
 * Extract / Sectioning status row content under lab `setupux` (extract-sectioning design §2.3): an amber count dot
 * with the open checks, or a green tick, the stage's fact, one hint, quiet actions and the primary button. The
 * running meter and the outcome come first (the results frame's status row decides that).
 */
export function SetupStatusRow({
  tone,
  count,
  fact,
  hint,
  quiet,
  primary,
  hex,
  badge,
}: {
  /** amber: checks open (or changed since the Storyboard); done: nothing to check. */
  tone: "amber" | "done"
  /** The number in the amber dot. */
  count?: number
  fact: ReactNode
  hint?: ReactNode
  quiet?: ReactNode
  primary?: SetupPrimary | null
  hex: string
  /** Replaces the dot / tick (the Setup guide's step number). */
  badge?: ReactNode
}) {
  return (
    <div role="status" data-setup-status="" className={ROW}>
      {badge ? (
        badge
      ) : tone === "amber" ? (
        <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-[#f59e0b] font-mono text-[11px] font-bold text-white dark:bg-[#fbbf24] dark:text-[#1b1b20]">
          {count ?? "!"}
        </span>
      ) : (
        <Check aria-hidden className="size-4 shrink-0" style={{ color: hex }} strokeWidth={2.8} />
      )}
      <span className="shrink-0 text-[13px] font-semibold whitespace-nowrap text-foreground">{fact}</span>
      {hint ? <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground @max-[620px]/status:hidden">{hint}</span> : <span className="flex-1" />}
      {hint && <span className="hidden flex-1 @max-[620px]/status:block" />}
      {quiet}
      {primary && (
        <button
          type="button"
          data-setup-primary=""
          onClick={primary.onClick}
          disabled={primary.disabled}
          style={{ background: hex }}
          className={cn(
            "inline-grid h-8 shrink-0 items-center rounded-md px-3 text-[12.5px] font-semibold text-white transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-50",
          )}
        >
          {/* Every label in one grid cell: the button keeps the width of the longest one (design §2.9). */}
          {primary.labels.map((label, index) => (
            <span key={index} aria-hidden className="invisible col-start-1 row-start-1 inline-flex items-center gap-1.5 whitespace-nowrap">
              {label}
              <ArrowRight className="size-3.5" />
            </span>
          ))}
          <span className="col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 whitespace-nowrap">
            {primary.label}
            <ArrowRight aria-hidden className="size-3.5" />
          </span>
        </button>
      )}
    </div>
  )
}
