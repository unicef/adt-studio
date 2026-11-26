import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Bar } from "./Ghost"

/** The coloured count inside a headline. */
export function NrCount({ children }: { children: ReactNode }) {
  return <span className="nr-count">{children}</span>
}

/**
 * The concept's headline: count + what the stage does, and a sub-line. Its box is always two headline
 * lines plus the sub-line tall (`height`), so text wrapping or arriving never moves what is below.
 */
export function Headline({
  height,
  h1,
  sub,
  showSub,
  lines = 2,
  loading,
  headline,
  subline,
  aside,
}: {
  height: number
  h1: number
  sub: number
  showSub: boolean
  /** Lines the headline reserves (geometry: 2 under 900 px of content width, else 1). */
  lines?: 1 | 2
  loading: boolean
  headline: ReactNode
  subline?: ReactNode
  aside?: ReactNode
}) {
  return (
    <div className="flex shrink-0 items-start justify-between gap-6" style={{ height }}>
      <div className="min-w-0 flex-1">
        <p
          className={cn("font-semibold tracking-[-0.025em] text-balance text-foreground tabular-nums", lines === 1 ? "line-clamp-1" : "line-clamp-2")}
          style={{ fontSize: h1, lineHeight: 1.15, minHeight: `${lines * 1.15}em` }}
        >
          {loading ? (
            <span className="flex flex-col gap-[0.15em] pt-[0.1em]">
              <Bar width={60} className="h-[0.95em]" />
              {lines === 2 && <Bar width={35} className="h-[0.95em]" />}
            </span>
          ) : (
            headline
          )}
        </p>
        {showSub && (
          <p className="mt-[8px] truncate text-muted-foreground tabular-nums" style={{ fontSize: sub, lineHeight: 1.35 }}>
            {loading ? <Bar width={40} className="mt-[0.35em]" /> : subline}
          </p>
        )}
      </div>
      {aside}
    </div>
  )
}
