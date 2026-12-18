import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { SpeechBubble } from "../shared/SpeechBubble"
import { AssistantPose } from "../shared/AssistantPose"
import { useShortWindow } from "./status"

/** The bubble is step 4's one status region, mounted from the start, so each change of its words is read out. */
export function AssistantSays({ pose, hop = false, children }: { pose: "celebrate" | "thinking" | "hello"; hop?: boolean; children: ReactNode }) {
  const short = useShortWindow()
  return (
    <SpeechBubble avatar={<AssistantPose pose={pose} size={short ? 68 : 88} className={cn("-mb-1 shrink-0", hop && "animate-gd-end-hop motion-reduce:animate-none")} />} tail="bottom" role="status" bubbleClassName="mb-3">
      <div className="relative">{children}</div>
    </SpeechBubble>
  )
}
