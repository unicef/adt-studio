import { StatusPill } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { usePromptOverride } from "@/components/pipeline/components/PromptViewer/usePromptOverride"

/**
 * Default / Edited for a row that leads to a fixed pair of instructions (e.g. picture
 * generation's "new picture" and "edit a picture"). Any book copy or unsaved draft is Edited.
 */
export function EditedAnyPill({
  bookLabel,
  promptNames,
  drafts,
}: {
  bookLabel: string
  promptNames: readonly [string, string]
  drafts: unknown[]
}) {
  // Exactly two prompts, so the hooks below always run in the same order.
  const first = usePromptOverride(promptNames[0], bookLabel)
  const second = usePromptOverride(promptNames[1], bookLabel)
  const edited = first.edited || second.edited || drafts.some((draft) => draft != null)
  return <StatusPill kind={edited ? "edited" : "default"} />
}
