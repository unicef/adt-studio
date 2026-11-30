import { createContext, useContext, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Assistant, useAssistantName } from "../shared/Assistant"
import { LabSlot } from "../lab/LabContext"

/**
 * What the assistant says on the current Check screen. On Check its words aren't a line above the
 * page: each screen asks its question first (the screen's title) and the assistant answers right
 * under it (WizardReply). Null outside Check.
 */
export const CheckSaysContext = createContext<ReactNode | null>(null)
export const useCheckSays = () => useContext(CheckSaysContext)

/** Left offset of what lines up with the reply's bubble: the avatar (40px) and the gap (12px). */
export const UNDER_REPLY = "lg:ml-[52px]"

/**
 * The assistant answering a question: its avatar, and a white speech bubble (its tail pointing
 * at the avatar) with its words and, when given, what it recommends (`children`) inside, so the
 * answer reads as its reply. The avatar carries the assistant's morph name, so it moves here
 * from the bubble of the step before.
 */
export function WizardReply({ says, className, children }: { says: ReactNode; className?: string; children?: ReactNode }) {
  const name = useAssistantName()
  return (
    <div data-tour="reply" className={cn("flex items-start gap-3", className)}>
      <span className="lc-avatar mt-1 flex shrink-0" style={{ viewTransitionName: "gd-orb" }}>
        <Assistant mood="idle" size={40} />
      </span>
      <div className="relative min-w-0 flex-1 rounded-[20px] bg-[var(--lc-bubble)] px-5 py-4 text-[16px] leading-[1.5] shadow-[var(--lc-shadow-bubble)] before:absolute before:-left-[8px] before:top-[16px] before:size-[18px] before:rotate-45 before:rounded-[3px] before:bg-[var(--lc-bubble)] before:content-[''] lg:text-[17px]">
        <span className="sr-only">{name}:</span>
        <div data-tour="reply-says" className="relative">{says}</div>
        {children && <div className="relative mt-4">{children}</div>}
        <LabSlot name="reply-tip" />
      </div>
    </div>
  )
}
