import { isImportedAdtUnavailableStage } from "@adt/types"
import { NotNeededPanel } from "@/components/pipeline/components/NotNeededPanel"
import { STAGES } from "@/components/pipeline/stage-config"
import { PluginWorkspace } from "@/components/app/screens/pipeline/plugins/PluginWorkspace"
import { FULL_BODY_CLASSNAME } from "./StepShell"
import type { StepProps } from "./types"

/** A step of an imported book that has nothing to do: develop's "Not needed" panel, with no settings to open. */
export function NotNeededStep({ label, plugin, frame }: StepProps) {
  const stage = STAGES.find((candidate) => candidate.slug === plugin.slug)
  if (!stage || !isImportedAdtUnavailableStage(plugin.slug)) return null
  return (
    <PluginWorkspace label={label} plugin={plugin} rail={null} railEmpty onBack={frame.onBack} bodyViewportClassName={FULL_BODY_CLASSNAME}>
      <NotNeededPanel stage={stage} slug={plugin.slug} storyboard={{ to: "/pipeline/$label", params: { label } }} />
    </PluginWorkspace>
  )
}
