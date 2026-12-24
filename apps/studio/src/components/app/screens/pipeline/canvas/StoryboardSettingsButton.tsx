import { useLingui } from "@lingui/react/macro"
import { SlidersHorizontal } from "lucide-react"
import { STORYBOARD_SETTINGS_BUTTON_ID } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/settingsOpener"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

/** Storyboard's settings from the canvas toolbar: its layout and style, and the way to build every page again. */
export function StoryboardSettingsButton({ onOpen }: { onOpen: () => void }) {
  const { t } = useLingui()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          id={STORYBOARD_SETTINGS_BUTTON_ID}
          type="button"
          onClick={onOpen}
          className="flex h-8 items-center gap-2 whitespace-nowrap rounded-lg border bg-card/85 px-2.5 text-[12px] font-medium text-foreground/75 shadow-sm backdrop-blur-sm transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <SlidersHorizontal aria-hidden className="size-3.5" />
          {/* On a narrow canvas the row would run under the device switch: the icon stays, with its tooltip. */}
          <span className="@max-[820px]/tools:sr-only">{t`Settings`}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{t`Storyboard settings: layout, style, and build all pages again`}</TooltipContent>
    </Tooltip>
  )
}
