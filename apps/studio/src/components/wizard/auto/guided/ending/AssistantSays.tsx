import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { SpeechBubble } from "../shared/SpeechBubble"
import { WizardPose } from "../shared/WizardPose"
import { useSerious } from "../shared/useSerious"
import { useShortWindow } from "./status"

/** The bubble is step 4's one status region, mounted from the start, so each change of its words is read out. */
export function AssistantSays({ pose, hop = false, children }: { pose: "celebrate" | "thinking" | "hello"; hop?: boolean; children: ReactNode }) {
  const serious = useSerious()
  const short = useShortWindow()
  // Serious: the orb brightens only as the book turns set up (`hop`), not when step 4 is seen again later.
  return (
    <SpeechBubble avatar={<WizardPose pose={serious && pose === "celebrate" && !hop ? "hello" : pose} size={short ? 68 : 88} className={cn("-mb-1 shrink-0", hop && !serious && "animate-gd-end-hop motion-reduce:animate-none")} />} tail="bottom" role="status" bubbleClassName="mb-3">
      <div className="relative">{children}</div>
    </SpeechBubble>
  )
}
