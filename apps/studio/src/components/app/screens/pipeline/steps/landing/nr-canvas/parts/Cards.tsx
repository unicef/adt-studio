import type { CSSProperties, ReactNode } from "react"
import { cn } from "@/lib/utils"
import type { NrCardContent } from "../model"
import { Bar } from "./Ghost"

const CARD = "relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[1em] bg-card shadow-[0_10px_30px_-16px_rgba(15,23,42,0.45)] ring-1 ring-black/5 dark:ring-white/10"

/** Height of a card foot that holds `lines` lines of foot text (padding included). */
export function footHeight(lines: number): string {
  // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS value, not UI text
  return `calc(${lines} * 1.45em + 1.6em)`
}

/**
 * One card of the hero pair. The body fills the card and the foot has a fixed height, so the card has
 * the same shape loading or loaded. `loading` swaps the body for a pulsing block and the foot for bars.
 */
export function HeroCard({
  tag,
  content,
  footLines,
  example = false,
  result = false,
  loading = false,
  className,
  style,
}: {
  tag: ReactNode
  content: NrCardContent | null
  footLines: number
  example?: boolean
  /** The real result replaced the example: solid stage outline, content fades in. */
  result?: boolean
  loading?: boolean
  className?: string
  style?: CSSProperties
}) {
  return (
    <div style={style} className={cn(CARD, example && !result && "nr-example", result && "ring-2 ring-[color:var(--nr-ink)]", className)}>
      <div key={result ? "result" : "example"} className={cn("relative min-h-0 flex-1", result && "animate-in fade-in duration-240 motion-reduce:animate-none")}>
        {loading || !content ? <div className="absolute inset-0 bg-muted motion-safe:animate-pulse" /> : content.body}
        <div className="pointer-events-none absolute top-[0.7em] left-[0.7em] z-10">{tag}</div>
      </div>
      {footLines > 0 && (
        <div className="flex shrink-0 flex-col justify-center gap-[0.45em] overflow-hidden border-t border-border/60 px-[1.1em] py-[0.8em] leading-[1.45]" style={{ height: footHeight(footLines) }}>
          {loading || !content ? Array.from({ length: footLines }, (_, index) => <Bar key={index} width={index === footLines - 1 ? 55 : 90} />) : content.foot}
        </div>
      )}
    </div>
  )
}

/** The plain card look, for tiles and inner sheets. */
export const NR_CARD = CARD
