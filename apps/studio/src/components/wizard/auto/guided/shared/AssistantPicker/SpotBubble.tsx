import { cn } from "@/lib/utils"

/**
 * The picker's speech bubble; remount it with a new key per greeting. All words keep their space from
 * the start, so the bubble never resizes. Shadow colour from --ap-accent on an ancestor; styles in picker.css.
 */
export function SpotBubble({ words, shown, className }: { words: string[]; shown: number; className?: string }) {
  return (
    <div className={cn("sb-wrap", className)}>
      <div className="sb-box">
        <span className="relative block">
          {words.map((w, i) => (
            <span key={i}>
              <span className={cn("sb-word", i < shown && "sb-on")}>{w}</span>{" "}
            </span>
          ))}
          {shown === 0 && (
            <span aria-hidden className="sb-dots">
              <i />
              <i />
              <i />
            </span>
          )}
        </span>
        <svg aria-hidden className="sb-tail" viewBox="0 0 30 22" width="30" height="22">
          {/* The fill starts above the box edge, so it hides the box's bottom border under the tail with no seam. */}
          <path className="sb-tail-fill" d="M2 -4 H28 V0 C24 6 19 13 9 21 C11 13 8 6 2 0 Z" />
          <path className="sb-tail-line" d="M28 1 C24 6 19 13 9 21 C11 13 8 6 2 1" />
        </svg>
      </div>
    </div>
  )
}
