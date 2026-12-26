import type { CSSProperties } from "react"
import { useLingui } from "@lingui/react"
import { msg } from "@lingui/core/macro"
import { cn } from "@/lib/utils"
import { useAssistantId } from "./useAssistantId"
import { StillBuddy } from "./live/StillBuddy"

export type AssistantMood = "idle" | "talking" | "thinking"

/** The product name, which every greeting and the picker use, whichever personality is picked. */
const NAME = msg`ADT`

/**
 * The assistant small: the picked character's head and live face in a soft ring. It bobs while it talks
 * and the ring breathes while it thinks. Decoration only; still with reduced motion. Where there
 * is room, `AssistantPose` shows the whole character.
 */
export function Assistant({ mood = "idle", size = 36, className, replyReady }: { mood?: AssistantMood; replyReady?: boolean; size?: number; className?: string }) {
  const id = useAssistantId()
  return (
    <span aria-hidden data-mood={mood} className={cn("gd-ai relative inline-grid shrink-0 place-items-center", className)} style={{ "--ai": `${size}px` } as CSSProperties}>
      <span className="gd-ai-ring" />
      <StillBuddy id={id} head replyReady={replyReady} talking={mood === "talking"} className="gd-pose relative h-full w-full" />
    </span>
  )
}

export function AssistantAvatar({ mood = "idle" }: { mood?: AssistantMood }) {
  return (
    <span className="lc-avatar mt-1 flex shrink-0" style={{ viewTransitionName: "gd-avatar" }}>
      <Assistant mood={mood} size={40} />
    </span>
  )
}

/** The assistant's name ("ADT"). */
export function useAssistantName(): string {
  const { i18n } = useLingui()
  return i18n._(NAME)
}
