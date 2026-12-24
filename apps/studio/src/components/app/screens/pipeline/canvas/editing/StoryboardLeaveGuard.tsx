import { useLingui } from "@lingui/react/macro"
import { FileText } from "lucide-react"
import { PendingChip, useFloatingSave } from "@/components/pipeline/components/floating-save"
import { UnsavedChangesGuard } from "@/components/pipeline/components/UnsavedChangesGuard"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { useCanvasEditing } from "./CanvasEditing"

/**
 * Asks before Storyboard is left with changes that aren't saved: another step, the book's settings pages, closing
 * the book or the window. Going from page to page doesn't ask, it saves. Needs a `FloatingSaveProvider` above; the
 * canvas shows its own save bar, so the shared one stays hidden.
 */
export function StoryboardLeaveGuard({ page, storyboardRunning }: { page: PipelinePage | null; storyboardRunning: boolean }) {
  const { t } = useLingui()
  const { unsaved, dirty, saving, keptPages, saveAll, discardAll } = useCanvasEditing()
  const numbers = [...new Set([...(dirty && page ? [page.pageNumber] : []), ...keptPages.map((kept) => kept.pageNumber)])].sort((a, b) => a - b)

  useFloatingSave({
    id: "storyboard-canvas",
    stage: "storyboard",
    dirty: unsaved,
    saving,
    bar: false,
    scope: { workspace: true },
    // A run refuses saves until it ends.
    saveDisabledReason: storyboardRunning ? t`Wait for the storyboard to finish building` : undefined,
    labelKey: numbers.join(","),
    label:
      numbers.length > 0 ? (
        <span className="flex flex-wrap items-center gap-1">
          {numbers.map((number) => (
            <PendingChip key={number} icon={FileText}>
              {t`Page ${number}`}
            </PendingChip>
          ))}
        </span>
      ) : undefined,
    onSave: saveAll,
    onSaveStay: saveAll,
    onDiscard: discardAll,
  })

  return <UnsavedChangesGuard />
}
