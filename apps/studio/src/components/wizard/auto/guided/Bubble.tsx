import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Assistant, useAssistantName } from "./shared/Assistant"
import { useTalk } from "./shared/useTalk"
import { Morph } from "./Morph"
import { useSwapName } from "./shared/motion"
import { LabSlot } from "./lab/LabContext"

/**
 * The assistant's one bubble, in a fixed place under the stepper. Its words are replaced as the
 * flow moves on (never a new bubble), so `swap` names what it is saying now; each new message is
 * said in reading order while the assistant moves (`useTalk`).
 * `away`: the assistant is elsewhere on the page (the first-run tour), so this bubble keeps its place but isn't shown.
 */
export function Bubble({ swap, busy, away, children }: { swap: string; busy?: boolean; away?: boolean; children: ReactNode }) {
  const talking = useTalk(swap)
  const name = useAssistantName()
  const said = useSwapName<HTMLDivElement>("gd-said")
  return (
    <div className={cn("flex items-start gap-3 transition-opacity duration-300", away && "invisible opacity-0")} aria-hidden={away || undefined}>
      <span className="lc-avatar mt-1 flex shrink-0" style={away ? undefined : { viewTransitionName: "gd-orb" }}>
        <Assistant mood={talking ? "talking" : busy ? "thinking" : "idle"} size={40} />
      </span>
      {/* Drawn like the reply on Check (check/WizardReply): a white bubble whose tail points at the avatar. */}
      <div className="relative min-w-0 flex-1 before:absolute before:-left-[8px] before:top-[16px] before:z-[1] before:size-[18px] before:rotate-45 before:rounded-[3px] before:bg-[var(--lc-bubble)] before:content-['']">
        <span className="sr-only">
          {name}:
        </span>
        <Morph swap={swap} name="gd-bubble" className="gd-bubble rounded-[20px] bg-[var(--lc-bubble)] shadow-[var(--lc-shadow-bubble)]" inner="px-5 py-4 text-[16px] leading-[1.5] lg:text-[17px]">
          <div ref={said}>{children}</div>
          <LabSlot name="reply-tip" />
        </Morph>
      </div>
    </div>
  )
}
