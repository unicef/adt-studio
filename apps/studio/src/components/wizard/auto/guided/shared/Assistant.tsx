import type { CSSProperties } from "react"
import { useLingui } from "@lingui/react"
import { msg } from "@lingui/core/macro"
import { cn } from "@/lib/utils"
import { Orb } from "./Orb"
import { useAssistantId, useSerious } from "./useSerious"
import { StillBuddy } from "./live/StillBuddy"

export type AssistantMood = "idle" | "talking" | "thinking"

const NAME = msg`ADT Wizard`
/** Serious mode's neutral name. */
const SERIOUS_NAME = msg`ADT Assistant`

/**
 * The assistant, the book wizard, small: its hat and live face in a soft ring. It bobs while it talks
 * and the ring breathes while it thinks. Decoration only; still with reduced motion. Where there
 * is room, `WizardPose` shows the whole character. In serious mode it's the orb of light instead,
 * in the same box.
 */
export function Assistant({ mood = "idle", size = 36, className }: { mood?: AssistantMood; size?: number; className?: string }) {
  const id = useAssistantId()
  if (id === "orb") return <Orb mood={mood} size={size} className={className} />
  return (
    <span aria-hidden data-mood={mood} className={cn("gd-ai relative inline-grid shrink-0 place-items-center", className)} style={{ "--ai": `${size}px` } as CSSProperties}>
      <span className="gd-ai-ring" />
      <StillBuddy id={id} head talking={mood === "talking"} className="gd-pose relative h-full w-full" />
    </span>
  )
}

export function AssistantOrb({ mood = "idle" }: { mood?: AssistantMood }) {
  return (
    <span className="lc-avatar mt-1 flex shrink-0" style={{ viewTransitionName: "gd-orb" }}>
      <Assistant mood={mood} size={40} />
    </span>
  )
}

/** The assistant's name ("ADT Wizard", or "ADT Assistant" in serious mode). */
export function useAssistantName(): string {
  const { i18n } = useLingui()
  return i18n._(useSerious() ? SERIOUS_NAME : NAME)
}
