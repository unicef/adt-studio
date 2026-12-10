import { forwardRef, type ReactNode } from "react"
import { cn } from "@/lib/utils"

export type DecisionTone = "open" | "kept" | "left"

const DECIDED = "border-emerald-500/60 bg-[color-mix(in_srgb,#ecfdf5_45%,var(--card))] dark:border-emerald-400/50 dark:bg-[color-mix(in_srgb,#052e1c_45%,var(--card))]"

/** Amber while it waits; green once it has a decision, either way (the page's ✓ in the strip says the same). */
const TONE: Record<DecisionTone, string> = {
  open: "border-[#f5c77a] bg-[color-mix(in_srgb,#fff7e8_45%,var(--card))] dark:border-[#7c5a1c] dark:bg-[color-mix(in_srgb,#3a2a0e_45%,var(--card))]",
  kept: DECIDED,
  left: DECIDED,
}

/**
 * The open decision's card (Extract's left-out picture, later Sectioning's part): amber while it waits, green once
 * decided. The colours cross-fade (200 ms) and the foot (buttons or the decided line) fades up in
 * place, so a decision and its Undo never jump.
 */
export const DecisionCard = forwardRef<
  HTMLElement,
  {
    tone: DecisionTone
    header: ReactNode
    children?: ReactNode
    /** Decide buttons while open, the decided line with Undo after. */
    foot: ReactNode
    className?: string
  } & Omit<React.HTMLAttributes<HTMLElement>, "children">
>(function DecisionCard({ tone, header, children, foot, className, ...rest }, ref) {
  return (
    <article
      ref={ref}
      className={cn("flex flex-col gap-2.5 rounded-xl border-[1.5px] p-3 transition-[background-color,border-color] duration-200 ease-out motion-reduce:transition-none", TONE[tone], className)}
      data-decision={tone}
      {...rest}
    >
      <header className="flex min-h-[22px] items-center gap-2">{header}</header>
      {children}
      <div key={tone === "open" ? "open" : "decided"} className="motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200 motion-safe:ease-out">
        {foot}
      </div>
    </article>
  )
})
