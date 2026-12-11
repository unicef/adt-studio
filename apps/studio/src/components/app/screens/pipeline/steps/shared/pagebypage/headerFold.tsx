import { createContext, forwardRef, useContext, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode, type RefObject } from "react"
import type { LucideIcon } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/**
 * How far the page-by-page header has folded to stay one row (results figma round 10, "The header at the
 * smallest window"). Each stage keeps the ones before it.
 */
export const FOLD = {
  /** Search becomes a 32 px icon that opens the field over the chips. */
  search: 1,
  /** The step's other buttons become icons with tooltips. */
  secondary: 2,
  /** The main step action becomes an icon; a running meter drops its verb. */
  main: 3,
  /** Read aloud drops the total length from its count. */
  length: 4,
  /** Chip counts of 1,000 and more shorten ("1.2k"). */
  chipCounts: 5,
  /** The language or voice picker shows its code ("PT-BR"). */
  picker: 6,
} as const

const MAX_FOLD = FOLD.picker
/** The least room between the left group and the buttons. */
const GAP = 24
/** Unfold only once there is this much room to spare, so a width right at the edge doesn't flip back and forth. */
const HYSTERESIS = 8

const HeaderFoldContext = createContext(0)

export const HeaderFoldProvider = HeaderFoldContext.Provider

/** The header's fold stage (0 = nothing folded); 0 outside a page-by-page header. */
export function useHeaderFold(): number {
  return useContext(HeaderFoldContext)
}

/**
 * Measures the header row and picks the fold stage: while the left group + 24 px + the buttons are wider than
 * the row, fold one more stage; when the row grows past the width the previous stage needed, unfold. Runs in a
 * layout effect, so every stage change lands before the browser paints (no flicker, no frame on two rows).
 */
export function useFoldStage(row: RefObject<HTMLElement | null>, left: RefObject<HTMLElement | null>, right: RefObject<HTMLElement | null>, resetKey: string): number {
  const [stage, setStage] = useState(0)
  const [, setTick] = useState(0)
  /** How much width each stage saved when it was applied (stage s+1 saves savings[s]); widths elsewhere may change. */
  const savings = useRef(new Map<number, number>())
  /** The width needed just before the last fold, to learn what that fold saved. */
  const beforeFold = useRef<{ stage: number; need: number } | null>(null)
  const lastKey = useRef(resetKey)
  if (lastKey.current !== resetKey) {
    lastKey.current = resetKey
    savings.current.clear()
    beforeFold.current = null
  }

  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => setTick((tick) => tick + 1))
    for (const element of [row.current, left.current, right.current]) if (element) observer.observe(element)
    return () => observer.disconnect()
  }, [row, left, right])

  useLayoutEffect(() => {
    if (!row.current || !left.current || !right.current) return
    const room = row.current.clientWidth
    if (room === 0) return
    const need = left.current.scrollWidth + GAP + right.current.scrollWidth
    const pending = beforeFold.current
    if (pending && pending.stage === stage - 1) savings.current.set(pending.stage, Math.max(0, pending.need - need))
    beforeFold.current = null
    if (need > room) {
      if (stage < MAX_FOLD) {
        beforeFold.current = { stage, need }
        setStage(stage + 1)
      }
      return
    }
    if (stage === 0) return
    // Unfold when the previous stage would fit: today's width plus what this stage saved.
    const saved = savings.current.get(stage - 1)
    if (saved === undefined || need + saved + HYSTERESIS <= room) setStage(stage - 1)
  })

  return stage
}

/** The header button look (results figma round 9): 32 px, 16 px icon, medium 13 px label. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const BUTTON = "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border bg-background px-3 text-[13px] font-medium whitespace-nowrap text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4"

export interface HeaderButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: LucideIcon
  /** The visible label. */
  children: ReactNode
  /** The label as text: the tooltip and the accessible name once the button is only an icon. */
  tip: string
  /** The step's main action ("Make audio again"): folds last. */
  main?: boolean
  /** A small count on the icon once folded ("Translate 4 missing" → 4). */
  badge?: number
}

/** A header button that folds to an icon with a tooltip when the header runs out of room. */
export const HeaderButton = forwardRef<HTMLButtonElement, HeaderButtonProps>(function HeaderButton({ icon: Icon, children, tip, main = false, badge, className, title, ...props }, ref) {
  const folded = useHeaderFold() >= (main ? FOLD.main : FOLD.secondary)
  const button = (
    <button
      ref={ref}
      type="button"
      aria-label={folded ? tip : undefined}
      title={folded ? undefined : title}
      className={cn(BUTTON, folded && "relative w-8 justify-center px-0", className)}
      {...props}
    >
      <Icon aria-hidden />
      {folded ? (
        badge !== undefined && (
          <span aria-hidden className="absolute -top-1.5 -right-1.5 min-w-4 rounded-full bg-foreground px-1 text-[10px] leading-4 text-background tabular-nums">
            {badge}
          </span>
        )
      ) : (
        children
      )}
    </button>
  )
  if (!folded) return button
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="bottom">{tip}</TooltipContent>
    </Tooltip>
  )
})

/** A chip count in the header: 1,000 and more shorten to "1.2k" once the header folds that far. */
export function formatChipCount(count: number, locale: string, fold: number): string {
  if (fold >= FOLD.chipCounts && count >= 1000) return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(count)
  return new Intl.NumberFormat(locale).format(count)
}
