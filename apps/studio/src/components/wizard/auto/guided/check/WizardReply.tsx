import { useLingui } from "@lingui/react/macro"
import { createContext, useContext, type ReactNode } from "react"
import { AssistantAvatar, useAssistantName } from "../shared/Assistant"
import { SpeechBubble } from "../shared/SpeechBubble"

/** What the assistant says on the current Check screen (shown in its WizardReply); null outside Check. */
export const CheckSaysContext = createContext<ReactNode | null>(null)
export const useCheckSays = () => useContext(CheckSaysContext)

/** Lines up with the reply's bubble: the avatar (40px) plus the gap (12px). */
export const UNDER_REPLY = "lg:ml-[52px]"

export function WizardReply({ says, className, children }: { says: ReactNode; className?: string; children?: ReactNode }) {
  const { t } = useLingui()
  const name = useAssistantName()
  return (
    <SpeechBubble avatar={<AssistantAvatar />} className={className}>
      <span className="sr-only">{t`${name} says:`}</span>
      <div className="relative">{says}</div>
      {children && <div className="relative mt-4">{children}</div>}
    </SpeechBubble>
  )
}
