import { useNavigate } from "@tanstack/react-router"
import { useRef } from "react"
import type { StageName } from "@adt/types"
import { SaveNotConfirmedError, useFloatingSave } from "@/components/pipeline/components/floating-save"
import { useSettingsRemount } from "./use-settings-remount"
import { useRegisterDirtyTabs } from "./use-settings-dirty-tabs"
import { useBookRun } from "./use-book-run"
import { usePages } from "./use-pages"
import { useApiKey, useBookStructuredTextAvailability } from "./use-api-key"
import { useLingui } from "@lingui/react/macro"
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
  const { queueRun, isRunning, stageState } = useBookRun()
  const { apiKey } = useApiKey()
  const hasStructuredTextProvider = useBookStructuredTextAvailability(bookLabel)
  // Every stage after Extract works on extracted pages. With none, and no
  // Extract done or under way to produce them, a run of this stage alone
  // completes over nothing (#1231). The stage's own Run button starts from
  // Extract in that case; the settings bar offers a plain Save instead.
  const { data: pages } = usePages(bookLabel)
  const extractState = stageState("extract")
  const extractCovered = extractState === "done" || extractState === "running" || extractState === "queued"
  const missingPages = stage !== "extract" && pages?.length === 0 && !extractCovered
  const missingPagesReason = missingPages ? t`Run Extract first. This book has no pages yet.` : undefined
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
      if (leave) navigate({ to: "/books/$label/$step", params: { label: bookLabel, step: stage }, ignoreBlocker: true })
      return true
    }
    if (!protectedStage) return apply()
    if (saving) return false
    // requestRun answers false both for a cancelled confirmation and for a
    // failed save. From the leave dialog its own notice is hidden behind the
    // dialog, so rethrow the failure there. The bar keeps the notice alone.
    const failure: { cause?: unknown; failed?: boolean } = {}
    const ran = await confirmation.requestRun(apply, () => saveRef.current().catch((cause: unknown) => {
      failure.failed = true
      failure.cause = cause
      throw cause
    }))
    if (!ran && failure.failed && !leave) throw failure.cause
    return ran
  }

  // Leaving only saves when the run cannot start from the leave dialog: the
  // book has no pages, or the stage's own run needs its confirmation or is
  // unavailable.
  const rerunOnLeave = missingPages || rerun?.manual || rerun?.disabledReason ? false : undefined

  useRegisterDirtyTabs(`settings:${stage}`, stage, dirtyTabs)

  useFloatingSave({
    id: `settings:${stage}`,
    dirty,
    saving: saving || (protectedStage && confirmation.busy),
    onSave: showSaveOnly || missingPages ? save : undefined,
    onSaveAndRerun: async () => {
      await saveAndRun(true)
    },
    onSaveStay: async () => {
      // A run that cannot start from here must not be queued just to be refused.
      if (rerunOnLeave === false) return saveRef.current()
      if (!await saveAndRun(false)) throw new SaveNotConfirmedError()
    },
    rerunOnLeave,
    rerunLabel: rerun?.label,
    onDiscard: remount,
    saveDisabledReason: disabledReason,
    rerunDisabledReason:
      disabledReason ?? missingPagesReason ?? rerun?.disabledReason ?? (hasStructuredTextProvider ? protectedStage ? confirmation.disabledReason : undefined : t`Add an API key to re-run`),
  })
  return { content: <>{confirmation.notice}{confirmation.dialog}</>, busy: saving || confirmation.busy }
}
