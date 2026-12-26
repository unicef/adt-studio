import { cn } from "@/lib/utils"
import { useAssistantId } from "./useAssistantId"
import { StillBuddy, type BuddyMood } from "./live/StillBuddy"

export type Pose = BuddyMood

/**
 * The picked character in full, for places with room: reading the book, the book created. Its live
 * face shows the pose's mood, and it bobs gently while it talks.
 * Decoration only.
 */
export function AssistantPose({ pose, size, talking, className }: { pose: Pose; size: number; talking?: boolean; className?: string }) {
  const id = useAssistantId()
  return <StillBuddy id={id} mood={pose} talking={talking} className={cn("gd-pose pointer-events-none", className)} style={{ width: size, height: size }} />
}
