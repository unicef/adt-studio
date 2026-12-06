import { useLingui } from "@lingui/react/macro"
import { createContext, useContext, type ReactNode } from "react"
import { AssistantOrb, useAssistantName } from "../shared/Assistant"
import { SpeechBubble } from "../shared/SpeechBubble"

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
  const { t } = useLingui()
  const name = useAssistantName()
  return (
    <SpeechBubble avatar={<AssistantOrb />} className={className}>
      <span className="sr-only">{t`${name} says:`}</span>
      <div className="relative">{says}</div>
      {children && <div className="relative mt-4">{children}</div>}
    </SpeechBubble>
  )
}
