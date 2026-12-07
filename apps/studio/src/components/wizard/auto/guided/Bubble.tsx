import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { AssistantOrb, useAssistantName } from "./shared/Assistant"
import { BUBBLE, BUBBLE_TEXT, TAIL } from "./shared/SpeechBubble"
import { useTalk } from "./shared/useTalk"
import { Morph } from "./Morph"
import { useSwapName } from "./shared/motion"

/**
 * The assistant's one bubble, in a fixed place under the stepper. Its words are replaced as the
 * flow moves on (never a new bubble), so `swap` names what it is saying now; each new message is
 * said in reading order while the assistant moves (`useTalk`).
 */
export function Bubble({ swap, busy, children }: { swap: string; busy?: boolean; children: ReactNode }) {
  const talking = useTalk(swap)
  const name = useAssistantName()
  const said = useSwapName<HTMLDivElement>("gd-said")
  return (
    <div className="flex items-start gap-3">
      <AssistantOrb mood={talking ? "talking" : busy ? "thinking" : "idle"} />
      {/* Drawn like the reply on Check (check/WizardReply): a white bubble whose tail points at the
          avatar. The tail sits on the wrapper, over the bubble, since the bubble morphs as its words change. */}
      <div className={cn("relative min-w-0 flex-1 before:z-[1]", TAIL.top)}>
        <span className="sr-only">
          {name}:
        </span>
        <Morph swap={swap} name="gd-bubble" className={cn("gd-bubble", BUBBLE)} inner={BUBBLE_TEXT}>
          <div ref={said}>{children}</div>
        </Morph>
      </div>
    </div>
  )
}
