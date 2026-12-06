import type { AriaRole, ReactNode } from "react"
import { cn } from "@/lib/utils"

/** The speech bubble's own surface: white (`--lc-bubble`), rounded, with its shadow. */
export const BUBBLE = "rounded-[20px] bg-[var(--lc-bubble)] shadow-[var(--lc-shadow-bubble)]"

/** The bubble's text: its padding and size. */
export const BUBBLE_TEXT = "px-5 py-4 text-[16px] leading-[1.5] lg:text-[17px]"

/** The tail: a rotated square of the bubble's colour, pointing at the avatar. */
export const TAIL: Record<"top" | "bottom", string> = {
  top: "before:absolute before:-left-[8px] before:top-[16px] before:size-[18px] before:rotate-45 before:rounded-[3px] before:bg-[var(--lc-bubble)] before:content-['']",
  bottom: "before:absolute before:-left-[8px] before:bottom-[18px] before:size-[18px] before:rotate-45 before:rounded-[3px] before:bg-[var(--lc-bubble)] before:content-['']",
}

/**
 * The assistant speaking: its avatar beside a speech bubble whose tail points at it, by the
 * avatar's top (the avatar at the top of the bubble) or its bottom (a picture standing beside it).
 * `bubbleClassName` adjusts the bubble itself (its padding, spacing or tail).
 */
export function SpeechBubble({ avatar, tail = "top", role, className, bubbleClassName, children }: { avatar: ReactNode; tail?: "top" | "bottom"; role?: AriaRole; className?: string; bubbleClassName?: string; children: ReactNode }) {
  return (
    <div className={cn("flex gap-3", tail === "top" ? "items-start" : "items-end", className)}>
      {avatar}
      <div role={role} className={cn("relative min-w-0 flex-1", BUBBLE, TAIL[tail], BUBBLE_TEXT, bubbleClassName)}>
        {children}
      </div>
    </div>
  )
}
