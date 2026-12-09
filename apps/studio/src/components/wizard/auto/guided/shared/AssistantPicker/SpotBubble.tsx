import { cn } from "@/lib/utils"

/**
 * The picker's speech bubble: a white comic bubble with an ink outline and a hard shadow in the
 * personality's colour (--ap-accent on an ancestor). It pops in with each greeting (remount it with
 * a new key), shows typing dots until the first word, then each word bobs in as it's said; the
 * words' space is kept from the start, so the bubble never changes size. The tail is drawn, so it
 * joins the outline. Reduced motion: no pop, no bob, no dots. Styles in picker.css.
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
