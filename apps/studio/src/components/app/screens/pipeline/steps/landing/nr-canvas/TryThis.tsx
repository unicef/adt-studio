import { useContext } from "react"
import { Lightbulb } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { NrOutcomeContext } from "./outcomeModel"

/**
 * The "Try this" tag on the setting worth changing after a run that found nothing (failed-empty design
 * §3.2). Shown only when the landing's outcome names this setting.
 */
export function TryThis({ setting }: { setting: string }) {
  const { outcome, view } = useContext(NrOutcomeContext)
  if (view === "current" || outcome?.kind !== "nothing" || outcome.suggest !== setting) return null
  return (
    <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-[color:var(--accent-color,#525252)] px-2 py-0.5 text-[10.5px] font-semibold text-white animate-in fade-in duration-200 motion-reduce:animate-none">
      <Lightbulb aria-hidden className="size-3" strokeWidth={2.4} />
      <Trans>Try this</Trans>
    </span>
  )
}
