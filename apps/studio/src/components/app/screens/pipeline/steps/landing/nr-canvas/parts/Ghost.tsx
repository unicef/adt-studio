import type { CSSProperties } from "react"
import { cn } from "@/lib/utils"

/**
 * Future output, drawn as striped bars in the stage colour. Never real-looking words: the shape of the
 * text the stage will write, nothing more. Sizes are in em so they follow the concept's type scale.
 */
export function Ghost({ lines = 1, widths, gap = "0.55em", className }: { lines?: number; widths?: readonly number[]; gap?: string; className?: string }) {
  return (
    <span aria-hidden className={cn("nr-fill flex w-full flex-col", className)} style={{ gap }}>
      {Array.from({ length: lines }, (_, index) => {
        const width = widths?.[index % widths.length] ?? (index === lines - 1 && lines > 1 ? 62 : 100)
        return <span key={index} className="nr-ghost" style={{ width: `${width}%`, "--nr-i": index } as CSSProperties} />
      })}
    </span>
  )
}

/** A muted placeholder bar the height of one text line, for skeleton text. */
export function Bar({ width = 100, className }: { width?: number; className?: string }) {
  return <span aria-hidden className={cn("block h-[0.7em] rounded-full bg-muted-foreground/15 motion-safe:animate-pulse", className)} style={{ width: `${width}%` }} />
}
