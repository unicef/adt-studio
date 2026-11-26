import type { ReactNode } from "react"
import { Sparkles } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"

const PILL = "inline-flex items-center gap-[0.35em] whitespace-nowrap rounded-full px-[0.6em] py-[0.25em] text-[max(10.5px,0.78em)] font-semibold tracking-[0.02em]"

/** Solid "Now" pill: the real thing, as it is today. */
export function NowTag({ children }: { children?: ReactNode }) {
  return <span className={cn(PILL, "bg-foreground text-background")}>{children ?? <Trans>Now</Trans>}</span>
}

/** Stage-coloured "✦ Example" pill: anything that shows future output. */
export function ExampleTag({ children, icon }: { children?: ReactNode; icon?: ReactNode }) {
  return (
    <span className={cn(PILL, "nr-pill")}>
      {icon ?? <Sparkles className="size-[1.05em]" strokeWidth={2.2} />}
      {children ?? <Trans>Example</Trans>}
    </span>
  )
}

/** "p. 12" chip on top of a picture. */
export function PageChip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("rounded-[5px] bg-zinc-900/60 px-[0.45em] py-[0.15em] font-mono text-[max(10px,0.72em)] font-medium tabular-nums text-white backdrop-blur-sm", className)}>
      {children}
    </span>
  )
}

/** Small chip on a card (not on a picture). */
export function Chip({ children, dashed = false, className }: { children: ReactNode; dashed?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-[5px] px-[0.45em] py-[0.12em] font-mono text-[max(10px,0.72em)] font-medium",
        dashed ? "nr-dashed text-foreground/75" : "bg-foreground/10 text-foreground/80",
        className,
      )}
    >
      {children}
    </span>
  )
}
