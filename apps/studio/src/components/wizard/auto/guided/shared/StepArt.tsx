import { useId } from "react"
import { cn } from "@/lib/utils"

export type StepArtName = "step-read" | "step-check" | "step-create"

const PAGE = "fill-[var(--lc-bubble)] stroke-[var(--lc-line)]"
const LINE = "fill-foreground/15"
const SOFT = "fill-brand-100 dark:fill-brand-500/25"

/**
 * Serious mode's pictures for Upload's three steps (and the mode choice): plain, neutral drawings
 * (a page being read by the orb's light, a checklist, the finished book on a tablet and a phone)
 * instead of the wizard character. Inline SVG in the theme's colours, so they work light and dark.
 * Decoration only.
 */
export function StepArt({ name, className }: { name: StepArtName; className?: string }) {
  const raw = useId()
  const id = raw.replace(/[^a-zA-Z0-9_-]/g, "")
  return (
    <svg aria-hidden viewBox="0 0 200 150" className={cn("h-full w-full", className)} strokeWidth={1.5}>
      {name === "step-read" && (
        <>
          <defs>
            <radialGradient id={`${id}-orb`} cx="50%" cy="58%" r="55%">
              <stop offset="0%" className="[stop-color:var(--brand-200)] dark:[stop-color:var(--brand-900)]" />
              <stop offset="55%" className="[stop-color:var(--brand-400)] dark:[stop-color:var(--brand-600)]" />
              <stop offset="100%" className="[stop-color:var(--brand-600)]" />
            </radialGradient>
            <radialGradient id={`${id}-halo`}>
              <stop offset="0%" className="[stop-color:var(--brand-400)]" stopOpacity={0.45} />
              <stop offset="100%" className="[stop-color:var(--brand-400)]" stopOpacity={0} />
            </radialGradient>
            <linearGradient id={`${id}-beam`} x1="0" x2="1">
              <stop offset="0%" className="[stop-color:var(--brand-400)]" stopOpacity={0.5} />
              <stop offset="100%" className="[stop-color:var(--brand-400)]" stopOpacity={0} />
            </linearGradient>
          </defs>
          <polygon points="50,71 96,28 96,122 50,79" fill={`url(#${id}-beam)`} />
          <circle cx="44" cy="75" r="30" fill={`url(#${id}-halo)`} />
          <circle cx="44" cy="75" r="16" fill={`url(#${id}-orb)`} />
          <circle cx="39" cy="69" r="5" className="fill-white/70" />
          <rect x="92" y="18" width="84" height="114" rx="8" className={PAGE} />
          <rect x="102" y="30" width="48" height="6" rx="3" className="fill-foreground/30" />
          <rect x="102" y="44" width="64" height="30" rx="5" className={SOFT} />
          <rect x="102" y="84" width="64" height="5" rx="2.5" className={LINE} />
          <rect x="102" y="96" width="56" height="5" rx="2.5" className={LINE} />
          <rect x="102" y="108" width="60" height="5" rx="2.5" className={LINE} />
          <rect x="93" y="78" width="82" height="2" className="fill-brand-500" />
          <rect x="93" y="75" width="82" height="8" className="fill-brand-400/20" />
        </>
      )}
      {name === "step-check" && (
        <>
          <rect x="34" y="16" width="132" height="118" rx="12" className={PAGE} />
          {[0, 1, 2].map((i) => {
            const y = 44 + i * 33
            const done = i < 2
            return (
              <g key={i}>
                {!done && <rect x="42" y={y - 14} width="116" height="28" rx="8" className="fill-brand-50 dark:fill-brand-500/15" />}
                {done ? (
                  <>
                    <circle cx="60" cy={y} r="9" className="fill-brand-500" />
                    <path d={`M55.5 ${y} l3 3 l6 -6.5`} fill="none" className="stroke-white" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
                  </>
                ) : (
                  <circle cx="60" cy={y} r="8.25" className="fill-[var(--lc-bubble)] stroke-brand-500" strokeWidth={2} />
                )}
                <rect x="78" y={y - 7} width={done ? 62 : 70} height="6" rx="3" className={done ? "fill-foreground/30" : "fill-brand-500/60"} />
                <rect x="78" y={y + 3} width={done ? 44 : 50} height="5" rx="2.5" className={LINE} />
              </g>
            )
          })}
        </>
      )}
      {name === "step-create" && (
        <>
          <rect x="22" y="20" width="112" height="112" rx="10" className={PAGE} />
          <rect x="32" y="30" width="92" height="50" rx="6" className={SOFT} />
          <circle cx="104" cy="44" r="7" className="fill-brand-300 dark:fill-brand-400" />
          <path d="M32 80 L32 70 Q52 52 72 66 T124 62 L124 80 Z" className="fill-brand-300/70 dark:fill-brand-500/50" />
          <rect x="32" y="90" width="66" height="6" rx="3" className="fill-foreground/30" />
          <rect x="32" y="102" width="56" height="5" rx="2.5" className={LINE} />
          <rect x="32" y="113" width="62" height="5" rx="2.5" className={LINE} />
          <circle cx="114" cy="110" r="10" className="fill-brand-500" />
          <path d="M111 105 L118.5 110 L111 115 Z" className="fill-white" />
          <rect x="142" y="50" width="40" height="82" rx="8" className={PAGE} />
          <rect x="148" y="60" width="28" height="22" rx="4" className={SOFT} />
          <rect x="148" y="88" width="24" height="4" rx="2" className="fill-foreground/30" />
          <rect x="148" y="97" width="20" height="4" rx="2" className={LINE} />
          <rect x="148" y="105" width="22" height="4" rx="2" className={LINE} />
          <circle cx="170" cy="120" r="5" className="fill-brand-500" />
        </>
      )}
    </svg>
  )
}
