import { Trans, useLingui } from "@lingui/react/macro"
import { SlidersHorizontal } from "lucide-react"
import { cn } from "@/lib/utils"
import { useBarSettings } from "@/components/app/screens/pipeline/chrome/PipelineChrome"
import { HEADER_BUTTON, HEADER_BUTTON_LABELLED, HeaderButtonTile } from "./headerButton"
import { HeaderButton } from "./pagebypage/headerFold"

/**
 * Board card 1, option B: after a run the step's settings open from one "Settings" button in the step header —
 * the same dialog as before the run (the stage's settings route, `nav.openStepSettings`). It reads the step's
 * settings from the top bar (`PluginWorkspace` registers them), so a step without settings shows nothing.
 */
export function StepSettingsButton({ look }: { look: "tile" | "row" }) {
  const { t } = useLingui()
  const settings = useBarSettings()
  if (!settings) return null
  if (look === "row") {
    return (
      <HeaderButton icon={SlidersHorizontal} tip={t`Settings`} title={settings.label} onClick={settings.onOpen}>
        <Trans>Settings</Trans>
      </HeaderButton>
    )
  }
  return (
    <button type="button" title={settings.label} onClick={settings.onOpen} className={cn(HEADER_BUTTON, HEADER_BUTTON_LABELLED)}>
      <HeaderButtonTile icon={SlidersHorizontal} />
      <Trans>Settings</Trans>
    </button>
  )
}
