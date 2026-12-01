import { cn } from "@/lib/utils"
import { Orb, type OrbMood } from "./Orb"
import { useSerious } from "./useSerious"

export type Pose = "hello" | "reading" | "thinking" | "celebrate"

const ORB_MOOD: Record<Pose, OrbMood> = { hello: "idle", reading: "thinking", thinking: "thinking", celebrate: "bright" }

/**
 * The book wizard in full (arms, wand, sparkles), for places with room: reading the
 * book, the book created. A picture from public/add-book; it bobs gently while it talks.
 * In serious mode, the orb of light in the same box (pulsing while it reads or thinks,
 * brightening once to celebrate). Decoration only.
 */
export function WizardPose({ pose, size, talking, className }: { pose: Pose; size: number; talking?: boolean; className?: string }) {
  const serious = useSerious()
  if (serious) return <Orb mood={talking && pose === "hello" ? "talking" : ORB_MOOD[pose]} size={size} className={className} />
  return <img src={`/add-book/wizard-${pose}.png`} alt="" aria-hidden draggable={false} data-talking={talking || undefined} className={cn("gd-pose pointer-events-none select-none object-contain", className)} style={{ width: size, height: size }} />
}
