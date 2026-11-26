import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { useVariant } from "@/components/app/lab/variants"
import { cn } from "@/lib/utils"

/** Card look shared by every landing canvas tile. */
export const LANDING_TILE =
  "relative overflow-hidden rounded-lg bg-card shadow-[0_8px_24px_-14px_rgba(15,23,42,0.4)] ring-1 ring-black/5 dark:ring-white/10"

/** Small "p. 12" chip; readable on light and dark cards. */
export const PAGE_CHIP =
  "rounded-md bg-foreground/10 px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-foreground/80"

/** Same chip, for use on top of a picture. */
export const PAGE_CHIP_ON_IMAGE =
  "rounded-md bg-zinc-900/60 px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-white backdrop-blur-sm"

/**
 * Staggered entrance for the n-th tile of a landing canvas. The motion itself lives in globals.css (`.landing-tile-in`) and follows the layout's
 * `data-landing-motion` (lab `nrmotion`): calm rise, none, or the earlier zoom.
 */
export function tileEntrance(index: number): { className: string; style: CSSProperties } {
  return {
    className: "landing-tile-in",
    style: { "--tile-i": index } as CSSProperties,
  }
}

/**
 * Responsive grid for landing tiles. `min` is the smallest tile width in px; on wide screens the frame's
 * `--tile-min` (176 → 220 at 1920 → 280 at 2560 → 360 at 3400 px) raises it so walls grow instead of
 * leaving blank space.
 */
export function LandingGrid({ min = 176, className, children }: { min?: number; className?: string; children: ReactNode }) {
  return (
    <div
      className={cn("grid items-start gap-4", className)}
      style={{ gridTemplateColumns: `repeat(auto-fill, minmax(max(${min}px, var(--tile-min, 0px)), 1fr))` }}
    >
      {children}
    </div>
  )
}

/**
 * The right-hand side of a stage's not-run screen: a scrolling area beside the settings panel with a
 * summary (count + what the stage will do) read only by screen readers. Each stage fills it with its own real content.
 *
 * The tiles are decorative for screen readers (the settings panel says what matters); the summary is not,
 * so it sits outside the hidden part and is read once.
 */
export function LandingCanvasFrame({
  summary,
  note,
  noteKey,
  children,
  className,
  fill = false,
}: {
  summary?: ReactNode
  note?: ReactNode
  noteKey?: string
  children: ReactNode
  className?: string
  /** The content owns the whole area (no inner scroll or padding): the not-run canvas concepts (lab `nrcanvas`). */
  fill?: boolean
}) {
  const feedback = useVariant("nrsaved")
  const hasSummary = !!(summary || note)
  const flash = useFlashOnChange(`${textOf(summary)}|${noteKey ?? textOf(note)}`, feedback === "both")

  const summaryText = (
    <>
      {summary && (
        <span
          className={cn(
            "shrink-0 rounded font-semibold text-foreground tabular-nums transition-colors duration-500 motion-reduce:transition-none",
            flash && "bg-[color:var(--accent-color-soft)]",
          )}
        >
          {summary}
        </span>
      )}
      {note && (
        <span
          key={noteKey}
          className={cn(
            "rounded transition-colors duration-500 motion-reduce:transition-none",
            flash && "bg-[color:var(--accent-color-soft)] text-foreground",
          )}
        >
          {/* The dot travels with the note so a wrapped line never ends on a lone "·". */}
          {summary && <span aria-hidden className="mr-2 text-muted-foreground/60">·</span>}
          {note}
        </span>
      )}
    </>
  )

  return (
    <div className="absolute inset-0 overflow-hidden bg-muted/40">
      <div className="absolute inset-y-0 right-0 left-(--landing-aside) flex flex-col">
        {/* No visible summary bar (the user removed it); screen readers still hear what the stage will do. */}
        {hasSummary && <p className="sr-only">{summaryText}</p>}
        <div
          aria-hidden
          data-canvas-scroller=""
          tabIndex={-1}
          className={cn(
            fill
              ? "relative min-h-0 flex-1 overflow-hidden outline-none"
              : "min-h-0 flex-1 overflow-y-auto overscroll-contain px-8 pt-6 pb-40 outline-none [scrollbar-width:thin]!",
            className,
          )}
        >
          {fill ? (
            children
          ) : (
            // Capped and centred: walls never stop at a few columns with blank space beside them, and
            // a short canvas sits in the middle instead of at the top.
            <div className="mx-auto flex min-h-full w-full max-w-[1600px] flex-col justify-center [--tile-min:176px] min-[1920px]:[--tile-min:220px] min-[2400px]:max-w-[2200px] min-[2560px]:[--tile-min:280px] min-[3400px]:[--tile-min:360px]">
              {children}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function textOf(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return ""
  if (typeof node === "string" || typeof node === "number") return String(node)
  return ""
}

/**
 * True for 600 ms after `value` changes — but only once the screen has settled (1.2 s after mount),
 * so data arriving on load doesn't flash; a setting the user changes does.
 */
function useFlashOnChange(value: string, enabled: boolean): boolean {
  const previous = useRef(value)
  const mountedAt = useRef<number | null>(null)
  const [flash, setFlash] = useState(false)
  useEffect(() => {
    mountedAt.current = Date.now()
  }, [])
  useEffect(() => {
    if (previous.current === value) return
    previous.current = value
    if (!enabled || mountedAt.current == null || Date.now() - mountedAt.current < 1200) return
    setFlash(true)
    const timer = setTimeout(() => setFlash(false), 600)
    return () => clearTimeout(timer)
  }, [value, enabled])
  return flash
}
