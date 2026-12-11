import { useNavigate } from "@tanstack/react-router"
import { useRef } from "react"
import type { StageName } from "@adt/types"
import { useFloatingSave } from "@/components/pipeline/components/floating-save"
import { useSettingsRemount } from "./use-settings-remount"
import { useSettingsReturn } from "./use-settings-return"
import { useRegisterDirtyTabs } from "./use-settings-dirty-tabs"
import { useBookRun } from "./use-book-run"
import { useApiKey, useBookStructuredTextAvailability } from "./use-api-key"
import { useLingui } from "@lingui/react/macro"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { useStageRunConfirmation } from "@/components/pipeline/components/use-stage-run-confirmation"

export function useStageSettingsBar({
  stage,
  bookLabel,
  dirty,
  dirtyTabs,
  saving,
  save,
  showSaveOnly = false,
  disabledReason,
  rerun,
}: {
  stage: StageName
  bookLabel: string
  dirty: boolean
  dirtyTabs: string[]
  saving: boolean
  save: () => Promise<void>
  showSaveOnly?: boolean
  disabledReason?: string
  /**
   * The stage starts its own run after the settings are saved, in place of the
   * plain stage run (Extract on a book that already has an extraction).
   * `disabledReason` disables the re-run control only; Save keeps working.
   * `manual` marks a run that must be asked for explicitly (it shows its own
   * confirmation), so saving while leaving the page does not start it, and
   * the settings are handed to it as `save`, to be saved once it is confirmed.
   * `admit` asks whether the run would still be accepted, before the settings
   * are saved for it: a refused run must leave the saved settings unchanged.
   * It has already told the user why when it answers false.
   * `label` names the save-and-run button after what the run does.
   */
  rerun?: { start: (options: { follow: boolean; save?: () => Promise<void> }) => void; admit?: () => Promise<boolean>; disabledReason?: string; manual?: boolean; label?: string }
}) {
  const { t } = useLingui()
  const remount = useSettingsRemount()
  const returnToStage = useSettingsReturn()
  const { queueRun, isRunning } = useBookRun()
  const { apiKey } = useApiKey()
  const hasStructuredTextProvider = useBookStructuredTextAvailability(bookLabel)
  const saveRef = useRef(save)
  saveRef.current = save
  const navigate = useNavigate()
  const protectedStage = stage === "toc" || stage === "sectioning"
  const confirmation = useStageRunConfirmation({
    bookLabel, stage,
    available: hasStructuredTextProvider && !isRunning && !disabledReason,
    colorClass: "bg-amber-600 hover:bg-amber-700",
  })
  const saveAndRun = async (leave: boolean) => {
    // A run with its own confirmation saves the settings when it is confirmed:
    // cancelling it must leave the saved settings as they were.
    if (rerun?.manual) { rerun.start({ follow: leave, save: () => saveRef.current() }); return true }
    const apply = async (options = {}, stillCurrent = () => true) => {
      if (rerun?.admit && !await rerun.admit()) return false
      // The protected versions stay frozen, but untouched settings may have
      // refreshed while confirmation was open. Apply the current form draft.
      if (!protectedStage) await saveRef.current()
      // Settings may finish saving after navigation. Never queue the old
      // consent through a new book's run context or navigate back to it.
      if (!stillCurrent()) return false
      if (rerun) { rerun.start({ follow: leave }); return true }
      queueRun({ fromStage: stage, toStage: stage, apiKey, ...options })
      if (leave) {
        // The new pipeline's settings return to the step they were opened from.
        if (returnToStage) returnToStage()
        else navigate({ to: "/books/$label/$step", params: { label: bookLabel, step: stage }, ignoreBlocker: true })
      }
      return true
    }
    if (!protectedStage) return apply()
    if (saving) return false
    return confirmation.requestRun(apply, () => saveRef.current())
  }

  const rerunOnLeave = rerun?.manual || rerun?.disabledReason ? false : undefined

  const inDialog = useSettingsDialog() != null

  useRegisterDirtyTabs(`settings:${stage}`, stage, dirtyTabs)

  // The step settings dialog saves in place from its own footer: its subtitle tells the
  // user to run the step again, so neither Save nor the leave guard queues a re-run.
  const dialogEntry = {
    id: `settings:${stage}`,
    dirty,
    saving,
    onSave: save,
    onSaveStay: save,
    onDiscard: remount,
    saveDisabledReason: disabledReason,
    bar: false,
  }

  useFloatingSave(inDialog ? dialogEntry : {
    id: `settings:${stage}`,
    dirty,
    saving: saving || (protectedStage && confirmation.busy),
    onSave: showSaveOnly ? save : undefined,
    onSaveAndRerun: async () => {
      await saveAndRun(true)
    },
    onSaveStay: async () => {
      // A run that cannot start from here must not be queued just to be refused.
      if (rerunOnLeave === false) return save()
      if (!await saveAndRun(false)) throw new Error("Run not confirmed")
    },
    rerunOnLeave,
    rerunLabel: rerun?.label,
    onDiscard: remount,
    saveDisabledReason: disabledReason,
    rerunDisabledReason:
      disabledReason ?? rerun?.disabledReason ?? (hasStructuredTextProvider ? protectedStage ? confirmation.disabledReason : undefined : t`Add an API key to re-run`),
  })
  return { content: <>{confirmation.notice}{confirmation.dialog}</>, busy: saving || confirmation.busy }
}
