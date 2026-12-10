import { useLingui } from "@lingui/react/macro"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { toPromptDraft, type PromptDraft } from "@/components/pipeline/components/PromptViewer"
import { InstructionView } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/InstructionView"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"

export type PicturePart = "generate" | "edit"

/** Picture generation, one level down: the "new picture" and "edit a picture" instructions. */
export function PictureGenerationLevel({
  bookLabel,
  part,
  onPartChange,
  generateDraft,
  editDraft,
  onGenerateDraftChange,
  onEditDraftChange,
}: {
  bookLabel: string
  part: PicturePart
  onPartChange: (part: PicturePart) => void
  generateDraft: PromptDraft | null
  editDraft: PromptDraft | null
  onGenerateDraftChange: (draft: PromptDraft | null) => void
  onEditDraftChange: (draft: PromptDraft | null) => void
}) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()

  return (
    // The instruction has no model, so its bar is empty on the left: the switch sits there.
    <div className="relative h-full min-h-0">
      <SegmentedControl<PicturePart>
        className="absolute top-0 left-0 z-[1] w-[300px]"
        value={part}
        onValueChange={onPartChange}
        color={dialog?.hex}
        ariaLabel={t`Which instruction`}
        options={[
          { value: "generate", label: t`New picture` },
          { value: "edit", label: t`Edit a picture` },
        ]}
      />
      <div className="h-full min-h-0">
        {part === "generate" ? (
          <InstructionView
            key="ai_image_generation"
            name={t`Picture generation`}
            promptName="ai_image_generation"
            bookLabel={bookLabel}
            title={t`Image Generation Prompt`}
            description={t`Wraps 'Generate new' requests. Supports user_prompt, style, and image_type variables. Uses Liquid syntax for conditionals.`}
            draft={generateDraft}
            hideModel
            onContentChange={(content, modelId) => onGenerateDraftChange(toPromptDraft(content, modelId))}
          />
        ) : (
          <InstructionView
            key="ai_image_edit"
            name={t`Picture generation`}
            promptName="ai_image_edit"
            bookLabel={bookLabel}
            title={t`Image Edit Prompt`}
            description={t`Wraps 'Edit this image' requests. The AI receives the original image alongside this prompt. Supports user_prompt and style variables.`}
            draft={editDraft}
            hideModel
            onContentChange={(content, modelId) => onEditDraftChange(toPromptDraft(content, modelId))}
          />
        )}
      </div>
    </div>
  )
}
