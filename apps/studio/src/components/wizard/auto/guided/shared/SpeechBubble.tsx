import type { AriaRole, ReactNode } from "react"
import { cn } from "@/lib/utils"

export const BUBBLE = "rounded-[20px] bg-[var(--lc-bubble)] shadow-[var(--lc-shadow-bubble)]"

export const BUBBLE_TEXT = "px-5 py-4 text-[16px] leading-[1.5] lg:text-[17px]"

export const TAIL: Record<"top" | "bottom", string> = {
  top: "before:absolute before:-left-[8px] before:top-[16px] before:size-[18px] before:rotate-45 before:rounded-[3px] before:bg-[var(--lc-bubble)] before:content-['']",
  bottom: "before:absolute before:-left-[8px] before:bottom-[18px] before:size-[18px] before:rotate-45 before:rounded-[3px] before:bg-[var(--lc-bubble)] before:content-['']",
}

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
