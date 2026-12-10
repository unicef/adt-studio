import { Trans } from "@lingui/react/macro"
import type { StageName } from "@adt/types"
import { Button } from "@/components/ui/button"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { useStageSettingsBar } from "@/hooks/use-stage-settings-bar"
import { ChecklistLevel } from "./ChecklistLevel"
import { ValidationOptions } from "./ValidationOptions"
import { useValidationSettingsDraft, type ValidationSettingsDraft } from "./useValidationSettingsDraft"

/** The dialog level that holds the reviewer checklist. */
export const CHECKLIST_TAB = "reviewer-checklist"

/**
 * Accessibility check settings. In the step settings dialog the footer saves both levels;
 * elsewhere (the older settings page) a Save row sits under the content.
 */
export function ValidationSettingsPanel({ label, tab }: { label: string; tab?: string }) {
  const draft = useValidationSettingsDraft(label)
  const inDialog = useSettingsDialog() != null
  const checklist = tab === CHECKLIST_TAB

  const content = checklist ? <ChecklistLevel draft={draft} /> : <ValidationOptions draft={draft} />
  if (inDialog) {
    return (
      <>
        <DialogSave label={label} draft={draft} />
        {content}
      </>
    )
  }
  return (
    <div className="max-w-3xl p-6">
      {content}
      <InlineSave draft={draft} checklist={checklist} />
    </div>
  )
}

/** Registers with the dialog footer: Save, dirty levels and the unsaved-changes guard. */
function DialogSave({ label, draft }: { label: string; draft: ValidationSettingsDraft }) {
  const dirtyTabs = [...(draft.optionsDirty ? ["general"] : []), ...(draft.sectionsDirty ? [CHECKLIST_TAB] : [])]
  useStageSettingsBar({
    // The step's slug in the stage config; the dialog saves only, so it never queues a run.
    stage: "validation" as StageName,
    bookLabel: label,
    dirty: draft.dirty,
    dirtyTabs,
    saving: draft.saving,
    save: draft.save,
    showSaveOnly: true,
  })
  return null
}

/** Save and restore for the older settings page, which has no dialog footer. */
function InlineSave({ draft, checklist }: { draft: ValidationSettingsDraft; checklist: boolean }) {
  const canRestore = checklist ? draft.hasChecklistOverride : draft.hasAutomaticOverride
  return (
    <div className="mt-6 flex flex-wrap items-center gap-2">
      <Button size="sm" className="h-8 text-xs" onClick={() => void draft.save()} disabled={!draft.dirty || draft.saving}>
        <Trans>Save settings</Trans>
      </Button>
      <Button
        variant="outline"
        size="sm"
        className="h-8 text-xs"
        onClick={() => void (checklist ? draft.restoreChecklist() : draft.restoreAutomatic())}
        disabled={draft.saving || !canRestore}
      >
        <Trans>Reset to defaults</Trans>
      </Button>
      {draft.saved && !draft.dirty ? (
        <span className="text-xs text-emerald-700 dark:text-emerald-400">
          <Trans>Saved. Re-package Preview to apply.</Trans>
        </span>
      ) : null}
      {draft.saveError ? <span className="text-xs text-red-700">{draft.saveError.message}</span> : null}
    </div>
  )
}
