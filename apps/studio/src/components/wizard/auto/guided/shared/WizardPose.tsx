import { cn } from "@/lib/utils"
import { useAssistantId } from "./useAssistantId"
import { StillBuddy } from "./live/StillBuddy"

export type Pose = "hello" | "reading" | "thinking" | "celebrate"

/**
 * The book wizard in full (arms, wand, sparkles), for places with room: reading the
 * book, the book created. The picked character with its live face in the pose's mood; it bobs gently while it talks.
 * Decoration only.
 */
export function WizardPose({ pose, size, talking, className }: { pose: Pose; size: number; talking?: boolean; className?: string }) {
  const id = useAssistantId()
  return <StillBuddy id={id} mood={pose} talking={talking} className={cn("gd-pose pointer-events-none", className)} style={{ width: size, height: size }} />
}
