import type { CSSProperties } from "react"
import { useLingui } from "@lingui/react"
import { msg } from "@lingui/core/macro"
import { cn } from "@/lib/utils"

export type AssistantMood = "idle" | "talking" | "thinking"

const NAME = msg`ADT Wizard`

/**
 * The assistant, the book wizard, small: its avatar picture in a soft ring. It bobs while it talks
 * and the ring breathes while it thinks. Decoration only; still with reduced motion. Where there
 * is room, `WizardPose` shows the whole character.
 */
export function Assistant({ mood = "idle", size = 36, className }: { mood?: AssistantMood; size?: number; className?: string }) {
  return (
    <span aria-hidden data-mood={mood} className={cn("gd-ai relative inline-grid shrink-0 place-items-center", className)} style={{ "--ai": `${size}px` } as CSSProperties}>
      <span className="gd-ai-ring" />
      <img src="/add-book/wizard-avatar.png" alt="" draggable={false} className="gd-pose relative h-full w-full object-contain" data-talking={mood === "talking" || undefined} />
    </span>
  )
}

/**
 * The assistant beside its speech bubble (the step's Bubble, Check's WizardReply). It carries the
 * assistant's morph name, so it moves from one bubble to the next as the flow goes on.
 */
export function AssistantOrb({ mood = "idle" }: { mood?: AssistantMood }) {
  return (
    <span className="lc-avatar mt-1 flex shrink-0" style={{ viewTransitionName: "gd-orb" }}>
      <Assistant mood={mood} size={40} />
    </span>
  )
}

/** The assistant's name ("ADT Wizard"). */
export function useAssistantName(): string {
  const { i18n } = useLingui()
  return i18n._(NAME)
}
