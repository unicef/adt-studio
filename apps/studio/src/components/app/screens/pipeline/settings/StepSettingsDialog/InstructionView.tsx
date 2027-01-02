import type { ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { PromptViewer } from "@/components/pipeline/components/PromptViewer"
import { usePromptOverride } from "@/components/pipeline/components/PromptViewer/usePromptOverride"
import type { PromptViewerProps } from "@/components/pipeline/components/PromptViewer/types"
import { isSubLevel, useLevelHeading, useSettingsDialog } from "./dialogContext"
import { StatusPill } from "./SettingsRow"

export type InstructionViewProps = PromptViewerProps & {
  /** The instruction's plain name ("Picture splitting"). */
  name: string
  /** One line about what the AI does with it (shown on prompt-only steps). */
  help?: ReactNode
}

/**
 * One AI instruction in the settings dialog: the model bar on top and the editor filling
 * the body. One level down it names itself in the header; on a step that only has an
 * instruction it shows a small "AI instruction · <name>" heading instead.
 */
export function InstructionView({ name, help, ...prompt }: InstructionViewProps) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const model = "model" in prompt ? prompt.model : undefined
  const { edited } = usePromptOverride(prompt.promptName, prompt.bookLabel, model, prompt)
  const sub = dialog ? isSubLevel(dialog) : false
  const status = prompt.readOnly ? t`Read only` : edited ? t`Edited` : t`Default`

  useLevelHeading(
    sub ? name : null,
    sub && dialog ? t`${dialog.stepName} · AI instruction · ${status}` : null,
  )

  return (
    <div className="flex h-full min-h-0 flex-col gap-6">
      {!sub && (
        <div className="flex shrink-0 flex-col gap-1">
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-semibold text-muted-foreground">
              <Trans>AI instruction · {name}</Trans>
            </h3>
            <StatusPill kind={prompt.readOnly ? "read-only" : edited ? "edited" : "default"} />
          </div>
          {help && <p className="text-[13px] text-muted-foreground">{help}</p>}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {/* Outside the settings window there is no footer with "Restore defaults": the page look keeps its own Reset. */}
        <PromptViewer {...prompt} variant={dialog ? "dialog" : "page"} />
      </div>
    </div>
  )
}

/** The Default / Edited pill for an "open" row that leads to an AI instruction. */
export function InstructionPill({
  promptName,
  bookLabel,
  model,
  draft,
  readOnly,
  ...read
}: {
  promptName: string
  bookLabel: string
  model?: string
  /** An unsaved edit counts as Edited too. */
  draft?: unknown
  readOnly?: boolean
} & Pick<PromptViewerProps, "task" | "reviewContext" | "draftDefaultStrategy" | "enabled">) {
  const { edited } = usePromptOverride(promptName, bookLabel, model, read)
  if (readOnly) return <StatusPill kind="read-only" />
  return <StatusPill kind={edited || draft != null ? "edited" : "default"} />
}
