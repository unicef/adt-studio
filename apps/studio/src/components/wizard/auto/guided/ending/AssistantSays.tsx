import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { SpeechBubble } from "../shared/SpeechBubble"
import { WizardPose } from "../shared/WizardPose"
import { useShortWindow } from "./status"

/**
 * Step 4's assistant: its picture (cheering once the book is set up) beside a speech bubble whose
 * tail points at it. The bubble is step 4's one status region, mounted from the start, so each
 * change of its words is read out: setting up, then set up, or why it failed.
 */
export function AssistantSays({ pose, hop = false, children }: { pose: "celebrate" | "thinking" | "hello"; hop?: boolean; children: ReactNode }) {
  // A smaller picture on short windows, so step 4 still fits above the bottom bar.
  const short = useShortWindow()
  return (
    <SpeechBubble avatar={<WizardPose pose={pose} size={short ? 68 : 88} className={cn("-mb-1 shrink-0", hop && "animate-gd-end-hop motion-reduce:animate-none")} />} tail="bottom" role="status" bubbleClassName="mb-3">
      <div className="relative">{children}</div>
    </SpeechBubble>
  )
}
