import { useLingui } from "@lingui/react/macro"
import { Ellipsis, RotateCcw, WandSparkles } from "lucide-react"
import { ActionMenu } from "@/components/ui/action-menu"
import { cn } from "@/lib/utils"
import { HEADER_BUTTON, HEADER_BUTTON_ICON, HEADER_MENU_OPEN } from "../shared/headerButton"
import { StepActionButton } from "../shared/StepActionButton"
import type { useSpeechBulk } from "./useSpeechBulk"

export interface SpeechRunAction {
  label: string
  missing: boolean
  onClick: () => void
  disabled: boolean
  reason: string | null
}

export function SpeechHeaderActions({ search, run, bulk }: { search: React.ReactNode; run: SpeechRunAction; bulk: ReturnType<typeof useSpeechBulk> }) {
  const { t } = useLingui()
  return (
    <div className="flex items-center gap-2">
      {search}
      <StepActionButton
        look="header"
        icon={run.missing ? WandSparkles : RotateCcw}
        onClick={run.onClick}
        disabled={run.disabled}
        disabledReason={run.reason}
      >
        {run.label}
      </StepActionButton>
      <ActionMenu
        trigger={<Ellipsis className="size-4" />}
        triggerAriaLabel={t`More audio actions`}
        triggerClassName={cn(HEADER_BUTTON, HEADER_BUTTON_ICON, HEADER_MENU_OPEN)}
        note={bulk.note}
        items={bulk.items}
      />
      {bulk.dialog}
    </div>
  )
}
