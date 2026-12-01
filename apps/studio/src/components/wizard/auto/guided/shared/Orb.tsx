import type { CSSProperties } from "react"
import { cn } from "@/lib/utils"
import "./orb.css"

export type OrbMood = "idle" | "talking" | "thinking" | "bright"

/**
 * Serious mode's assistant: a calm orb of soft light (CSS only, orb.css). It breathes when idle,
 * pulses while it talks or thinks, and brightens once (`bright`) when the book is set up. Fills a
 * `size` box (or the box's `--orb` set by the parent), so it takes the wizard's place exactly.
 * Decoration only; static with reduced motion, or `still`.
 */
export function Orb({ mood = "idle", size, still, className }: { mood?: OrbMood; size?: number; still?: boolean; className?: string }) {
  return (
    <span aria-hidden data-mood={mood} data-still={still || undefined} className={cn("gd-orb", className)} style={size ? ({ "--orb": `${size}px` } as CSSProperties) : undefined}>
      <span className="gd-orb-halo" />
      <span className="gd-orb-ring" />
      <span className="gd-orb-core" />
    </span>
  )
}
